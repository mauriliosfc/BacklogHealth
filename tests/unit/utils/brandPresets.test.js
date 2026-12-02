const {
  BRAND_PRESETS, DEFAULT_BRAND, MAX_LOGO_BYTES,
  isHexColor, normalizeHex, contrastText, validateLogoDataUrl, listPresets, resolveBranding,
} = require('../../../utils/brandPresets');

const png = (n = 10) => 'data:image/png;base64,' + 'A'.repeat(n);

describe('catálogo', () => {
  test('Accenture é o padrão e tem as cores oficiais', () => {
    expect(DEFAULT_BRAND).toBe('accenture');
    expect(BRAND_PRESETS.accenture.primary).toBe('#A100FF');
  });

  test('CNH e Vale estão no catálogo com logo e cor primária válida', () => {
    for (const id of ['cnh', 'vale']) {
      const p = BRAND_PRESETS[id];
      expect(p.id).toBe(id);
      expect(isHexColor(p.primary)).toBe(true);
      expect(p.logo).toMatch(/^\/brand\//);
    }
  });

  test('listPresets inclui a cor de texto sobre a marca', () => {
    const list = listPresets();
    expect(list.map(p => p.id)).toEqual(['accenture', 'cnh', 'vale']);
    expect(list.every(p => /^#[0-9A-F]{6}$/.test(p.on))).toBe(true);
  });
});

describe('isHexColor / normalizeHex', () => {
  test('aceita só #RRGGBB', () => {
    expect(isHexColor('#a100ff')).toBe(true);
    expect(isHexColor(' #A100FF ')).toBe(true);
    expect(isHexColor('#fff')).toBe(false);
    expect(isHexColor('red')).toBe(false);
    expect(isHexColor('#A100FF; background:url(x)')).toBe(false);
    expect(isHexColor(null)).toBe(false);
  });

  test('normalizeHex devolve maiúsculo ou null', () => {
    expect(normalizeHex(' #a100ff')).toBe('#A100FF');
    expect(normalizeHex('xyz')).toBeNull();
  });
});

describe('contrastText', () => {
  test('fundo escuro → texto branco; fundo claro → texto escuro', () => {
    expect(contrastText('#A100FF')).toBe('#FFFFFF');
    expect(contrastText('#007E7A')).toBe('#FFFFFF');
    expect(contrastText('#ECB11F')).toBe('#0B0B0F');
    expect(contrastText('#FFFFFF')).toBe('#0B0B0F');
  });

  test('cor inválida → branco', () => {
    expect(contrastText('nope')).toBe('#FFFFFF');
  });
});

describe('validateLogoDataUrl', () => {
  test('aceita png, jpeg, svg e webp em base64', () => {
    expect(validateLogoDataUrl(png())).toBeNull();
    expect(validateLogoDataUrl('data:image/jpeg;base64,AAAA')).toBeNull();
    expect(validateLogoDataUrl('data:image/svg+xml;base64,AAAA')).toBeNull();
    expect(validateLogoDataUrl('data:image/webp;base64,AAAA')).toBeNull();
  });

  test('rejeita outros formatos e URLs', () => {
    expect(validateLogoDataUrl('data:text/html;base64,AAAA')).toMatch(/inválido/);
    expect(validateLogoDataUrl('https://x/logo.png')).toMatch(/inválido/);
    expect(validateLogoDataUrl(undefined)).toMatch(/inválido/);
  });

  test('rejeita acima do limite', () => {
    const big = png(Math.ceil(MAX_LOGO_BYTES * 4 / 3) + 8);
    expect(validateLogoDataUrl(big)).toMatch(/grande/);
  });
});

describe('resolveBranding', () => {
  test('sem config → Accenture', () => {
    const b = resolveBranding(null);
    expect(b).toMatchObject({ preset: 'accenture', name: 'Accenture', primary: '#A100FF', custom: false });
    expect(b.logoDark).toBe('/brand/accenture-dark.svg');
  });

  test('preset desconhecido → Accenture', () => {
    expect(resolveBranding({ preset: 'zzz' }).preset).toBe('accenture');
  });

  test('preset CNH e Vale', () => {
    expect(resolveBranding({ preset: 'cnh' })).toMatchObject({ preset: 'cnh', primary: '#B4282E', logo: '/brand/cnh.png' });
    expect(resolveBranding({ preset: 'vale' })).toMatchObject({ preset: 'vale', primary: '#007E7A', logoDark: null });
  });

  test('preset ignora campos do Personalizado salvos', () => {
    const b = resolveBranding({ preset: 'vale', primary: '#123456', clientName: 'X' });
    expect(b.primary).toBe('#007E7A');
    expect(b.name).toBe('Vale');
  });

  test('Personalizado: cores, nome e logo próprios', () => {
    const b = resolveBranding({ preset: 'custom', clientName: ' Cliente X ', primary: '#123456', secondary: '#abcdef', logoDataUrl: png() });
    expect(b).toMatchObject({ preset: 'custom', name: 'Cliente X', primary: '#123456', secondary: '#ABCDEF', logo: png(), logoDark: null, custom: true });
    expect(b.on).toBe('#FFFFFF');
  });

  test('Personalizado sem logo usa o da Accenture; sem secundária repete a primária', () => {
    const b = resolveBranding({ preset: 'custom', primary: '#123456' });
    expect(b.logo).toBe('/brand/accenture.svg');
    expect(b.logoDark).toBe('/brand/accenture-dark.svg');
    expect(b.secondary).toBe('#123456');
    expect(b.name).toBe('Accenture');
  });

  test('Personalizado com cor inválida cai na cor da Accenture e ignora logo inválido', () => {
    const b = resolveBranding({ preset: 'custom', primary: 'red', logoDataUrl: 'javascript:alert(1)' });
    expect(b.primary).toBe('#A100FF');
    expect(b.logo).toBe('/brand/accenture.svg');
  });
});
