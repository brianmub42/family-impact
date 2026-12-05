/**
 * Intake & Eligibility Service for FI-CMIS
 * Compliant with FR-020, FR-021, FR-022, FR-086
 */

class IntakeService {
  constructor(db, rbacEngine, auditLogger) {
    this.db = db;
    this.rbac = rbacEngine;
    this.auditLogger = auditLogger;
  }

  async _generateIntakeNumber(district = 'HRE') {
    const prefix = district.slice(0, 3).toUpperCase();
    const year = new Date().getFullYear();
    const countRes = await this.db.query(`SELECT COUNT(*) as count FROM intakes;`);
    const count = Number((countRes.rows || countRes)[0].count) + 1;
    const seq = String(count).padStart(4, '0');
    return `INT-${prefix}-${year}-${seq}`;
  }

  /**
   * Register an Intake Record (FR-020)
   */
  async createIntake({ user, intakeData, deviceSessionId = null }) {
    const authz = await this.rbac.authorize({
      user,
      action: 'cases:create',
      resource: {
        province: intakeData.province,
        district: intakeData.district,
        programme_stream: intakeData.programmeStream,
      },
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    const intakeNumber = await this._generateIntakeNumber(intakeData.district || 'HRE');

    const query = `
      INSERT INTO intakes (
        intake_number, participant_id, programme_stream,
        referral_source, presenting_concern, urgency,
        community, ward, district, province,
        referring_party_name, referring_party_organization, referring_party_contact,
        status, created_by
      ) VALUES (
        '${intakeNumber}', '${intakeData.participantId}', '${intakeData.programmeStream}',
        '${intakeData.referralSource.replace(/'/g, "''")}',
        '${intakeData.presentingConcern.replace(/'/g, "''")}',
        '${intakeData.urgency || 'medium'}',
        '${intakeData.community.replace(/'/g, "''")}',
        '${intakeData.ward.replace(/'/g, "''")}',
        '${intakeData.district.replace(/'/g, "''")}',
        '${intakeData.province.replace(/'/g, "''")}',
        ${intakeData.referringPartyName ? `'${intakeData.referringPartyName.replace(/'/g, "''")}'` : 'NULL'},
        ${intakeData.referringPartyOrganization ? `'${intakeData.referringPartyOrganization.replace(/'/g, "''")}'` : 'NULL'},
        ${intakeData.referringPartyContact ? `'${intakeData.referringPartyContact.replace(/'/g, "''")}'` : 'NULL'},
        'Intake received', '${user.id}'
      ) RETURNING *;
    `;

    const res = await this.db.query(query);
    const intake = (res.rows || res)[0];

    await this.auditLogger.log({
      userId: user.id,
      actionType: 'INTAKE_CREATED',
      entityType: 'intakes',
      entityId: intake.id,
      deviceSessionId,
      details: {
        intakeNumber,
        participantId: intakeData.participantId,
        programmeStream: intakeData.programmeStream,
        urgency: intakeData.urgency,
      },
      createdBy: user.id,
    });

    return intake;
  }

  /**
   * Get dynamic configurable eligibility questions for a programme stream (FR-021)
   */
  async getEligibilityQuestions(programmeStream) {
    const res = await this.db.query(`
      SELECT * FROM eligibility_questions
      WHERE programme_stream = '${programmeStream}' AND active = true
      ORDER BY created_at ASC;
    `);
    return res.rows || res;
  }

  /**
   * Submit questionnaire responses and evaluate programme eligibility
   */
  async submitEligibilityResponses({ user, intakeId, responses, deviceSessionId = null }) {
    const intakeRes = await this.db.query(`SELECT * FROM intakes WHERE id = '${intakeId}';`);
    const intake = (intakeRes.rows || intakeRes)[0];
    if (!intake) {
      throw new Error(`Intake '${intakeId}' not found.`);
    }

    const questions = await this.getEligibilityQuestions(intake.programme_stream);
    const questionsMap = new Map(questions.map(q => [q.id, q]));

    let allEligible = true;
    const evaluatedResponses = [];

    for (const r of responses) {
      const q = questionsMap.get(r.questionId);
      if (!q) continue;

      let isEligible = false;
      const expected = q.expected_eligible_answer;
      if (expected === true || expected === 'true') {
        isEligible = r.responseValue === true || r.responseValue === 'true';
      } else {
        isEligible = JSON.stringify(r.responseValue) === JSON.stringify(expected);
      }

      if (q.is_mandatory && !isEligible) {
        allEligible = false;
      }

      const valPayload = JSON.stringify(r.responseValue);
      await this.db.query(`
        INSERT INTO intake_eligibility_responses (
          intake_id, question_id, response_value, is_eligible, notes, created_by
        ) VALUES (
          '${intakeId}', '${r.questionId}', '${valPayload.replace(/'/g, "''")}'::jsonb,
          ${isEligible}, ${r.notes ? `'${r.notes.replace(/'/g, "''")}'` : 'NULL'}, '${user.id}'
        )
        ON CONFLICT (intake_id, question_id) DO UPDATE
        SET response_value = EXCLUDED.response_value,
            is_eligible = EXCLUDED.is_eligible,
            notes = EXCLUDED.notes;
      `);

      evaluatedResponses.push({
        questionCode: q.question_code,
        questionText: q.question_text,
        responseValue: r.responseValue,
        isEligible,
      });
    }

    // Transition status to Eligibility review
    await this.db.query(`
      UPDATE intakes SET status = 'Eligibility review', updated_at = NOW() WHERE id = '${intakeId}';
    `);

    await this.auditLogger.log({
      userId: user.id,
      actionType: 'ELIGIBILITY_EVALUATED',
      entityType: 'intakes',
      entityId: intakeId,
      deviceSessionId,
      details: {
        programmeStream: intake.programme_stream,
        allEligible,
        evaluatedCount: evaluatedResponses.length,
      },
      createdBy: user.id,
    });

    return {
      intakeId,
      allEligible,
      evaluatedResponses,
    };
  }

  /**
   * Record intake decision (FR-022)
   * Decisions: accept, wait_list, redirect, decline, refer.
   * Requirement: wait_list strictly requires both reason and waitlistReviewDate!
   */
  async recordIntakeDecision({ user, intakeId, decision, reason, waitlistReviewDate = null, deviceSessionId = null }) {
    const validDecisions = ['accept', 'wait_list', 'redirect', 'decline', 'refer'];
    if (!validDecisions.includes(decision)) {
      throw new Error(`Invalid intake decision '${decision}'. Must be one of: ${validDecisions.join(', ')}`);
    }

    if (!reason || !reason.trim()) {
      throw new Error(`Intake decision '${decision}' strictly requires a documented reason.`);
    }

    if (decision === 'wait_list' && !waitlistReviewDate) {
      throw new Error('Annex B Requirement: Setting status to Wait-listed strictly requires a valid waitlist review date.');
    }

    const reviewDateSql = waitlistReviewDate ? `'${waitlistReviewDate}'` : 'NULL';
    const statusUpdate = decision === 'wait_list' ? 'Wait-listed' : 'Eligibility review';

    const res = await this.db.query(`
      UPDATE intakes
      SET 
        decision = '${decision}',
        decision_reason = '${reason.replace(/'/g, "''")}',
        decision_date = NOW(),
        decided_by = '${user.id}',
        waitlist_review_date = ${reviewDateSql},
        status = '${statusUpdate}',
        updated_at = NOW()
      WHERE id = '${intakeId}'
      RETURNING *;
    `);

    const updatedIntake = (res.rows || res)[0];
    if (!updatedIntake) {
      throw new Error(`Intake '${intakeId}' not found.`);
    }

    await this.auditLogger.log({
      userId: user.id,
      actionType: 'INTAKE_DECISION_RECORDED',
      entityType: 'intakes',
      entityId: intakeId,
      deviceSessionId,
      details: {
        decision,
        reason,
        waitlistReviewDate,
      },
      createdBy: user.id,
    });

    return updatedIntake;
  }
}

module.exports = IntakeService;
