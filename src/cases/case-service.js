/**
 * Case Management & Transfer Service for FI-CMIS
 * Compliant with FR-023, FR-024, and Annex B Canonical Statuses
 */

class CaseService {
  constructor(db, rbacEngine, consentGate, auditLogger) {
    this.db = db;
    this.rbac = rbacEngine;
    this.consentGate = consentGate;
    this.auditLogger = auditLogger;
  }

  async _generateCaseNumber(district = 'HRE') {
    const prefix = district.slice(0, 3).toUpperCase();
    const year = new Date().getFullYear();
    const countRes = await this.db.query(`SELECT COUNT(*) as count FROM cases;`);
    const count = Number((countRes.rows || countRes)[0].count) + 1;
    const seq = String(count).padStart(4, '0');
    return `CAS-${prefix}-${year}-${seq}`;
  }

  /**
   * Open a new case from an accepted intake record (FR-023)
   * Enforces Consent Gate (FR-017) before proceeding for non-emergency intakes.
   * 
   * @param {Object} params
   * @param {Object} params.user Caseworker or supervisor executing opening
   * @param {string} params.intakeId UUID of accepted intake
   * @param {string} params.assignedWorkerId UUID of responsible caseworker
   * @param {string} [params.supervisorId] UUID of supervising caseworker
   * @param {string} [params.openingDate] YYYY-MM-DD
   * @param {string} [params.initialReviewDueDate] YYYY-MM-DD
   * @param {string} [params.riskLevel='medium']
   * @param {boolean} [params.isEmergency=false]
   * @param {string} [params.emergencyOverrideReason]
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async openCaseFromIntake({
    user,
    intakeId,
    assignedWorkerId,
    supervisorId = null,
    openingDate = null,
    initialReviewDueDate = null,
    riskLevel = 'medium',
    isEmergency = false,
    emergencyOverrideReason = null,
    deviceSessionId = null,
  }) {
    // 1. RBAC check
    const authz = await this.rbac.authorize({
      user,
      action: 'cases:create',
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    // 2. Fetch intake
    const intakeRes = await this.db.query(`SELECT * FROM intakes WHERE id = '${intakeId}';`);
    const intake = (intakeRes.rows || intakeRes)[0];
    if (!intake) {
      throw new Error(`Intake '${intakeId}' not found.`);
    }

    if (intake.decision !== 'accept') {
      throw new Error(`Cannot open case: intake decision is '${intake.decision || 'pending'}', must be 'accept'.`);
    }

    // 3. CONSENT GATE (FR-017 / Step 4)
    const consentCheck = await this.consentGate.canProceedWithCasework({
      participantId: intake.participant_id,
      actionType: 'case_opening',
      isEmergency,
      emergencyOverrideReason,
      user,
      deviceSessionId,
    });

    if (!consentCheck.allowed) {
      throw new Error(`Consent Gate Violation: Cannot open case. ${consentCheck.reason}`);
    }

    // 4. Generate Case Number
    const caseNumber = await this._generateCaseNumber(intake.district || 'HRE');
    const openDate = openingDate || new Date().toISOString().split('T')[0];

    // Default review due date: 30 days from opening
    const reviewDate = initialReviewDueDate || new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

    // 5. Insert Case with Annex B initial status: 'Assessment'
    const query = `
      INSERT INTO cases (
        participant_id, programme_stream, case_number, status,
        assigned_worker_id, supervisor_id, opening_date, review_due_date,
        risk_level, created_by
      ) VALUES (
        '${intake.participant_id}', '${intake.programme_stream}', '${caseNumber}',
        'Assessment', '${assignedWorkerId}',
        ${supervisorId ? `'${supervisorId}'` : 'NULL'},
        '${openDate}', '${reviewDate}', '${riskLevel}', '${user.id}'
      ) RETURNING *;
    `;

    const res = await this.db.query(query);
    const openedCase = (res.rows || res)[0];

    // Update intake status
    await this.db.query(`UPDATE intakes SET status = 'Assessment', updated_at = NOW() WHERE id = '${intakeId}';`);

    // 6. Audit Logging
    await this.auditLogger.log({
      userId: user.id,
      actionType: 'CASE_OPENED',
      entityType: 'cases',
      entityId: openedCase.id,
      deviceSessionId,
      details: {
        caseNumber,
        intakeId,
        participantId: intake.participant_id,
        programmeStream: intake.programme_stream,
        assignedWorkerId,
        status: 'Assessment',
        reviewDueDate: reviewDate,
        emergencyOverride: !!consentCheck.emergencyOverride,
      },
      createdBy: user.id,
    });

    return openedCase;
  }

  /**
   * Request Case Transfer between workers, teams, or locations (FR-024)
   */
  async requestCaseTransfer({
    user,
    caseId,
    toWorkerId,
    toTeam,
    toLocation = null,
    handoverNote,
    transferReason,
    deviceSessionId = null,
  }) {
    if (!handoverNote || !handoverNote.trim()) {
      throw new Error('FR-024 Requirement: A comprehensive handover note is required for case transfer.');
    }
    if (!transferReason || !transferReason.trim()) {
      throw new Error('A transfer reason is required.');
    }

    const caseRes = await this.db.query(`SELECT * FROM cases WHERE id = '${caseId}';`);
    const currentCase = (caseRes.rows || caseRes)[0];
    if (!currentCase) {
      throw new Error(`Case '${caseId}' not found.`);
    }

    // Insert pending transfer record
    const query = `
      INSERT INTO case_transfers (
        case_id, from_worker_id, to_worker_id,
        from_team, to_team, from_location, to_location,
        handover_note, transfer_reason, approval_status, created_by
      ) VALUES (
        '${caseId}', '${currentCase.assigned_worker_id}', '${toWorkerId}',
        '${user.team || 'Harare North'}', '${toTeam}',
        NULL, ${toLocation ? `'${toLocation.replace(/'/g, "''")}'` : 'NULL'},
        '${handoverNote.replace(/'/g, "''")}', '${transferReason.replace(/'/g, "''")}',
        'pending', '${user.id}'
      ) RETURNING *;
    `;

    const res = await this.db.query(query);
    const transfer = (res.rows || res)[0];

    // Transition case status to 'Pending transfer' (Annex B canonical status)
    await this.db.query(`UPDATE cases SET status = 'Pending transfer', updated_at = NOW() WHERE id = '${caseId}';`);

    await this.auditLogger.log({
      userId: user.id,
      actionType: 'CASE_TRANSFER_REQUESTED',
      entityType: 'case_transfers',
      entityId: transfer.id,
      deviceSessionId,
      details: {
        caseId,
        fromWorkerId: currentCase.assigned_worker_id,
        toWorkerId,
        toTeam,
      },
      createdBy: user.id,
    });

    return transfer;
  }

  /**
   * Approve Case Transfer (FR-024)
   * Strictly requires Supervisor-level RBAC authorization (cases:assign / cases:approve)
   */
  async approveCaseTransfer({ supervisorUser, transferId, deviceSessionId = null }) {
    // 1. RBAC check: Supervisor approval requirement
    const authz = await this.rbac.authorize({
      user: supervisorUser,
      action: 'cases:assign',
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: Case transfer approval strictly requires Supervisor authorization. ${authz.reason}`);
    }

    // 2. Fetch transfer record
    const transRes = await this.db.query(`SELECT * FROM case_transfers WHERE id = '${transferId}';`);
    const transfer = (transRes.rows || transRes)[0];
    if (!transfer) {
      throw new Error(`Transfer '${transferId}' not found.`);
    }

    if (transfer.approval_status !== 'pending') {
      throw new Error(`Transfer '${transferId}' has already been ${transfer.approval_status}.`);
    }

    // 3. Update transfer record
    await this.db.query(`
      UPDATE case_transfers
      SET approval_status = 'approved', supervisor_id = '${supervisorUser.id}', approved_at = NOW(), updated_at = NOW()
      WHERE id = '${transferId}';
    `);

    // 4. Update Case: reassign worker, update status to 'Active support'
    await this.db.query(`
      UPDATE cases
      SET assigned_worker_id = '${transfer.to_worker_id}',
          status = 'Active support',
          updated_at = NOW()
      WHERE id = '${transfer.case_id}';
    `);

    // 5. Audit Logging with Handover Note
    await this.auditLogger.log({
      userId: supervisorUser.id,
      actionType: 'CASE_TRANSFER_APPROVED',
      entityType: 'case_transfers',
      entityId: transferId,
      deviceSessionId,
      details: {
        caseId: transfer.case_id,
        fromWorkerId: transfer.from_worker_id,
        toWorkerId: transfer.to_worker_id,
        toTeam: transfer.to_team,
        supervisorId: supervisorUser.id,
        handoverNote: transfer.handover_note,
      },
      createdBy: supervisorUser.id,
    });

    return {
      success: true,
      caseId: transfer.case_id,
      newAssignedWorkerId: transfer.to_worker_id,
      status: 'Active support',
    };
  }

  /**
   * Set case to Wait-listed (strictly enforcing Annex B reason and review date)
   */
  async setCaseWaitlisted({ user, caseId, reason, reviewDate, deviceSessionId = null }) {
    if (!reason || !reason.trim() || !reviewDate) {
      throw new Error('Annex B Requirement: Setting case status to Wait-listed strictly requires both a reason and a review date.');
    }

    await this.db.query(`
      UPDATE cases
      SET status = 'Wait-listed',
          waitlist_reason = '${reason.replace(/'/g, "''")}',
          waitlist_review_date = '${reviewDate}',
          updated_at = NOW()
      WHERE id = '${caseId}';
    `);

    await this.auditLogger.log({
      userId: user.id,
      actionType: 'CASE_WAITLISTED',
      entityType: 'cases',
      entityId: caseId,
      deviceSessionId,
      details: { reason, reviewDate },
      createdBy: user.id,
    });
  }
}

module.exports = CaseService;
