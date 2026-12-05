/**
 * FI-CMIS Social Caseworker Portal View (/casework)
 * Features:
 *  - Personalized greeting & KPI overview cards
 *  - Live search & risk-level filtering (Alpine.js)
 *  - Slide-over Case Quick-Inspect Drawer
 *  - Color-coded 4-Section Structured Case Note Composer & Timeline Feed
 *  - Interactive Task Worklist with completion progress bar
 *  - Referral Partner Cards with visual coordination stepper
 */

const { renderPortalShell } = require('../layout');
const {
  escapeHtml,
  formatDate,
  daysUntil,
  formatStream,
  getInitials,
  riskBadgeHtml,
  statusBadgeHtml,
} = require('../helpers');

function renderCaseworkerView({ session, tab = 'cases', cases = [], notes = [], tasks = [], noteTypes = [] }) {
  const highRiskCount = cases.filter(c => ['high', 'critical'].includes(String(c.risk_level).toLowerCase())).length;
  const pendingTasks = tasks.filter(t => String(t.status).toLowerCase() !== 'completed');
  const completedTasks = tasks.filter(t => String(t.status).toLowerCase() === 'completed');
  const taskCompletionPct = tasks.length > 0 ? Math.round((completedTasks.length / tasks.length) * 100) : 100;

  const firstName = (session.user.name || 'Caseworker').split(' ')[0];

  const sidebarSections = [
    {
      title: 'Casework Workspace',
      items: [
        { label: 'Assigned Cases', href: '/casework?tab=cases', icon: 'folder-heart', active: tab === 'cases', badge: cases.length },
        { label: 'Visits & Notes', href: '/casework?tab=notes', icon: 'file-pen-line', active: tab === 'notes', badge: notes.length },
        {
          label: 'Worklist & Tasks',
          href: '/casework?tab=worklist',
          icon: 'check-square',
          active: tab === 'worklist',
          badge: pendingTasks.length,
          badgeColor: pendingTasks.length > 0 ? 'bg-amber-500 text-slate-950' : 'bg-emerald-600 text-white',
        },
      ],
    },
    {
      title: 'Services & Care Network',
      items: [
        { label: 'Outbound Referrals', href: '/casework?tab=referrals', icon: 'share-2', active: tab === 'referrals', badge: 2 },
      ],
    },
  ];

  // Prepare safe JSON payload for Alpine case drawer
  const safeCasesJson = JSON.stringify(cases.map(c => ({
    id: c.id,
    case_number: c.case_number,
    participant_name: c.participant_name,
    upn: c.unique_participant_number || '',
    sex: c.sex === 'female' ? 'Female' : 'Male',
    dob: formatDate(c.date_of_birth),
    stream: formatStream(c.programme_stream),
    risk: String(c.risk_level || 'low').toLowerCase(),
    status: c.status,
    opening_date: formatDate(c.opening_date),
    review_due: formatDate(c.review_due_date),
    days_left: daysUntil(c.review_due_date),
  }))).replace(/</g, '\\u003c');

  const contentHtml = `
    <!-- Page Hero Header -->
    <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-7 fi-animate-in">
      <div>
        <div class="inline-flex items-center gap-2 text-xs font-semibold text-blue-600 dark:text-blue-400 mb-1">
          <i data-lucide="sparkles" class="w-3.5 h-3.5"></i>
          Social Caseworker Workspace
        </div>
        <h1 class="font-display text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white">
          Welcome back, ${escapeHtml(firstName)}
        </h1>
        <p class="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Manage assigned child &amp; family cases, structured clinical notes, and daily field priorities.
        </p>
      </div>
      <div class="flex items-center gap-2.5">
        <a href="/casework?tab=notes#note-composer"
           class="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-sm font-semibold shadow-md shadow-blue-600/20 transition">
          <i data-lucide="plus-circle" class="w-4 h-4"></i>
          Record Case Note
        </a>
      </div>
    </div>

    <!-- KPI Metric Strip -->
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-7">
      <div class="fi-card fi-card-hover p-5 fi-animate-in fi-stagger-1">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Active Cases</span>
          <div class="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center">
            <i data-lucide="folder-heart" class="w-5 h-5"></i>
          </div>
        </div>
        <div class="mt-3 flex items-baseline gap-2">
          <span class="font-display text-3xl font-extrabold text-slate-900 dark:text-white">${cases.length}</span>
          <span class="text-xs font-medium text-emerald-600 dark:text-emerald-400">of 25 max load</span>
        </div>
      </div>

      <div class="fi-card fi-card-hover p-5 fi-animate-in fi-stagger-2">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold uppercase tracking-wider text-slate-400">High / Critical Risk</span>
          <div class="w-9 h-9 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center">
            <i data-lucide="shield-alert" class="w-5 h-5"></i>
          </div>
        </div>
        <div class="mt-3 flex items-baseline gap-2">
          <span class="font-display text-3xl font-extrabold text-rose-600 dark:text-rose-400">${highRiskCount}</span>
          <span class="text-xs font-medium text-slate-500 dark:text-slate-400">priority follow-up</span>
        </div>
      </div>

      <div class="fi-card fi-card-hover p-5 fi-animate-in fi-stagger-3">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Pending Tasks</span>
          <div class="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center">
            <i data-lucide="clock-4" class="w-5 h-5"></i>
          </div>
        </div>
        <div class="mt-3 flex items-baseline gap-2">
          <span class="font-display text-3xl font-extrabold text-slate-900 dark:text-white">${pendingTasks.length}</span>
          <span class="text-xs font-medium text-slate-500 dark:text-slate-400">${taskCompletionPct}% done</span>
        </div>
      </div>

      <div class="fi-card fi-card-hover p-5 fi-animate-in fi-stagger-4">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Recent Notes</span>
          <div class="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400 flex items-center justify-center">
            <i data-lucide="file-text" class="w-5 h-5"></i>
          </div>
        </div>
        <div class="mt-3 flex items-baseline gap-2">
          <span class="font-display text-3xl font-extrabold text-slate-900 dark:text-white">${notes.length}</span>
          <span class="text-xs font-medium text-teal-600 dark:text-teal-400">4-section compliant</span>
        </div>
      </div>
    </div>

    ${tab === 'cases' ? `
    <!-- TAB: ASSIGNED CASES WITH LIVE SEARCH, FILTER & SLIDE-OVER DRAWER -->
    <script>window.__FI_CASES__ = ${safeCasesJson};</script>
    <div x-data="{
      search: '',
      riskFilter: 'all',
      selectedCase: null,
      cases: window.__FI_CASES__ || [],
      matches(c) {
        const q = this.search.trim().toLowerCase();
        const riskOk = this.riskFilter === 'all' || c.risk === this.riskFilter;
        const textOk = !q || c.case_number.toLowerCase().includes(q) || c.participant_name.toLowerCase().includes(q) || c.stream.toLowerCase().includes(q);
        return riskOk && textOk;
      }
    }" class="fi-card overflow-hidden fi-animate-in">

      <!-- Toolbar -->
      <div class="p-5 border-b border-slate-200/80 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 class="font-display text-lg font-bold text-slate-900 dark:text-white">Assigned Active Child &amp; Family Cases</h2>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Click any case row to inspect full participant summary &amp; quick actions.</p>
        </div>

        <div class="flex flex-wrap items-center gap-2.5">
          <!-- Instant Search -->
          <div class="relative">
            <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"></i>
            <input type="text" x-model="search" data-fi-search placeholder="Search cases... (press /)"
                   class="pl-9 pr-3 py-2 w-56 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 outline-none">
          </div>

          <!-- Risk Filter Pills -->
          <div class="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold">
            <button @click="riskFilter = 'all'" :class="riskFilter === 'all' ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'" class="px-2.5 py-1 rounded-lg transition">All</button>
            <button @click="riskFilter = 'critical'" :class="riskFilter === 'critical' ? 'bg-rose-600 text-white shadow-sm' : 'text-slate-500 hover:text-rose-600'" class="px-2.5 py-1 rounded-lg transition">Critical</button>
            <button @click="riskFilter = 'high'" :class="riskFilter === 'high' ? 'bg-amber-500 text-slate-950 shadow-sm' : 'text-slate-500 hover:text-amber-600'" class="px-2.5 py-1 rounded-lg transition">High</button>
            <button @click="riskFilter = 'medium'" :class="riskFilter === 'medium' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-500 hover:text-blue-600'" class="px-2.5 py-1 rounded-lg transition">Medium</button>
          </div>
        </div>
      </div>

      <!-- Table -->
      <div class="overflow-x-auto">
        <table class="w-full text-left border-collapse">
          <thead>
            <tr class="bg-slate-50/80 dark:bg-slate-800/50 border-b border-slate-200/80 dark:border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <th class="py-3.5 px-5">Case &amp; Participant</th>
              <th class="py-3.5 px-4">Programme Stream</th>
              <th class="py-3.5 px-4">Risk Level</th>
              <th class="py-3.5 px-4">Status</th>
              <th class="py-3.5 px-4">Review Due</th>
              <th class="py-3.5 px-5 text-right">Inspect</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-200/70 dark:divide-slate-800/80 text-sm">
            ${cases.map((c, idx) => {
              const dLeft = daysUntil(c.review_due_date);
              let dueChip = `<span class="text-xs text-slate-500 dark:text-slate-400">${formatDate(c.review_due_date)}</span>`;
              if (dLeft !== null && dLeft < 0) {
                dueChip = `<div class="text-xs font-semibold text-rose-600 dark:text-rose-400">${formatDate(c.review_due_date)}</div><div class="text-[11px] text-rose-500">Overdue by ${Math.abs(dLeft)}d</div>`;
              } else if (dLeft !== null && dLeft <= 10) {
                dueChip = `<div class="text-xs font-semibold text-amber-600 dark:text-amber-400">${formatDate(c.review_due_date)}</div><div class="text-[11px] text-amber-500">Due in ${dLeft}d</div>`;
              } else if (dLeft !== null) {
                dueChip = `<div class="text-xs font-medium text-slate-700 dark:text-slate-300">${formatDate(c.review_due_date)}</div><div class="text-[11px] text-slate-400">In ${dLeft} days</div>`;
              }
              return `
              <tr x-show="matches(cases[${idx}])"
                  @click="selectedCase = cases[${idx}]"
                  class="group hover:bg-blue-50/40 dark:hover:bg-blue-950/25 cursor-pointer transition">
                <td class="py-4 px-5">
                  <div class="flex items-center gap-3">
                    <div class="w-9 h-9 rounded-full bg-gradient-to-br from-slate-700 to-slate-900 dark:from-blue-600 dark:to-indigo-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
                      ${escapeHtml(getInitials(c.participant_name))}
                    </div>
                    <div>
                      <div class="font-semibold text-slate-900 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400 transition">
                        ${escapeHtml(c.participant_name)}
                      </div>
                      <div class="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                        <span class="font-mono font-semibold text-slate-700 dark:text-slate-300">${escapeHtml(c.case_number)}</span>
                        <span>•</span>
                        <span>${c.sex === 'female' ? 'Female' : 'Male'}</span>
                        <span>•</span>
                        <span>DOB ${formatDate(c.date_of_birth)}</span>
                      </div>
                    </div>
                  </div>
                </td>
                <td class="py-4 px-4">
                  <span class="inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700">
                    ${escapeHtml(formatStream(c.programme_stream))}
                  </span>
                </td>
                <td class="py-4 px-4">${riskBadgeHtml(c.risk_level)}</td>
                <td class="py-4 px-4">${statusBadgeHtml(c.status)}</td>
                <td class="py-4 px-4">${dueChip}</td>
                <td class="py-4 px-5 text-right">
                  <button type="button" class="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 group-hover:bg-blue-600 group-hover:text-white transition">
                    Details <i data-lucide="chevron-right" class="w-3.5 h-3.5"></i>
                  </button>
                </td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>

      <!-- Slide-Over Case Detail Drawer -->
      <template x-teleport="body">
      <div x-show="selectedCase" x-cloak class="fixed inset-0 z-50 flex justify-end">
        <div @click="selectedCase = null" class="fixed inset-0 bg-slate-950/50 backdrop-blur-xs"></div>
        <div class="relative w-full max-w-md bg-white dark:bg-slate-900 h-full shadow-2xl border-l border-slate-200 dark:border-slate-800 flex flex-col z-10 overflow-y-auto">
          <div class="p-6 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between">
            <div>
              <span class="text-xs font-mono font-bold text-blue-600 dark:text-blue-400" x-text="selectedCase?.case_number"></span>
              <h3 class="font-display text-xl font-extrabold text-slate-900 dark:text-white mt-0.5" x-text="selectedCase?.participant_name"></h3>
              <p class="text-xs text-slate-500 mt-1" x-text="selectedCase?.upn"></p>
            </div>
            <button @click="selectedCase = null" class="p-2 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800">
              <i data-lucide="x" class="w-4 h-4"></i>
            </button>
          </div>

          <div class="p-6 space-y-5 flex-1">
            <div class="grid grid-cols-2 gap-3">
              <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/60">
                <div class="text-[11px] font-semibold uppercase text-slate-400">Risk Level</div>
                <div class="text-sm font-bold uppercase mt-1" :class="selectedCase?.risk === 'critical' ? 'text-rose-600' : (selectedCase?.risk === 'high' ? 'text-amber-600' : 'text-blue-600')" x-text="selectedCase?.risk"></div>
              </div>
              <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/60">
                <div class="text-[11px] font-semibold uppercase text-slate-400">Case Status</div>
                <div class="text-sm font-bold text-slate-800 dark:text-slate-100 mt-1" x-text="selectedCase?.status"></div>
              </div>
              <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/60">
                <div class="text-[11px] font-semibold uppercase text-slate-400">Date of Birth</div>
                <div class="text-sm font-semibold text-slate-800 dark:text-slate-100 mt-1" x-text="selectedCase?.dob"></div>
              </div>
              <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/60">
                <div class="text-[11px] font-semibold uppercase text-slate-400">Next Review Due</div>
                <div class="text-sm font-semibold text-slate-800 dark:text-slate-100 mt-1" x-text="selectedCase?.review_due"></div>
              </div>
            </div>

            <div class="p-4 rounded-xl bg-blue-50/70 dark:bg-blue-950/40 border border-blue-200/70 dark:border-blue-800/60">
              <div class="text-xs font-bold text-blue-700 dark:text-blue-300 uppercase tracking-wider">Programme Stream</div>
              <div class="text-sm font-semibold text-slate-900 dark:text-white mt-1" x-text="selectedCase?.stream"></div>
              <div class="text-xs text-slate-500 dark:text-slate-400 mt-1">Opened on <span x-text="selectedCase?.opening_date"></span></div>
            </div>
          </div>

          <div class="p-5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80 flex gap-2.5">
            <a href="/casework?tab=notes#note-composer"
               class="flex-1 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-center text-sm font-semibold transition">
              + Record Structured Note
            </a>
            <button @click="selectedCase = null"
                    class="px-4 py-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-200">
              Close
            </button>
          </div>
        </div>
      </div>
      </template>
    </div>
    ` : ''}

    ${tab === 'notes' ? `
    <!-- TAB: STRUCTURED 4-SECTION CASE NOTES -->
    <div id="note-composer" class="fi-card p-6 mb-7 fi-animate-in" x-data="{ obs: '', stmt: '', assess: '', plan: '' }">
      <div class="flex items-center justify-between mb-5">
        <div>
          <span class="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
            <i data-lucide="file-check-2" class="w-3.5 h-3.5"></i> FR-039 / FR-040 Compliant
          </span>
          <h2 class="font-display text-lg font-bold text-slate-900 dark:text-white mt-0.5">Record 4-Section Structured Case Note</h2>
        </div>
        <span class="hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200/70 dark:border-amber-800/60">
          <i data-lucide="lock" class="w-3.5 h-3.5"></i> Auto-locks after 48h
        </span>
      </div>

      <form method="POST" action="/casework/add-note" class="space-y-5">
        <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">Select Case</label>
            <select name="caseId" required class="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm focus:border-blue-500 outline-none">
              ${cases.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.case_number)} — ${escapeHtml(c.participant_name)}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">Note Type</label>
            <select name="noteTypeId" required class="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm focus:border-blue-500 outline-none">
              ${noteTypes.map(nt => `<option value="${escapeHtml(nt.id)}">${escapeHtml(nt.name)}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">Location / Setting</label>
            <input type="text" name="location" placeholder="e.g. Highfield Home Visit, Clinic" required
                   class="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm focus:border-blue-500 outline-none">
          </div>
        </div>

        <div>
          <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">Interaction Summary Headline</label>
          <input type="text" name="summary" placeholder="Concise headline of the visit or session" required
                 class="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm focus:border-blue-500 outline-none">
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div class="p-4 rounded-xl bg-blue-50/50 dark:bg-blue-950/25 border border-blue-200/70 dark:border-blue-900/60">
            <div class="flex items-center justify-between mb-1.5">
              <label class="text-xs font-bold text-blue-700 dark:text-blue-300">1. Factual Observations</label>
              <span class="text-[11px] text-slate-400" x-text="obs.length + ' chars'"></span>
            </div>
            <textarea name="factualObservations" x-model="obs" rows="3" required placeholder="Objective, non-judgmental facts observed..."
                      class="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-blue-200/80 dark:border-slate-700 text-sm outline-none focus:border-blue-500"></textarea>
          </div>

          <div class="p-4 rounded-xl bg-teal-50/50 dark:bg-teal-950/25 border border-teal-200/70 dark:border-teal-900/60">
            <div class="flex items-center justify-between mb-1.5">
              <label class="text-xs font-bold text-teal-700 dark:text-teal-300">2. Participant Statements</label>
              <span class="text-[11px] text-slate-400" x-text="stmt.length + ' chars'"></span>
            </div>
            <textarea name="participantStatements" x-model="stmt" rows="3" required placeholder="Exact quotes or reported statements from child/caregiver..."
                      class="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-teal-200/80 dark:border-slate-700 text-sm outline-none focus:border-teal-500"></textarea>
          </div>

          <div class="p-4 rounded-xl bg-indigo-50/50 dark:bg-indigo-950/25 border border-indigo-200/70 dark:border-indigo-900/60">
            <div class="flex items-center justify-between mb-1.5">
              <label class="text-xs font-bold text-indigo-700 dark:text-indigo-300">3. Professional Assessment</label>
              <span class="text-[11px] text-slate-400" x-text="assess.length + ' chars'"></span>
            </div>
            <textarea name="professionalAssessment" x-model="assess" rows="3" required placeholder="Clinical/casework analysis of risk, progress, and needs..."
                      class="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-indigo-200/80 dark:border-slate-700 text-sm outline-none focus:border-indigo-500"></textarea>
          </div>

          <div class="p-4 rounded-xl bg-emerald-50/50 dark:bg-emerald-950/25 border border-emerald-200/70 dark:border-emerald-900/60">
            <div class="flex items-center justify-between mb-1.5">
              <label class="text-xs font-bold text-emerald-700 dark:text-emerald-300">4. Planned Action &amp; Next Steps</label>
              <span class="text-[11px] text-slate-400" x-text="plan.length + ' chars'"></span>
            </div>
            <textarea name="plannedAction" x-model="plan" rows="3" required placeholder="Agreed actions, assigned responsibilities, timelines..."
                      class="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-emerald-200/80 dark:border-slate-700 text-sm outline-none focus:border-emerald-500"></textarea>
          </div>
        </div>

        <div class="flex justify-end">
          <button type="submit"
                  class="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-sm font-semibold shadow-md shadow-blue-600/20 transition">
            <i data-lucide="save" class="w-4 h-4"></i>
            Save Structured Case Note
          </button>
        </div>
      </form>
    </div>

    <!-- Recent Notes Timeline -->
    <div class="space-y-4 fi-animate-in">
      <div class="flex items-center justify-between">
        <h2 class="font-display text-lg font-bold text-slate-900 dark:text-white">Casework Documentation Timeline</h2>
        <span class="text-xs text-slate-500 dark:text-slate-400">${notes.length} recent records</span>
      </div>

      ${notes.map(n => `
      <article class="fi-card p-6">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-200/70 dark:border-slate-800">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-mono text-xs font-bold px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-slate-800 text-white">${escapeHtml(n.case_number)}</span>
            <span class="font-semibold text-sm text-slate-900 dark:text-white">${escapeHtml(n.participant_name)}</span>
            <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200/70 dark:border-blue-800/60">
              ${escapeHtml(n.note_type_name)}
            </span>
          </div>
          <div class="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
            <span class="inline-flex items-center gap-1"><i data-lucide="calendar" class="w-3.5 h-3.5"></i> ${formatDate(n.note_date)}</span>
            <span class="inline-flex items-center gap-1"><i data-lucide="map-pin" class="w-3.5 h-3.5"></i> ${escapeHtml(n.location)}</span>
            ${n.is_locked
              ? `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-semibold bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200/70 dark:border-rose-800/60"><i data-lucide="lock" class="w-3 h-3"></i> Locked (48h)</span>`
              : `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/60"><i data-lucide="pencil" class="w-3 h-3"></i> Editable</span>`
            }
          </div>
        </div>

        <h3 class="font-display font-bold text-base text-slate-900 dark:text-white mt-4 mb-4">${escapeHtml(n.summary)}</h3>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5 text-sm">
          <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border-l-4 border-blue-500">
            <div class="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400 mb-1">1. Factual Observations</div>
            <p class="text-slate-700 dark:text-slate-300 leading-relaxed">${escapeHtml(n.factual_observations)}</p>
          </div>
          <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border-l-4 border-teal-500">
            <div class="text-[11px] font-bold uppercase tracking-wider text-teal-600 dark:text-teal-400 mb-1">2. Participant Statements</div>
            <p class="text-slate-700 dark:text-slate-300 italic leading-relaxed">${escapeHtml(n.participant_statements)}</p>
          </div>
          <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border-l-4 border-indigo-500">
            <div class="text-[11px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 mb-1">3. Professional Assessment</div>
            <p class="text-slate-700 dark:text-slate-300 leading-relaxed">${escapeHtml(n.professional_assessment)}</p>
          </div>
          <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border-l-4 border-emerald-500">
            <div class="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 mb-1">4. Planned Action</div>
            <p class="text-slate-700 dark:text-slate-300 leading-relaxed">${escapeHtml(n.planned_action)}</p>
          </div>
        </div>
      </article>
      `).join('')}
    </div>
    ` : ''}

    ${tab === 'worklist' ? `
    <!-- TAB: PERSONAL WORKLIST & TASKS -->
    <div class="fi-card p-6 fi-animate-in">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <div>
          <h2 class="font-display text-lg font-bold text-slate-900 dark:text-white">Personal Action Worklist &amp; Appointments (FR-049)</h2>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Prioritized by urgency and due date so nothing slips through the cracks.</p>
        </div>
        <div class="w-full sm:w-56">
          <div class="flex justify-between text-xs font-semibold mb-1.5">
            <span class="text-slate-500 dark:text-slate-400">Completion Progress</span>
            <span class="text-blue-600 dark:text-blue-400">${taskCompletionPct}%</span>
          </div>
          <div class="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div class="h-full rounded-full bg-gradient-to-r from-blue-500 to-emerald-500 transition-all duration-500" style="width: ${taskCompletionPct}%"></div>
          </div>
        </div>
      </div>

      <div class="space-y-3">
        ${tasks.map(t => {
          const isDone = String(t.status).toLowerCase() === 'completed';
          return `
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-2xl border ${isDone ? 'bg-slate-50/70 dark:bg-slate-800/30 border-slate-200/60 dark:border-slate-800 opacity-75' : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700/80 hover:border-blue-400'} transition">
            <div class="flex items-start gap-3.5">
              <div class="mt-0.5 w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${isDone ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600' : (t.priority === 'critical' ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-600' : 'bg-amber-100 dark:bg-amber-950/60 text-amber-600')}">
                <i data-lucide="${isDone ? 'check-circle-2' : 'bell-ring'}" class="w-4 h-4"></i>
              </div>
              <div>
                <div class="flex flex-wrap items-center gap-2">
                  <span class="font-semibold text-sm ${isDone ? 'line-through text-slate-400' : 'text-slate-900 dark:text-white'}">${escapeHtml(t.title)}</span>
                  ${riskBadgeHtml(t.priority)}
                </div>
                <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">${escapeHtml(t.description || '')}</p>
                <div class="flex items-center gap-3 mt-2 text-xs text-slate-500 dark:text-slate-400">
                  <span class="font-mono font-semibold text-slate-700 dark:text-slate-300">${escapeHtml(t.case_number)}</span>
                  <span>•</span>
                  <span>${escapeHtml(t.participant_name)}</span>
                  <span>•</span>
                  <span class="inline-flex items-center gap-1"><i data-lucide="calendar" class="w-3 h-3"></i> Due ${formatDate(t.due_date)}</span>
                </div>
              </div>
            </div>

            <div class="shrink-0">
              ${!isDone ? `
              <form method="POST" action="/casework/complete-task">
                <input type="hidden" name="taskId" value="${escapeHtml(t.id)}">
                <button type="submit"
                        class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition">
                  <i data-lucide="check" class="w-3.5 h-3.5"></i> Mark Complete
                </button>
              </form>
              ` : `
              <span class="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-xs font-semibold">
                <i data-lucide="check-check" class="w-3.5 h-3.5"></i> Completed
              </span>
              `}
            </div>
          </div>`;
        }).join('')}
      </div>
    </div>
    ` : ''}

    ${tab === 'referrals' ? `
    <!-- TAB: OUTBOUND REFERRALS -->
    <div class="space-y-5 fi-animate-in">
      <div class="flex items-start gap-3 p-4 rounded-2xl bg-blue-50/90 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800/70 text-blue-800 dark:text-blue-200 text-sm">
        <i data-lucide="shield-check" class="w-5 h-5 shrink-0 mt-0.5 text-blue-600 dark:text-blue-400"></i>
        <div>
          <strong>Consent-Gated Data Sharing Active (Section 5.3 &amp; Step 9):</strong> Outbound referrals automatically filter confidential narrative fields based on verified participant consent authorizations.
        </div>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <!-- Referral Card 1 -->
        <div class="fi-card fi-card-hover p-6">
          <div class="flex items-start justify-between gap-3">
            <div>
              <span class="text-xs font-bold uppercase tracking-wider text-teal-600 dark:text-teal-400">Clinical Trauma Support</span>
              <h3 class="font-display text-lg font-bold text-slate-900 dark:text-white mt-0.5">Harare Trauma Counselling Centre</h3>
              <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">Case <span class="font-mono font-semibold">CAS-HRE-2026-001</span> • Rudo Moyo</p>
            </div>
            ${riskBadgeHtml('high')}
          </div>

          <div class="mt-6">
            <div class="flex items-center justify-between text-[11px] font-semibold text-slate-500 mb-2">
              <span class="text-emerald-600">Referred</span>
              <span class="text-emerald-600">Accepted</span>
              <span class="text-emerald-600">Scheduled</span>
              <span class="text-emerald-600 font-bold">Service Received</span>
            </div>
            <div class="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div class="h-full w-full rounded-full bg-gradient-to-r from-teal-500 to-emerald-500"></div>
            </div>
          </div>
        </div>

        <!-- Referral Card 2 -->
        <div class="fi-card fi-card-hover p-6">
          <div class="flex items-start justify-between gap-3">
            <div>
              <span class="text-xs font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">Therapeutic Food Assessment</span>
              <h3 class="font-display text-lg font-bold text-slate-900 dark:text-white mt-0.5">Highfield Polyclinic Nutrition Unit</h3>
              <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">Case <span class="font-mono font-semibold">CAS-HRE-2026-003</span> • Tafadzwa Chidzero</p>
            </div>
            ${riskBadgeHtml('critical')}
          </div>

          <div class="mt-6">
            <div class="flex items-center justify-between text-[11px] font-semibold text-slate-500 mb-2">
              <span class="text-blue-600">Referred</span>
              <span class="text-blue-600">Accepted</span>
              <span class="text-blue-600 font-bold">Scheduled</span>
              <span>Service Received</span>
            </div>
            <div class="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div class="h-full w-3/4 rounded-full bg-gradient-to-r from-blue-500 to-indigo-500"></div>
            </div>
          </div>
        </div>
      </div>
    </div>
    ` : ''}
  `;

  return renderPortalShell({
    title: 'Caseworker Portal',
    session,
    sidebarSections,
    contentHtml,
  });
}

module.exports = { renderCaseworkerView };
