jest.mock('../../../config');

const { getSnHealthConfig, saveSnHealthConfig } = require('../../../handlers/snHealthConfig');
const { getCfg, saveConfig } = require('../../../config');
const { DEFAULT_SN_HEALTH } = require('../../../utils/snHealth');

let cfg;
beforeEach(() => {
  cfg = { org: 'o', pat: 'p', ai: { model: 'm' } };
  getCfg.mockImplementation(() => cfg);
  saveConfig.mockImplementation(next => { cfg = next; });
});

describe('getSnHealthConfig', () => {
  test('sem config: padrão do app, sem grupo', () => {
    const r = getSnHealthConfig();
    expect(r.defaults).toEqual(DEFAULT_SN_HEALTH);
    expect(r.effective).toEqual(DEFAULT_SN_HEALTH);
    expect(r.group).toBeNull();
    expect(r.criteria.map(c => c.key)).toContain('slaBreached');
  });

  test('com grupo: efetivo do grupo e indica se há ajuste', () => {
    cfg.snHealth = { defaults: { p2: { warn: 2, crit: 4 } }, groups: { G: { p2: { warn: 1, crit: 2 } } } };
    const g = getSnHealthConfig({ group: 'G' });
    expect(g.hasOverride).toBe(true);
    expect(g.effective.p2).toMatchObject({ warn: 1, crit: 2 });
    expect(g.defaults.p2).toMatchObject({ warn: 2, crit: 4 });
    expect(getSnHealthConfig({ group: 'H' }).hasOverride).toBe(false);
  });
});

describe('saveSnHealthConfig', () => {
  test('grava o padrão e preserva o resto do config', () => {
    saveSnHealthConfig({ values: { p2: { warn: '2', crit: '5' } } });
    expect(cfg.snHealth.defaults).toEqual({ p2: { enabled: true, warn: 2, crit: 5 } });
    expect(cfg.ai).toEqual({ model: 'm' });
    expect(cfg.org).toBe('o');
  });

  test('grava o ajuste de um grupo sem mexer no padrão', () => {
    cfg.snHealth = { defaults: { p1: { warn: 1, crit: 1 } } };
    const r = saveSnHealthConfig({ group: 'G', values: { p2: { warn: 1, crit: 2 } } });
    expect(cfg.snHealth.groups.G.p2).toEqual({ enabled: true, warn: 1, crit: 2 });
    expect(cfg.snHealth.defaults).toEqual({ p1: { warn: 1, crit: 1 } });
    expect(r.ok).toBe(true);
    expect(r.hasOverride).toBe(true);
  });

  test('reset do grupo apaga só o ajuste dele', () => {
    cfg.snHealth = { defaults: {}, groups: { G: { p2: { warn: 1, crit: 2 } }, H: { p1: { warn: 1, crit: 1 } } } };
    saveSnHealthConfig({ group: 'G', reset: true });
    expect(cfg.snHealth.groups).toEqual({ H: { p1: { warn: 1, crit: 1 } } });
  });

  test('reset sem grupo volta o padrão ao do app', () => {
    cfg.snHealth = { defaults: { p2: { warn: 1, crit: 2 } }, groups: { G: {} } };
    saveSnHealthConfig({ reset: true });
    expect(cfg.snHealth.defaults).toEqual({});
    expect(cfg.snHealth.groups).toEqual({ G: {} });
  });

  test('valores inválidos → 400 e nada gravado', () => {
    expect(() => saveSnHealthConfig({ values: { p2: { warn: 5, crit: 1 } } })).toThrow(expect.objectContaining({ status: 400 }));
    expect(() => saveSnHealthConfig({})).toThrow(expect.objectContaining({ status: 400 }));
    expect(saveConfig).not.toHaveBeenCalled();
  });
});
