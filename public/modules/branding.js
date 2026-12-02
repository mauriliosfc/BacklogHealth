// Marca (identidade visual) no front.
//
// A marca ativa vem de GET /api/branding e é aplicada como tokens CSS no <html>
// (--brand, --brand-2, --brand-on); as variantes saem do CSS via color-mix.
// Uma cópia fica em localStorage.branding para o script inline do <head> pintar
// a página sem piscar. O HTML do dashboard é cacheado no servidor, por isso a
// marca é sempre aplicada aqui, no cliente.
//
// A assinatura "Powered by Accenture" é fixa: não muda com a marca do cliente.

const LS_KEY = 'branding';

// Símbolo ">" e wordmark da Accenture (Wikimedia Commons, Accenture_logo.svg)
const ACN_CHEVRON = 'm 116.99973,0 v 5.97866 l 11.556,4.516 -11.556,4.296 v 6.15467 l 19.792,-8.016 V 7.97066 Z';
const ACN_WORD    = 'm 185.77066,38.16906 h 8.67999 C 194.316,34.75973 192.76666,33.2984 190.2,33.2984 c -2.03735,0 -3.89601,1.10666 -4.42934,4.87066 m 4.60667,14.744 c -6.68667,0 -11.24667,-3.98533 -11.24667,-11.68933 V 40.7824 c 0,-7.74934 4.82534,-12 11.02267,-12 5.75733,0 10.584,3.23066 10.584,10.892 v 2.79066 h -15.05334 c 0.26666,4.16134 2.03467,5.756 4.82534,5.756 2.47867,0 3.80667,-1.328 4.252,-3.01066 h 5.976 c -0.70667,4.38266 -4.29467,7.70266 -10.36,7.70266 M 163.67466,29.2704 h 6.46399 v 4.24933 c 1.37201,-3.1 3.54268,-4.56 6.952,-4.56 v 6.37467 c -4.38399,0 -6.952,1.328 -6.952,5.18133 v 11.912 h -6.46399 z M 158.98,52.42773 h -6.46667 v -3.41067 c -1.10667,2.21467 -3.276,3.896 -6.732,3.896 -4.16,0 -7.21734,-2.524 -7.21734,-7.968 V 29.2704 h 6.51067 v 14.7 c 0,2.656 1.06133,3.896 3.36534,3.896 2.25732,0 4.07333,-1.41734 4.07333,-4.29467 V 29.2704 H 158.98 Z M 130.19466,22.27306 v 6.99734 h 4.428 v 4.82266 h -4.428 v 10.98267 c 0,1.72933 0.796,2.52533 2.30134,2.52533 0.93065,0 1.63866,-0.13333 2.25866,-0.39733 v 5.04533 c -0.752,0.22267 -2.03733,0.48667 -3.632,0.48667 -5.04534,0 -7.43867,-2.30133 -7.43867,-6.996 V 34.09306 h -2.70133 V 29.2704 h 2.70133 v -4.34134 z m -32.548,6.99734 h 6.464 v 3.45333 c 1.15334,-2.17067 3.45467,-3.94133 6.99734,-3.94133 4.20666,0 6.996,2.524 6.996,8.14666 v 15.49867 h -6.46667 V 37.9024 c 0,-2.7 -1.10533,-3.896 -3.452,-3.896 -2.25868,0 -4.07467,1.37333 -4.07467,4.296 v 14.12533 h -6.464 z m -18.95467,8.89866 h 8.67867 c -0.132,-3.40933 -1.68267,-4.87066 -4.25067,-4.87066 -2.036,0 -3.896,1.10666 -4.428,4.87066 m 4.60667,14.744 c -6.688,0 -11.248,-3.98533 -11.248,-11.68933 V 40.7824 c 0,-7.74934 4.82667,-12 11.02533,-12 5.756,0 10.584,3.23066 10.584,10.892 v 2.79066 h -15.056 c 0.26534,4.16134 2.03734,5.756 4.82534,5.756 2.48,0 3.80933,-1.328 4.252,-3.01066 h 5.97866 c -0.71066,4.38266 -4.296,7.70266 -10.36133,7.70266 m -24.26933,0 c -6.42,0 -11.06934,-3.98533 -11.06934,-11.82266 v -0.308 c 0,-7.83734 4.95867,-12 11.11334,-12 5.26933,0 9.60933,2.65733 10.14133,8.72133 h -6.2 c -0.39867,-2.256 -1.54933,-3.71733 -3.808,-3.71733 -2.74667,0 -4.64933,2.168 -4.64933,6.72933 v 0.708 c 0,4.69467 1.68266,6.82 4.69466,6.82 2.21334,0 3.85067,-1.63867 4.20534,-4.16267 h 5.88933 c -0.44267,5.268 -4.02933,9.032 -10.31733,9.032 m -24.09067,0 c -6.42,0 -11.06933,-3.98533 -11.06933,-11.82266 v -0.308 c 0,-7.83734 4.95866,-12 11.11333,-12 5.26933,0 9.60933,2.65733 10.14133,8.72133 h -6.2 c -0.39866,-2.256 -1.54933,-3.71733 -3.808,-3.71733 -2.74666,0 -4.64933,2.168 -4.64933,6.72933 v 0.708 c 0,4.69467 1.68267,6.82 4.69467,6.82 2.21333,0 3.85066,-1.63867 4.20533,-4.16267 h 5.88933 c -0.44266,5.268 -4.02933,9.032 -10.31733,9.032 m -21.124,-8.19066 v -2.21334 h -2.56933 c -3.18667,0 -4.824,0.88534 -4.824,2.96534 v 0.22133 c 0,1.59467 0.97466,2.70133 3.14266,2.70133 2.21467,0 4.25067,-1.23866 4.25067,-3.67466 M 7.61599,52.91306 C 3.45466,52.91306 0,50.78906 0,46.09306 V 45.8304 c 0,-5.71467 4.95866,-7.57334 10.93733,-7.57334 h 2.87733 v -1.10533 c 0,-2.304 -1.01866,-3.72133 -3.40933,-3.72133 -2.16934,0 -3.32,1.24 -3.49867,3.012 H 0.70799 c 0.44267,-5.136 4.516,-7.66 10.00801,-7.66 5.57866,0 9.56399,2.39066 9.56399,8.14666 V 52.42773 H 13.948 v -2.65867 c -1.10801,1.684 -3.232,3.144 -6.33201,3.144';

export function accentureMarkSVG({ height = 14, chevronOnly = false } = {}) {
  if (chevronOnly) {
    return `<svg class="acn-mark acn-mark--chevron" viewBox="116 -1 22 23" height="${height}" aria-label="Accenture" role="img"><path fill="var(--acn-purple, #A100FF)" d="${ACN_CHEVRON}"/></svg>`;
  }
  return `<svg class="acn-mark" viewBox="-1.6 -1.6 203.9 56.1" height="${height}" aria-label="Accenture" role="img"><path fill="var(--acn-purple, #A100FF)" d="${ACN_CHEVRON}"/><path fill="currentColor" d="${ACN_WORD}"/></svg>`;
}

export function poweredByHTML() {
  return `<span class="powered-by-full"><span class="powered-by-label" data-i18n="powered_by">Powered by</span>${accentureMarkSVG({ height: 13 })}</span>`
       + `<span class="powered-by-compact" title="Powered by Accenture">${accentureMarkSVG({ height: 16, chevronOnly: true })}</span>`;
}

export function mountPoweredBy(root = document) {
  root.querySelectorAll('[data-powered-by]').forEach(el => {
    if (!el.dataset.mounted) { el.innerHTML = poweredByHTML(); el.dataset.mounted = '1'; }
  });
}

let _current = null;

function _readCache() {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch { return null; }
}

function _writeCache(b) {
  try { localStorage.setItem(LS_KEY, JSON.stringify(b)); } catch { /* quota/privado */ }
}

export function getBranding() { return _current; }

function _isDark() {
  return (document.documentElement.getAttribute('data-theme') || 'dark') === 'dark';
}

// Troca a imagem de todos os <img data-brand-logo> conforme o tema.
export function refreshBrandLogos(b = _current) {
  if (!b) return;
  const dark = _isDark();
  const src  = dark && b.logoDark ? b.logoDark : b.logo;
  // Sem versão para fundo escuro: logo sobre uma "placa" clara
  const plate = dark && !b.logoDark;
  document.querySelectorAll('img[data-brand-logo]').forEach(img => {
    if (img.getAttribute('src') !== src) img.setAttribute('src', src);
    img.alt = b.name || '';
    img.closest('.brand-logo-box')?.classList.toggle('brand-logo-box--plate', plate);
  });
  document.querySelectorAll('[data-brand-name]').forEach(el => { el.textContent = b.name || ''; });
}

export function applyBranding(b, { persist = true } = {}) {
  if (!b || !b.primary) return;
  _current = b;
  const s = document.documentElement.style;
  s.setProperty('--brand',    b.primary);
  s.setProperty('--brand-2',  b.secondary || b.primary);
  s.setProperty('--brand-on', b.on || '#FFFFFF');
  document.documentElement.dataset.brand = b.preset || 'accenture';
  refreshBrandLogos(b);
  _setFavicon(b);
  if (persist) {
    // Logo grande em data URL não vai para o localStorage (só as cores importam para não piscar)
    const { logo, logoDark, ...rest } = b;
    _writeCache({ ...rest, logo: logo?.startsWith('data:') ? null : logo, logoDark });
  }
}

// Ícone do Backlog Health na cor da marca (mesmo desenho de public/icons/icon.svg)
export function appIconSVG(primary = '#A100FF', on = '#FFFFFF') {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="118" fill="${primary}"/>`
       + `<line x1="44" y1="329" x2="468" y2="329" stroke="${on}" stroke-width="4" stroke-opacity="0.25"/>`
       + `<path d="M 44,329 L 132,329 L 168,395 L 256,132 L 329,329 L 468,329" fill="none" stroke="${on}" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"/>`
       + `<circle cx="256" cy="132" r="20" fill="${on}" fill-opacity="0.8"/></svg>`;
}

function _setFavicon(b) {
  const link = document.querySelector('link[rel="icon"]');
  if (!link) return;
  const hex = /^#[0-9a-f]{6}$/i;
  const primary = hex.test(b.primary || '') ? b.primary : '#A100FF';
  const on      = hex.test(b.on || '') ? b.on : '#FFFFFF';
  link.href = 'data:image/svg+xml,' + encodeURIComponent(appIconSVG(primary, on));
}

// Carrega a marca: cache local primeiro (instantâneo), depois o servidor.
export async function initBranding() {
  mountPoweredBy();
  const cached = _readCache();
  if (cached?.primary) applyBranding({ ...cached, logo: cached.logo || '/brand/accenture.svg' }, { persist: false });
  try {
    const r = await fetch('/api/branding');
    if (r.ok) {
      applyBranding(await r.json());
      // Electron: a janela de carregamento da próxima abertura usa esta cor
      window.electronAPI?.brandingChanged?.({ primary: _current.primary });
    }
  } catch { /* offline: fica com o cache */ }
  // Tema trocado (botão ou outra aba) → logo da variante certa
  new MutationObserver(() => refreshBrandLogos())
    .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return _current;
}

// Partes da marca para um HTML exportado (autocontido, sem servidor):
// tokens no <html>, logo como data URL e a assinatura Powered by.
export async function brandingForExport(theme = (_isDark() ? 'dark' : 'light')) {
  const b = _current || { preset: 'accenture', name: 'Accenture', primary: '#A100FF', secondary: '#7500C0', on: '#FFFFFF', logo: '/brand/accenture.svg', logoDark: '/brand/accenture-dark.svg' };
  const src = theme === 'dark' && b.logoDark ? b.logoDark : b.logo;
  let logo = src;
  if (src && !src.startsWith('data:')) {
    try {
      const blob = await fetch(src).then(r => r.blob());
      logo = await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(null); fr.readAsDataURL(blob); });
    } catch { logo = null; }
  }
  const css = await fetch('/brand.css').then(r => r.text()).catch(() => '');
  return {
    css,
    rootStyle: `--brand:${b.primary};--brand-2:${b.secondary || b.primary};--brand-on:${b.on || '#FFFFFF'}`,
    logoHTML: logo ? `<div class="brand-logo-box topbar-brand${theme === 'dark' && !b.logoDark ? ' brand-logo-box--plate' : ''}"><img src="${logo}" alt="${(b.name || '').replace(/"/g, '&quot;')}"></div>` : '',
    poweredBy: `<div class="powered-by">${poweredByHTML()}</div>`,
  };
}
