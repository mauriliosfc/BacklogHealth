// Saúde dos grupos do Service Now: critérios com limites de Atenção e Crítico (o pior vence),
// no mesmo espírito de utils/health.js (Azure). Configurável no padrão e por grupo:
//   cfg.snHealth = { defaults: { <critério>: {...} }, groups: { <nome do grupo>: { <critério>: {...} } } }
// Funções puras — usadas pelo dashboard do SN (handlers/sn-dashboard.js) e pela tela de config.

// unit: 'count' (quantidade) ou 'pct' (% dos incidentes abertos do grupo)
const SN_HEALTH_CRITERIA = [
  { key: 'p1',          unit: 'count' },
  { key: 'p2',          unit: 'count' },
  { key: 'aged',        unit: 'pct', hasDays: true },
  { key: 'unassigned',  unit: 'pct' },
  { key: 'stale',       unit: 'pct', hasDays: true },
  { key: 'slaBreached', unit: 'count' },
  { key: 'volume',      unit: 'count' },
];

const DEFAULT_SN_HEALTH = {
  p1:          { enabled: true, warn: 1,  crit: 1 },
  p2:          { enabled: true, warn: 3,  crit: 6 },
  aged:        { enabled: true, warn: 20, crit: 40, days: 30 },
  unassigned:  { enabled: true, warn: 10, crit: 25 },
  stale:       { enabled: true, warn: 20, crit: 40, days: 7 },
  slaBreached: { enabled: true, warn: 1,  crit: 3 },
  volume:      { enabled: true, warn: 20, crit: 40 },
};

function _merge(...layers) {
  const out = {};
  for (const { key } of SN_HEALTH_CRITERIA) {
    out[key] = Object.assign({}, ...layers.map(l => (l && l[key]) || {}));
  }
  return out;
}

// Limites efetivos de um grupo: padrão do app ⊕ padrão configurado ⊕ ajuste do grupo
function resolveSnHealth(cfg, groupName) {
  const sn = (cfg && cfg.snHealth) || {};
  const group = groupName && sn.groups ? sn.groups[groupName] : null;
  return _merge(DEFAULT_SN_HEALTH, sn.defaults, group);
}

// metrics: { total, p1, p2, aged, unassigned, stale, slaBreached } (contagens)
// Retorna { level, reasons: [{ key, value, limit, unit, level }] } — razões do pior para o melhor
function calcSnHealth(metrics, th) {
  const m = metrics || {};
  const total = Number(m.total) || 0;
  const reasons = [];
  for (const { key, unit } of SN_HEALTH_CRITERIA) {
    const c = th[key];
    if (!c || c.enabled === false) continue;
    const raw = key === 'volume' ? total : Number(m[key]) || 0;
    let value = raw;
    if (unit === 'pct') {
      if (total === 0) continue;
      value = Math.round(raw / total * 100);
    }
    if (value >= c.crit && c.crit > 0)      reasons.push({ key, value, limit: c.crit, unit, level: 'red' });
    else if (value >= c.warn && c.warn > 0) reasons.push({ key, value, limit: c.warn, unit, level: 'yellow' });
  }
  reasons.sort((a, b) => (a.level === b.level ? 0 : a.level === 'red' ? -1 : 1));
  const level = reasons.some(r => r.level === 'red') ? 'red' : reasons.length ? 'yellow' : 'green';
  return { level, reasons };
}

// values: critérios (parciais ou completos) como vêm da tela. Retorna a mensagem de erro ou null.
function validateSnHealth(values) {
  if (!values || typeof values !== 'object') return 'Valores inválidos.';
  for (const { key, unit, hasDays } of SN_HEALTH_CRITERIA) {
    const c = values[key];
    if (c === undefined) continue;
    if (!c || typeof c !== 'object') return `Critério ${key} inválido.`;
    const warn = Number(c.warn), crit = Number(c.crit);
    if (!Number.isFinite(warn) || !Number.isFinite(crit) || warn < 0 || crit < 0) return `Limites de ${key} inválidos.`;
    if (unit === 'pct' && (warn > 100 || crit > 100)) return `Limites de ${key} acima de 100%.`;
    if (warn > crit) return `Em ${key}, Atenção não pode ser maior que Crítico.`;
    if (hasDays && c.days !== undefined && !(Number.isInteger(Number(c.days)) && Number(c.days) >= 1)) return `Dias de ${key} inválidos.`;
  }
  return null;
}

// Normaliza o que vai para o config.json (só campos conhecidos, números)
function normalizeSnHealth(values) {
  const out = {};
  for (const { key, hasDays } of SN_HEALTH_CRITERIA) {
    const c = values && values[key];
    if (!c) continue;
    out[key] = { enabled: c.enabled !== false, warn: Number(c.warn), crit: Number(c.crit) };
    if (hasDays && c.days !== undefined) out[key].days = Number(c.days);
  }
  return out;
}

// Algum grupo (ou o padrão) usa o critério? Evita consultas caras (SLA) quando ninguém usa.
function anyGroupUses(cfg, groupNames, key) {
  const names = groupNames && groupNames.length ? groupNames : [null];
  return names.some(n => resolveSnHealth(cfg, n)[key].enabled !== false)
      || Object.keys(((cfg && cfg.snHealth) || {}).groups || {}).some(n => resolveSnHealth(cfg, n)[key].enabled !== false);
}

module.exports = {
  SN_HEALTH_CRITERIA, DEFAULT_SN_HEALTH,
  resolveSnHealth, calcSnHealth, validateSnHealth, normalizeSnHealth, anyGroupUses,
};
