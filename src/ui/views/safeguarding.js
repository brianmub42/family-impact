/**
 * FI-CMIS Safeguarding & Incident Desk View (/safeguarding)
 * Fixes previous field mismatch bugs (uses incident_number, incident_summary, incident_details)
 * and provides working tabbed navigation (Critical Incidents, Emergency Safety Plans, Confidentiality Register).
 */

const { renderPortalShell } = require('../layout');
const {
  escapeHtml,
  formatDate,
  riskBadgeHtml,
} = require('../helpers');

function formatIncidentType(type) {
  return String(type || 'incident').replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
}

function renderSafeguardingView({ session, tab = 'incidents', incidents = [] }) {
  const openCount = incidents.filter(i => i.status === 'open').length;
  const criticalCount = incidents.filter(i => i.severity_level === 'critical').length;
  const ackCount = incidents.filter(i => i.status !== 'open').length;

  const sidebarSections = [
    {
      title: 'Safeguarding Directorate',
      items: [
        {
          label: 'Critical Incidents',
          href: '/safeguarding?tab=incidents',
          icon: 'siren',
          active: tab === 'incidents',
          badge: incidents.length,
          badgeColor: openCount > 0 ? 'bg-rose-600 text-white' : undefined,
        },
        { label: 'Emergency Safety Plans', href: '/safeguarding?tab=safety-plans', icon: 'shield-alert', active: tab === 'safety-plans' },
        { label: 'Confidentiality Register', href: '/safeguarding?tab=confidentiality', icon: 'lock-keyhole', active: tab === 'confidentiality' },
      ],
    },
  ];

  const contentHtml = `
    <!-- Header -->
    <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6 fi-animate-in">
      <div>
        <div class="inline-flex items-center gap-2 text-xs font-semibold text-rose-600 dark:text-rose-400 mb-1">
          <i data-lucide="shield-alert" class="w-3.5 h-3.5"></i>
          Safeguarding Directorate • Restricted Tier
        </div>
        <h1 class="font-display text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white">
          Safeguarding &amp; Incident Desk
        </h1>
        <p class="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Mandatory child protection alerts, statutory escalations, and immediate safety coordination (Step 12).
        </p>
      </div>
    </div>

    <!-- Statutory Mandated Banner -->
    <div class="mb-7 flex items-start gap-3.5 p-4 rounded-2xl bg-rose-50/90 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/80 text-rose-800 dark:text-rose-200 text-sm fi-animate-in">
      <div class="w-9 h-9 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0 shadow-sm">
        <i data-lucide="scale" class="w-5 h-5"></i>
      </div>
      <div>
        <strong class="font-bold">Statutory Mandated Reporting Protection (FR-058, Section 6.4):</strong>
        <p class="text-xs sm:text-sm text-rose-700 dark:text-rose-300 mt-0.5 leading-relaxed">
          All safeguarding records logged here are structurally isolated from ordinary case notes, routed directly to designated Focal Persons, and legally protected from deletion even upon consent withdrawal.
        </p>
      </div>
    </div>

    <!-- KPI Strip -->
    <div class="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-7">
      <div class="fi-card p-5 fi-animate-in fi-stagger-1">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Open Alerts</span>
          <div class="w-9 h-9 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 flex items-center justify-center">
            <i data-lucide="bell-ring" class="w-5 h-5"></i>
          </div>
        </div>
        <div class="mt-3 flex items-baseline gap-2">
          <span class="font-display text-3xl font-extrabold text-rose-600 dark:text-rose-400">${openCount}</span>
          <span class="text-xs text-slate-500">requiring acknowledgement</span>
        </div>
      </div>

      <div class="fi-card p-5 fi-animate-in fi-stagger-2">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Critical Severity</span>
          <div class="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 flex items-center justify-center">
            <i data-lucide="flame" class="w-5 h-5"></i>
          </div>
        </div>
        <div class="mt-3 flex items-baseline gap-2">
          <span class="font-display text-3xl font-extrabold text-slate-900 dark:text-white">${criticalCount}</span>
          <span class="text-xs text-slate-500">24h statutory SLA</span>
        </div>
      </div>

      <div class="fi-card p-5 fi-animate-in fi-stagger-3">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Acknowledged / Active</span>
          <div class="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 flex items-center justify-center">
            <i data-lucide="shield-check" class="w-5 h-5"></i>
          </div>
        </div>
        <div class="mt-3 flex items-baseline gap-2">
          <span class="font-display text-3xl font-extrabold text-emerald-600 dark:text-emerald-400">${ackCount}</span>
          <span class="text-xs text-slate-500">safety protocol engaged</span>
        </div>
      </div>
    </div>

    ${tab === 'incidents' ? `
    <!-- TAB: ACTIVE SAFEGUARDING INCIDENTS -->
    <div class="space-y-4 fi-animate-in">
      <h2 class="font-display text-lg font-bold text-slate-900 dark:text-white">Active Child Safeguarding Incident Register</h2>

      ${incidents.map(i => `
      <div class="fi-card p-6 border-l-4 ${i.severity_level === 'critical' ? 'border-l-rose-600' : 'border-l-amber-500'}">
        <div class="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div class="space-y-2 flex-1">
            <div class="flex flex-wrap items-center gap-2.5">
              <span class="font-mono text-xs font-bold px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-slate-800 text-white">
                ${escapeHtml(i.incident_number || 'SAFE-RECORD')}
              </span>
              ${riskBadgeHtml(i.severity_level)}
              <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                ${escapeHtml(formatIncidentType(i.incident_type))}
              </span>
              <span class="text-xs text-slate-500 dark:text-slate-400">
                Reported ${formatDate(i.incident_date)}
              </span>
            </div>

            <h3 class="font-display text-lg font-bold text-slate-900 dark:text-white">
              ${escapeHtml(i.participant_name)}
              ${i.case_number ? `<span class="text-sm font-mono font-normal text-slate-500 ml-1">(${escapeHtml(i.case_number)})</span>` : ''}
            </h3>

            <p class="text-sm font-semibold text-slate-800 dark:text-slate-200">${escapeHtml(i.incident_summary)}</p>
            <p class="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">${escapeHtml(i.incident_details)}</p>

            <div class="flex flex-wrap items-center gap-4 pt-2 text-xs text-slate-500 dark:text-slate-400">
              <span class="inline-flex items-center gap-1.5">
                <i data-lucide="calendar-clock" class="w-3.5 h-3.5 text-rose-500"></i>
                Next Action Due: <strong class="text-slate-800 dark:text-slate-200">${formatDate(i.next_action_date)}</strong>
              </span>
              ${i.acknowledged_at ? `
              <span class="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                <i data-lucide="check-circle-2" class="w-3.5 h-3.5"></i>
                Acknowledged ${formatDate(i.acknowledged_at)}
              </span>` : ''}
            </div>
          </div>

          <div class="shrink-0 flex items-center gap-2">
            ${i.status === 'open' ? `
            <form method="POST" action="/safeguarding/acknowledge">
              <input type="hidden" name="id" value="${escapeHtml(i.id)}">
              <button type="submit"
                      class="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md shadow-emerald-600/20 transition">
                <i data-lucide="check-circle-2" class="w-4 h-4"></i>
                Acknowledge &amp; Engage Protocol
              </button>
            </form>
            ` : `
            <span class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-xs font-bold">
              <i data-lucide="shield-check" class="w-4 h-4"></i> ACKNOWLEDGED
            </span>
            `}
          </div>
        </div>
      </div>
      `).join('')}
    </div>
    ` : ''}

    ${tab === 'safety-plans' ? `
    <!-- TAB: EMERGENCY SAFETY PLANS -->
    <div class="fi-card p-6 fi-animate-in">
      <h2 class="font-display text-lg font-bold text-slate-900 dark:text-white mb-1">Active Emergency Safety Plans</h2>
      <p class="text-xs text-slate-500 dark:text-slate-400 mb-6">Immediate protective placements, statutory referrals, and 72-hour welfare verification checklists.</p>

      <div class="p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/70 space-y-3">
        <div class="flex items-center justify-between">
          <div class="font-semibold text-sm text-slate-900 dark:text-white">Tafadzwa Chidzero — Emergency Foster Safety Plan</div>
          ${riskBadgeHtml('critical')}
        </div>
        <p class="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
          Child placed in vetted kinship safe accommodation. School authorities briefed on restricted pickup authorization. Department of Social Development statutory officer notified.
        </p>
        <div class="flex flex-wrap gap-2 pt-1">
          <span class="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-xs font-semibold">✓ Safe Placement Verified</span>
          <span class="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-xs font-semibold">✓ Medical Screening Booked</span>
          <span class="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 text-xs font-semibold">⏳ 24h Welfare Check Pending</span>
        </div>
      </div>
    </div>
    ` : ''}

    ${tab === 'confidentiality' ? `
    <!-- TAB: ENHANCED CONFIDENTIALITY REGISTER -->
    <div class="fi-card p-6 fi-animate-in">
      <div class="flex items-center gap-3 mb-4">
        <div class="w-10 h-10 rounded-xl bg-slate-900 dark:bg-slate-800 text-white flex items-center justify-center">
          <i data-lucide="lock-keyhole" class="w-5 h-5"></i>
        </div>
        <div>
          <h2 class="font-display text-lg font-bold text-slate-900 dark:text-white">Enhanced Confidentiality Register</h2>
          <p class="text-xs text-slate-500 dark:text-slate-400">Records locked to Named Focal Persons with zero System Administrator visibility (BR-05).</p>
        </div>
      </div>

      <div class="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 text-sm text-slate-600 dark:text-slate-300">
        All ${incidents.length} safeguarding incident record(s) are currently protected under Row-Level Security (RLS) and audited on every read/write event.
      </div>
    </div>
    ` : ''}
  `;

  return renderPortalShell({
    title: 'Safeguarding Desk',
    session,
    sidebarSections,
    contentHtml,
  });
}

module.exports = { renderSafeguardingView };
