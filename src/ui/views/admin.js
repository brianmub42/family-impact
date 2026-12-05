/**
 * FI-CMIS System Administrator Workbench View (/admin)
 * Features:
 *  - Working tabbed navigation (Reference Config, User Accounts, Device Security, Data Quality Scan, CSV Import)
 *  - Separation of Duties governance banner
 *  - Interactive Search & Category Filter for dynamic lookups (FR-086)
 *  - Remote Wipe Confirmation Modal (Alpine.js) for field tablets (FR-084)
 *  - Live Actionable Data Quality Scan (FR-089)
 *  - Historical CSV Ingestion Workbench (FR-090)
 */

const { renderPortalShell } = require('../layout');
const {
  escapeHtml,
  formatRole,
  getInitials,
  riskBadgeHtml,
} = require('../helpers');

function renderAdminView({
  session,
  tab = 'config',
  stats = {},
  lookups = [],
  users = [],
  devices = [],
  dqIssues = [],
}) {
  const sidebarSections = [
    {
      title: 'Administration',
      items: [
        { label: 'Reference Configuration', href: '/admin?tab=config', icon: 'sliders-horizontal', active: tab === 'config', badge: stats.lookupCount },
        { label: 'User & Access Accounts', href: '/admin?tab=users', icon: 'users', active: tab === 'users', badge: stats.userCount },
        { label: 'Device Security & Wipe', href: '/admin?tab=devices', icon: 'tablet-smartphone', active: tab === 'devices', badge: devices.length },
      ],
    },
    {
      title: 'Data Governance',
      items: [
        {
          label: 'Data Quality Scan',
          href: '/admin?tab=data-quality',
          icon: 'shield-check',
          active: tab === 'data-quality',
          badge: dqIssues.length,
          badgeColor: dqIssues.length > 0 ? 'bg-amber-500 text-slate-950' : 'bg-emerald-600 text-white',
        },
        { label: 'Historical CSV Import', href: '/admin?tab=import', icon: 'upload-cloud', active: tab === 'import' },
      ],
    },
  ];

  const contentHtml = `
    <!-- Header -->
    <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6 fi-animate-in">
      <div>
        <div class="inline-flex items-center gap-2 text-xs font-semibold text-blue-600 dark:text-blue-400 mb-1">
          <i data-lucide="shield-check" class="w-3.5 h-3.5"></i>
          System Administration &amp; Governance
        </div>
        <h1 class="font-display text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white">
          Administrator Workbench
        </h1>
        <p class="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Zero-redeploy reference configuration, field tablet security, and institutional data quality (Step 16 / FR-086).
        </p>
      </div>
    </div>

    <!-- Separation of Duties Banner -->
    <div class="mb-7 flex items-start gap-3.5 p-4 rounded-2xl bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-amber-900 dark:text-amber-200 text-sm fi-animate-in">
      <div class="w-9 h-9 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center shrink-0 shadow-sm">
        <i data-lucide="lock" class="w-5 h-5"></i>
      </div>
      <div>
        <strong class="font-bold">Separation of Duties Enforced (Step 2 &amp; Step 16):</strong>
        <p class="text-xs sm:text-sm text-amber-800 dark:text-amber-300 mt-0.5 leading-relaxed">
          To protect child confidentiality, System Administrator accounts are strictly blocked at the RBAC &amp; Row-Level Security layer from viewing clinical case narratives and individual case notes.
        </p>
      </div>
    </div>

    <!-- KPI Strip -->
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-7">
      <div class="fi-card fi-card-hover p-5 fi-animate-in fi-stagger-1">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Active Staff</span>
          <div class="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center">
            <i data-lucide="users" class="w-5 h-5"></i>
          </div>
        </div>
        <div class="mt-3 font-display text-3xl font-extrabold text-slate-900 dark:text-white">${stats.userCount || 0}</div>
      </div>

      <div class="fi-card fi-card-hover p-5 fi-animate-in fi-stagger-2">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Dynamic Lookups</span>
          <div class="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
            <i data-lucide="sliders-horizontal" class="w-5 h-5"></i>
          </div>
        </div>
        <div class="mt-3 font-display text-3xl font-extrabold text-slate-900 dark:text-white">${stats.lookupCount || 0}</div>
      </div>

      <div class="fi-card fi-card-hover p-5 fi-animate-in fi-stagger-3">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Field Devices</span>
          <div class="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400 flex items-center justify-center">
            <i data-lucide="tablet-smartphone" class="w-5 h-5"></i>
          </div>
        </div>
        <div class="mt-3 font-display text-3xl font-extrabold text-slate-900 dark:text-white">${devices.length}</div>
      </div>

      <div class="fi-card fi-card-hover p-5 fi-animate-in fi-stagger-4">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Audit Events</span>
          <div class="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
            <i data-lucide="activity" class="w-5 h-5"></i>
          </div>
        </div>
        <div class="mt-3 font-display text-3xl font-extrabold text-slate-900 dark:text-white">${stats.auditCount || 0}</div>
      </div>
    </div>

    ${tab === 'config' ? `
    <!-- TAB: DYNAMIC REFERENCE CONFIGURATION (FR-086) -->
    <div class="fi-card overflow-hidden fi-animate-in" x-data="{ catFilter: 'all' }">
      <div class="p-6 border-b border-slate-200/80 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 class="font-display text-lg font-bold text-slate-900 dark:text-white">Dynamic Reference Configuration (FR-086)</h2>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Items below take effect immediately across all workflows with zero code redeployment.</p>
        </div>
        <div class="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold">
          <button @click="catFilter = 'all'" :class="catFilter === 'all' ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500'" class="px-2.5 py-1 rounded-lg transition">All</button>
          <button @click="catFilter = 'closure_reasons'" :class="catFilter === 'closure_reasons' ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500'" class="px-2.5 py-1 rounded-lg transition">Closure Reasons</button>
          <button @click="catFilter = 'programme_streams'" :class="catFilter === 'programme_streams' ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500'" class="px-2.5 py-1 rounded-lg transition">Streams</button>
        </div>
      </div>

      <div class="overflow-x-auto">
        <table class="w-full text-left border-collapse">
          <thead>
            <tr class="bg-slate-50/80 dark:bg-slate-800/50 border-b border-slate-200/80 dark:border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              <th class="py-3.5 px-5">Category</th>
              <th class="py-3.5 px-4">System Code</th>
              <th class="py-3.5 px-4">Display Label</th>
              <th class="py-3.5 px-4">Status</th>
              <th class="py-3.5 px-5 text-right">Action</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-200/70 dark:divide-slate-800 text-sm">
            ${lookups.map(l => `
            <tr x-show="catFilter === 'all' || catFilter === '${escapeHtml(l.category)}'" class="hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition">
              <td class="py-3.5 px-5">
                <span class="font-mono text-xs px-2 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">${escapeHtml(l.category)}</span>
              </td>
              <td class="py-3.5 px-4 font-mono text-xs font-bold text-slate-900 dark:text-white">${escapeHtml(l.code)}</td>
              <td class="py-3.5 px-4 text-slate-700 dark:text-slate-200">${escapeHtml(l.label || l.code)}</td>
              <td class="py-3.5 px-4">
                <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold ${l.is_active ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300' : 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'}">
                  <span class="w-1.5 h-1.5 rounded-full ${l.is_active ? 'bg-emerald-500' : 'bg-rose-500'}"></span>
                  ${l.is_active ? 'ACTIVE' : 'DISABLED'}
                </span>
              </td>
              <td class="py-3.5 px-5 text-right">
                <form method="POST" action="/admin/toggle-lookup" class="inline">
                  <input type="hidden" name="id" value="${escapeHtml(l.id)}">
                  <button type="submit" class="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition">
                    ${l.is_active ? 'Deactivate' : 'Activate'}
                  </button>
                </form>
              </td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>

      <!-- Add Lookup Form -->
      <div class="p-6 bg-slate-50/70 dark:bg-slate-900/50 border-t border-slate-200/80 dark:border-slate-800">
        <h3 class="font-display text-sm font-bold text-slate-900 dark:text-white mb-3 flex items-center gap-2">
          <i data-lucide="plus-circle" class="w-4 h-4 text-blue-600"></i>
          Add New Reference Lookup
        </h3>
        <form method="POST" action="/admin/add-lookup" class="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
          <div>
            <label class="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Category</label>
            <select name="category" required class="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm outline-none focus:border-blue-500">
              <option value="closure_reasons">closure_reasons</option>
              <option value="programme_streams">programme_streams</option>
              <option value="service_types">service_types</option>
            </select>
          </div>
          <div>
            <label class="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Unique Code</label>
            <input type="text" name="code" placeholder="e.g. relocated_abroad" required class="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm outline-none focus:border-blue-500">
          </div>
          <div>
            <label class="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Display Label</label>
            <input type="text" name="label" placeholder="e.g. Relocated Abroad" required class="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm outline-none focus:border-blue-500">
          </div>
          <button type="submit" class="py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-sm transition">
            + Add Lookup
          </button>
        </form>
      </div>
    </div>
    ` : ''}

    ${tab === 'users' ? `
    <!-- TAB: STAFF ACCOUNTS & ROLE MATRIX -->
    <div class="fi-card overflow-hidden fi-animate-in">
      <div class="p-6 border-b border-slate-200/80 dark:border-slate-800">
        <h2 class="font-display text-lg font-bold text-slate-900 dark:text-white">Staff Accounts &amp; RBAC Role Matrix</h2>
        <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Role-scoped credentials with enforced 2FA for privileged safeguarding &amp; admin accounts.</p>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-left border-collapse">
          <thead>
            <tr class="bg-slate-50/80 dark:bg-slate-800/50 border-b border-slate-200/80 dark:border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              <th class="py-3.5 px-5">Staff Member</th>
              <th class="py-3.5 px-4">Assigned Role</th>
              <th class="py-3.5 px-4">Team</th>
              <th class="py-3.5 px-4">2FA / MFA</th>
              <th class="py-3.5 px-5 text-right">Status</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-200/70 dark:divide-slate-800 text-sm">
            ${users.map(u => `
            <tr class="hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition">
              <td class="py-4 px-5">
                <div class="flex items-center gap-3">
                  <div class="w-9 h-9 rounded-full bg-gradient-to-br from-blue-600 to-indigo-600 text-white text-xs font-bold flex items-center justify-center">
                    ${escapeHtml(getInitials(u.name))}
                  </div>
                  <div>
                    <div class="font-semibold text-slate-900 dark:text-white">${escapeHtml(u.name)}</div>
                    <div class="text-xs text-slate-500">${escapeHtml(u.email)}</div>
                  </div>
                </div>
              </td>
              <td class="py-4 px-4">
                <span class="px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                  ${escapeHtml(formatRole(u.role))}
                </span>
              </td>
              <td class="py-4 px-4 text-xs text-slate-600 dark:text-slate-300">${escapeHtml(u.team)}</td>
              <td class="py-4 px-4">
                ${u.mfa_enabled
                  ? `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300"><i data-lucide="shield-check" class="w-3.5 h-3.5"></i> 2FA Enforced</span>`
                  : `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-500">Standard</span>`
                }
              </td>
              <td class="py-4 px-5 text-right">
                <span class="px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300">${escapeHtml(String(u.status || 'active').toUpperCase())}</span>
              </td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>
    ` : ''}

    ${tab === 'devices' ? `
    <!-- TAB: FIELD DEVICE SECURITY & REMOTE WIPE WITH CONFIRMATION MODAL -->
    <div class="fi-card overflow-hidden fi-animate-in" x-data="{ wipeTarget: null }">
      <div class="p-6 border-b border-slate-200/80 dark:border-slate-800">
        <h2 class="font-display text-lg font-bold text-slate-900 dark:text-white">Field Device Security &amp; Remote Wipe (FR-084, UAT-10)</h2>
        <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Instantly revoke lost or stolen field tablets to wipe encrypted local SQLite/IndexedDB caches on next sync.</p>
      </div>

      <div class="overflow-x-auto">
        <table class="w-full text-left border-collapse">
          <thead>
            <tr class="bg-slate-50/80 dark:bg-slate-800/50 border-b border-slate-200/80 dark:border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              <th class="py-3.5 px-5">Device ID</th>
              <th class="py-3.5 px-4">Hardware Description</th>
              <th class="py-3.5 px-4">Assigned Staff</th>
              <th class="py-3.5 px-4">Security State</th>
              <th class="py-3.5 px-5 text-right">Remote Control</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-200/70 dark:divide-slate-800 text-sm">
            ${devices.map(d => `
            <tr class="hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition">
              <td class="py-4 px-5 font-mono text-xs font-bold text-slate-900 dark:text-white">${escapeHtml(d.device_identifier)}</td>
              <td class="py-4 px-4 text-slate-700 dark:text-slate-200">${escapeHtml(d.device_name)}</td>
              <td class="py-4 px-4 text-xs text-slate-600 dark:text-slate-300">${escapeHtml(d.owner_name || 'Assigned Caseworker')}</td>
              <td class="py-4 px-4">
                <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold ${d.is_revoked ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800' : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'}">
                  <span class="w-1.5 h-1.5 rounded-full ${d.is_revoked ? 'bg-rose-500' : 'bg-emerald-500'}"></span>
                  ${d.is_revoked ? 'REVOKED / WIPED' : 'AUTHORIZED'}
                </span>
              </td>
              <td class="py-4 px-5 text-right">
                ${d.is_revoked ? `
                <form method="POST" action="/admin/toggle-device" class="inline">
                  <input type="hidden" name="id" value="${escapeHtml(d.id)}">
                  <button type="submit" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold transition">
                    <i data-lucide="rotate-ccw" class="w-3.5 h-3.5"></i> Re-authorize
                  </button>
                </form>
                ` : `
                <button type="button"
                        @click="wipeTarget = { id: '${escapeHtml(d.id)}', name: '${escapeHtml(d.device_name)}', code: '${escapeHtml(d.device_identifier)}' }"
                        class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-sm transition">
                  <i data-lucide="trash-2" class="w-3.5 h-3.5"></i> Command Remote Wipe
                </button>
                `}
              </td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>

      <!-- Confirmation Modal for Remote Wipe -->
      <template x-teleport="body">
      <div x-show="wipeTarget" x-cloak class="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div @click="wipeTarget = null" class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"></div>
        <div class="relative w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl p-6 z-10">
          <div class="w-11 h-11 rounded-2xl bg-rose-100 dark:bg-rose-950/70 text-rose-600 flex items-center justify-center mb-4">
            <i data-lucide="alert-triangle" class="w-6 h-6"></i>
          </div>
          <h3 class="font-display text-lg font-extrabold text-slate-900 dark:text-white">Confirm Remote Wipe?</h3>
          <p class="text-sm text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
            You are about to revoke <strong class="text-slate-900 dark:text-white" x-text="wipeTarget?.code"></strong> (<span x-text="wipeTarget?.name"></span>). All offline casework data on this device will be wiped immediately on next handshake.
          </p>
          <div class="mt-6 flex items-center justify-end gap-2.5">
            <button type="button" @click="wipeTarget = null"
                    class="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300">
              Cancel
            </button>
            <form method="POST" action="/admin/toggle-device">
              <input type="hidden" name="id" :value="wipeTarget?.id">
              <button type="submit" class="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-md">
                Yes, Revoke &amp; Wipe Device
              </button>
            </form>
          </div>
        </div>
      </div>
      </template>
    </div>
    ` : ''}

    ${tab === 'data-quality' ? `
    <!-- TAB: ACTIONABLE DATA QUALITY SCAN (FR-089) -->
    <div class="fi-card p-6 fi-animate-in">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
        <div>
          <h2 class="font-display text-lg font-bold text-slate-900 dark:text-white">Actionable Data Quality Workbench (FR-089)</h2>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Live scan for missing mandatory fields, overdue reviews, and date inconsistencies without exposing clinical narratives.</p>
        </div>
        <span class="px-3 py-1 rounded-full text-xs font-bold ${dqIssues.length === 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}">
          ${dqIssues.length === 0 ? '✓ 100% Healthy' : dqIssues.length + ' Actionable Finding(s)'}
        </span>
      </div>

      ${dqIssues.length === 0 ? `
      <div class="p-8 rounded-2xl bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-800/60 text-center">
        <div class="w-12 h-12 mx-auto rounded-2xl bg-emerald-600 text-white flex items-center justify-center mb-3">
          <i data-lucide="check-circle-2" class="w-6 h-6"></i>
        </div>
        <h3 class="font-display font-bold text-base text-slate-900 dark:text-white">No Data Quality Defects Detected</h3>
        <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">All active cases and participant records satisfy mandatory schema and review schedule checks.</p>
      </div>
      ` : `
      <div class="space-y-3">
        ${dqIssues.map(issue => `
        <div class="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div class="flex items-center gap-2 mb-1">
              ${riskBadgeHtml(issue.severity)}
              <span class="font-mono text-xs font-bold text-slate-700 dark:text-slate-200">${escapeHtml(issue.caseNumber)}</span>
              <span class="text-xs text-slate-500">${escapeHtml(issue.participantName)}</span>
            </div>
            <div class="text-sm font-medium text-slate-900 dark:text-white">${escapeHtml(issue.description)}</div>
            <div class="text-xs text-blue-600 dark:text-blue-400 mt-1">Recommended Action: ${escapeHtml(issue.actionRequired)}</div>
          </div>
        </div>`).join('')}
      </div>
      `}
    </div>
    ` : ''}

    ${tab === 'import' ? `
    <!-- TAB: HISTORICAL CSV INGESTION (FR-090) -->
    <div class="fi-card p-6 fi-animate-in">
      <h2 class="font-display text-lg font-bold text-slate-900 dark:text-white mb-1">Historical Beneficiary CSV Ingestion (FR-090)</h2>
      <p class="text-xs text-slate-500 dark:text-slate-400 mb-6">Validate and ingest legacy participant spreadsheets with automatic row-level error reporting and batch audit tracking.</p>

      <div class="p-8 rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/30 text-center">
        <div class="w-12 h-12 mx-auto rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mb-3">
          <i data-lucide="upload-cloud" class="w-6 h-6"></i>
        </div>
        <div class="font-display font-bold text-sm text-slate-900 dark:text-white">Expected CSV Schema</div>
        <code class="inline-block mt-2 px-3 py-1.5 rounded-lg bg-slate-900 text-teal-300 text-xs">names,sex,date_of_birth,estimated_age,contact_details</code>
        <p class="text-xs text-slate-500 dark:text-slate-400 mt-3 max-w-md mx-auto">
          Invalid rows (such as missing names or malformed dates) are automatically quarantined into <code>data_import_batches</code> with exact line numbers while valid records commit safely.
        </p>
      </div>
    </div>
    ` : ''}
  `;

  return renderPortalShell({
    title: 'Administrator Workbench',
    session,
    sidebarSections,
    contentHtml,
  });
}

module.exports = { renderAdminView };
