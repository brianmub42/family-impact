/**
 * Web Portal Shell Service for FI-CMIS
 * Compliant with Step 16 (Corporate Trust Preset, Role-Scoped Navigation & Separation of Duties)
 */

class PortalShellService {
  constructor(rbacEngine) {
    this.rbac = rbacEngine;
  }

  /**
   * Corporate Trust Theme Preset tokens
   */
  getThemeTokens() {
    return {
      preset: 'Corporate Trust',
      colors: {
        primary: '#0f172a',      // Deep Navy
        secondary: '#1e293b',    // Slate Navy
        accent: '#2563eb',       // Trust Blue
        background: '#f8fafc',   // Crisp Off-White
        surface: '#ffffff',
        border: '#cbd5e1',       // Slate border
        textPrimary: '#0f172a',
        textSecondary: '#64748b',
        danger: '#dc2626',
        warning: '#d97706',
        success: '#16a34a',
      },
      borderRadius: '6px',
      density: 'high-density',
    };
  }

  /**
   * Generate role-scoped portal navigation structure (FR-086, Section 9)
   * 
   * @param {Object} params
   * @param {Object} params.user Authenticated staff user
   * @returns {Object} Portal navigation structure and active modules
   */
  getPortalNavigation({ user }) {
    if (!user || !user.role) {
      throw new Error('Authenticated user with valid role required for portal navigation.');
    }

    const theme = this.getThemeTokens();
    const navItems = [];
    const restrictedPaths = [];

    // System Administrator
    if (user.role === 'system_administrator') {
      navItems.push(
        { section: 'Administration', title: 'Reference Configuration', path: '/admin/config', icon: 'settings' },
        { section: 'Administration', title: 'User & Access Accounts', path: '/admin/users', icon: 'users' },
        { section: 'Administration', title: 'Device Security & Wipe', path: '/admin/devices', icon: 'smartphone' },
        { section: 'Data Governance', title: 'Data Quality Workbench', path: '/admin/data-quality', icon: 'shield-check' },
        { section: 'Data Governance', title: 'Historical CSV Import', path: '/admin/import', icon: 'upload-cloud' }
      );

      // Hard Separation of Duties: Admin strictly forbidden from case narratives & individual case notes
      restrictedPaths.push('/cases/narrative', '/cases/notes', '/participants/notes');
    }

    // Case Supervisor
    else if (user.role === 'case_supervisor') {
      navItems.push(
        { section: 'Supervision', title: 'Supervisor Dashboard', path: '/dashboard/supervisor', icon: 'layout-dashboard' },
        { section: 'Supervision', title: 'Team Caseload & Worklist', path: '/supervision/worklist', icon: 'clipboard-list' },
        { section: 'Supervision', title: 'Pending Case Approvals', path: '/supervision/approvals', icon: 'check-square' },
        { section: 'Supervision', title: 'Supervision Sessions', path: '/supervision/sessions', icon: 'users' },
        { section: 'Safeguarding', title: 'Active Safeguarding Alerts', path: '/safeguarding/alerts', icon: 'alert-triangle' },
        { section: 'Quality', title: 'Case Completeness Monitor', path: '/supervision/quality', icon: 'bar-chart-2' }
      );
    }

    // Social Worker / Caseworker
    else if (user.role === 'case_worker') {
      navItems.push(
        { section: 'Casework', title: 'Personal Worklist', path: '/worklist', icon: 'check-circle' },
        { section: 'Casework', title: 'Assigned Active Cases', path: '/cases', icon: 'folder' },
        { section: 'Casework', title: 'Case Plans & Goals', path: '/cases/plans', icon: 'target' },
        { section: 'Casework', title: 'Visits & Structured Notes', path: '/casework/notes', icon: 'file-text' },
        { section: 'Services', title: 'Outbound Referrals', path: '/referrals', icon: 'external-link' },
        { section: 'Overview', title: 'Social Worker Dashboard', path: '/dashboard/worker', icon: 'home' }
      );
    }

    // Management, M&E, or Board Viewer
    else if (['board_viewer', 'programme_manager', 'data_quality_officer'].includes(user.role)) {
      navItems.push(
        { section: 'Executive', title: 'Aggregate Management Dashboard', path: '/dashboard/management', icon: 'trending-up' },
        { section: 'Analysis', title: 'Outcome Change & Impact', path: '/analytics/outcomes', icon: 'pie-chart' },
        { section: 'Reporting', title: 'Data Export Center', path: '/reports/export', icon: 'download' }
      );

      if (user.role === 'data_quality_officer') {
        navItems.push(
          { section: 'Data Quality', title: 'Actionable DQ Workbench', path: '/admin/data-quality', icon: 'alert-circle' },
          { section: 'Data Quality', title: 'Historical CSV Import', path: '/admin/import', icon: 'upload-cloud' }
        );
      }

      // Board viewers strictly blocked from narratives
      if (user.role === 'board_viewer') {
        restrictedPaths.push('/cases/narrative', '/cases/notes', '/casework/notes');
      }
    }

    return {
      appName: 'FI-CMIS Web Portal',
      user: {
        id: user.id,
        name: user.name,
        role: user.role,
        team: user.team,
        geographyScope: user.geography_scope,
        programmeScope: user.programme_scope,
      },
      theme,
      navigation: navItems,
      restrictedPaths,
    };
  }

  /**
   * Validate navigation route access enforcing separation of duties
   */
  async canAccessPath({ user, path }) {
    if (!user) return false;

    // Hard rule: Administrators cannot view case narrative paths
    if (user.role === 'system_administrator') {
      if (path.includes('/narrative') || path.includes('/casework/notes') || path.includes('/notes')) {
        return {
          allowed: false,
          reason: 'Separation of Duties (Step 2): Administrators are strictly prohibited from accessing case narrative and casework note content.',
        };
      }
    }

    // Board viewers cannot view individual narratives
    if (user.role === 'board_viewer' && (path.includes('/narrative') || path.includes('/notes'))) {
      return {
        allowed: false,
        reason: 'Board Viewer role is strictly restricted to de-identified aggregate reports (Section 6.2 Tier 5).',
      };
    }

    return { allowed: true };
  }
}

module.exports = PortalShellService;
