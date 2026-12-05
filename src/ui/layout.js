/**
 * FI-CMIS Master Portal Layout Shell
 * Uses Tailwind CSS, Plus Jakarta Sans + Inter, Lucide Icons, Alpine.js, Chart.js.
 * Responsive sidebar drawer, role switcher pill, dark/light comfort toggle, toast container.
 */

const { escapeHtml, formatRole, getInitials } = require('./helpers');

function renderDocumentHead(title) {
  return `<!DOCTYPE html>
<html lang="en" class="h-full">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)} • FI-CMIS</title>

  <!-- Modern Typography: Plus Jakarta Sans (Display) + Inter (UI) -->
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap" rel="stylesheet">

  <!-- Tailwind CSS with Corporate Trust Design Tokens -->
  <script src="https://cdn.tailwindcss.com"></script>
  <script>
    tailwind.config = {
      darkMode: 'class',
      theme: {
        extend: {
          fontFamily: {
            sans: ['Inter', 'system-ui', 'sans-serif'],
            display: ['Plus Jakarta Sans', 'Inter', 'system-ui', 'sans-serif'],
          },
          colors: {
            brand: {
              50: '#eff6ff',
              100: '#dbeafe',
              500: '#3b82f6',
              600: '#2563eb',
              700: '#1d4ed8',
              900: '#0f172a',
              950: '#020617',
            }
          }
        }
      }
    };
  </script>

  <!-- Custom Design System -->
  <link rel="stylesheet" href="/css/design-system.css">

  <!-- Lucide Crisp Vector Iconography -->
  <script src="https://unpkg.com/lucide@latest"></script>

  <!-- Chart.js for Data Visualizations -->
  <script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.min.js"></script>

  <!-- Alpine.js for Reactive UI Micro-Interactions -->
  <script defer src="https://cdn.jsdelivr.net/npm/alpinejs@3.14.3/dist/cdn.min.js"></script>

  <!-- FI-CMIS Client Utilities -->
  <script src="/js/app.js"></script>
</head>`;
}

function renderPortalShell({ title, session, sidebarSections = [], contentHtml = '', accentColor = 'blue' }) {
  const user = session.user;
  const initials = getInitials(user.name);

  const roleSwitchers = [
    { key: 'admin', role: 'system_administrator', label: 'Admin', icon: 'shield-check' },
    { key: 'supervisor', role: 'case_supervisor', label: 'Supervisor', icon: 'clipboard-check' },
    { key: 'caseworker', role: 'case_worker', label: 'Caseworker', icon: 'heart-handshake' },
    { key: 'focalperson', role: 'safeguarding_focal_person', label: 'Safeguarding', icon: 'siren' },
  ];

  const renderSidebarNav = () => sidebarSections.map((sec, idx) => `
    <div class="${idx > 0 ? 'mt-6' : ''}">
      <div class="px-4 mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
        ${escapeHtml(sec.title)}
      </div>
      <nav class="space-y-1 px-2">
        ${sec.items.map(item => `
          <a href="${item.href}"
             class="fi-nav-item ${item.active ? 'active' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'} flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium">
            <span class="flex items-center gap-2.5 min-w-0">
              <i data-lucide="${item.icon}" class="w-4 h-4 shrink-0 ${item.active ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'}"></i>
              <span class="truncate">${escapeHtml(item.label)}</span>
            </span>
            ${item.badge !== undefined && item.badge !== null ? `
              <span class="px-2 py-0.5 text-[11px] font-bold rounded-full ${item.badgeColor || (item.active ? 'bg-blue-600 text-white' : 'bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-200')}">
                ${escapeHtml(item.badge)}
              </span>
            ` : ''}
          </a>
        `).join('')}
      </nav>
    </div>
  `).join('');

  return `${renderDocumentHead(title)}
<body class="h-full fi-bg-mesh text-slate-900 dark:text-slate-100" x-data="{ mobileMenuOpen: false }">
  <div class="min-h-full flex flex-col">

    <!-- Top Glassmorphic Command Header -->
    <header class="sticky top-0 z-40 fi-glass text-white border-b border-white/10 shadow-md">
      <div class="px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        <!-- Left: Mobile toggle + Brand -->
        <div class="flex items-center gap-3 min-w-0">
          <button @click="mobileMenuOpen = !mobileMenuOpen"
                  class="lg:hidden p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition"
                  aria-label="Toggle Navigation">
            <i data-lucide="menu" class="w-5 h-5"></i>
          </button>

          <a href="/" class="flex items-center gap-3 group">
            <div class="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-500 via-blue-600 to-indigo-600 flex items-center justify-center shadow-lg shadow-blue-600/30 ring-1 ring-white/20 group-hover:scale-105 transition-transform">
              <i data-lucide="shield-plus" class="w-5 h-5 text-white"></i>
            </div>
            <div class="leading-tight">
              <div class="flex items-center gap-2">
                <span class="font-display font-extrabold text-base tracking-tight text-white">FI-CMIS</span>
                <span class="hidden sm:inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-blue-500/20 text-blue-200 border border-blue-400/30">
                  Child Protection
                </span>
              </div>
              <div class="text-[11px] text-slate-400 hidden md:block">Family Impact • Zimbabwe</div>
            </div>
          </a>
        </div>

        <!-- Center: Interactive Role Switcher Pill -->
        <div class="hidden xl:flex items-center gap-1 bg-white/5 border border-white/10 p-1 rounded-xl">
          <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2.5">Workspace</span>
          ${roleSwitchers.map(rs => {
            const isActive = user.role === rs.role;
            return `<a href="/switch-role?role=${rs.key}"
              class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                isActive
                  ? 'bg-blue-600 text-white shadow-sm shadow-blue-600/40'
                  : 'text-slate-300 hover:text-white hover:bg-white/10'
              }">
              <i data-lucide="${rs.icon}" class="w-3.5 h-3.5"></i>
              ${rs.label}
            </a>`;
          }).join('')}
        </div>

        <!-- Right: Theme Toggle, Role Dropdown (for smaller screens), Profile & Logout -->
        <div class="flex items-center gap-2.5">
          <!-- Compact Role Switcher for <xl screens -->
          <div class="xl:hidden relative" x-data="{ open: false }">
            <button @click="open = !open" @click.away="open = false"
                    class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-slate-100 border border-white/10 transition">
              <i data-lucide="repeat" class="w-3.5 h-3.5 text-blue-300"></i>
              <span class="hidden sm:inline">Switch Role</span>
              <i data-lucide="chevron-down" class="w-3.5 h-3.5"></i>
            </button>
            <div x-show="open" x-cloak x-transition
                 class="absolute right-0 mt-2 w-48 rounded-xl bg-slate-900 border border-slate-700 shadow-xl py-1.5 z-50">
              ${roleSwitchers.map(rs => `
                <a href="/switch-role?role=${rs.key}"
                   class="flex items-center gap-2 px-3.5 py-2 text-xs font-medium ${user.role === rs.role ? 'bg-blue-600/20 text-blue-300' : 'text-slate-300 hover:bg-white/10 hover:text-white'}">
                  <i data-lucide="${rs.icon}" class="w-3.5 h-3.5"></i>
                  ${rs.label}
                </a>
              `).join('')}
            </div>
          </div>

          <!-- Comfort Theme Toggle -->
          <button onclick="fiToggleTheme()"
                  title="Toggle Dark / Light Comfort Mode"
                  class="p-2 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 text-slate-300 hover:text-white transition">
            <i data-lucide="moon" class="w-4 h-4 dark:hidden"></i>
            <i data-lucide="sun" class="w-4 h-4 hidden dark:block text-amber-300"></i>
          </button>

          <!-- User Identity Chip -->
          <div class="hidden md:flex items-center gap-2.5 pl-2 border-l border-white/10">
            <div class="w-8 h-8 rounded-full bg-gradient-to-br from-indigo-500 to-teal-500 flex items-center justify-center text-xs font-bold text-white shadow ring-2 ring-white/15">
              ${escapeHtml(initials)}
            </div>
            <div class="leading-tight max-w-[160px]">
              <div class="text-xs font-semibold text-white truncate">${escapeHtml(user.name)}</div>
              <div class="text-[10px] text-slate-400 truncate">${escapeHtml(formatRole(user.role))}</div>
            </div>
          </div>

          <a href="/logout"
             title="Sign Out"
             class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-600 text-rose-200 hover:text-white border border-rose-500/30 text-xs font-semibold transition">
            <i data-lucide="log-out" class="w-3.5 h-3.5"></i>
            <span class="hidden sm:inline">Sign Out</span>
          </a>
        </div>
      </div>
    </header>

    <!-- Main App Grid -->
    <div class="flex-1 flex min-h-0">
      <!-- Desktop Sidebar -->
      <aside class="hidden lg:flex lg:flex-col w-[17.5rem] shrink-0 bg-white/90 dark:bg-slate-900/90 backdrop-blur border-r border-slate-200/80 dark:border-slate-800 py-5">
        <div class="flex-1 overflow-y-auto">
          ${renderSidebarNav()}
        </div>

        <!-- Sidebar Footer Trust Badge -->
        <div class="px-4 pt-4 mt-4 border-t border-slate-200/70 dark:border-slate-800">
          <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60">
            <div class="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <span class="w-2 h-2 rounded-full bg-emerald-500"></span>
              Audit & RLS Active
            </div>
            <p class="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
              Team: <strong class="text-slate-700 dark:text-slate-200">${escapeHtml(user.team || 'National')}</strong>
            </p>
          </div>
        </div>
      </aside>

      <!-- Mobile Slide-Over Sidebar -->
      <div x-show="mobileMenuOpen" x-cloak class="fixed inset-0 z-50 lg:hidden flex">
        <div @click="mobileMenuOpen = false" class="fixed inset-0 bg-slate-950/60 backdrop-blur-sm"></div>
        <aside class="relative w-72 max-w-[82vw] bg-white dark:bg-slate-900 h-full shadow-2xl flex flex-col py-5 z-10">
          <div class="px-4 pb-4 mb-2 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <span class="font-display font-bold text-slate-900 dark:text-white">FI-CMIS Navigation</span>
            <button @click="mobileMenuOpen = false" class="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800">
              <i data-lucide="x" class="w-4 h-4"></i>
            </button>
          </div>
          <div class="flex-1 overflow-y-auto">
            ${renderSidebarNav()}
          </div>
        </aside>
      </div>

      <!-- Main Workspace Canvas -->
      <main class="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 overflow-y-auto">
        <div class="max-w-7xl mx-auto">
          ${contentHtml}
        </div>
      </main>
    </div>
  </div>

  <!-- Floating Toast Container -->
  <div id="fi-toast-container" class="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm"></div>
</body>
</html>`;
}

module.exports = {
  renderDocumentHead,
  renderPortalShell,
};
