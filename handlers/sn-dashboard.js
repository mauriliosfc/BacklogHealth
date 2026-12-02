const { getCfg } = require('../config');
const { snGet }  = require('../servicenowClient');
const { getSnMode } = require('../utils/snMode');
const { snLabel }   = require('../utils/snInstances');
const { resolveSnHealth, calcSnHealth, anyGroupUses } = require('../utils/snHealth');

// ── Helpers ──────────────────────────────────────────────────────────────────

function _snVal(v) {
  if (!v || typeof v === 'string') return v || '';
  return v.display_value || v.value || '';
}
function _snRaw(v) {
  if (!v || typeof v === 'string') return v || '';
  return v.value || v.display_value || '';
}
function escHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function _ageStr(dateStr) {
  if (!dateStr) return '';
  try {
    const diffH = Math.floor((Date.now() - new Date(dateStr).getTime()) / 3_600_000);
    if (diffH < 1)   return 'just now';
    if (diffH < 24)  return `${diffH}h ago`;
    const d = Math.floor(diffH / 24);
    return d === 1 ? '1 day ago' : `${d} days ago`;
  } catch (_) { return ''; }
}
function _initials(name) {
  return (name || '?')
    .split(/[\s\-_]+/)
    .map(w => w[0] || '')
    .join('')
    .toUpperCase()
    .slice(0, 2) || '??';
}

// ── MTTR helpers (exported for tests) ────────────────────────────────────────

function _calcMttr(incs) {
  let total = 0, count = 0;
  for (const inc of incs) {
    const opened   = _snRaw(inc.opened_at);
    const resolved = _snRaw(inc.resolved_at);
    if (!opened || !resolved) continue;
    const diff = new Date(resolved) - new Date(opened);
    if (diff > 0) { total += diff; count++; }
  }
  return count > 0 ? total / count / 3_600_000 : null; // hours
}

function _fmtMttr(hours) {
  if (hours == null) return '—';
  if (hours < 1)  return '< 1h';
  if (hours < 24) return `${Math.round(hours)}h`;
  return `${(hours / 24).toFixed(1)}d`;
}

// ── Data fetch ────────────────────────────────────────────────────────────────

async function fetchSNGroups(snCfg) {
  const groupNames = Array.isArray(snCfg.assignmentGroups) && snCfg.assignmentGroups.length > 0
    ? snCfg.assignmentGroups
    : null;

  const commonQs = [
    'sysparm_display_value=all',
    'sysparm_fields=number,short_description,priority,assignment_group,opened_at,sys_id,assigned_to,sys_updated_on',
    'sysparm_order_by=priority',
    'sysparm_order_by_direction=asc',
  ].join('&');

  // Same open-incident definition as monthly review: active + not Resolved(6)/Closed(7).
  // When groups are selected: one query per group so we never hit the pagination cap on
  // large tenants (a single query for all groups + in-memory filter loses incidents when
  // total active incidents exceed sysparm_limit).
  let incidents;
  if (groupNames) {
    const results = await Promise.all(
      groupNames.map(name => {
        const q = `assignment_group.name=${encodeURIComponent(name)}^active=true^state!=6^state!=7`;
        return snGet(snCfg, `table/incident?sysparm_query=${q}&${commonQs}&sysparm_limit=500`)
          .then(r => r.result || [])
          .catch(() => []);
      })
    );
    // Deduplicate by sys_id: the same incident could appear in multiple group
    // results if its assignment_group changed between requests.
    const seenIds = new Set();
    incidents = results.flat().filter(inc => {
      const id = _snRaw(inc.sys_id) || _snVal(inc.sys_id);
      if (!id || seenIds.has(id)) return false;
      seenIds.add(id);
      return true;
    });
  } else {
    const data = await snGet(snCfg, `table/incident?sysparm_query=active=true^state!=6^state!=7&${commonQs}&sysparm_limit=1000`);
    incidents = data.result || [];
  }

  const allowed = groupNames ? new Set(groupNames) : null;
  const groupMap = {};
  const host = (snCfg.instance || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');

  // Pre-populate selected groups so they always appear even with 0 incidents.
  if (allowed) {
    for (const groupName of allowed) {
      groupMap[groupName] = { name: groupName, p1: 0, p2: 0, p3: 0, p4: 0, total: 0, unassigned: 0, incidents: [], _items: [], _ids: new Set() };
    }
  }

  for (const inc of incidents) {
    const groupName = _snVal(inc.assignment_group) || 'Unassigned';
    if (allowed && !allowed.has(groupName)) continue;
    if (!groupMap[groupName]) {
      groupMap[groupName] = { name: groupName, p1: 0, p2: 0, p3: 0, p4: 0, total: 0, unassigned: 0, incidents: [], _items: [], _ids: new Set() };
    }
    const g = groupMap[groupName];
    const p = parseInt(_snVal(inc.priority) || '5', 10);
    if (p === 1)      g.p1++;
    else if (p === 2) g.p2++;
    else if (p === 3) g.p3++;
    else if (p === 4) g.p4++;
    g.total++;
    // Base dos critérios de saúde por idade (os dias vêm da config de cada grupo)
    const assigned = _snRaw(inc.assigned_to);
    if (!assigned) g.unassigned++;
    g._items.push({ opened: _snRaw(inc.opened_at), updated: _snRaw(inc.sys_updated_on) });
    g._ids.add(_snRaw(inc.sys_id));
    if (g.incidents.length < 3) {
      g.incidents.push({
        number:   _snRaw(inc.number),
        title:    _snVal(inc.short_description),
        priority: p,
        age:      _ageStr(_snRaw(inc.opened_at)),
        url:      `https://${host}/nav_to.do?uri=incident.do?sys_id=${_snRaw(inc.sys_id)}`,
      });
    }
  }

  const groups = Object.values(groupMap)
    .sort((a, b) => _prioScore(b) - _prioScore(a));

  const kpi = {
    totalOpen:    groups.reduce((s, g) => s + g.total, 0),
    totalP1:      groups.reduce((s, g) => s + g.p1, 0),
    totalP2:      groups.reduce((s, g) => s + g.p2, 0),
    totalP3:      groups.reduce((s, g) => s + g.p3, 0),
    totalP4:      groups.reduce((s, g) => s + (g.p4 || 0), 0),
    activeGroups: groups.filter(g => g.total > 0).length,
  };

  return { groups, kpi };
}

// Ordenação dos grupos: P1 pesa mais que qualquer volume de P2, e assim por diante
function _prioScore(g) {
  return g.p1 * 1e9 + g.p2 * 1e6 + g.p3 * 1e3 + (g.p4 || 0);
}

// ── Saúde do grupo (critérios configuráveis — utils/snHealth.js) ───────────────

function _olderThan(dateStr, days, now) {
  if (!dateStr) return false;
  const t = new Date(dateStr).getTime();
  return Number.isFinite(t) && now - t > days * 86_400_000;
}

// Saúde de um grupo com os limites dele: envelhecidos e sem atualização usam os dias do grupo
function computeGroupHealth(g, cfg, now = Date.now()) {
  const th    = resolveSnHealth(cfg, g.name);
  const items = g._items || [];
  const metrics = {
    total:       g.total || 0,
    p1:          g.p1 || 0,
    p2:          g.p2 || 0,
    unassigned:  g.unassigned || 0,
    aged:        items.filter(i => _olderThan(i.opened,  th.aged.days,  now)).length,
    stale:       items.filter(i => _olderThan(i.updated, th.stale.days, now)).length,
    slaBreached: g.slaBreached || 0,
  };
  return calcSnHealth(metrics, th);
}

// SLAs estourados de incidentes ainda abertos, por grupo: uma consulta por instância (task_sla).
// Retorna { [grupo]: [sys_id dos incidentes] } ou null se a consulta falhar. No Service Now o
// incidente Resolvido segue active=true até fechar: quem conta cruza com a lista de abertos do grupo.
async function fetchSNSlaBreached(snCfg, groupNames) {
  const parts = ['has_breached=true', 'task.sys_class_name=incident', 'task.active=true', 'task.state!=6', 'task.state!=7'];
  if (groupNames && groupNames.length) parts.push('task.assignment_group.nameIN' + groupNames.join(','));
  const q = encodeURIComponent(parts.join('^'));
  try {
    const data = await snGet(snCfg, `table/task_sla?sysparm_query=${q}&sysparm_fields=task,task.assignment_group&sysparm_display_value=all&sysparm_limit=2000`);
    const seen = {};
    for (const row of data.result || []) {
      const group = _snVal(row['task.assignment_group']);
      const task  = _snRaw(row.task);
      if (!group || !task) continue;
      (seen[group] = seen[group] || new Set()).add(task);
    }
    return Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, [...v]]));
  } catch (_) {
    return null;
  }
}

// ── HTML builders ─────────────────────────────────────────────────────────────

function _incCardHTML(g) {
  const openCount  = g.total;
  // Saúde do grupo pelos critérios configurados (filtro de saúde do dashboard lê data-health)
  const hres       = g.health || computeGroupHealth(g, getCfg());
  const health     = hres.level;
  const reasonsAttr = escHtml(JSON.stringify(hres.reasons.map(({ key, value, limit, unit, level }) => ({ key, value, limit, unit, level }))));
  const pillKey    = 'sn_health_lvl_' + health;
  const pillText   = health === 'red' ? 'Critical' : health === 'yellow' ? 'Attention' : 'Healthy';
  const hbarColor  = health === 'red' ? 'var(--c-red)' : health === 'yellow' ? 'var(--c-yellow)' : 'var(--c-green)';
  const avatarCls  = health === 'red' ? 'sn-avatar-red' : health === 'yellow' ? 'sn-avatar-yellow' : '';

  const incRows = g.incidents.map(inc => `
    <div class="sn-inc-row" onclick="window.open('${escHtml(inc.url)}','_blank')">
      <span class="sn-prio-badge sn-p${inc.priority}">P${inc.priority}</span>
      <div class="sn-inc-row-text">
        <div class="sn-inc-row-title">${escHtml(inc.title)}</div>
        <div class="sn-inc-row-meta">${escHtml(inc.number)} · ${escHtml(inc.age)}</div>
      </div>
    </div>`).join('');

  const instTag = g.instanceLabel ? `<span class="sn-inc-inst" title="Service Now">${escHtml(g.instanceLabel)}</span>` : '';
  return `<div class="sn-inc-card" data-project="${escHtml(g.name)}" data-group="${escHtml(g.name)}"${g.instanceId ? ` data-sn-instance="${escHtml(g.instanceId)}"` : ''} data-health="${health}">
  <div class="sn-inc-hbar" style="background:${hbarColor}"></div>
  <div class="sn-inc-head">
    <div class="sn-inc-avatar ${avatarCls} card-icon" title="Arrastar para reordenar">${escHtml(_initials(g.name))}</div>
    <div class="sn-inc-head-text">
      <div class="sn-inc-group-name card-project-title">${escHtml(g.name)}</div>
      <span class="sn-inc-open-badge">${openCount} open</span>${instTag}
    </div>
    <span class="health-pill ${health} sn-health-pill" data-health-reasons="${reasonsAttr}"><span class="health-dot"></span><span data-i18n="${pillKey}">${pillText}</span></span>
  </div>
  <div class="sn-inc-stats-row">
    <div class="sn-stat-cell">
      <div class="sn-stat-val${g.p1 > 0 ? ' sn-stat-red' : ' sn-stat-muted'}">${g.p1}</div>
      <div class="sn-stat-lbl"><span class="sn-prio-badge sn-p1">P1</span></div>
    </div>
    <div class="sn-stat-sep"></div>
    <div class="sn-stat-cell">
      <div class="sn-stat-val${g.p2 > 0 ? ' sn-stat-yellow' : ' sn-stat-muted'}">${g.p2}</div>
      <div class="sn-stat-lbl"><span class="sn-prio-badge sn-p2">P2</span></div>
    </div>
    <div class="sn-stat-sep"></div>
    <div class="sn-stat-cell">
      <div class="sn-stat-val sn-stat-muted">${g.p3}</div>
      <div class="sn-stat-lbl"><span class="sn-prio-badge sn-p3">P3</span></div>
    </div>
    <div class="sn-stat-sep"></div>
    <div class="sn-stat-cell">
      <div class="sn-stat-val sn-stat-muted">${g.p4 || 0}</div>
      <div class="sn-stat-lbl"><span class="sn-prio-badge sn-p4">P4</span></div>
    </div>
  </div>
  <div class="sn-inc-list">${incRows}</div>
  <div class="card-footer">
    <div class="card-footer-actions">
      <button class="ca" type="button" onclick="openSNGroupIncidents(this)">Ver todos os incidentes</button>
      <button class="ca" type="button" onclick="openReport(this)">Monthly Review</button>
    </div>
    <span class="foot-sep"></span>
    <div class="more-wrap">
      <button class="btn-more" type="button" onclick="toggleCardMore(this)" title="Mais opcoes">
        <svg width="14" height="14" fill="currentColor" viewBox="0 0 24 24"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>
      </button>
      <div class="more-panel">
        <div class="more-item" onclick="openSnHealthConfig(this)">
          <svg width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>
          <span data-i18n="sn_health_menu">Health criteria</span>
        </div>
        <div class="more-item" onclick="startRename(this)">
          <svg width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
          <span>Renomear</span>
        </div>
        <div class="more-divider"></div>
        <div class="more-item danger" onclick="hideSNGroup(this)">
          <svg width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2"/></svg>
          <span>Remover</span>
        </div>
      </div>
    </div>
  </div>
</div>`;
}

function buildIncidentCardsHTML(groups) {
  if (!groups.length) {
    return '<div class="sn-empty-incidents">No active incidents found.</div>';
  }
  return `<div class="sn-inc-cards">${groups.map(g => _incCardHTML(g)).join('')}</div>`;
}

// ── Resolved incidents (this calendar month) ──────────────────────────────────

async function fetchSNResolved(snCfg, groupNames) {
  const now   = new Date();
  const y     = now.getFullYear();
  const m     = now.getMonth();
  const start = new Date(y, m, 1).toISOString().slice(0, 19) + 'Z';
  const end   = new Date(y, m + 1, 1).toISOString().slice(0, 19) + 'Z';

  const fields = 'sys_id,opened_at,resolved_at';
  const qs     = `sysparm_fields=${fields}&sysparm_display_value=all&sysparm_limit=1000`;
  const stateQ = 'state=6^ORstate=7';

  let incs;
  if (groupNames && groupNames.length > 0) {
    const results = await Promise.all(
      groupNames.map(name => {
        const q = `assignment_group.name=${encodeURIComponent(name)}^${stateQ}^resolved_at>=${start}^resolved_at<${end}`;
        return snGet(snCfg, `table/incident?sysparm_query=${q}&${qs}`)
          .then(r => r.result || [])
          .catch(() => []);
      })
    );
    const seen = new Set();
    incs = results.flat().filter(inc => {
      const id = _snRaw(inc.sys_id);
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  } else {
    const q = `${stateQ}^resolved_at>=${start}^resolved_at<${end}`;
    const data = await snGet(snCfg, `table/incident?sysparm_query=${q}&${qs}`);
    incs = data.result || [];
  }
  return incs;
}

function _emptyKpi() {
  return { totalOpen: 0, totalP1: 0, totalP2: 0, totalP3: 0, totalP4: 0, activeGroups: 0, resolvedThisMonth: 0, mttr: '—' };
}

function _pendingHtml() {
  return `<div class="sn-empty-incidents" data-sn-pending="1">
      <span data-i18n="snmcp_pending_cards">Connecting to Service Now. If a login window opened, complete the sign-in there.</span>
    </div>`;
}

// ── Public: called by dashboard.js buildAndCache ──────────────────────────────

// Instâncias que entram no dashboard: a principal (como sempre: sem grupos, todos os incidentes)
// e as outras que têm grupos selecionados. Um grupo que já está na principal não se repete.
function dashboardInstances(cfg) {
  const list    = Array.isArray(cfg.snInstances) && cfg.snInstances.length ? cfg.snInstances : [];
  const primary = cfg.servicenow || list[0] || null;
  const seen    = new Set(Array.isArray(primary?.assignmentGroups) ? primary.assignmentGroups : []);
  const others  = list.slice(1)
    .filter(s => s && s.instance && Array.isArray(s.assignmentGroups) && s.assignmentGroups.length)
    .map(s => {
      const groups = s.assignmentGroups.filter(g => !seen.has(g));
      groups.forEach(g => seen.add(g));
      return { ...s, assignmentGroups: groups };
    })
    .filter(s => s.assignmentGroups.length);
  const primaryEntry = primary ? { ...primary, id: (list[0] && list[0].id) || primary.id, label: list[0] ? list[0].label : primary.label } : null;
  return primaryEntry ? [primaryEntry, ...others] : others;
}

async function _instanceData(snCfg, multi) {
  const groupNames = Array.isArray(snCfg.assignmentGroups) && snCfg.assignmentGroups.length > 0
    ? snCfg.assignmentGroups : null;
  // Modo SSO sem sessão: não bloqueia a página esperando o login. Dispara a conexão em
  // background (login silencioso ou janela do Edge); o front recarrega ao conectar.
  if (getSnMode(snCfg) === 'mcp') {
    const snMcp = require('../snMcp');
    if (!snMcp.isConnected(snCfg)) {
      snMcp.ensure(snCfg).catch(() => {});
      return { pending: true };
    }
  }
  try {
    const [snData, resolved] = await Promise.all([
      fetchSNGroups(snCfg),
      fetchSNResolved(snCfg, groupNames).catch(() => []),
    ]);
    if (multi) snData.groups.forEach(g => { g.instanceLabel = snLabel(snCfg); g.instanceId = snCfg.id || ''; });
    const cfg = getCfg();
    const sla = anyGroupUses(cfg, snData.groups.map(g => g.name), 'slaBreached')
      ? await fetchSNSlaBreached(snCfg, groupNames) : null;
    snData.groups.forEach(g => {
      // Só incidentes que estão na lista de abertos do grupo (mesma definição do card)
      g.slaBreached = sla ? (sla[g.name] || []).filter(id => g._ids.has(id)).length : 0;
      g.health = computeGroupHealth(g, cfg);
      delete g._items;
      delete g._ids;
    });
    return { groups: snData.groups, resolved };
  } catch (err) {
    return { error: err.message };
  }
}

async function fetchAndBuildCards() {
  const instances = dashboardInstances(getCfg());
  const multi     = instances.length > 1;
  const results   = await Promise.all(instances.map(s => _instanceData(s, multi)));

  // Principal sem grupos (mostra todos os incidentes): um grupo que outra instância lista
  // explicitamente fica só no card dessa instância, que é a que o card de grupo resolve
  // (getProjectSnContext acha a instância pela lista de grupos)
  const primaryHasGroups = Array.isArray(instances[0]?.assignmentGroups) && instances[0].assignmentGroups.length > 0;
  if (multi && !primaryHasGroups && results[0] && results[0].groups) {
    const listedElsewhere = new Set(instances.slice(1).flatMap(s => s.assignmentGroups || []));
    results[0].groups = results[0].groups.filter(g => !listedElsewhere.has(g.name));
  }
  const ok      = results.filter(r => r.groups);
  const pending = results.some(r => r.pending);
  const errors  = results.map((r, i) => r.error ? (multi ? `${snLabel(instances[i])}: ${r.error}` : r.error) : null).filter(Boolean);

  if (!ok.length && pending) return { kpi: _emptyKpi(), cardsHtml: _pendingHtml(), error: null, pending: true };
  if (!ok.length) {
    const msg = errors.join(' · ') || 'Service Now not configured.';
    return {
      kpi: _emptyKpi(),
      cardsHtml: `<div class="sn-empty-incidents" style="color:var(--c-red)">
      Failed to load incidents: ${escHtml(msg)}
    </div>`,
      error: msg,
    };
  }

  const groups   = ok.flatMap(r => r.groups).sort((a, b) => _prioScore(b) - _prioScore(a));
  const resolved = ok.flatMap(r => r.resolved);
  const kpi = {
    totalOpen:    groups.reduce((s, g) => s + g.total, 0),
    totalP1:      groups.reduce((s, g) => s + g.p1, 0),
    totalP2:      groups.reduce((s, g) => s + g.p2, 0),
    totalP3:      groups.reduce((s, g) => s + g.p3, 0),
    totalP4:      groups.reduce((s, g) => s + (g.p4 || 0), 0),
    activeGroups: groups.filter(g => g.total > 0).length,
    resolvedThisMonth: resolved.length,
    mttr: _fmtMttr(_calcMttr(resolved)),
  };
  // Instância ainda conectando ou com erro: os cards das outras aparecem e o aviso fica embaixo
  const extra = (pending ? _pendingHtml() : '') + errors.map(e =>
    `<div class="sn-empty-incidents" style="color:var(--c-red)">Failed to load incidents: ${escHtml(e)}</div>`).join('');
  return { kpi, cardsHtml: buildIncidentCardsHTML(groups) + extra, error: null };
}

async function buildSnViewHtml() {
  const { kpi, cardsHtml } = await fetchAndBuildCards();
  return `<div class="sn-content">
    <div class="sn-kpi-bar">
      <div class="sn-kpi-stat">
        <div class="sn-kpi-lbl">
          <svg width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
          Open Incidents
        </div>
        <div class="sn-kpi-val sn-kpi-val--red">${kpi.totalOpen}</div>
        <div class="sn-kpi-sub">${kpi.totalP1} P1 &middot; ${kpi.totalP2} P2 &middot; ${kpi.totalP3} P3 &middot; ${kpi.totalP4} P4</div>
      </div>
      <div class="sn-kpi-stat">
        <div class="sn-kpi-lbl">
          <svg width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75"/></svg>
          Active Groups
        </div>
        <div class="sn-kpi-val">${kpi.activeGroups}</div>
        <div class="sn-kpi-sub">with open incidents</div>
      </div>
      <div class="sn-kpi-stat">
        <div class="sn-kpi-lbl">
          <svg width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
          Resolved this month
        </div>
        <div class="sn-kpi-val">${kpi.resolvedThisMonth}</div>
        <div class="sn-kpi-sub">this month</div>
      </div>
      <div class="sn-kpi-stat">
        <div class="sn-kpi-lbl">
          <svg width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>
          MTTR
        </div>
        <div class="sn-kpi-val">${kpi.mttr}</div>
        <div class="sn-kpi-sub">Mean Time to Resolve</div>
      </div>
    </div>
    ${cardsHtml}
  </div>`;
}

module.exports = { fetchSNGroups, fetchSNResolved, fetchSNSlaBreached, computeGroupHealth, buildIncidentCardsHTML, fetchAndBuildCards, buildSnViewHtml, dashboardInstances, _calcMttr, _fmtMttr };
