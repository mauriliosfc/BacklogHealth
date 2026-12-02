import { DEFAULT_THRESHOLDS, setThresholds, calcHealth } from './health.js';
import { ACTIVE_BUG_STATES, getProfile, closedStates } from './constants.js';
import { t } from './i18n.js';

export function openHealthConfig() {
  fetch('/api/health-config')
    .then(r => r.json())
    .then(cfg => _render(cfg))
    .catch(() => _render(DEFAULT_THRESHOLDS));
}

function _render(cfg) {
  document.getElementById('health-cfg-overlay')?.remove();

  const overlay = document.createElement('div');
  overlay.id = 'health-cfg-overlay';
  overlay.className = 'modal-overlay open';
  overlay.addEventListener('click', e => { if (e.target === overlay) closeHealthConfig(); });

  // Mesmo layout dos critérios do Service Now (public/modules/snHealthConfig.js)
  const row = (name, unit, warnId, warn, critId, crit) => `
    <div class="snh-row">
      <div class="snh-name"><span>${name}</span></div>
      <div class="snh-days"></div>
      <div class="snh-limits">
        <span class="hcfg-badge hcfg-warn">${t('health_cfg_warn')}</span>
        <input class="hcfg-input" id="${warnId}" type="number" min="0" value="${warn}">
        <span class="hcfg-badge hcfg-crit">${t('health_cfg_crit')}</span>
        ${critId ? `<input class="hcfg-input" id="${critId}" type="number" min="0" value="${crit}">` : '<span class="snh-na" title="—">—</span>'}
        <span class="hcfg-txt snh-unit">${unit}</span>
      </div>
    </div>`;

  overlay.innerHTML = `
    <div class="modal-box hcfg-box snh-box">
      <div class="modal-head">
        <div>
          <div class="modal-title">${t('health_cfg_title')} — Azure DevOps</div>
          <div class="modal-sub">${t('health_cfg_sub')}</div>
        </div>
        <div class="modal-actions">
          <button class="modal-close" onclick="closeHealthConfig()">&#215;</button>
        </div>
      </div>
      <div class="modal-body hcfg-body">
        <div class="snh-scope"><b>${t('health_cfg_scope_all')}</b><span>${t('health_cfg_scope_hint')}</span></div>
        <div class="snh-list">
          ${row(t('health_cfg_no_est'),  t('health_cfg_pct_open'),   'hcfg-semEst-warn',  cfg.semEst.warn,  'hcfg-semEst-crit', cfg.semEst.crit)}
          ${row(t('health_cfg_no_resp'), t('health_cfg_pct_open'),   'hcfg-semResp-warn', cfg.semResp.warn, null, null)}
          ${row(t('health_cfg_bugs'),    t('health_cfg_bugs_unit'),  'hcfg-bugs-warn',    cfg.bugs.warn,    'hcfg-bugs-crit',   cfg.bugs.crit)}
        </div>
        <div id="hcfg-error" class="hcfg-error" style="display:none"></div>
        <div class="hcfg-footer">
          <button class="su-btn-ghost" onclick="restoreHealthConfigDefaults()">${t('health_cfg_restore')}</button>
          <span class="snh-spacer"></span>
          <button class="su-btn-ghost" onclick="closeHealthConfig()">${t('health_cfg_cancel')}</button>
          <button class="su-save-btn" id="hcfg-save-btn" onclick="saveHealthConfigModal()">${t('health_cfg_save')}</button>
        </div>
      </div>
    </div>`;

  document.body.appendChild(overlay);
  document.body.style.overflow = 'hidden';
}

// Preenche os valores originais do app nos campos; só grava ao clicar em Salvar
export function restoreHealthConfigDefaults() {
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
  set('hcfg-semEst-warn',  DEFAULT_THRESHOLDS.semEst.warn);
  set('hcfg-semEst-crit',  DEFAULT_THRESHOLDS.semEst.crit);
  set('hcfg-semResp-warn', DEFAULT_THRESHOLDS.semResp.warn);
  set('hcfg-bugs-warn',    DEFAULT_THRESHOLDS.bugs.warn);
  set('hcfg-bugs-crit',    DEFAULT_THRESHOLDS.bugs.crit);
}

export function closeHealthConfig() {
  document.getElementById('health-cfg-overlay')?.remove();
  document.body.style.overflow = '';
}

export async function saveHealthConfigModal() {
  const estWarn  = parseInt(document.getElementById('hcfg-semEst-warn')?.value  || '0', 10);
  const estCrit  = parseInt(document.getElementById('hcfg-semEst-crit')?.value  || '0', 10);
  const respWarn = parseInt(document.getElementById('hcfg-semResp-warn')?.value || '0', 10);
  const bugsWarn = parseInt(document.getElementById('hcfg-bugs-warn')?.value    || '0', 10);
  const bugsCrit = parseInt(document.getElementById('hcfg-bugs-crit')?.value    || '0', 10);

  const errEl   = document.getElementById('hcfg-error');
  const showErr = msg => { if (errEl) { errEl.textContent = msg; errEl.style.display = ''; } };
  const hideErr = ()  => { if (errEl) errEl.style.display = 'none'; };

  hideErr();
  if (estWarn >= estCrit)  { showErr(t('health_cfg_err_est'));  return; }
  if (bugsWarn >= bugsCrit) { showErr(t('health_cfg_err_bugs')); return; }

  const btn = document.getElementById('hcfg-save-btn');
  if (btn) btn.disabled = true;

  try {
    const r = await fetch('/api/health-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        semEst:  { warn: estWarn,  crit: estCrit  },
        semResp: { warn: respWarn },
        bugs:    { warn: bugsWarn, crit: bugsCrit },
      }),
    });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      showErr(d.error || t('health_cfg_err_save'));
      if (btn) btn.disabled = false;
      return;
    }
    setThresholds({ semEst: { warn: estWarn, crit: estCrit }, semResp: { warn: respWarn }, bugs: { warn: bugsWarn, crit: bugsCrit } });
    _refreshAllHealthCards();
    closeHealthConfig();
  } catch (_) {
    showErr(t('health_cfg_err_save'));
    if (btn) btn.disabled = false;
  }
}

function _refreshAllHealthCards() {
  document.querySelectorAll('#content .card[data-project]').forEach(card => {
    const allItems    = JSON.parse(card.dataset.items || '[]');
    const profile    = getProfile(card);
    const CLOSED_STATES = closedStates(profile);
    const mainItems  = allItems.filter(i => profile.mainTypes.includes(i.type));
    const openItems  = mainItems.filter(i => !CLOSED_STATES.includes(i.state));
    const semEst     = profile.hasEstimate ? openItems.filter(i => i.pts == null || i.pts === 0).length : 0;
    const semResp    = openItems.filter(i => !i.assigned).length;
    const bugs       = allItems.filter(i => i.type === 'Bug' && ACTIVE_BUG_STATES.includes(i.state)).length;
    const health     = calcHealth(openItems.length, semEst, semResp, bugs);
    const hbarEl     = card.querySelector('.health-hbar');
    if (hbarEl) hbarEl.className = 'health-hbar ' + health[1];
    const pillEl = card.querySelector('.card-health');
    if (pillEl) { pillEl.className = 'health-pill card-health ' + health[1]; pillEl.title = health[2]; }
  });
  window.reapplyHealthFilter?.();
}
