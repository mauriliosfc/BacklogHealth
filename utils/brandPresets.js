// Catálogo de marcas (identidade visual) e resolução da marca ativa.
//
// Para incluir um cliente novo: acrescentar uma entrada em BRAND_PRESETS e o
// arquivo de logo em public/brand/. Só a cor primária é obrigatória — as
// variantes (suave, borda, texto legível no tema) são derivadas no CSS.
//
// A assinatura "Powered by Accenture" NÃO depende da marca escolhida.

const DEFAULT_BRAND = 'accenture';
const CUSTOM_BRAND  = 'custom';
const MAX_LOGO_BYTES = 300 * 1024;

const BRAND_PRESETS = {
  accenture: {
    id: 'accenture', name: 'Accenture',
    primary: '#A100FF', secondary: '#7500C0',
    logo: '/brand/accenture.svg', logoDark: '/brand/accenture-dark.svg',
  },
  cnh: {
    id: 'cnh', name: 'CNH',
    primary: '#B4282E', secondary: '#1E1E1D',
    logo: '/brand/cnh.png', logoDark: '/brand/cnh-white.png',
  },
  vale: {
    id: 'vale', name: 'Vale',
    primary: '#007E7A', secondary: '#ECB11F',
    logo: '/brand/vale.png', logoDark: null,
  },
};

const HEX_RE = /^#[0-9a-f]{6}$/i;

function isHexColor(v) {
  return typeof v === 'string' && HEX_RE.test(v.trim());
}

function normalizeHex(v) {
  return isHexColor(v) ? v.trim().toUpperCase() : null;
}

// Cor do texto sobre o fundo da marca (branco ou quase-preto), pela luminância relativa (WCAG).
function contrastText(hex) {
  const h = normalizeHex(hex);
  if (!h) return '#FFFFFF';
  const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const [r, g, b] = [1, 3, 5].map(i => lin(parseInt(h.slice(i, i + 2), 16)));
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // contraste contra branco vs. contra #0B0B0F
  return (1.05 / (L + 0.05)) >= ((L + 0.05) / 0.0537) ? '#FFFFFF' : '#0B0B0F';
}

const LOGO_RE = /^data:image\/(png|jpeg|svg\+xml|webp);base64,[A-Za-z0-9+/=]+$/;

// Retorna null se ok, ou a mensagem de erro.
function validateLogoDataUrl(v) {
  if (typeof v !== 'string' || !LOGO_RE.test(v)) return 'Logo inválido: use PNG, JPG, SVG ou WEBP.';
  const b64 = v.slice(v.indexOf(',') + 1);
  const bytes = Math.floor(b64.length * 3 / 4);
  if (bytes > MAX_LOGO_BYTES) return `Logo muito grande (máx. ${MAX_LOGO_BYTES / 1024} KB).`;
  return null;
}

function listPresets() {
  return Object.values(BRAND_PRESETS).map(p => ({ ...p, on: contrastText(p.primary) }));
}

// cfgBranding: { preset, primary?, secondary?, logoDataUrl?, clientName? } (como salvo no config.json)
// Retorna a marca pronta para aplicar no front.
function resolveBranding(cfgBranding) {
  const b = cfgBranding || {};
  const isCustom = b.preset === CUSTOM_BRAND;
  // Personalizado sem logo próprio usa o da Accenture
  const base = (!isCustom && BRAND_PRESETS[b.preset]) || BRAND_PRESETS[DEFAULT_BRAND];
  if (!isCustom) {
    return { preset: base.id, name: base.name, primary: base.primary, secondary: base.secondary,
             on: contrastText(base.primary), logo: base.logo, logoDark: base.logoDark || null, custom: false };
  }
  const primary   = normalizeHex(b.primary)   || base.primary;
  const secondary = normalizeHex(b.secondary) || primary;
  const logo      = b.logoDataUrl && !validateLogoDataUrl(b.logoDataUrl) ? b.logoDataUrl : base.logo;
  return {
    preset: CUSTOM_BRAND,
    name: (b.clientName || '').trim() || base.name,
    primary, secondary, on: contrastText(primary),
    logo, logoDark: logo === base.logo ? (base.logoDark || null) : null,
    custom: true,
  };
}

module.exports = {
  BRAND_PRESETS, DEFAULT_BRAND, CUSTOM_BRAND, MAX_LOGO_BYTES,
  isHexColor, normalizeHex, contrastText, validateLogoDataUrl, listPresets, resolveBranding,
};
