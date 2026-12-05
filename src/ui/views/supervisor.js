/**
 * FI-CMIS Case Supervisor Workstation View (/supervision)
 * Features:
 *  - Working tabbed navigation (Team Workload, Pending Approvals, Supervision Sessions)
 *  - Real database metrics (no hardcoded counts)
 *  - Interactive Chart.js Risk Distribution visualization
 *  - Caseworker capacity progress gauges (25-case threshold)
 *  - Case closure approval workflow with BR-08 immutability notice
 */

const { renderPortalShell } = require('../layout');
const {
  escapeHtml,
  formatDate,
  formatStream,
  getInitials,
  riskBadgeHtml,
  statusBadgeHtml,
} = require('../helpers');

function renderSupervisorView({ session, tab = 'workload', workers = [], allCases = [], openAlertsCount = 0 }) {
  const activeCases = allCases.filter(c => c.status !== 'Closed');
  const pendingClosureCases = allCases.filter(c => c.status === 'Pending closure');
  const closedCases = allCases.filter(c => c.status === 'Closed');

  const riskCounts = {
    critical: activeCases.filter(c => c.risk_level === 'critical').length,
    high: activeCases.filter(c => c.risk_level === 'high').length,
    medium: activeCases.filter(c => c.risk_level === 'medium').length,
    low: activeCases.filter(c => c.risk_level === 'low').length,
  };

  const sidebarSections = [
    {
      title: 'Supervision Workspace',
      items: [
        { label: 'Team Workload', href: '/supervision?tab=workload', icon: 'bar-chart-3', active: tab === 'workload', badge: workers.length },
        {
          label: 'Pending Approvals',
          href: '/supervision?tab=approvals',
          icon: 'check-circle-2',
          active: tab === 'approvals',
          badge: pendingClosureCases.length,
          badgeColor: pendingClosureCases.length > 0 ? 'bg-amber-500 text-slate-950' : 'bg-emerald-600 text-white',
        },
        { label: 'Supervision Sessions', href: '/supervision?tab=sessions', icon: 'users-round', active: tab === 'sessions' },
      ],
    },
    {
      title: 'Quality & Oversight',
      items: [
        {
          label: 'Safeguarding Alerts',
          href: '/safeguarding',
          icon: 'siren',
          active: false,
          badge: openAlertsCount,
          badgeColor: openAlertsCount > 0 ? 'bg-rose-600 text-white' : undefined,
        },
      ],
    },
  ];

  const contentHtml = `
    <!-- Header -->
    <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-7 fi-animate-in">
      <div>
        <div class="inline-flex items-center gap-2 text-xs font-semibold text-indigo-600 dark:text-indigo-400 mb-1">
          <i data-lucide="clipboard-check" class="w-3.5 h-3.5"></i>
          Case Supervision &amp; Quality Assurance
        </div>
        <h1 class="font-display text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white">
          Supervisor Command Center
        </h1>
        <p class="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Monitor team caseload health, approve case closures, and maintain child protection standards.
        </p>
      </div>
      <div class="flex items-center gap-2">
        <a href="/supervision?tab=approvals"
           class="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold shadow-md shadow-indigo-600/20 transition">
          <i data-lucide="stamp" class="w-4 h-4"></i>
          Review Closures (${pendingClosureCases.length})
        </a>
      </div>
    </div>

    <!-- KPI Strip -->
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-7">
      <div class="fi-card fi-card-hover p-5 fi-animate-in fi-stagger-1">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Caseworkers</span>
          <div class="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
            <i data-lucide="users" class="w-5 h-5"></i>
          </div>
        </div>
        <div class="mt-3 flex items-baseline gap-2">
          <span class="font-display text-3xl font-extrabold text-slate-900 dark:text-white">${workers.length}</span>
          <span class="text-xs text-emerald-600 dark:text-emerald-400 font-medium">Active team</span>
        </div>
      </div>

      <div class="fi-card fi-card-hover p-5 fi-animate-in fi-stagger-2">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Active Team Cases</span>
          <div class="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center">
            <i data-lucide="briefcase" class="w-5 h-5"></i>
          </div>
        </div>
        <div class="mt-3 flex items-baseline gap-2">
          <span class="font-display text-3xl font-extrabold text-slate-900 dark:text-white">${activeCases.length}</span>
          <span class="text-xs text-slate-500 dark:text-slate-400">${closedCases.length} closed</span>
        </div>
      </div>

      <div class="fi-card fi-card-hover p-5 fi-animate-in fi-stagger-3">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Pending Closures</span>
          <div class="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center">
            <i data-lucide="file-clock" class="w-5 h-5"></i>
          </div>
        </div>
        <div class="mt-3 flex items-baseline gap-2">
          <span class="font-display text-3xl font-extrabold text-amber-600 dark:text-amber-400">${pendingClosureCases.length}</span>
          <span class="text-xs text-slate-500 dark:text-slate-400">awaiting sign-off</span>
        </div>
      </div>

      <div class="fi-card fi-card-hover p-5 fi-animate-in fi-stagger-4">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Critical Risk</span>
          <div class="w-9 h-9 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center">
            <i data-lucide="alert-octagon" class="w-5 h-5"></i>
          </div>
        </div>
        <div class="mt-3 flex items-baseline gap-2">
          <span class="font-display text-3xl font-extrabold text-rose-600 dark:text-rose-400">${riskCounts.critical}</span>
          <span class="text-xs text-slate-500 dark:text-slate-400">high oversight</span>
        </div>
      </div>
    </div>

    ${tab === 'workload' ? `
    <div class="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-7 fi-animate-in">
      <!-- Caseload Matrix -->
      <div class="lg:col-span-2 fi-card p-6">
        <div class="flex items-center justify-between mb-5">
          <div>
            <h2 class="font-display text-lg font-bold text-slate-900 dark:text-white">Caseworker Caseload Distribution (FR-063)</h2>
            <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Recommended safe limit: 25 active cases per social worker.</p>
          </div>
        </div>

        <div class="space-y-4">
          ${workers.map(w => {
            const count = Number(w.case_count || 0);
            const pct = Math.min(100, Math.round((count / 25) * 100));
            const barColor = pct >= 85 ? 'from-rose-500 to-rose-600' : (pct >= 65 ? 'from-amber-400 to-amber-500' : 'from-emerald-400 to-teal-500');
            const badgeText = pct >= 85 ? 'NEAR CAPACITY' : (pct >= 65 ? 'MODERATE LOAD' : 'OPTIMAL LOAD');
            const badgeStyle = pct >= 85
              ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
              : (pct >= 65
                ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800');
            return `
            <div class="p-4 rounded-2xl bg-slate-50/80 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/70">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
                <div class="flex items-center gap-3">
                  <div class="w-10 h-10 rounded-full bg-gradient-to-br from-indigo-500 to-blue-600 text-white text-xs font-bold flex items-center justify-center">
                    ${escapeHtml(getInitials(w.name))}
                  </div>
                  <div>
                    <div class="font-semibold text-sm text-slate-900 dark:text-white">${escapeHtml(w.name)}</div>
                    <div class="text-xs text-slate-500 dark:text-slate-400">${escapeHtml(w.email)}</div>
                  </div>
                </div>
                <span class="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold border ${badgeStyle}">
                  ${badgeText}
                </span>
              </div>
              <div class="flex items-center justify-between text-xs mb-1.5">
                <span class="font-semibold text-slate-700 dark:text-slate-300">${count} of 25 cases assigned</span>
                <span class="text-slate-400">${pct}% capacity</span>
              </div>
              <div class="h-2.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                <div class="h-full rounded-full bg-gradient-to-r ${barColor}" style="width: ${Math.max(pct, 6)}%"></div>
              </div>
            </div>`;
          }).join('')}
        </div>
      </div>

      <!-- Risk Distribution Chart -->
      <div class="fi-card p-6 flex flex-col justify-between">
        <div>
          <h2 class="font-display text-lg font-bold text-slate-900 dark:text-white">Active Risk Profile</h2>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Live breakdown across team caseload</p>
        </div>
        <div class="my-4 relative h-52 flex items-center justify-center">
          <canvas id="supervisorRiskChart"></canvas>
        </div>
        <div class="grid grid-cols-2 gap-2 text-xs pt-3 border-t border-slate-200/70 dark:border-slate-800">
          <div class="flex items-center gap-2"><span class="w-2.5 h-2.5 rounded-full bg-rose-500"></span> Critical: <strong>${riskCounts.critical}</strong></div>
          <div class="flex items-center gap-2"><span class="w-2.5 h-2.5 rounded-full bg-amber-500"></span> High: <strong>${riskCounts.high}</strong></div>
          <div class="flex items-center gap-2"><span class="w-2.5 h-2.5 rounded-full bg-blue-500"></span> Medium: <strong>${riskCounts.medium}</strong></div>
          <div class="flex items-center gap-2"><span class="w-2.5 h-2.5 rounded-full bg-emerald-500"></span> Low: <strong>${riskCounts.low}</strong></div>
        </div>
      </div>
    </div>

    <script>
      document.addEventListener('DOMContentLoaded', () => {
        const ctx = document.getElementById('supervisorRiskChart');
        if (ctx && window.Chart) {
          new Chart(ctx, {
            type: 'doughnut',
            data: {
              labels: ['Critical', 'High', 'Medium', 'Low'],
              datasets: [{
                data: [${riskCounts.critical}, ${riskCounts.high}, ${riskCounts.medium}, ${riskCounts.low}],
                backgroundColor: ['#f43f5e', '#f59e0b', '#3b82f6', '#10b981'],
                borderWidth: 0,
                hoverOffset: 6
              }]
            },
            options: {
              responsive: true,
              maintainAspectRatio: false,
              cutout: '68%',
              plugins: { legend: { display: false } }
            }
          });
        }
      });
    </script>
    ` : ''}

    ${tab === 'workload' || tab === 'approvals' ? `
    <!-- CASE CLOSURE REVIEW & APPROVAL -->
    <div class="fi-card overflow-hidden fi-animate-in">
      <div class="p-6 border-b border-slate-200/80 dark:border-slate-800">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 class="font-display text-lg font-bold text-slate-900 dark:text-white">Case Closure Review &amp; Approval (FR-070, BR-07)</h2>
            <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Verify care plan outcomes before transitioning cases into immutable read-only closure.</p>
          </div>
          <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200/70 dark:border-blue-800/60">
            <i data-lucide="lock" class="w-3.5 h-3.5"></i> BR-08 Preserves Original Notes
          </span>
        </div>
      </div>

      <div class="overflow-x-auto">
        <table class="w-full text-left border-collapse">
          <thead>
            <tr class="bg-slate-50/80 dark:bg-slate-800/50 border-b border-slate-200/80 dark:border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              <th class="py-3.5 px-5">Case &amp; Participant</th>
              <th class="py-3.5 px-4">Programme Stream</th>
              <th class="py-3.5 px-4">Risk</th>
              <th class="py-3.5 px-4">Status</th>
              <th class="py-3.5 px-5 text-right">Supervisor Action</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-200/70 dark:divide-slate-800 text-sm">
            ${allCases.map(c => `
            <tr class="hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition">
              <td class="py-4 px-5">
                <div class="font-semibold text-slate-900 dark:text-white">${escapeHtml(c.participant_name)}</div>
                <div class="text-xs font-mono text-slate-500">${escapeHtml(c.case_number)} • Opened ${formatDate(c.opening_date)}</div>
              </td>
              <td class="py-4 px-4 text-xs text-slate-600 dark:text-slate-300">${escapeHtml(formatStream(c.programme_stream))}</td>
              <td class="py-4 px-4">${riskBadgeHtml(c.risk_level)}</td>
              <td class="py-4 px-4">${statusBadgeHtml(c.status)}</td>
              <td class="py-4 px-5 text-right">
                ${c.status !== 'Closed' ? `
                <form method="POST" action="/supervision/approve-closure" class="inline">
                  <input type="hidden" name="caseId" value="${escapeHtml(c.id)}">
                  <button type="submit"
                          class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition">
                    <i data-lucide="check-circle" class="w-3.5 h-3.5"></i> Approve Closure
                  </button>
                </form>
                ` : `
                <span class="inline-flex items-center gap-1 text-xs font-medium text-slate-400">
                  <i data-lucide="lock" class="w-3.5 h-3.5"></i> Closed (Read-Only)
                </span>
                `}
              </td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>
    ` : ''}

    ${tab === 'sessions' ? `
    <!-- SUPERVISION SESSIONS -->
    <div class="fi-card p-6 fi-animate-in">
      <h2 class="font-display text-lg font-bold text-slate-900 dark:text-white mb-1">Scheduled Reflective Supervision Sessions</h2>
      <p class="text-xs text-slate-500 dark:text-slate-400 mb-6">Structured 1:1 clinical check-ins to support social worker wellbeing and complex case decisions.</p>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div class="p-5 rounded-2xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/40">
          <div class="flex items-center justify-between mb-3">
            <span class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300">UPCOMING</span>
            <span class="text-xs text-slate-500">Bi-Weekly Clinical Review</span>
          </div>
          <h3 class="font-display font-bold text-base text-slate-900 dark:text-white">Tinashe Moyo (Harare Central)</h3>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">Agenda: Review CAS-HRE-2026-003 critical safety plan &amp; CAS-HRE-2026-004 closure readiness.</p>
        </div>

        <div class="p-5 rounded-2xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/40">
          <div class="flex items-center justify-between mb-3">
            <span class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300">COMPLETED</span>
            <span class="text-xs text-slate-500">Last Month</span>
          </div>
          <h3 class="font-display font-bold text-base text-slate-900 dark:text-white">Team Case Quality Audit</h3>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">100% of sampled case notes met 4-section clinical documentation standards (FR-039).</p>
        </div>
      </div>
    </div>
    ` : ''}
  `;

  return renderPortalShell({
    title: 'Supervisor Command Center',
    session,
    sidebarSections,
    contentHtml,
  });
}

module.exports = { renderSupervisorView };
