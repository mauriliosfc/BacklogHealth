export function setTheme(t) {
  document.documentElement.setAttribute('data-theme', t);
  localStorage.setItem('theme', t);
  const btn = document.getElementById('btnTheme');
  // \u00CDcone sol/lua trocado pelo CSS ([data-theme]); aqui s\u00F3 o t\u00EDtulo
  if (btn) btn.title = t === 'dark' ? 'Tema claro' : 'Tema escuro';
  window.electronAPI?.themeChanged(t);
}

export function toggleTheme() {
  setTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
}
