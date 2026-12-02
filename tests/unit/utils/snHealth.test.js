const {
  DEFAULT_SN_HEALTH, resolveSnHealth, calcSnHealth, validateSnHealth, normalizeSnHealth, anyGroupUses,
} = require('../../../utils/snHealth');

const th = (over = {}) => resolveSnHealth({ snHealth: { defaults: over } });
const m  = (o = {}) => ({ total: 10, p1: 0, p2: 0, aged: 0, unassigned: 0, stale: 0, slaBreached: 0, ...o });

describe('resolveSnHealth', () => {
  test('sem config usa os padrões do app', () => {
    expect(resolveSnHealth({})).toEqual(DEFAULT_SN_HEALTH);
    expect(resolveSnHealth(null, 'G')).toEqual(DEFAULT_SN_HEALTH);
  });

  test('padrão configurado sobrescreve o do app, só nos campos informados', () => {
    const r = resolveSnHealth({ snHealth: { defaults: { p2: { warn: 1 } } } });
    expect(r.p2).toEqual({ enabled: true, warn: 1, crit: 6 });
    expect(r.p1).toEqual(DEFAULT_SN_HEALTH.p1);
  });

  test('ajuste do grupo vale só para aquele grupo, por cima do padrão configurado', () => {
    const cfg = { snHealth: { defaults: { p2: { warn: 2 } }, groups: { A: { p2: { crit: 9 }, aged: { days: 60 } } } } };
    expect(resolveSnHealth(cfg, 'A').p2).toEqual({ enabled: true, warn: 2, crit: 9 });
    expect(resolveSnHealth(cfg, 'A').aged.days).toBe(60);
    expect(resolveSnHealth(cfg, 'B').p2).toEqual({ enabled: true, warn: 2, crit: 6 });
  });
});

describe('calcSnHealth', () => {
  test('sem nada acima dos limites = saudável', () => {
    expect(calcSnHealth(m(), th())).toEqual({ level: 'green', reasons: [] });
  });

  test('1 P1 = crítico (padrão)', () => {
    const r = calcSnHealth(m({ p1: 1 }), th());
    expect(r.level).toBe('red');
    expect(r.reasons[0]).toMatchObject({ key: 'p1', value: 1, limit: 1, level: 'red' });
  });

  test('P2: atenção a partir de 3, crítico a partir de 6', () => {
    expect(calcSnHealth(m({ p2: 2 }), th()).level).toBe('green');
    expect(calcSnHealth(m({ p2: 3 }), th()).level).toBe('yellow');
    expect(calcSnHealth(m({ p2: 6 }), th()).level).toBe('red');
  });

  test('percentuais: envelhecidos, sem responsável e sem atualização', () => {
    expect(calcSnHealth(m({ aged: 2 }), th()).reasons[0]).toMatchObject({ key: 'aged', value: 20, unit: 'pct', level: 'yellow' });
    expect(calcSnHealth(m({ unassigned: 3 }), th()).level).toBe('red');   // 30% >= 25%
    expect(calcSnHealth(m({ stale: 4 }), th()).level).toBe('red');        // 40% >= 40%
  });

  test('percentual não conta com zero abertos', () => {
    expect(calcSnHealth({ total: 0, aged: 0, unassigned: 0 }, th()).level).toBe('green');
  });

  test('SLA vencido e volume total', () => {
    expect(calcSnHealth(m({ slaBreached: 1 }), th()).level).toBe('yellow');
    expect(calcSnHealth(m({ slaBreached: 3 }), th()).level).toBe('red');
    expect(calcSnHealth(m({ total: 20 }), th()).reasons.map(r => r.key)).toContain('volume');
    expect(calcSnHealth(m({ total: 40 }), th()).level).toBe('red');
  });

  test('critério desligado não conta', () => {
    expect(calcSnHealth(m({ p1: 2 }), th({ p1: { enabled: false } })).level).toBe('green');
  });

  test('o pior critério vence e vem primeiro nas razões', () => {
    const r = calcSnHealth(m({ p2: 3, p1: 1 }), th());
    expect(r.level).toBe('red');
    expect(r.reasons.map(x => x.level)).toEqual(['red', 'yellow']);
  });

  test('limite zero desliga aquele nível', () => {
    expect(calcSnHealth(m({ p2: 5 }), th({ p2: { warn: 0, crit: 0 } })).level).toBe('green');
  });
});

describe('validateSnHealth', () => {
  test('aceita valores válidos e parciais', () => {
    expect(validateSnHealth(DEFAULT_SN_HEALTH)).toBeNull();
    expect(validateSnHealth({ p2: { warn: 1, crit: 2 } })).toBeNull();
  });

  test('recusa atenção maior que crítico, negativos, % acima de 100 e dias inválidos', () => {
    expect(validateSnHealth({ p2: { warn: 5, crit: 2 } })).toMatch(/Atenção/);
    expect(validateSnHealth({ p1: { warn: -1, crit: 1 } })).toMatch(/inválidos/);
    expect(validateSnHealth({ aged: { warn: 10, crit: 150 } })).toMatch(/100%/);
    expect(validateSnHealth({ aged: { warn: 10, crit: 20, days: 0 } })).toMatch(/Dias/);
    expect(validateSnHealth(null)).toMatch(/inválidos/);
  });
});

describe('normalizeSnHealth', () => {
  test('só campos conhecidos, em número', () => {
    expect(normalizeSnHealth({ p2: { warn: '2', crit: '4', extra: 1 }, aged: { warn: 1, crit: 2, days: '45', enabled: false }, x: {} }))
      .toEqual({ p2: { enabled: true, warn: 2, crit: 4 }, aged: { enabled: false, warn: 1, crit: 2, days: 45 } });
  });
});

describe('anyGroupUses', () => {
  test('padrão ligado = usado', () => {
    expect(anyGroupUses({}, ['A'], 'slaBreached')).toBe(true);
  });

  test('desligado no padrão e em todos os grupos = não usado', () => {
    expect(anyGroupUses({ snHealth: { defaults: { slaBreached: { enabled: false } } } }, ['A', 'B'], 'slaBreached')).toBe(false);
  });

  test('desligado no padrão, mas ligado num grupo = usado', () => {
    const cfg = { snHealth: { defaults: { slaBreached: { enabled: false } }, groups: { B: { slaBreached: { enabled: true } } } } };
    expect(anyGroupUses(cfg, ['A', 'B'], 'slaBreached')).toBe(true);
  });
});
