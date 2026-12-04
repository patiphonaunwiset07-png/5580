window.APP_CONFIG = {
  SUPABASE_URL: 'https://xylqvxweqzecylzmvvlt.supabase.co',
  SUPABASE_KEY: 'sb_publishable_8Ll5YjY3-9Ctw7N47J9evQ_WLqTOWg3'
};

window.supabaseClient = window.supabase.createClient(
  window.APP_CONFIG.SUPABASE_URL,
  window.APP_CONFIG.SUPABASE_KEY
);

// Theme Manager (Dark / Light Mode)
window.initTheme = function () {
  const saved = localStorage.getItem('who_is_it_theme');
  if (saved === 'dark') {
    document.documentElement.classList.add('dark');
  }
};

window.toggleTheme = function () {
  const isDark = document.documentElement.classList.toggle('dark');
  localStorage.setItem('who_is_it_theme', isDark ? 'dark' : 'light');
  window.dispatchEvent(new Event('themechange'));
};

window.initTheme();

// Toast Alert
window.showToast = function (msg, isError = false) {
  let t = document.getElementById('toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'toast';
    t.className = 'toast-box hidden';
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.style.background = isError ? '#DC2626' : '#0F172A';
  t.classList.remove('hidden');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => t.classList.add('hidden'), 3400);
};

// Register Service Worker for PWA
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
