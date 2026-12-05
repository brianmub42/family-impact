/**
 * Case Planning & Goal Management Service for FI-CMIS
 * Compliant with FR-033, FR-035, FR-036, FR-037 & Annex C of source URD
 */

class CasePlanService {
  constructor(db, rbacEngine, auditLogger) {
    this.db = db;
    this.rbac = rbacEngine;
    this.auditLogger = auditLogger;
  }

  /**
   * List available outcome domains from Annex C
   * @param {string} [programmeStream] Optional filter ('child_father_absence' | 'female_single_mothers')
   * @returns {Promise<Array<Object>>}
   */
  async listOutcomeDomains(programmeStream = null) {
    let sql = 'SELECT * FROM outcome_domains WHERE is_active = true';
    if (programmeStream) {
      sql += ` AND programme_stream = '${programmeStream}'`;
    }
    sql += ' ORDER BY programme_stream, display_order ASC;';
    const res = await this.db.query(sql);
    return res.rows || res;
  }

  /**
   * Create a new Case Plan (FR-033, FR-035)
   * 
   * @param {Object} params
   * @param {Object} params.user Current user
   * @param {string} params.caseId Case UUID
   * @param {string} params.assessmentId Assessment UUID linking this plan (Traceability)
   * @param {Object} params.planData Metadata (dates, workers, summaries, agreements)
   * @param {Array<Object>} params.goals Participant-specific goals
   * @param {Array<Object>} [params.actions] Actions linked to goals
   * @param {Object} [params.evidence] Initial signature or scan evidence attachment
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async createCasePlan({
    user,
    caseId,
    assessmentId,
    planData,
    goals = [],
    actions = [],
    evidence = null,
    deviceSessionId = null,
  }) {
    // 1. RBAC authorization check for case narrative / planning
    const authz = await this.rbac.authorize({
      user,
      action: 'cases:write_narrative',
      resource: { id: caseId },
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    // 2. Validate mandatory assessment reference and linkage (Traceability)
    const effectiveAssessmentId = assessmentId || (planData && planData.assessmentId);
    if (!effectiveAssessmentId) {
      throw new Error('A case plan must reference the assessment it was built from (FR-033).');
    }
    const assessRes = await this.db.query(`
      SELECT id, case_id FROM case_assessments
      WHERE id = '${assessmentId}';
    `);
    const assessment = (assessRes.rows || assessRes)[0];
    if (!assessment) {
      throw new Error(`Referenced assessment '${assessmentId}' does not exist.`);
    }
    if (assessment.case_id !== caseId) {
      throw new Error(`Referenced assessment '${assessmentId}' belongs to a different case.`);
    }

    // 3. Validate goals
    if (!goals || goals.length === 0) {
      throw new Error('Case plan must contain at least one participant-specific goal (FR-033).');
    }

    for (let i = 0; i < goals.length; i++) {
      const g = goals[i];
      if (!g.participantId) {
        throw new Error(`Goal at index ${i} must specify a participantId (goals must be participant-specific).`);
      }
      if (!g.goalDescription || !g.goalDescription.trim()) {
        throw new Error(`Goal at index ${i} must have a goalDescription.`);
      }
      if (!g.targetCompletionDate) {
        throw new Error(`Goal at index ${i} must have a targetCompletionDate.`);
      }
    }

    // 4. Validate target review date and worker assignments
    if (!planData.targetReviewDate) {
      throw new Error('Case plan requires a targetReviewDate.');
    }
    const responsibleWorkerId = planData.responsibleWorkerId || user.id;
    const supervisorId = planData.supervisorId;
    if (!supervisorId) {
      throw new Error('Case plan requires an assigned supervisorId.');
    }

    // 5. Ensure any previous plans for this case are archived / set is_latest = false
    await this.db.query(`
      UPDATE case_plans
      SET is_latest = false
      WHERE case_id = '${caseId}' AND is_latest = true;
    `);

    // 6. Insert new Case Plan record (Version 1)
    const planRes = await this.db.query(`
      INSERT INTO case_plans (
        case_id,
        assessment_id,
        version_number,
        is_latest,
        parent_plan_id,
        plan_status,
        formulation_date,
        target_review_date,
        review_status,
        responsible_worker_id,
        supervisor_id,
        overall_strengths_summary,
        overall_needs_summary,
        participant_agreement_status,
        participant_agreement_notes,
        caregiver_agreement_status,
        caregiver_agreement_notes,
        created_by
      ) VALUES (
        '${caseId}',
        '${assessmentId}',
        1,
        true,
        NULL,
        '${planData.planStatus || 'active'}',
        '${this.formatDate(planData.formulationDate)}',
        '${this.formatDate(planData.targetReviewDate)}',
        'pending',
        '${responsibleWorkerId}',
        '${supervisorId}',
        ${planData.overallStrengthsSummary ? `'${this.escapeStr(planData.overallStrengthsSummary)}'` : 'NULL'},
        ${planData.overallNeedsSummary ? `'${this.escapeStr(planData.overallNeedsSummary)}'` : 'NULL'},
        '${planData.participantAgreementStatus || 'fully_agreed'}',
        ${planData.participantAgreementNotes ? `'${this.escapeStr(planData.participantAgreementNotes)}'` : 'NULL'},
        '${planData.caregiverAgreementStatus || 'fully_agreed'}',
        ${planData.caregiverAgreementNotes ? `'${this.escapeStr(planData.caregiverAgreementNotes)}'` : 'NULL'},
        '${user.id}'
      )
      RETURNING *;
    `);
    const createdPlan = (planRes.rows || planRes)[0];

    // 7. Insert Goals
    const insertedGoals = [];
    for (const g of goals) {
      const gRes = await this.db.query(`
        INSERT INTO case_plan_goals (
          case_plan_id,
          participant_id,
          outcome_domain_id,
          goal_description,
          goal_category,
          target_completion_date,
          status,
          participant_agreement_status,
          participant_disagreement_notes,
          priority,
          created_by
        ) VALUES (
          '${createdPlan.id}',
          '${g.participantId}',
          ${g.outcomeDomainId ? `'${g.outcomeDomainId}'` : 'NULL'},
          '${this.escapeStr(g.goalDescription)}',
          ${g.goalCategory ? `'${this.escapeStr(g.goalCategory)}'` : 'NULL'},
          '${this.formatDate(g.targetCompletionDate)}',
          '${g.status || 'in_progress'}',
          '${g.participantAgreementStatus || 'agreed'}',
          ${g.participantDisagreementNotes ? `'${this.escapeStr(g.participantDisagreementNotes)}'` : 'NULL'},
          '${g.priority || 'medium'}',
          '${user.id}'
        )
        RETURNING *;
      `);
      insertedGoals.push((gRes.rows || gRes)[0]);
    }

    // 8. Insert Actions
    const insertedActions = [];
    if (actions && actions.length > 0) {
      for (const a of actions) {
        let goalId = a.goalId;
        if (!goalId && a.goalIndex !== undefined && insertedGoals[a.goalIndex]) {
          goalId = insertedGoals[a.goalIndex].id;
        } else if (!goalId && insertedGoals.length > 0) {
          goalId = insertedGoals[0].id;
        }

        const aRes = await this.db.query(`
          INSERT INTO case_plan_actions (
            case_plan_id,
            goal_id,
            action_description,
            responsible_person_type,
            responsible_person_name,
            responsible_user_id,
            target_date,
            status,
            linked_service_name,
            notes,
            created_by
          ) VALUES (
            '${createdPlan.id}',
            '${goalId}',
            '${this.escapeStr(a.actionDescription)}',
            '${a.responsiblePersonType || 'case_worker'}',
            ${a.responsiblePersonName ? `'${this.escapeStr(a.responsiblePersonName)}'` : 'NULL'},
            ${a.responsibleUserId ? `'${a.responsibleUserId}'` : 'NULL'},
            '${this.formatDate(a.targetDate)}',
            '${a.status || 'pending'}',
            ${a.linkedServiceName ? `'${this.escapeStr(a.linkedServiceName)}'` : 'NULL'},
            ${a.notes ? `'${this.escapeStr(a.notes)}'` : 'NULL'},
            '${user.id}'
          )
          RETURNING *;
        `);
        insertedActions.push((aRes.rows || aRes)[0]);
      }
    }

    // 9. Attach Evidence if provided
    let attachedEvidence = null;
    if (evidence) {
      attachedEvidence = await this.attachPlanEvidence({
        user,
        planId: createdPlan.id,
        evidenceData: evidence,
        deviceSessionId,
      });
    }

    // 10. Audit Log
    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'CASE_PLAN_CREATED',
        entityType: 'case_plans',
        entityId: createdPlan.id,
        deviceSessionId,
        details: {
          caseId,
          assessmentId,
          versionNumber: 1,
          goalsCount: insertedGoals.length,
          actionsCount: insertedActions.length,
          participantAgreementStatus: createdPlan.participant_agreement_status,
          targetReviewDate: createdPlan.target_review_date,
        },
      });
    }

    return {
      ...createdPlan,
      goals: insertedGoals,
      actions: insertedActions,
      evidence: attachedEvidence,
    };
  }

  /**
   * Revise an existing case plan, retaining immutable history (FR-036)
   * 
   * @param {Object} params
   * @param {Object} params.user Current user
   * @param {string} params.planId Existing case plan ID
   * @param {string} params.revisionReason Mandatory reason explaining why the plan was changed
   * @param {Object} [params.updatedPlanData]
   * @param {Array<Object>} [params.newGoals]
   * @param {Array<Object>} [params.newActions]
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async reviseCasePlan({
    user,
    planId,
    revisionReason,
    updatedPlanData = {},
    newGoals = null,
    newActions = null,
    deviceSessionId = null,
  }) {
    // 1. Mandatory revision reason check (FR-036)
    if (!revisionReason || !revisionReason.trim()) {
      throw new Error('Plan revision strictly requires a documented reason for change (FR-036).');
    }

    // 2. Fetch existing plan
    const oldRes = await this.db.query(`
      SELECT * FROM case_plans
      WHERE id = '${planId}';
    `);
    const oldPlan = (oldRes.rows || oldRes)[0];
    if (!oldPlan) {
      throw new Error(`Case plan '${planId}' not found.`);
    }

    // RBAC check
    const authz = await this.rbac.authorize({
      user,
      action: 'cases:write_narrative',
      resource: { id: oldPlan.case_id },
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    const nextVersion = oldPlan.version_number + 1;

    // 3. Set existing plan to not latest and status = 'revised'
    await this.db.query(`
      UPDATE case_plans
      SET is_latest = false,
          plan_status = 'revised',
          updated_at = now()
      WHERE id = '${oldPlan.id}';
    `);

    // 4. Insert new Plan Version
    const targetReviewDate = this.formatDate(updatedPlanData.targetReviewDate || oldPlan.target_review_date);
    const formulationDate = this.formatDate(updatedPlanData.formulationDate || oldPlan.formulation_date);
    const strengthsSummary = updatedPlanData.overallStrengthsSummary !== undefined
      ? updatedPlanData.overallStrengthsSummary
      : oldPlan.overall_strengths_summary;
    const needsSummary = updatedPlanData.overallNeedsSummary !== undefined
      ? updatedPlanData.overallNeedsSummary
      : oldPlan.overall_needs_summary;
    const participantStatus = updatedPlanData.participantAgreementStatus || oldPlan.participant_agreement_status;
    const participantNotes = updatedPlanData.participantAgreementNotes !== undefined
      ? updatedPlanData.participantAgreementNotes
      : oldPlan.participant_agreement_notes;
    const caregiverStatus = updatedPlanData.caregiverAgreementStatus || oldPlan.caregiver_agreement_status;
    const caregiverNotes = updatedPlanData.caregiverAgreementNotes !== undefined
      ? updatedPlanData.caregiverAgreementNotes
      : oldPlan.caregiver_agreement_notes;

    const newPlanRes = await this.db.query(`
      INSERT INTO case_plans (
        case_id,
        assessment_id,
        version_number,
        is_latest,
        parent_plan_id,
        plan_status,
        formulation_date,
        target_review_date,
        review_status,
        responsible_worker_id,
        supervisor_id,
        overall_strengths_summary,
        overall_needs_summary,
        participant_agreement_status,
        participant_agreement_notes,
        caregiver_agreement_status,
        caregiver_agreement_notes,
        revision_reason,
        created_by
      ) VALUES (
        '${oldPlan.case_id}',
        '${oldPlan.assessment_id}',
        ${nextVersion},
        true,
        '${oldPlan.id}',
        'active',
        '${formulationDate}',
        '${targetReviewDate}',
        'pending',
        '${updatedPlanData.responsibleWorkerId || oldPlan.responsible_worker_id}',
        '${updatedPlanData.supervisorId || oldPlan.supervisor_id}',
        ${strengthsSummary ? `'${this.escapeStr(strengthsSummary)}'` : 'NULL'},
        ${needsSummary ? `'${this.escapeStr(needsSummary)}'` : 'NULL'},
        '${participantStatus}',
        ${participantNotes ? `'${this.escapeStr(participantNotes)}'` : 'NULL'},
        '${caregiverStatus}',
        ${caregiverNotes ? `'${this.escapeStr(caregiverNotes)}'` : 'NULL'},
        '${this.escapeStr(revisionReason)}',
        '${user.id}'
      )
      RETURNING *;
    `);
    const newPlan = (newPlanRes.rows || newPlanRes)[0];

    // 5. Goals: if newGoals supplied, insert them; otherwise copy from old plan version
    const insertedGoals = [];
    if (newGoals && newGoals.length > 0) {
      for (const g of newGoals) {
        const gRes = await this.db.query(`
          INSERT INTO case_plan_goals (
            case_plan_id,
            participant_id,
            outcome_domain_id,
            goal_description,
            goal_category,
            target_completion_date,
            status,
            participant_agreement_status,
            participant_disagreement_notes,
            priority,
            created_by
          ) VALUES (
            '${newPlan.id}',
            '${g.participantId}',
            ${g.outcomeDomainId ? `'${g.outcomeDomainId}'` : 'NULL'},
            '${this.escapeStr(g.goalDescription)}',
            ${g.goalCategory ? `'${this.escapeStr(g.goalCategory)}'` : 'NULL'},
            '${this.formatDate(g.targetCompletionDate)}',
            '${g.status || 'in_progress'}',
            '${g.participantAgreementStatus || 'agreed'}',
            ${g.participantDisagreementNotes ? `'${this.escapeStr(g.participantDisagreementNotes)}'` : 'NULL'},
            '${g.priority || 'medium'}',
            '${user.id}'
          )
          RETURNING *;
        `);
        insertedGoals.push((gRes.rows || gRes)[0]);
      }
    } else {
      // Copy existing goals from old version to new version
      const oldGoalsRes = await this.db.query(`
        SELECT * FROM case_plan_goals WHERE case_plan_id = '${oldPlan.id}';
      `);
      const oldGoals = oldGoalsRes.rows || oldGoalsRes;
      for (const g of oldGoals) {
        const gRes = await this.db.query(`
          INSERT INTO case_plan_goals (
            case_plan_id,
            participant_id,
            outcome_domain_id,
            goal_description,
            goal_category,
            target_completion_date,
            status,
            participant_agreement_status,
            participant_disagreement_notes,
            priority,
            created_by
          ) VALUES (
            '${newPlan.id}',
            '${g.participant_id}',
            ${g.outcome_domain_id ? `'${g.outcome_domain_id}'` : 'NULL'},
            '${this.escapeStr(g.goal_description)}',
            ${g.goal_category ? `'${this.escapeStr(g.goal_category)}'` : 'NULL'},
            '${this.formatDate(g.target_completion_date)}',
            '${g.status}',
            '${g.participant_agreement_status}',
            ${g.participant_disagreement_notes ? `'${this.escapeStr(g.participant_disagreement_notes)}'` : 'NULL'},
            '${g.priority}',
            '${user.id}'
          )
          RETURNING *;
        `);
        insertedGoals.push((gRes.rows || gRes)[0]);
      }
    }

    // 6. Actions: if newActions provided, insert; otherwise copy
    const insertedActions = [];
    if (newActions && newActions.length > 0) {
      for (const a of newActions) {
        let goalId = a.goalId;
        if (!goalId && a.goalIndex !== undefined && insertedGoals[a.goalIndex]) {
          goalId = insertedGoals[a.goalIndex].id;
        } else if (!goalId && insertedGoals.length > 0) {
          goalId = insertedGoals[0].id;
        }

        const aRes = await this.db.query(`
          INSERT INTO case_plan_actions (
            case_plan_id,
            goal_id,
            action_description,
            responsible_person_type,
            responsible_person_name,
            responsible_user_id,
            target_date,
            status,
            linked_service_name,
            notes,
            created_by
          ) VALUES (
            '${newPlan.id}',
            '${goalId}',
            '${this.escapeStr(a.actionDescription)}',
            '${a.responsiblePersonType || 'case_worker'}',
            ${a.responsiblePersonName ? `'${this.escapeStr(a.responsiblePersonName)}'` : 'NULL'},
            ${a.responsibleUserId ? `'${a.responsibleUserId}'` : 'NULL'},
            '${this.formatDate(a.targetDate)}',
            '${a.status || 'pending'}',
            ${a.linkedServiceName ? `'${this.escapeStr(a.linkedServiceName)}'` : 'NULL'},
            ${a.notes ? `'${this.escapeStr(a.notes)}'` : 'NULL'},
            '${user.id}'
          )
          RETURNING *;
        `);
        insertedActions.push((aRes.rows || aRes)[0]);
      }
    } else {
      const oldActionsRes = await this.db.query(`
        SELECT * FROM case_plan_actions WHERE case_plan_id = '${oldPlan.id}';
      `);
      const oldActions = oldActionsRes.rows || oldActionsRes;
      for (const a of oldActions) {
        const matchingGoal = insertedGoals[0]; // fallback
        const aRes = await this.db.query(`
          INSERT INTO case_plan_actions (
            case_plan_id,
            goal_id,
            action_description,
            responsible_person_type,
            responsible_person_name,
            responsible_user_id,
            target_date,
            status,
            linked_service_name,
            notes,
            created_by
          ) VALUES (
            '${newPlan.id}',
            '${matchingGoal ? matchingGoal.id : a.goal_id}',
            '${this.escapeStr(a.action_description)}',
            '${a.responsible_person_type}',
            ${a.responsible_person_name ? `'${this.escapeStr(a.responsible_person_name)}'` : 'NULL'},
            ${a.responsible_user_id ? `'${a.responsible_user_id}'` : 'NULL'},
            '${this.formatDate(a.target_date)}',
            '${a.status}',
            ${a.linked_service_name ? `'${this.escapeStr(a.linked_service_name)}'` : 'NULL'},
            ${a.notes ? `'${this.escapeStr(a.notes)}'` : 'NULL'},
            '${user.id}'
          )
          RETURNING *;
        `);
        insertedActions.push((aRes.rows || aRes)[0]);
      }
    }

    // 7. Audit log
    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'CASE_PLAN_REVISED',
        entityType: 'case_plans',
        entityId: newPlan.id,
        deviceSessionId,
        details: {
          caseId: oldPlan.case_id,
          parentPlanId: oldPlan.id,
          versionNumber: nextVersion,
          revisionReason,
        },
      });
    }

    return {
      ...newPlan,
      goals: insertedGoals,
      actions: insertedActions,
    };
  }

  /**
   * Get a specific case plan by ID with resolved goals, domain names, actions, and evidence
   * @param {string} planId 
   * @returns {Promise<Object>}
   */
  async getCasePlan(planId) {
    const planRes = await this.db.query(`
      SELECT cp.*,
             u_worker.name AS responsible_worker_name,
             u_super.name AS supervisor_name
      FROM case_plans cp
      LEFT JOIN users u_worker ON cp.responsible_worker_id = u_worker.id
      LEFT JOIN users u_super ON cp.supervisor_id = u_super.id
      WHERE cp.id = '${planId}';
    `);
    const plan = (planRes.rows || planRes)[0];
    if (!plan) return null;

    const goalsRes = await this.db.query(`
      SELECT g.*,
             od.code AS outcome_domain_code,
             od.domain_name AS outcome_domain_name,
             p.names AS participant_names,
             p.unique_participant_number
      FROM case_plan_goals g
      LEFT JOIN outcome_domains od ON g.outcome_domain_id = od.id
      LEFT JOIN participants p ON g.participant_id = p.id
      WHERE g.case_plan_id = '${plan.id}'
      ORDER BY g.created_at ASC;
    `);
    const goals = goalsRes.rows || goalsRes;

    const actionsRes = await this.db.query(`
      SELECT a.*,
             u.name AS responsible_user_name
      FROM case_plan_actions a
      LEFT JOIN users u ON a.responsible_user_id = u.id
      WHERE a.case_plan_id = '${plan.id}'
      ORDER BY a.target_date ASC;
    `);
    const actions = actionsRes.rows || actionsRes;

    const evidenceRes = await this.db.query(`
      SELECT * FROM case_plan_evidence_attachments
      WHERE case_plan_id = '${plan.id}'
      ORDER BY created_at ASC;
    `);
    const evidence = evidenceRes.rows || evidenceRes;

    return {
      ...plan,
      goals,
      actions,
      evidence,
    };
  }

  /**
   * Get complete version history for a case's plans (FR-036)
   * @param {string} caseId 
   * @returns {Promise<Array<Object>>}
   */
  async getCasePlanVersionHistory(caseId) {
    const res = await this.db.query(`
      SELECT id, version_number, is_latest, plan_status, formulation_date, target_review_date, revision_reason, created_at
      FROM case_plans
      WHERE case_id = '${caseId}'
      ORDER BY version_number ASC;
    `);
    return res.rows || res;
  }

  /**
   * Attach evidence / signature acknowledgment to a case plan (FR-035)
   * Reuses the Step 4 evidence attachment pattern
   */
  async attachPlanEvidence({ user, planId, evidenceData, deviceSessionId = null }) {
    const {
      evidenceType,
      fileName,
      fileType = 'application/pdf',
      fileSizeBytes = 1024,
      fileHash = null,
      storagePath,
      signedByName,
      signedByRole = 'participant',
      signatureDate = new Date().toISOString().split('T')[0],
    } = evidenceData;

    if (!evidenceType || !fileName || !storagePath || !signedByName) {
      throw new Error('Evidence attachment requires evidenceType, fileName, storagePath, and signedByName.');
    }

    const res = await this.db.query(`
      INSERT INTO case_plan_evidence_attachments (
        case_plan_id,
        evidence_type,
        file_name,
        file_type,
        file_size_bytes,
        file_hash,
        storage_path,
        signed_by_name,
        signed_by_role,
        signature_date,
        created_by
      ) VALUES (
        '${planId}',
        '${evidenceType}',
        '${this.escapeStr(fileName)}',
        '${fileType}',
        ${fileSizeBytes},
        ${fileHash ? `'${fileHash}'` : 'NULL'},
        '${this.escapeStr(storagePath)}',
        '${this.escapeStr(signedByName)}',
        '${signedByRole}',
        '${signatureDate}',
        '${user.id}'
      )
      RETURNING *;
    `);
    const created = (res.rows || res)[0];

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'CASE_PLAN_EVIDENCE_ATTACHED',
        entityType: 'case_plan_evidence_attachments',
        entityId: created.id,
        deviceSessionId,
        details: {
          planId,
          evidenceType,
          signedByName,
          signedByRole,
        },
      });
    }

    return created;
  }

  /**
   * Query overdue case plans & overdue reviews (FR-037)
   * @param {Object} [filters]
   * @param {string} [filters.workerId]
   * @param {string} [filters.supervisorId]
   * @returns {Promise<Array<Object>>}
   */
  async getOverduePlans(filters = {}) {
    let sql = 'SELECT * FROM view_overdue_case_plans WHERE 1=1';
    if (filters.workerId) {
      sql += ` AND responsible_worker_id = '${filters.workerId}'`;
    }
    if (filters.supervisorId) {
      sql += ` AND supervisor_id = '${filters.supervisorId}'`;
    }
    sql += ' ORDER BY days_overdue DESC;';
    const res = await this.db.query(sql);
    return res.rows || res;
  }

  escapeStr(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/'/g, "''");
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

module.exports = CasePlanService;
