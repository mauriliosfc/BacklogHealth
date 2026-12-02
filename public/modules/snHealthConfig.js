// Critérios de saúde do Service Now: padrão para todos os grupos e ajuste por grupo.
// Abre pela engrenagem da barra (visão SN) ou pelo menu "..." do card (só aquele grupo).
// Regra e padrões em utils/snHealth.js; rotas GET/POST /api/sn-health-config.
import { t } from './i18n.js';
import { refreshSnView } from './sourceToggle.js';
import { doRefresh } from './timer.js';

let _state = null;   // { group, data }

function _esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// el: elemento clicado dentro de um card (menu "...") → ajuste só daquele grupo; sem el → padrão
export async function openSnHealthConfig(el) {
  const card  = el && el.closest ? el.closest('.sn-inc-card') : null;
  const group = card ? (card.dataset.group || '') : '';
  document.querySelectorAll('.more-panel.open').forEach(p => p.classList.remove('open'));
  try {
    const r = await fetch('/api/sn-health-config' + (group ? '?group=' + encodeURIComponent(group) : ''));
    _state = { group, data: await r.json() };
    _render();
  } catch (_) { /* sem servidor: nada a mostrar */ }
}

function _unit(c) {
  return c.unit === 'pct' ? t('sn_health_u_pct') : t('sn_health_u_count');
}

function _row(c, v) {
  const id = 'snh-' + c.key;
  const days = c.hasDays
    ? `<span class="hcfg-txt">${_esc(t('sn_health_more_than'))}</span>
       <input class="hcfg-input" id="${id}-days" type="number" min="1" value="${_esc(v.days)}">
       <span class="hcfg-txt">${_esc(t('sn_health_days'))}</span>`
    : '';
  return `
    <div class="snh-row${v.enabled === false ? ' snh-off' : ''}" data-key="${c.key}">
      <label class="snh-name">
        <input type="checkbox" id="${id}-on"${v.enabled === false ? '' : ' checked'} onchange="this.closest('.snh-row').classList.toggle('snh-off', !this.checked)">
        <span>${_esc(t('sn_health_c_' + c.key))}</span>
      </label>
      <div class="snh-days">${days}</div>
      <div class="snh-limits">
        <span class="hcfg-badge hcfg-warn">${_esc(t('health_cfg_warn'))}</span>
        <input class="hcfg-input" id="${id}-warn" type="number" min="0" value="${_esc(v.warn)}">
        <span class="hcfg-badge hcfg-crit">${_esc(t('health_cfg_crit'))}</span>
        <input class="hcfg-input" id="${id}-crit" type="number" min="0" value="${_esc(v.crit)}">
        <span class="hcfg-txt snh-unit">${_esc(_unit(c))}</span>
      </div>
    </div>`;
}

function _render() {
  document.getElementById('sn-health-cfg-overlay')?.remove();
  const { group, data } = _state;
  const overlay = document.createElement('div');
  overlay.id = 'sn-health-cfg-overlay';
  overlay.className = 'modal-overlay open';
  overlay.addEventListener('click', e => { if (e.target === overlay) closeSnHealthConfig(); });

  const scope = group
    ? `<div class="snh-scope"><b>${_esc(t('sn_health_scope_group', { group }))}</b>
         <span>${_esc(data.hasOverride ? t('sn_health_scope_has_override') : t('sn_health_scope_hint_group'))}</span></div>`
    : `<div class="snh-scope"><b>${_esc(t('sn_health_scope_all'))}</b><span>${_esc(t('sn_health_scope_hint_all'))}</span></div>`;

  const resetBtn = group
    ? (data.hasOverride ? `<button class="su-btn-ghost" onclick="resetSnHealthConfig()">${_esc(t('sn_health_use_default'))}</button>` : '')
    : `<button class="su-btn-ghost" onclick="resetSnHealthConfig()">${_esc(t('sn_health_restore_app'))}</button>`;

  overlay.innerHTML = `
    <div class="modal-box hcfg-box snh-box">
      <div class="modal-head">
        <div>
          <div class="modal-title">${_esc(t('sn_health_title'))}</div>
          <div class="modal-sub">${_esc(t('sn_health_sub'))}</div>
        </div>
        <div class="modal-actions">
          <button class="modal-close" onclick="closeSnHealthConfig()">&#215;</button>
        </div>
      </div>
      <div class="modal-body hcfg-body">
        ${scope}
        <div class="snh-list">${data.criteria.map(c => _row(c, data.effective[c.key] || {})).join('')}</div>
        <div id="snh-error" class="hcfg-error" style="display:none"></div>
        <div class="hcfg-footer">
          ${resetBtn}
          <span class="snh-spacer"></span>
          <button class="su-btn-ghost" onclick="closeSnHealthConfig()">${_esc(t('health_cfg_cancel'))}</button>
          <button class="su-save-btn" id="snh-save-btn" onclick="saveSnHealthConfigModal()">${_esc(t('health_cfg_save'))}</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  document.body.style.overflow = 'hidden';
}

export function closeSnHealthConfig() {
  document.getElementById('sn-health-cfg-overlay')?.remove();
  document.body.style.overflow = '';
}

function _showErr(msg) {
  const el = document.getElementById('snh-error');
  if (el) { el.textContent = msg; el.style.display = ''; }
}

function _collect() {
  const values = {};
  for (const c of _state.data.criteria) {
    const id = 'snh-' + c.key;
    const v = {
      enabled: document.getElementById(id + '-on').checked,
      warn: Number(document.getElementById(id + '-warn').value),
      crit: Number(document.getElementById(id + '-crit').value),
    };
    if (c.hasDays) v.days = Number(document.getElementById(id + '-days').value);
    if (v.warn > v.crit) return { error: t('sn_health_err_order', { name: t('sn_health_c_' + c.key) }) };
    values[c.key] = v;
  }
  return { values };
}

async function _post(body) {
  const btn = document.getElementById('snh-save-btn');
  if (btn) btn.disabled = true;
  try {
    const r = await fetch('/api/sn-health-config', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { _showErr(d.error || t('health_cfg_err_save')); if (btn) btn.disabled = false; return; }
    closeSnHealthConfig();
    await _reloadCards();
  } catch (_) {
    _showErr(t('health_cfg_err_save'));
    if (btn) btn.disabled = false;
  }
}

export function saveSnHealthConfigModal() {
  const { values, error } = _collect();
  if (error) return _showErr(error);
  return _post({ group: _state.group || undefined, values });
}

// Grupo: apaga o ajuste (volta ao padrão). Padrão: volta aos valores originais do app.
export function resetSnHealthConfig() {
  return _post({ group: _state.group || undefined, reset: true });
}

// Recarrega os cards com a saúde nova: visão do botão AZ/SN ou o dashboard só do Service Now
async function _reloadCards() {
  const snView = document.getElementById('sn-view');
  if (snView && snView.style.display !== 'none' && document.getElementById('content')?.style.display === 'none') {
    await refreshSnView();
  } else {
    await doRefresh();
  }
}

// Tooltip da pílula de saúde dos cards do SN, a partir de data-health-reasons (traduzido aqui)
export function renderSnHealthTooltips(root = document) {
  root.querySelectorAll('[data-health-reasons]').forEach(el => {
    let reasons = [];
    try { reasons = JSON.parse(el.dataset.healthReasons || '[]'); } catch (_) {}
    el.title = reasons.length
      ? reasons.map(r => {
          const pct = r.unit === 'pct' ? '%' : '';
          const lvl = r.level === 'red' ? t('health_cfg_crit') : t('health_cfg_warn');
          return `${t('sn_health_c_' + r.key)}: ${r.value}${pct} (${lvl} ≥ ${r.limit}${pct})`;
        }).join(' · ')
      : t('sn_health_ok');
  });
}
