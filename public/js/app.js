/**
 * FI-CMIS Client Interactions & Utilities
 * Handles Lucide icon hydration, theme persistence, toast notifications,
 * clipboard helpers, and keyboard shortcuts.
 */
(function () {
  // Restore dark mode preference immediately
  const savedTheme = localStorage.getItem('fi_theme');
  if (savedTheme === 'dark') {
    document.documentElement.classList.add('dark');
  }

  window.fiToggleTheme = function () {
    const isDark = document.documentElement.classList.toggle('dark');
    localStorage.setItem('fi_theme', isDark ? 'dark' : 'light');
    window.dispatchEvent(new CustomEvent('fi-theme-changed', { detail: { dark: isDark } }));
    if (window.lucide) window.lucide.createIcons();
  };

  window.fiCopyText = function (text, label = 'Copied to clipboard') {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => {
        window.fiToast(label, 'success');
      }).catch(() => {
        window.fiToast('Could not copy automatically', 'warning');
      });
    } else {
      window.fiToast(label, 'info');
    }
  };

  window.fiToast = function (message, type = 'success') {
    const container = document.getElementById('fi-toast-container');
    if (!container) return;

    const colors = {
      success: 'bg-emerald-600 text-white border-emerald-500',
      info: 'bg-blue-600 text-white border-blue-500',
      warning: 'bg-amber-500 text-slate-950 border-amber-400',
      danger: 'bg-rose-600 text-white border-rose-500',
    };

    const icons = {
      success: 'check-circle-2',
      info: 'info',
      warning: 'alert-triangle',
      danger: 'shield-alert',
    };

    const toast = document.createElement('div');
    toast.className = `flex items-center gap-2.5 px-4 py-3 rounded-xl shadow-lg border text-sm font-medium transition-all duration-300 translate-y-2 opacity-0 ${colors[type] || colors.info}`;
    toast.innerHTML = `<i data-lucide="${icons[type] || 'info'}" class="w-4 h-4 shrink-0"></i><span>${message}</span>`;

    container.appendChild(toast);
    if (window.lucide) window.lucide.createIcons({ nodes: [toast] });

    requestAnimationFrame(() => {
      toast.classList.remove('translate-y-2', 'opacity-0');
    });

    setTimeout(() => {
      toast.classList.add('translate-y-2', 'opacity-0');
      setTimeout(() => toast.remove(), 300);
    }, 3600);
  };

  // Global "/" shortcut to focus search inputs
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) {
      const searchInput = document.querySelector('[data-fi-search]');
      if (searchInput) {
        e.preventDefault();
        searchInput.focus();
      }
    }
  });

  // Hydrate Lucide icons & check URL flash message on load
  document.addEventListener('DOMContentLoaded', () => {
    if (window.lucide) {
      window.lucide.createIcons();
    }
    const params = new URLSearchParams(window.location.search);
    const toastMsg = params.get('toast');
    const toastType = params.get('toastType') || 'success';
    if (toastMsg) {
      window.fiToast(toastMsg, toastType);
      params.delete('toast');
      params.delete('toastType');
      const cleanUrl = window.location.pathname + (params.toString() ? '?' + params.toString() : '');
      window.history.replaceState({}, '', cleanUrl);
    }
  });
})();
