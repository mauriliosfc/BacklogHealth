// Critérios de saúde do Service Now: padrão para todos os grupos e ajuste por grupo.
// cfg.snHealth = { defaults: {...}, groups: { <nome do grupo>: {...} } } — ver utils/snHealth.js
const { getCfg, saveConfig } = require('../config');
const { httpError } = require('./utils');
const {
  SN_HEALTH_CRITERIA, DEFAULT_SN_HEALTH, resolveSnHealth, validateSnHealth, normalizeSnHealth,
} = require('../utils/snHealth');

function getSnHealthConfig({ group } = {}) {
  const cfg = getCfg();
  const sn  = cfg.snHealth || {};
  const name = group ? String(group) : '';
  return {
    criteria:   SN_HEALTH_CRITERIA,
    appDefault: DEFAULT_SN_HEALTH,
    defaults:   resolveSnHealth(cfg, null),            // padrão em vigor (app ⊕ configurado)
    group:      name || null,
    hasOverride: !!(name && sn.groups && sn.groups[name]),
    effective:  resolveSnHealth(cfg, name || null),    // o que vale para o grupo (ou o padrão)
  };
}

// body: { group?, values?, reset? }
//   sem group  → grava o padrão de todos os grupos
//   com group  → grava o ajuste só daquele grupo; reset: true apaga o ajuste (volta ao padrão)
function saveSnHealthConfig(body = {}) {
  const name = body.group ? String(body.group).trim() : '';
  const cfg  = getCfg();
  const sn   = { defaults: {}, groups: {}, ...(cfg.snHealth || {}) };
  sn.groups  = { ...(sn.groups || {}) };

  if (body.reset) {
    if (!name) sn.defaults = {};
    else delete sn.groups[name];
  } else {
    const err = validateSnHealth(body.values);
    if (err) httpError(400, err);
    const values = normalizeSnHealth(body.values);
    if (name) sn.groups[name] = values;
    else sn.defaults = values;
  }

  saveConfig({ ...cfg, snHealth: sn });
  return { ok: true, ...getSnHealthConfig({ group: name || undefined }) };
}

module.exports = { getSnHealthConfig, saveSnHealthConfig };
