/**
 * FI-CMIS Authentication & Sign-In View
 * Split-screen Corporate Trust layout with brand storytelling,
 * interactive password toggle, 1-click TOTP copy, and visual role cards.
 */

const { renderDocumentHead } = require('../layout');
const { escapeHtml } = require('../helpers');

function renderLoginView({ error = '', prefilledEmail = '', currentTotp = '', mfaSecret = '' }) {
  return `${renderDocumentHead('Staff Sign-In')}
<body class="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col lg:flex-row">

  <!-- Left Brand & Mission Hero Panel -->
  <section class="relative hidden lg:flex lg:w-[46%] xl:w-[48%] bg-slate-950 text-white flex-col justify-between p-12 overflow-hidden">
    <!-- Ambient Gradient Orbs -->
    <div class="pointer-events-none absolute -top-24 -left-24 w-96 h-96 rounded-full bg-blue-600/25 blur-3xl"></div>
    <div class="pointer-events-none absolute bottom-0 right-0 w-[28rem] h-[28rem] rounded-full bg-teal-500/15 blur-3xl"></div>
    <div class="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-80 h-80 rounded-full bg-indigo-500/10 blur-3xl"></div>

    <!-- Top Brand -->
    <div class="relative z-10 flex items-center justify-between">
      <div class="flex items-center gap-3">
        <div class="w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-500 via-blue-600 to-indigo-600 flex items-center justify-center shadow-lg shadow-blue-600/30 ring-1 ring-white/20">
          <i data-lucide="shield-plus" class="w-6 h-6 text-white"></i>
        </div>
        <div>
          <div class="font-display font-extrabold text-xl tracking-tight">FI-CMIS</div>
          <div class="text-xs text-slate-400">Family Impact • Zimbabwe</div>
        </div>
      </div>
      <span class="px-3 py-1 rounded-full text-[11px] font-semibold uppercase tracking-wider bg-white/10 text-blue-200 border border-white/15">
        v2.0 Corporate Trust
      </span>
    </div>

    <!-- Center Hero Storytelling -->
    <div class="relative z-10 my-auto py-10 max-w-lg">
      <div class="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-xs font-semibold mb-6">
        <span class="w-2 h-2 rounded-full bg-emerald-400"></span>
        Child Protection & Case Management Suite
      </div>
      <h1 class="font-display text-4xl xl:text-5xl font-extrabold leading-tight tracking-tight text-white">
        Every child seen.<br>
        <span class="bg-gradient-to-r from-blue-400 via-teal-300 to-indigo-300 bg-clip-text text-transparent">
          Every family supported.
        </span>
      </h1>
      <p class="mt-5 text-slate-300 text-base leading-relaxed">
        A unified, trauma-informed workspace built for social workers, supervisors, safeguarding leads, and administrators to deliver accountable, dignified care across Zimbabwe.
      </p>

      <!-- Trust Pillars -->
      <div class="mt-8 grid grid-cols-2 gap-3.5">
        <div class="p-4 rounded-2xl bg-white/5 border border-white/10 backdrop-blur-sm">
          <div class="w-8 h-8 rounded-lg bg-blue-500/20 text-blue-300 flex items-center justify-center mb-2.5">
            <i data-lucide="lock-keyhole" class="w-4 h-4"></i>
          </div>
          <div class="text-sm font-semibold text-white">Separation of Duties</div>
          <p class="text-xs text-slate-400 mt-1">Row-level security & strict narrative confidentiality.</p>
        </div>
        <div class="p-4 rounded-2xl bg-white/5 border border-white/10 backdrop-blur-sm">
          <div class="w-8 h-8 rounded-lg bg-teal-500/20 text-teal-300 flex items-center justify-center mb-2.5">
            <i data-lucide="file-check-2" class="w-4 h-4"></i>
          </div>
          <div class="text-sm font-semibold text-white">Structured Care Notes</div>
          <p class="text-xs text-slate-400 mt-1">4-section clinical documentation with 48h locking.</p>
        </div>
        <div class="p-4 rounded-2xl bg-white/5 border border-white/10 backdrop-blur-sm">
          <div class="w-8 h-8 rounded-lg bg-rose-500/20 text-rose-300 flex items-center justify-center mb-2.5">
            <i data-lucide="siren" class="w-4 h-4"></i>
          </div>
          <div class="text-sm font-semibold text-white">Mandated Safeguarding</div>
          <p class="text-xs text-slate-400 mt-1">Instant focal-person routing & statutory protection.</p>
        </div>
        <div class="p-4 rounded-2xl bg-white/5 border border-white/10 backdrop-blur-sm">
          <div class="w-8 h-8 rounded-lg bg-indigo-500/20 text-indigo-300 flex items-center justify-center mb-2.5">
            <i data-lucide="tablet-smartphone" class="w-4 h-4"></i>
          </div>
          <div class="text-sm font-semibold text-white">Field Device Control</div>
          <p class="text-xs text-slate-400 mt-1">Offline-ready tablets with instant remote wipe.</p>
        </div>
      </div>
    </div>

    <!-- Bottom Audit Notice -->
    <div class="relative z-10 flex items-center justify-between text-xs text-slate-400 border-t border-white/10 pt-5">
      <span class="flex items-center gap-2">
        <i data-lucide="shield-check" class="w-4 h-4 text-emerald-400"></i>
        All access attempts audited per FR-087
      </span>
      <span>Harare • National Hub</span>
    </div>
  </section>

  <!-- Right Sign-In Form & Quick Access Panel -->
  <section class="flex-1 flex flex-col justify-center items-center p-6 sm:p-10 fi-bg-mesh relative">
    <!-- Top Right Theme Toggle -->
    <div class="absolute top-5 right-5 flex items-center gap-2">
      <button onclick="fiToggleTheme()"
              title="Toggle Dark / Light Mode"
              class="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-blue-500 shadow-sm transition">
        <i data-lucide="moon" class="w-4 h-4 dark:hidden"></i>
        <i data-lucide="sun" class="w-4 h-4 hidden dark:block text-amber-400"></i>
      </button>
    </div>

    <div class="w-full max-w-md fi-animate-in">
      <!-- Mobile Brand Header -->
      <div class="flex lg:hidden items-center justify-center gap-3 mb-6">
        <div class="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-white shadow-md">
          <i data-lucide="shield-plus" class="w-5 h-5"></i>
        </div>
        <div>
          <div class="font-display font-extrabold text-lg">FI-CMIS</div>
          <div class="text-xs text-slate-500">Family Impact • Zimbabwe</div>
        </div>
      </div>

      <!-- Main Auth Card -->
      <div class="fi-card p-7 sm:p-8 shadow-xl shadow-slate-900/5">
        <div class="mb-6">
          <h2 class="font-display text-2xl font-extrabold text-slate-900 dark:text-white">Welcome back</h2>
          <p class="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Sign in with your Family Impact credentials to access your role-scoped workspace.
          </p>
        </div>

        ${error ? `
        <div class="mb-5 flex items-start gap-3 p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-sm">
          <i data-lucide="alert-circle" class="w-4 h-4 mt-0.5 shrink-0"></i>
          <span>${escapeHtml(error)}</span>
        </div>
        ` : ''}

        <form method="POST" action="/login" class="space-y-4" x-data="{ showPwd: false }">
          <div>
            <label class="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
              Staff Email Address
            </label>
            <div class="relative">
              <i data-lucide="mail" class="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"></i>
              <input type="email" name="email"
                     value="${escapeHtml(prefilledEmail || 'admin@familyimpact.org.zw')}"
                     required autocomplete="username"
                     class="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:bg-white dark:focus:bg-slate-900 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/15 outline-none transition">
            </div>
          </div>

          <div>
            <label class="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
              Password
            </label>
            <div class="relative">
              <i data-lucide="key-round" class="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"></i>
              <input :type="showPwd ? 'text' : 'password'" name="password"
                     value="AdminPassword2026!"
                     required autocomplete="current-password"
                     class="w-full pl-10 pr-11 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:bg-white dark:focus:bg-slate-900 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/15 outline-none transition">
              <button type="button" @click="showPwd = !showPwd"
                      class="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1">
                <i x-show="!showPwd" data-lucide="eye" class="w-4 h-4"></i>
                <i x-show="showPwd" x-cloak data-lucide="eye-off" class="w-4 h-4"></i>
              </button>
            </div>
          </div>

          <div>
            <div class="flex items-center justify-between mb-1.5">
              <label class="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                Authenticator Code (2FA)
              </label>
              <span class="text-[11px] text-slate-400">Admin & Safeguarding</span>
            </div>
            <div class="relative">
              <i data-lucide="smartphone" class="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"></i>
              <input type="text" name="totpToken"
                     value="${escapeHtml(currentTotp)}"
                     placeholder="6-digit TOTP code"
                     class="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-sm font-mono tracking-widest text-slate-900 dark:text-white focus:bg-white dark:focus:bg-slate-900 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/15 outline-none transition">
            </div>

            ${currentTotp ? `
            <div class="mt-2 flex items-center justify-between px-3 py-2 rounded-xl bg-blue-50/80 dark:bg-blue-950/50 border border-blue-200/70 dark:border-blue-800/60">
              <div class="flex items-center gap-2 text-xs text-blue-700 dark:text-blue-300">
                <i data-lucide="sparkles" class="w-3.5 h-3.5"></i>
                <span>Live Demo TOTP: <strong class="font-mono tracking-wider">${escapeHtml(currentTotp)}</strong></span>
              </div>
              <button type="button" onclick="fiCopyText('${escapeHtml(currentTotp)}', 'TOTP code copied!')"
                      class="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1">
                <i data-lucide="copy" class="w-3 h-3"></i> Copy
              </button>
            </div>
            ` : ''}
          </div>

          <button type="submit"
                  class="w-full mt-2 py-3 px-4 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-semibold text-sm shadow-lg shadow-blue-600/25 hover:shadow-blue-600/35 active:scale-[0.99] transition flex items-center justify-center gap-2">
            <span>Sign In to Workspace</span>
            <i data-lucide="arrow-right" class="w-4 h-4"></i>
          </button>
        </form>

        <!-- Quick Role Demo Switcher -->
        <div class="mt-7 pt-6 border-t border-slate-200/80 dark:border-slate-800">
          <div class="flex items-center justify-between mb-3">
            <span class="text-[11px] font-bold uppercase tracking-wider text-slate-400">1-Click Role Preview</span>
            <span class="text-[11px] text-slate-400">Demo Accounts</span>
          </div>
          <div class="grid grid-cols-2 gap-2.5">
            <a href="/switch-role?role=caseworker"
               class="group p-3 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/40 hover:border-blue-500 hover:bg-blue-50/60 dark:hover:bg-blue-950/40 transition">
              <div class="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400">
                <i data-lucide="heart-handshake" class="w-4 h-4 text-teal-600 dark:text-teal-400"></i>
                Caseworker
              </div>
              <div class="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">Cases, notes & tasks</div>
            </a>

            <a href="/switch-role?role=supervisor"
               class="group p-3 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/40 hover:border-blue-500 hover:bg-blue-50/60 dark:hover:bg-blue-950/40 transition">
              <div class="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400">
                <i data-lucide="clipboard-check" class="w-4 h-4 text-indigo-600 dark:text-indigo-400"></i>
                Supervisor
              </div>
              <div class="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">Caseload & approvals</div>
            </a>

            <a href="/switch-role?role=focalperson"
               class="group p-3 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/40 hover:border-rose-500 hover:bg-rose-50/60 dark:hover:bg-rose-950/40 transition">
              <div class="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-100 group-hover:text-rose-600 dark:group-hover:text-rose-400">
                <i data-lucide="siren" class="w-4 h-4 text-rose-600 dark:text-rose-400"></i>
                Safeguarding
              </div>
              <div class="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">Alerts & safety plans</div>
            </a>

            <a href="/switch-role?role=admin"
               class="group p-3 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/40 hover:border-blue-500 hover:bg-blue-50/60 dark:hover:bg-blue-950/40 transition">
              <div class="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400">
                <i data-lucide="shield-check" class="w-4 h-4 text-blue-600 dark:text-blue-400"></i>
                System Admin
              </div>
              <div class="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">Config, devices & DQ</div>
            </a>
          </div>
        </div>
      </div>

      <p class="text-center text-xs text-slate-400 mt-6">
        Protected by strict Child Safeguarding & Data Privacy protocols.
      </p>
    </div>
  </section>

  <!-- Floating Toast Container -->
  <div id="fi-toast-container" class="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm"></div>
</body>
</html>`;
}

module.exports = { renderLoginView };
