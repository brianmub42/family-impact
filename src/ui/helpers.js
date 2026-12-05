/**
 * UI Formatting & Escaping Helpers for FI-CMIS
 */

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(d) {
  if (!d) return 'Pending';
  try {
    const dt = new Date(d);
    if (isNaN(dt.getTime())) return String(d);
    return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch {
    return String(d);
  }
}

function formatIsoDate(d) {
  if (!d) return '';
  try {
    return new Date(d).toISOString().split('T')[0];
  } catch {
    return '';
  }
}

function daysUntil(d) {
  if (!d) return null;
  const target = new Date(d);
  if (isNaN(target.getTime())) return null;
  const now = new Date();
  const diffMs = target.setHours(0, 0, 0, 0) - now.setHours(0, 0, 0, 0);
  return Math.round(diffMs / (1000 * 60 * 60 * 24));
}

function formatStream(code) {
  const map = {
    child_father_absence: 'Child & Father Absence',
    single_mother: 'Single Mother Support',
    family_strengthening: 'Family Strengthening',
    emergency_safeguarding: 'Emergency Safeguarding',
  };
  return map[code] || String(code || '').replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
}

function formatRole(role) {
  const map = {
    system_administrator: 'System Administrator',
    case_supervisor: 'Case Supervisor',
    case_worker: 'Social Caseworker',
    safeguarding_focal_person: 'Safeguarding Lead',
    board_viewer: 'Board Viewer',
    programme_manager: 'Programme Manager',
    data_quality_officer: 'Data Quality Officer',
  };
  return map[role] || role;
}

function getInitials(name) {
  if (!name) return 'FI';
  const cleaned = name.replace(/\(.*?\)/g, '').replace(/^Dr\.\s*/i, '').trim();
  const parts = cleaned.split(/\s+/);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || parts[0]?.[1] || '')).toUpperCase();
}

function riskBadgeHtml(level) {
  const lvl = String(level || 'low').toLowerCase();
  if (lvl === 'critical') {
    return `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/70">
      <span class="fi-pulse-dot text-rose-500"></span>CRITICAL
    </span>`;
  }
  if (lvl === 'high') {
    return `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70">
      <span class="w-1.5 h-1.5 rounded-full bg-amber-500"></span>HIGH
    </span>`;
  }
  if (lvl === 'medium' || lvl === 'moderate') {
    return `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800/70">
      <span class="w-1.5 h-1.5 rounded-full bg-blue-500"></span>${lvl.toUpperCase()}
    </span>`;
  }
  return `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70">
    <span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>${lvl.toUpperCase()}
  </span>`;
}

function statusBadgeHtml(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'closed' || s === 'disabled' || s === 'revoked') {
    return `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">${escapeHtml(status)}</span>`;
  }
  if (s === 'pending closure' || s === 'pending' || s === 'open') {
    return `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60">${escapeHtml(status)}</span>`;
  }
  return `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60">${escapeHtml(status)}</span>`;
}

module.exports = {
  escapeHtml,
  formatDate,
  formatIsoDate,
  daysUntil,
  formatStream,
  formatRole,
  getInitials,
  riskBadgeHtml,
  statusBadgeHtml,
};
