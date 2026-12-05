/**
 * Supervision, Review, Closure & Reopening Service for FI-CMIS
 * Compliant with FR-063 to FR-073 and Business Rule BR-07
 */

class SupervisionService {
  constructor(db, rbacEngine, auditLogger, taskService = null) {
    this.db = db;
    this.rbac = rbacEngine;
    this.auditLogger = auditLogger;
    this.taskService = taskService;
  }

  /**
   * Reassign a case to another caseworker (FR-063)
   * 
   * @param {Object} params
   * @param {Object} params.supervisorUser
   * @param {string} params.caseId
   * @param {string} params.newWorkerId
   * @param {string} params.reason
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async reassignCase({ supervisorUser, caseId, newWorkerId, reason, deviceSessionId = null }) {
    const authz = await this.rbac.authorize({
      user: supervisorUser,
      action: 'cases:assign',
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    const caseRes = await this.db.query(`SELECT * FROM cases WHERE id = '${caseId}';`);
    const c = (caseRes.rows || caseRes)[0];
    if (!c) throw new Error(`Case ${caseId} not found.`);

    const oldWorkerId = c.assigned_worker_id;

    await this.db.query(`
      UPDATE cases
      SET assigned_worker_id = '${newWorkerId}',
          supervisor_id = '${supervisorUser.id}',
          updated_at = now()
      WHERE id = '${caseId}';
    `);

    // Optionally create a notification/task for the new worker if taskService is available
    if (this.taskService) {
      await this.taskService.createTaskOrAppointment({
        user: supervisorUser,
        data: {
          recordType: 'task',
          title: `New Case Assignment: ${c.case_number}`,
          description: `Case reassigned from previous worker. Reason: ${reason}`,
          caseId,
          participantId: c.participant_id,
          assignedToUserId: newWorkerId,
          dueDate: new Date().toISOString().split('T')[0],
          priority: 'high',
          sourceModule: 'manual',
        },
      });
    }

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: supervisorUser.id,
        actionType: 'CASE_REASSIGNED',
        entityType: 'cases',
        entityId: caseId,
        deviceSessionId,
        details: { oldWorkerId, newWorkerId, reason },
      });
    }

    return { success: true, caseId, assignedWorkerId: newWorkerId };
  }

  /**
   * Caseload metrics aggregated by worker, risk, status, and overdue activity (FR-063)
   * 
   * @param {Object} params
   * @param {Object} params.user
   * @param {string} [params.team]
   * @returns {Promise<Object>}
   */
  async getCaseloadMetrics({ user, team = null }) {
    let sql = `
      SELECT c.id, c.case_number, c.status, c.risk_level, c.review_due_date,
             u.id AS worker_id, u.name AS worker_name, u.team,
             (c.review_due_date < CURRENT_DATE AND c.status NOT IN ('Closed', 'Archived')) AS is_review_overdue
      FROM cases c
      JOIN users u ON c.assigned_worker_id = u.id
      WHERE 1=1
    `;
    if (team) {
      sql += ` AND u.team = '${team}'`;
    }
    sql += ` ORDER BY u.name ASC;`;

    const res = await this.db.query(sql);
    const rows = res.rows || res;

    const workerMap = {};
    for (const r of rows) {
      if (!workerMap[r.worker_id]) {
        workerMap[r.worker_id] = {
          workerId: r.worker_id,
          workerName: r.worker_name,
          team: r.team,
          totalCases: 0,
          riskBreakdown: { low: 0, medium: 0, high: 0, critical: 0 },
          statusBreakdown: {},
          overdueReviewsCount: 0,
        };
      }
      const w = workerMap[r.worker_id];
      w.totalCases++;
      const risk = (r.risk_level || 'medium').toLowerCase();
      if (w.riskBreakdown[risk] !== undefined) w.riskBreakdown[risk]++;
      w.statusBreakdown[r.status] = (w.statusBreakdown[r.status] || 0) + 1;
      if (r.is_review_overdue) w.overdueReviewsCount++;
    }

    return {
      totalCases: rows.length,
      workers: Object.values(workerMap),
    };
  }

  /**
   * Document a formal supervision session (FR-064)
   */
  async recordSupervisionSession({ supervisorUser, caseId, workerId, sessionData, deviceSessionId = null }) {
    const authz = await this.rbac.authorize({
      user: supervisorUser,
      action: 'cases:approve',
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    if (!sessionData.discussionSummary || !sessionData.agreedActions) {
      throw new Error('Supervision session requires discussionSummary and agreedActions.');
    }

    const sessionDate = this.formatDate(sessionData.sessionDate || new Date());
    const followUpVal = sessionData.followUpDate ? `'${this.formatDate(sessionData.followUpDate)}'` : 'NULL';

    const res = await this.db.query(`
      INSERT INTO supervision_sessions (
        case_id,
        supervisor_id,
        worker_id,
        session_date,
        discussion_summary,
        agreed_actions,
        follow_up_date,
        created_by
      ) VALUES (
        '${caseId}',
        '${supervisorUser.id}',
        '${workerId}',
        '${sessionDate}',
        '${this.escapeStr(sessionData.discussionSummary)}',
        '${this.escapeStr(sessionData.agreedActions)}',
        ${followUpVal},
        '${supervisorUser.id}'
      ) RETURNING *;
    `);

    const created = (res.rows || res)[0];

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: supervisorUser.id,
        actionType: 'SUPERVISION_SESSION_RECORDED',
        entityType: 'supervision_sessions',
        entityId: created.id,
        deviceSessionId,
        details: { caseId, workerId },
      });
    }

    return created;
  }

  /**
   * Case-quality checklist & completeness scoring (FR-066)
   * Evaluates mandatory fields and workflows:
   *  1. Participant has verified contact/DOB (20%)
   *  2. Active consent on record (20%)
   *  3. Initial assessment completed (20%)
   *  4. Active case plan created (20%)
   *  5. Recent case note within last 30 days (20%)
   * 
   * @param {Object} params
   * @param {string} params.caseId
   * @returns {Promise<Object>}
   */
  async getCaseCompletenessScore({ caseId }) {
    const caseRes = await this.db.query(`SELECT * FROM cases WHERE id = '${caseId}';`);
    const c = (caseRes.rows || caseRes)[0];
    if (!c) throw new Error(`Case ${caseId} not found.`);

    const checklist = [];
    let score = 0;

    // Check 1: Participant identity
    const pRes = await this.db.query(`SELECT * FROM participants WHERE id = '${c.participant_id}';`);
    const p = (pRes.rows || pRes)[0];
    const hasIdentity = !!(p && p.names && (p.date_of_birth || p.estimated_age));
    checklist.push({
      item: 'Participant Basic Identity (Names, Age/DOB)',
      completed: hasIdentity,
      weight: 20,
    });
    if (hasIdentity) score += 20;

    // Check 2: Active Consent
    const consentRes = await this.db.query(`
      SELECT COUNT(*)::int AS count FROM consent_records
      WHERE participant_id = '${c.participant_id}' AND consent_status = 'active';
    `);
    const hasConsent = ((consentRes.rows || consentRes)[0].count || 0) > 0;
    checklist.push({
      item: 'Active Consent/Assent Record on File',
      completed: hasConsent,
      weight: 20,
    });
    if (hasConsent) score += 20;

    // Check 3: Assessment
    const assessRes = await this.db.query(`
      SELECT COUNT(*)::int AS count FROM case_assessments
      WHERE case_id = '${caseId}';
    `);
    const hasAssessment = ((assessRes.rows || assessRes)[0].count || 0) > 0;
    checklist.push({
      item: 'Comprehensive Assessment Completed',
      completed: hasAssessment,
      weight: 20,
    });
    if (hasAssessment) score += 20;

    // Check 4: Active Case Plan
    const planRes = await this.db.query(`
      SELECT COUNT(*)::int AS count FROM case_plans
      WHERE case_id = '${caseId}' AND is_latest = true;
    `);
    const hasPlan = ((planRes.rows || planRes)[0].count || 0) > 0;
    checklist.push({
      item: 'Active Case Plan Formulated',
      completed: hasPlan,
      weight: 20,
    });
    if (hasPlan) score += 20;

    // Check 5: Casework Note within 30 days
    const noteRes = await this.db.query(`
      SELECT COUNT(*)::int AS count FROM case_notes
      WHERE case_id = '${caseId}' AND note_date >= CURRENT_DATE - INTERVAL '30 days';
    `);
    const hasRecentNote = ((noteRes.rows || noteRes)[0].count || 0) > 0;
    checklist.push({
      item: 'Casework Note Recorded within Last 30 Days',
      completed: hasRecentNote,
      weight: 20,
    });
    if (hasRecentNote) score += 20;

    return {
      caseId,
      caseNumber: c.case_number,
      score,
      maxScore: 100,
      isFullyComplete: score === 100,
      checklist,
      missingItems: checklist.filter(i => !i.completed).map(i => i.item),
    };
  }

  /**
   * Conduct a periodic review and revise case plan (FR-068, FR-069)
   */
  async conductCaseReview({ user, caseId, reviewData, deviceSessionId = null }) {
    if (!reviewData.goalsProgressSummary || !reviewData.servicesDeliveredSummary || !reviewData.participantFeedback || !reviewData.nextReviewDueDate) {
      throw new Error('Periodic review requires goalsProgressSummary, servicesDeliveredSummary, participantFeedback, and nextReviewDueDate.');
    }

    // Find latest case plan
    const planRes = await this.db.query(`
      SELECT * FROM case_plans WHERE case_id = '${caseId}' AND is_latest = true;
    `);
    const latestPlan = (planRes.rows || planRes)[0];

    const nextReviewDate = this.formatDate(reviewData.nextReviewDueDate);

    // Insert case_reviews record
    const res = await this.db.query(`
      INSERT INTO case_reviews (
        case_id,
        prior_case_plan_id,
        review_date,
        review_type,
        goals_progress_summary,
        services_delivered_summary,
        participant_feedback,
        outcomes_achieved_summary,
        next_review_due_date,
        conducted_by,
        created_by
      ) VALUES (
        '${caseId}',
        ${latestPlan ? `'${latestPlan.id}'` : 'NULL'},
        CURRENT_DATE,
        '${reviewData.reviewType || 'periodic'}',
        '${this.escapeStr(reviewData.goalsProgressSummary)}',
        '${this.escapeStr(reviewData.servicesDeliveredSummary)}',
        '${this.escapeStr(reviewData.participantFeedback)}',
        '${this.escapeStr(reviewData.outcomesAchievedSummary || '')}',
        '${nextReviewDate}',
        '${user.id}',
        '${user.id}'
      ) RETURNING *;
    `);

    const createdReview = (res.rows || res)[0];

    // Update case review_due_date and status
    await this.db.query(`
      UPDATE cases
      SET review_due_date = '${nextReviewDate}',
          status = 'Active support',
          updated_at = now()
      WHERE id = '${caseId}';
    `);

    // If there is an active plan, mark its actual_review_date
    if (latestPlan) {
      await this.db.query(`
        UPDATE case_plans
        SET actual_review_date = CURRENT_DATE,
            review_status = 'completed',
            updated_at = now()
        WHERE id = '${latestPlan.id}';
      `);
    }

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'CASE_REVIEW_CONDUCTED',
        entityType: 'case_reviews',
        entityId: createdReview.id,
        deviceSessionId,
        details: { caseId, nextReviewDueDate: nextReviewDate },
      });
    }

    return createdReview;
  }

  /**
   * Close a case with simultaneous 5-field requirement, supervisor approval, and BR-07 check (FR-070, FR-071, BR-07, FR-073)
   * 
   * BR-07 ENFORCEMENT:
   * A case cannot be closed while mandatory high-priority actions/tasks remain open,
   * UNLESS a supervisor records an explicit, reasoned exception override.
   * 
   * @param {Object} params
   * @param {Object} params.user Current caseworker or user requesting closure
   * @param {Object} params.supervisorUser Authorizing supervisor
   * @param {string} params.caseId
   * @param {Object} params.closureData
   * @param {Object} [params.supervisorOverride] { reason, approvedBySupervisorId }
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async closeCase({
    user,
    supervisorUser,
    caseId,
    closureData,
    supervisorOverride = null,
    deviceSessionId = null,
  }) {
    // 1. Verify supervisor authorization
    const supAuthz = await this.rbac.authorize({
      user: supervisorUser,
      action: 'cases:approve',
      deviceSessionId,
    });
    if (!supAuthz.allowed) {
      throw new Error(`Supervisor approval required: ${supAuthz.reason}`);
    }

    // 2. Validate all 5 required closure fields (FR-070, FR-086)
    let validReasons = [
      'goals_achieved',
      'transferred',
      'disengaged',
      'relocated',
      'no_longer_eligible',
      'deceased',
      'duplicate',
      'other',
    ];

    // Dynamically load active closure reasons from admin_lookups (FR-086)
    try {
      const dynamicLookupsRes = await this.db.query(`
        SELECT code FROM admin_lookups
        WHERE category = 'closure_reasons' AND is_active = true;
      `);
      const dynamicCodes = (dynamicLookupsRes.rows || dynamicLookupsRes).map(r => r.code);
      validReasons = Array.from(new Set([...validReasons, ...dynamicCodes]));
    } catch (e) {
      // fallback to baseline list if lookups table not yet populated
    }

    if (!closureData.closureReason || !validReasons.includes(closureData.closureReason)) {
      throw new Error(`Valid closureReason required. Options: ${validReasons.join(', ')}`);
    }
    if (closureData.closureReason === 'other' && (!closureData.otherReasonDetail || !closureData.otherReasonDetail.trim())) {
      throw new Error('Mandatory detail required when closure reason is "other" (FR-071).');
    }
    if (!closureData.caseworkSummary || !closureData.caseworkSummary.trim()) {
      throw new Error('Closure requirement (FR-070): Casework summary is mandatory.');
    }
    if (!closureData.outcomeStatus || !closureData.outcomeStatus.trim()) {
      throw new Error('Closure requirement (FR-070): Outcome status is mandatory.');
    }
    if (!closureData.aftercareReferralPlan || !closureData.aftercareReferralPlan.trim()) {
      throw new Error('Closure requirement (FR-070): Aftercare/referral plan is mandatory.');
    }

    // 3. BR-07 CHECK: Check for open high or critical priority tasks
    const openHighPriorityRes = await this.db.query(`
      SELECT id, title, priority, status FROM tasks_and_appointments
      WHERE case_id = '${caseId}'
        AND priority IN ('high', 'critical')
        AND status IN ('pending', 'in_progress');
    `);
    const openHighTasks = openHighPriorityRes.rows || openHighPriorityRes;

    let overrideApplied = false;
    let overrideReason = null;

    if (openHighTasks.length > 0) {
      // Must have explicit supervisor override
      if (!supervisorOverride || !supervisorOverride.reason || !supervisorOverride.reason.trim()) {
        throw new Error(
          `Business Rule BR-07 Violation: Cannot close case. There are ${openHighTasks.length} open high/critical priority action(s) (e.g. "${openHighTasks[0].title}"). A supervisor must record an explicit, reasoned exception override to proceed.`
        );
      }
      overrideApplied = true;
      overrideReason = supervisorOverride.reason;
    }

    // 4. Create supervisor_approvals record
    const approvalRes = await this.db.query(`
      INSERT INTO supervisor_approvals (
        entity_type,
        entity_id,
        case_id,
        decision_type,
        requested_by,
        status,
        approved_by,
        approval_date,
        approval_notes,
        exception_reason,
        created_by
      ) VALUES (
        'case_closure',
        '${caseId}',
        '${caseId}',
        'closure_approval',
        '${user.id}',
        'approved',
        '${supervisorUser.id}',
        now(),
        '${this.escapeStr(closureData.caseworkSummary)}',
        ${overrideReason ? `'${this.escapeStr(overrideReason)}'` : 'NULL'},
        '${supervisorUser.id}'
      ) RETURNING *;
    `);
    const approval = (approvalRes.rows || approvalRes)[0];

    // 5. Insert case_closures record
    const otherDetailVal = closureData.otherReasonDetail ? `'${this.escapeStr(closureData.otherReasonDetail)}'` : 'NULL';
    const unresolvedVal = closureData.unresolvedNeeds ? `'${this.escapeStr(closureData.unresolvedNeeds)}'` : 'NULL';
    const overrideReasonVal = overrideReason ? `'${this.escapeStr(overrideReason)}'` : 'NULL';

    const closureRes = await this.db.query(`
      INSERT INTO case_closures (
        case_id,
        closure_reason,
        other_reason_detail,
        casework_summary,
        outcome_status,
        unresolved_needs,
        aftercare_referral_plan,
        supervisor_approval_id,
        supervisor_override_applied,
        supervisor_override_reason,
        closed_by,
        closed_date,
        created_by
      ) VALUES (
        '${caseId}',
        '${closureData.closureReason}',
        ${otherDetailVal},
        '${this.escapeStr(closureData.caseworkSummary)}',
        '${this.escapeStr(closureData.outcomeStatus)}',
        ${unresolvedVal},
        '${this.escapeStr(closureData.aftercareReferralPlan)}',
        '${approval.id}',
        ${overrideApplied},
        ${overrideReasonVal},
        '${user.id}',
        CURRENT_DATE,
        '${user.id}'
      ) RETURNING *;
    `);
    const createdClosure = (closureRes.rows || closureRes)[0];

    // 6. Update case status to 'Closed' and set closure date/reason
    await this.db.query(`
      UPDATE cases
      SET status = 'Closed',
          closure_date = CURRENT_DATE,
          closure_reason = '${this.escapeStr(closureData.closureReason)}',
          updated_at = now()
      WHERE id = '${caseId}';
    `);

    // 7. Schedule configurable post-closure follow-up tasks (FR-073)
    if (this.taskService) {
      const followUpDate30 = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
      await this.taskService.createTaskOrAppointment({
        user: supervisorUser,
        data: {
          recordType: 'task',
          title: `30-Day Post-Closure Welfare Check`,
          description: `Verify stability and aftercare plan execution: ${closureData.aftercareReferralPlan}`,
          caseId,
          assignedToUserId: user.id,
          dueDate: followUpDate30,
          priority: 'medium',
          sourceModule: 'case_plan',
        },
      });
    }

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'CASE_CLOSED',
        entityType: 'cases',
        entityId: caseId,
        deviceSessionId,
        details: {
          closureReason: closureData.closureReason,
          outcomeStatus: closureData.outcomeStatus,
          supervisorApprovedBy: supervisorUser.id,
          supervisorOverrideApplied: overrideApplied,
        },
      });
    }

    return createdClosure;
  }

  /**
   * Reopen a closed case (FR-072)
   * Requires an authorised user, documented reason, and supervisor approval.
   */
  async reopenCase({
    user,
    supervisorUser,
    caseId,
    reopeningReason,
    newReviewDueDate,
    deviceSessionId = null,
  }) {
    // Check supervisor authorization
    const supAuthz = await this.rbac.authorize({
      user: supervisorUser,
      action: 'cases:approve',
      deviceSessionId,
    });
    if (!supAuthz.allowed) {
      throw new Error(`Supervisor approval required to reopen case: ${supAuthz.reason}`);
    }

    if (!reopeningReason || !reopeningReason.trim()) {
      throw new Error('Case reopening strictly requires a documented reopening reason (FR-072).');
    }
    if (!newReviewDueDate) {
      throw new Error('Case reopening requires a new review due date.');
    }

    const reviewDate = this.formatDate(newReviewDueDate);

    // Insert case_reopenings
    const res = await this.db.query(`
      INSERT INTO case_reopenings (
        case_id,
        reopening_reason,
        requested_by,
        approved_by,
        new_review_due_date,
        created_by
      ) VALUES (
        '${caseId}',
        '${this.escapeStr(reopeningReason)}',
        '${user.id}',
        '${supervisorUser.id}',
        '${reviewDate}',
        '${user.id}'
      ) RETURNING *;
    `);

    const reopenRecord = (res.rows || res)[0];

    // Transition case status to 'Reopened' (editable status)
    await this.db.query(`
      UPDATE cases
      SET status = 'Reopened',
          closure_date = NULL,
          closure_reason = NULL,
          review_due_date = '${reviewDate}',
          updated_at = now()
      WHERE id = '${caseId}';
    `);

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'CASE_REOPENED',
        entityType: 'cases',
        entityId: caseId,
        deviceSessionId,
        details: {
          reopeningReason,
          approvedBy: supervisorUser.id,
          newReviewDueDate: reviewDate,
        },
      });
    }

    return reopenRecord;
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

  escapeStr(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/'/g, "''");
  }
}

module.exports = SupervisionService;
