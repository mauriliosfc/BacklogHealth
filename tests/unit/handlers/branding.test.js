jest.mock('../../../config');

const { getBranding, getBrandPresets, saveBranding } = require('../../../handlers/branding');
const { getBrandingCfg, saveBrandingConfig } = require('../../../config');

const png = 'data:image/png;base64,AAAA';

beforeEach(() => {
  getBrandingCfg.mockReturnValue(null);
});

describe('getBranding', () => {
  test('sem config → Accenture', () => {
    expect(getBranding()).toMatchObject({ preset: 'accenture', primary: '#A100FF' });
  });

  test('usa o preset salvo', () => {
    getBrandingCfg.mockReturnValue({ preset: 'cnh' });
    expect(getBranding().preset).toBe('cnh');
  });
});

describe('getBrandPresets', () => {
  test('devolve o catálogo e a marca ativa', () => {
    getBrandingCfg.mockReturnValue({ preset: 'vale' });
    const r = getBrandPresets();
    expect(r.presets.map(p => p.id)).toEqual(['accenture', 'cnh', 'vale']);
    expect(r.active.preset).toBe('vale');
  });
});

describe('saveBranding', () => {
  test('marca inválida → 400', () => {
    expect(() => saveBranding({ preset: 'zzz' })).toThrow(expect.objectContaining({ status: 400 }));
    expect(() => saveBranding()).toThrow(expect.objectContaining({ status: 400 }));
    expect(saveBrandingConfig).not.toHaveBeenCalled();
  });

  test('preset: grava o id e preserva o Personalizado já montado', () => {
    getBrandingCfg.mockReturnValue({ preset: 'custom', primary: '#123456', logoDataUrl: png });
    const r = saveBranding({ preset: 'vale', primary: '#ffffff' });
    expect(saveBrandingConfig).toHaveBeenCalledWith({ preset: 'vale', primary: '#123456', logoDataUrl: png });
    expect(r.ok).toBe(true);
  });

  test('Personalizado: cor primária obrigatória e válida', () => {
    expect(() => saveBranding({ preset: 'custom' })).toThrow(expect.objectContaining({ status: 400 }));
    expect(() => saveBranding({ preset: 'custom', primary: '#fff' })).toThrow(/primária/);
    expect(() => saveBranding({ preset: 'custom', primary: '#123456', secondary: 'blue' })).toThrow(/secundária/);
  });

  test('Personalizado: logo inválido → 400', () => {
    expect(() => saveBranding({ preset: 'custom', primary: '#123456', logoDataUrl: 'data:text/html;base64,AA' }))
      .toThrow(expect.objectContaining({ status: 400 }));
  });

  test('Personalizado: grava normalizado e com o logo novo', () => {
    saveBranding({ preset: 'custom', primary: '#abcdef', secondary: '#123456', clientName: '  Cliente  ', logoDataUrl: png });
    expect(saveBrandingConfig).toHaveBeenCalledWith({
      preset: 'custom', clientName: 'Cliente', primary: '#ABCDEF', secondary: '#123456', logoDataUrl: png,
    });
  });

  test('Personalizado sem logo no corpo mantém o salvo; removeLogo apaga', () => {
    getBrandingCfg.mockReturnValue({ preset: 'custom', primary: '#111111', logoDataUrl: png });
    saveBranding({ preset: 'custom', primary: '#222222' });
    expect(saveBrandingConfig.mock.calls[0][0].logoDataUrl).toBe(png);

    saveBranding({ preset: 'custom', primary: '#222222', removeLogo: true });
    expect(saveBrandingConfig.mock.calls[1][0].logoDataUrl).toBeNull();
  });

  test('nome do cliente limitado a 60 caracteres', () => {
    saveBranding({ preset: 'custom', primary: '#222222', clientName: 'x'.repeat(100) });
    expect(saveBrandingConfig.mock.calls[0][0].clientName).toHaveLength(60);
  });
});
