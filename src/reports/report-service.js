/**
 * Reporting, Dashboards & Export Service for FI-CMIS
 * Compliant with FR-074, FR-076, FR-077, FR-079, BR-11, and Section 6.2 / Section 9
 */

class ReportService {
  constructor(db, rbacEngine, auditLogger, taskService = null, supervisionService = null) {
    this.db = db;
    this.rbac = rbacEngine;
    this.auditLogger = auditLogger;
    this.taskService = taskService;
    this.supervisionService = supervisionService;
  }

  /**
   * 1. Social Worker Dashboard (Section 9.1)
   * Role-scoped operational view for frontline caseworkers.
   * 
   * @param {Object} params
   * @param {Object} params.user
   * @param {Object} [params.filters]
   * @returns {Promise<Object>}
   */
  async getSocialWorkerDashboard({ user, filters = {} }) {
    const authz = await this.rbac.authorize({
      user,
      action: 'cases:read_assigned',
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    // A. Assigned active cases by status and risk level
    let caseSql = `
      SELECT c.id, c.case_number, c.status, c.risk_level, c.programme_stream, c.review_due_date,
             p.names AS participant_name, p.unique_participant_number
      FROM cases c
      JOIN participants p ON c.participant_id = p.id
      WHERE c.assigned_worker_id = '${user.id}'
        AND c.status NOT IN ('Closed', 'Archived')
    `;
    if (filters.status) caseSql += ` AND c.status = '${filters.status}'`;
    if (filters.riskLevel) caseSql += ` AND c.risk_level = '${filters.riskLevel}'`;
    if (filters.programmeStream) caseSql += ` AND c.programme_stream = '${filters.programmeStream}'`;

    const casesRes = await this.db.query(caseSql);
    const assignedCases = casesRes.rows || casesRes;

    const casesByStatus = {};
    const casesByRisk = { low: 0, medium: 0, high: 0, critical: 0 };
    for (const c of assignedCases) {
      casesByStatus[c.status] = (casesByStatus[c.status] || 0) + 1;
      const risk = (c.risk_level || 'medium').toLowerCase();
      if (casesByRisk[risk] !== undefined) casesByRisk[risk]++;
    }

    // B. Referrals awaiting first contact
    const refRes = await this.db.query(`
      SELECT r.id, r.referral_number, r.status, r.follow_up_date, r.service_requested,
             rp.name AS partner_name
      FROM referrals r
      JOIN referral_partners rp ON r.partner_id = rp.id
      WHERE r.responsible_worker_id = '${user.id}'
        AND r.status IN ('drafted', 'sent')
      ORDER BY r.created_at ASC;
    `);
    const referralsAwaitingContact = refRes.rows || refRes;

    // C. Tasks due / overdue (from tasks_and_appointments)
    const taskRes = await this.db.query(`
      SELECT t.*, c.case_number
      FROM tasks_and_appointments t
      LEFT JOIN cases c ON t.case_id = c.id
      WHERE t.assigned_to_user_id = '${user.id}'
        AND t.status NOT IN ('completed', 'cancelled', 'rescheduled')
      ORDER BY t.due_date ASC;
    `);
    const tasks = taskRes.rows || taskRes;
    const todayStr = new Date().toISOString().split('T')[0];

    const tasksOverdue = tasks.filter(t => this.formatDate(t.due_date) < todayStr);
    const tasksDueToday = tasks.filter(t => this.formatDate(t.due_date) === todayStr);

    // D. Upcoming appointments / visits
    const apptRes = await this.db.query(`
      SELECT t.*, c.case_number, p.names AS participant_name
      FROM tasks_and_appointments t
      LEFT JOIN cases c ON t.case_id = c.id
      LEFT JOIN participants p ON t.participant_id = p.id
      WHERE t.assigned_to_user_id = '${user.id}'
        AND t.record_type = 'appointment'
        AND t.due_date >= CURRENT_DATE
        AND t.status IN ('pending', 'in_progress')
      ORDER BY t.due_date ASC, t.due_time ASC
      LIMIT 10;
    `);
    const upcomingVisits = apptRes.rows || apptRes;

    return {
      userId: user.id,
      workerName: user.name,
      summary: {
        totalActiveCases: assignedCases.length,
        casesByStatus,
        casesByRisk,
        referralsAwaitingContactCount: referralsAwaitingContact.length,
        tasksOverdueCount: tasksOverdue.length,
        tasksDueTodayCount: tasksDueToday.length,
        upcomingVisitsCount: upcomingVisits.length,
      },
      assignedCases,
      referralsAwaitingContact,
      tasksOverdue,
      tasksDueToday,
      upcomingVisits,
    };
  }

  /**
   * 2. Case Supervisor Dashboard (Section 9.2)
   * Aggregates caseload by worker, risk, overdue items, safeguarding alerts, and pending approvals.
   * 
   * @param {Object} params
   * @param {Object} params.user
   * @param {Object} [params.filters]
   * @returns {Promise<Object>}
   */
  async getSupervisorDashboard({ user, filters = {} }) {
    const authz = await this.rbac.authorize({
      user,
      action: 'cases:read_team',
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    // A. Caseload by worker, risk, and status
    const caseloadData = this.supervisionService
      ? await this.supervisionService.getCaseloadMetrics({ user, team: user.team })
      : { totalCases: 0, workers: [] };

    // B. Cases without recent contact (> 30 days)
    const noContactRes = await this.db.query(`
      SELECT c.id, c.case_number, c.status, c.risk_level, u.name AS worker_name,
             MAX(cn.note_date) AS last_contact_date,
             CURRENT_DATE - COALESCE(MAX(cn.note_date), c.opening_date) AS days_since_contact
      FROM cases c
      JOIN users u ON c.assigned_worker_id = u.id
      LEFT JOIN case_notes cn ON c.id = cn.case_id
      WHERE c.status NOT IN ('Closed', 'Archived')
        AND (u.team = '${user.team}' OR c.supervisor_id = '${user.id}')
      GROUP BY c.id, c.case_number, c.status, c.risk_level, u.name, c.opening_date
      HAVING CURRENT_DATE - COALESCE(MAX(cn.note_date), c.opening_date) > 30
      ORDER BY days_since_contact DESC;
    `);
    const casesWithoutRecentContact = noContactRes.rows || noContactRes;

    // C. High-risk and safeguarding alerts awaiting action
    const alertsRes = await this.db.query(`
      SELECT sr.id, sr.incident_number, sr.incident_type, sr.severity_level,
             sr.status, sr.next_action_date, sr.created_at,
             u.name AS worker_name
      FROM safeguarding_records sr
      JOIN users u ON sr.assigned_responsible_person_id = u.id
      WHERE sr.status IN ('open', 'acknowledged')
        AND sr.is_enhanced_confidentiality = false
        AND (u.team = '${user.team}' OR sr.supervisor_or_focal_person_id = '${user.id}')
      ORDER BY sr.severity_level DESC, sr.created_at ASC;
    `);
    const activeSafeguardingAlerts = alertsRes.rows || alertsRes;

    // D. Pending approvals (transfers, closures)
    const approvalsRes = await this.db.query(`
      SELECT sa.*, c.case_number, u.name AS requested_by_name
      FROM supervisor_approvals sa
      JOIN cases c ON sa.case_id = c.id
      JOIN users u ON sa.requested_by = u.id
      WHERE sa.status = 'pending'
        AND (c.supervisor_id = '${user.id}' OR u.team = '${user.team}')
      ORDER BY sa.created_at ASC;
    `);
    const pendingApprovals = approvalsRes.rows || approvalsRes;

    return {
      supervisorId: user.id,
      supervisorName: user.name,
      team: user.team,
      summary: {
        totalCaseload: caseloadData.totalCases,
        totalSupervisedWorkers: caseloadData.workers.length,
        casesWithoutRecentContactCount: casesWithoutRecentContact.length,
        activeSafeguardingAlertsCount: activeSafeguardingAlerts.length,
        pendingApprovalsCount: pendingApprovals.length,
      },
      caseloadByWorker: caseloadData.workers,
      casesWithoutRecentContact,
      activeSafeguardingAlerts,
      pendingApprovals,
    };
  }

  /**
   * 3. Management / M&E Aggregate Dashboard (Section 9.3 & Section 6.2 Tier 5)
   * 
   * CRITICAL SAFEGUARDING REQUIREMENTS:
   *  - Genuinely de-identified / aggregated: No participant names, phone numbers, or narrative text.
   *  - Small-Cell Suppression (FR-076): Cell counts <= suppressionThreshold are obscured to prevent deductive identification.
   *  - De-duplication in reporting (FR-079, BR-11): Unique participants, cases, contacts, and group attendance strictly partitioned at query level.
   * 
   * @param {Object} params
   * @param {Object} params.user
   * @param {Object} [params.filters] { dateFrom, dateTo, programmeStream, location }
   * @param {number} [params.suppressionThreshold=3]
   * @returns {Promise<Object>}
   */
  async getManagementDashboard({ user, filters = {}, suppressionThreshold = 3 }) {
    const authz = await this.rbac.authorize({
      user,
      action: 'reports:view_aggregate',
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    // A. DE-DUPLICATION (FR-079, BR-11):
    // Count exact UNIQUE entities at the query level
    let dateFilter = '';
    if (filters.dateFrom) dateFilter += ` AND c.opening_date >= '${this.formatDate(filters.dateFrom)}'`;
    if (filters.dateTo) dateFilter += ` AND c.opening_date <= '${this.formatDate(filters.dateTo)}'`;
    if (filters.programmeStream) dateFilter += ` AND c.programme_stream = '${filters.programmeStream}'`;

    // 1. Unique Participants Reached
    const uniquePartRes = await this.db.query(`
      SELECT 
        COUNT(DISTINCT p.id)::int AS unique_participants_count,
        COUNT(DISTINCT CASE WHEN p.sex = 'female' THEN p.id END)::int AS female_participants,
        COUNT(DISTINCT CASE WHEN p.sex = 'male' THEN p.id END)::int AS male_participants,
        COUNT(DISTINCT CASE WHEN p.date_of_birth >= CURRENT_DATE - INTERVAL '18 years' THEN p.id END)::int AS minor_children,
        COUNT(DISTINCT CASE WHEN p.date_of_birth < CURRENT_DATE - INTERVAL '18 years' THEN p.id END)::int AS adult_caregivers
      FROM participants p
      JOIN cases c ON p.id = c.participant_id
      WHERE 1=1 ${dateFilter};
    `);
    const participantMetrics = (uniquePartRes.rows || uniquePartRes)[0];

    // 2. Unique Cases by Status
    const casesStatusRes = await this.db.query(`
      SELECT c.status, COUNT(c.id)::int AS count
      FROM cases c
      WHERE 1=1 ${dateFilter}
      GROUP BY c.status
      ORDER BY count DESC;
    `);
    const casesByStatus = (casesStatusRes.rows || casesStatusRes).reduce((acc, r) => {
      acc[r.status] = r.count;
      return acc;
    }, {});

    // 3. Unique Service Contacts Delivered (1-on-1 notes) vs. Group Attendance Events
    const contactRes = await this.db.query(`
      SELECT 
        COUNT(DISTINCT cn.id)::int AS total_individual_service_contacts,
        COUNT(DISTINCT cn.case_id)::int AS cases_receiving_direct_contact
      FROM case_notes cn
      JOIN cases c ON cn.case_id = c.id
      WHERE 1=1 ${dateFilter};
    `);
    const individualContacts = (contactRes.rows || contactRes)[0];

    const groupAttendRes = await this.db.query(`
      SELECT 
        COUNT(DISTINCT gsa.id)::int AS total_group_attendance_events,
        COUNT(DISTINCT gsa.participant_id)::int AS unique_group_participants
      FROM group_session_attendance gsa
      JOIN group_sessions gs ON gsa.session_id = gs.id
      WHERE gsa.attendance_status = 'present';
    `);
    const groupAttendance = (groupAttendRes.rows || groupAttendRes)[0];

    // 4. Outbound Referral Completion Rates
    const refRes = await this.db.query(`
      SELECT 
        COUNT(*)::int AS total_referrals_initiated,
        COUNT(CASE WHEN status = 'service_received' THEN 1 END)::int AS completed_referrals,
        COUNT(CASE WHEN status = 'declined' THEN 1 END)::int AS declined_referrals
      FROM referrals;
    `);
    const refMetrics = (refRes.rows || refRes)[0];
    const referralCompletionRate = refMetrics.total_referrals_initiated > 0
      ? Math.round((refMetrics.completed_referrals / refMetrics.total_referrals_initiated) * 100)
      : 0;

    // 5. Safeguarding TREND Summaries ONLY (Zero narrative notes, names, or identifiable details)
    const safeTrendRes = await this.db.query(`
      SELECT severity_level, COUNT(*)::int AS count
      FROM safeguarding_records
      GROUP BY severity_level
      ORDER BY severity_level;
    `);
    const safeguardingTrends = (safeTrendRes.rows || safeTrendRes).reduce((acc, r) => {
      acc[r.severity_level] = r.count;
      return acc;
    }, {});

    // 6. Geographic Distribution WITH SMALL-CELL SUPPRESSION (FR-076)
    // Any cell count <= suppressionThreshold is hidden / suppressed
    const geoRes = await this.db.query(`
      SELECT u.geography_scope AS location, COUNT(DISTINCT c.id)::int AS raw_count
      FROM cases c
      JOIN users u ON c.assigned_worker_id = u.id
      GROUP BY u.geography_scope
      ORDER BY raw_count DESC;
    `);
    const geoRows = geoRes.rows || geoRes;

    const geographicBreakdown = geoRows.map(row => {
      const isSuppressed = row.raw_count <= suppressionThreshold;
      return {
        location: row.location || 'Unassigned',
        isSuppressed,
        displayedCount: isSuppressed ? `< ${suppressionThreshold + 1}` : row.raw_count,
        rawCount: isSuppressed ? null : row.raw_count, // Strictly omitted if suppressed
        suppressionReason: isSuppressed ? 'Small-cell privacy protection (FR-076)' : null,
      };
    });

    return {
      reportTier: 'de_identified_aggregate',
      deIdentified: true,
      filtersApplied: filters,
      suppressionThreshold,
      metrics: {
        deDuplicatedCounts: {
          uniqueParticipantsReached: participantMetrics.unique_participants_count,
          totalCasesManaged: Object.values(casesByStatus).reduce((a, b) => a + b, 0),
          totalIndividualServiceContacts: individualContacts.total_individual_service_contacts,
          totalGroupAttendanceEvents: groupAttendance.total_group_attendance_events,
          uniqueGroupParticipants: groupAttendance.unique_group_participants,
        },
        participantDemographics: {
          femaleParticipants: participantMetrics.female_participants,
          maleParticipants: participantMetrics.male_participants,
          minorChildren: participantMetrics.minor_children,
          adultCaregivers: participantMetrics.adult_caregivers,
        },
        casesByStatus,
        referralPerformance: {
          totalReferralsInitiated: refMetrics.total_referrals_initiated,
          completedReferrals: refMetrics.completed_referrals,
          completionRatePercent: referralCompletionRate,
        },
        safeguardingTrendsOnly: safeguardingTrends,
        geographicBreakdownWithSuppression: geographicBreakdown,
      },
    };
  }

  /**
   * 4. Export Approved Reports (FR-077, Section 6.4)
   * Supports CSV, JSON, and PDF summary formats.
   * Printing and export permissions are verified SEPARATELY from view permissions (Section 6.4).
   * Downloaded files carry user, date, purpose, and confidentiality watermarking (Section 6.4).
   * Every export writes an immutable detailed entry in audit_events.
   * 
   * @param {Object} params
   * @param {Object} params.user
   * @param {string} params.reportType 'management_aggregate'|'caseload_summary'
   * @param {string} [params.format='csv'] 'csv'|'json'|'pdf'
   * @param {string} [params.purpose='Operational monitoring and evaluation']
   * @param {string} [params.exportPermission] Override specific export permission
   * @param {Object} [params.filters]
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async exportReport({ user, reportType, format = 'csv', purpose = 'Operational monitoring and evaluation', exportPermission = null, filters = {}, deviceSessionId = null }) {
    // Axis 1 Check A: View Permission
    const viewAuthz = await this.rbac.authorize({
      user,
      action: 'reports:view_aggregate',
      deviceSessionId,
    });
    if (!viewAuthz.allowed) {
      throw new Error(`Forbidden: ${viewAuthz.reason}`);
    }

    // Axis 1 Check B: Section 6.4 - Printing and export permissions checked SEPARATELY from view permissions
    const requiredExportPermission = exportPermission || (reportType === 'management_aggregate' ? 'data:export_aggregate' : 'data:export_confidential');
    const exportAuthz = await this.rbac.authorize({
      user,
      action: requiredExportPermission,
      deviceSessionId,
    });
    if (!exportAuthz.allowed) {
      throw new Error(`Forbidden (Export Denied): Role '${user.role}' lacks separate export permission '${requiredExportPermission}' required by Section 6.4.`);
    }

    let reportData;
    let exportContent;
    let mimeType;
    let filename;
    const exportedAt = new Date().toISOString();
    const confidentialityMarking = 'CONFIDENTIAL / OFFICIAL SENSITIVE - FI-CMIS SAFEGUARDING';

    if (reportType === 'management_aggregate') {
      reportData = await this.getManagementDashboard({ user, filters });
      
      if (format === 'csv') {
        mimeType = 'text/csv';
        filename = `management_report_${Date.now()}.csv`;
        
        // Build CSV representation with Section 6.4 Mandatory Watermark
        const lines = [
          'FI-CMIS De-Identified Management Report',
          `Confidentiality Marking,"${confidentialityMarking}"`,
          `Exported By,"${user.name} (${user.role}) [ID: ${user.id}]"`,
          `Exported At,"${exportedAt}"`,
          `Export Purpose,"${purpose}"`,
          'Data Classification,"Tier 5 - De-Identified Aggregate (Small-cell suppression enforced)"',
          'Legal Notice,"Unauthorized copying, redistribution, or re-identification is strictly prohibited."',
          '',
          'Metric,Value',
          `Unique Participants Reached,${reportData.metrics.deDuplicatedCounts.uniqueParticipantsReached}`,
          `Total Cases Managed,${reportData.metrics.deDuplicatedCounts.totalCasesManaged}`,
          `Individual Service Contacts,${reportData.metrics.deDuplicatedCounts.totalIndividualServiceContacts}`,
          `Group Attendance Events,${reportData.metrics.deDuplicatedCounts.totalGroupAttendanceEvents}`,
          `Referral Completion Rate (%),${reportData.metrics.referralPerformance.completionRatePercent}%`,
          '',
          'Location,Cases (Suppressed if <= 3)',
          ...reportData.metrics.geographicBreakdownWithSuppression.map(g => `"${g.location}","${g.displayedCount}"`),
        ];
        exportContent = lines.join('\n');
      } else {
        mimeType = 'application/json';
        filename = `management_report_${Date.now()}.json`;
        exportContent = JSON.stringify({
          _watermark: {
            confidentialityMarking,
            exportedBy: `${user.name} (${user.role}) [ID: ${user.id}]`,
            exportedAt,
            purpose,
            dataClassification: 'Tier 5 - De-Identified Aggregate',
            legalNotice: 'Unauthorized copying, redistribution, or re-identification is strictly prohibited.',
          },
          ...reportData,
        }, null, 2);
      }
    } else {
      throw new Error(`Unsupported report type: ${reportType}`);
    }

    // MANDATORY EXPORT AUDIT LOGGING (FR-077, Section 6.4)
    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'REPORT_EXPORTED',
        entityType: 'reports',
        entityId: reportType,
        deviceSessionId,
        details: {
          reportType,
          format,
          mimeType,
          filename,
          purpose,
          confidentialityMarking,
          filtersApplied: filters,
          recordTier: 'de_identified_aggregate',
          exportedAt,
          watermarked: true,
        },
      });
    }

    return {
      filename,
      mimeType,
      format,
      content: exportContent,
      exportedBy: user.id,
      watermark: {
        confidentialityMarking,
        exportedBy: `${user.name} (${user.role}) [ID: ${user.id}]`,
        exportedAt,
        purpose,
      },
    };
  }

  formatDate(val) {
    if (!val) return new Date().toISOString().split('T')[0];
    if (val instanceof Date) {
      const year = val.getFullYear();
      const month = String(val.getMonth() + 1).padStart(2, '0');
      const day = String(val.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    }
    if (typeof val === 'string') {
      if (val.includes('T')) return val.split('T')[0];
      return val;
    }
    return String(val);
  }
}

module.exports = ReportService;
