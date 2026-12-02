const { getBrandingCfg, saveBrandingConfig } = require('../config');
const {
  BRAND_PRESETS, CUSTOM_BRAND, isHexColor, normalizeHex,
  validateLogoDataUrl, listPresets, resolveBranding,
} = require('../utils/brandPresets');
const { httpError } = require('./utils');

function getBranding() {
  return resolveBranding(getBrandingCfg());
}

function getBrandPresets() {
  return { presets: listPresets(), active: getBranding() };
}

// body: { preset, primary?, secondary?, clientName?, logoDataUrl?, removeLogo? }
// logoDataUrl ausente no Personalizado = manter o logo já salvo.
function saveBranding(body = {}) {
  const preset = body.preset;
  if (preset !== CUSTOM_BRAND && !BRAND_PRESETS[preset]) httpError(400, 'Marca inválida.');

  if (preset !== CUSTOM_BRAND) {
    // Preset: guarda só o id, mas preserva o Personalizado para não perder o que foi montado
    const prev = getBrandingCfg() || {};
    saveBrandingConfig({ ...prev, preset });
    return { ok: true, branding: getBranding() };
  }

  if (!isHexColor(body.primary)) httpError(400, 'Cor primária inválida (use #RRGGBB).');
  if (body.secondary && !isHexColor(body.secondary)) httpError(400, 'Cor secundária inválida (use #RRGGBB).');

  const prev = getBrandingCfg() || {};
  let logoDataUrl = prev.logoDataUrl || null;
  if (body.removeLogo) logoDataUrl = null;
  if (body.logoDataUrl) {
    const err = validateLogoDataUrl(body.logoDataUrl);
    if (err) httpError(400, err);
    logoDataUrl = body.logoDataUrl;
  }

  saveBrandingConfig({
    preset:      CUSTOM_BRAND,
    clientName:  String(body.clientName || '').trim().slice(0, 60),
    primary:     normalizeHex(body.primary),
    secondary:   normalizeHex(body.secondary) || null,
    logoDataUrl,
  });
  return { ok: true, branding: getBranding() };
}

module.exports = { getBranding, getBrandPresets, saveBranding };
