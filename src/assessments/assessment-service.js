/**
 * Assessment & Risk Rating Service for FI-CMIS
 * Compliant with FR-026, FR-027, FR-028, FR-029, FR-030, FR-031, FR-032
 */

class AssessmentService {
  constructor(db, rbacEngine, auditLogger) {
    this.db = db;
    this.rbac = rbacEngine;
    this.auditLogger = auditLogger;
  }

  /**
   * Get active assessment template and questions for a programme stream
   */
  async getTemplateByProgramme(programmeStream) {
    const tplRes = await this.db.query(`
      SELECT * FROM assessment_templates
      WHERE programme_stream = '${programmeStream}' AND is_active = true
      ORDER BY version DESC LIMIT 1;
    `);
    const template = (tplRes.rows || tplRes)[0];
    if (!template) {
      throw new Error(`No active assessment template found for programme stream '${programmeStream}'.`);
    }

    const secRes = await this.db.query(`
      SELECT * FROM assessment_sections
      WHERE template_id = '${template.id}'
      ORDER BY display_order ASC;
    `);
    const sections = secRes.rows || secRes;

    const qRes = await this.db.query(`
      SELECT q.* FROM assessment_questions q
      JOIN assessment_sections s ON s.id = q.section_id
      WHERE s.template_id = '${template.id}'
      ORDER BY s.display_order ASC;
    `);
    const questions = qRes.rows || qRes;

    return {
      template,
      sections,
      questions,
    };
  }

  /**
   * Calculate transparent risk score based on template rules
   * @param {Array<Object>} questions 
   * @param {Array<Object>} responses 
   * @returns {{ calculatedScore: number, calculatedRiskLevel: string, alertTriggered: boolean, alertReason?: string }}
   */
  calculateRisk(questions, responses) {
    const qMap = new Map(questions.map(q => [q.id, q]));
    let totalWeightedScore = 0;
    let totalWeight = 0;
    let alertTriggered = false;
    let alertReason = null;

    for (const r of responses) {
      const q = qMap.get(r.questionId);
      if (!q) continue;

      const weight = Number(q.risk_weight) || 1.0;
      let normalizedItemScore = 0; // 0 to 100

      if (q.question_type === 'rating_1_5') {
        const val = Number(r.responseValue);
        if (q.framing === 'strength') {
          // Higher strength means lower risk
          normalizedItemScore = ((5 - val) / 4) * 100;
        } else {
          // Higher rating means higher risk/need
          normalizedItemScore = ((val - 1) / 4) * 100;

          // Critical protection alert condition (FR-030)
          if (q.framing === 'risk' && val >= 5) {
            alertTriggered = true;
            alertReason = `Critical protection risk reported on '${q.question_text}' (Rating: ${val}/5)`;
          }
        }
      } else if (q.question_type === 'boolean') {
        const val = r.responseValue === true || r.responseValue === 'true';
        normalizedItemScore = val ? 100 : 0;
      } else if (q.question_type === 'single_choice') {
        if (r.responseValue === 'no_contact') normalizedItemScore = 60;
        else if (r.responseValue === 'rare_annual') normalizedItemScore = 40;
        else normalizedItemScore = 20;
      }

      r.scoreContribution = Math.round(normalizedItemScore);
      totalWeightedScore += normalizedItemScore * weight;
      totalWeight += weight;
    }

    const rawScore = totalWeight > 0 ? Math.round(totalWeightedScore / totalWeight) : 0;
    const finalScore = Math.max(0, Math.min(100, rawScore));

    let riskLevel = 'low';
    if (finalScore >= 81) riskLevel = 'critical';
    else if (finalScore >= 56) riskLevel = 'high';
    else if (finalScore >= 26) riskLevel = 'medium';

    if (riskLevel === 'critical' && !alertTriggered) {
      alertTriggered = true;
      alertReason = `Calculated composite assessment score of ${finalScore} exceeds critical threshold (80).`;
    }

    return {
      calculatedScore: finalScore,
      calculatedRiskLevel: riskLevel,
      alertTriggered,
      alertReason,
    };
  }

  /**
   * Save a versioned assessment with professional override support
   * 
   * @param {Object} params
   * @param {Object} params.user Current caseworker
   * @param {string} params.caseId UUID of case
   * @param {string} params.templateId UUID of assessment template
   * @param {Object} params.assessmentData Top-level assessment narrative & metadata
   * @param {Array<Object>} params.responses List of question responses
   * @param {string} [params.overrideRisk] Optional caseworker professional override ('low', 'medium', 'high', 'critical')
   * @param {string} [params.overrideReason] Required if overrideRisk is provided
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async saveAssessment({
    user,
    caseId,
    templateId,
    assessmentData,
    responses,
    overrideRisk = null,
    overrideReason = null,
    deviceSessionId = null,
  }) {
    // 1. RBAC Check: Casework narrative editing
    const authz = await this.rbac.authorize({
      user,
      action: 'cases:write_narrative',
      resource: { id: caseId },
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    // 2. Safeguarding Validation: "Do Not Contact Father" Instruction (URD Section 4.3)
    if (assessmentData.doNotContactFather && (!assessmentData.doNotContactReason || !assessmentData.doNotContactReason.trim())) {
      throw new Error('URD Section 4.3 Requirement: Activating the "Do Not Contact Father" flag strictly requires a documented reason.');
    }

    // 3. Fetch questions and calculate risk transparently (FR-029)
    const qRes = await this.db.query(`
      SELECT q.* FROM assessment_questions q
      JOIN assessment_sections s ON s.id = q.section_id
      WHERE s.template_id = '${templateId}';
    `);
    const questions = qRes.rows || qRes;
    const calc = this.calculateRisk(questions, responses);

    // 4. Professional Risk Override Evaluation (FR-029)
    let finalRiskLevel = calc.calculatedRiskLevel;
    let riskOverrideApplied = false;

    if (overrideRisk && overrideRisk !== calc.calculatedRiskLevel) {
      if (!overrideReason || !overrideReason.trim()) {
        throw new Error('FR-029 Requirement: Overriding calculated risk level strictly requires a recorded professional judgement reason.');
      }
      finalRiskLevel = overrideRisk;
      riskOverrideApplied = true;
    }

    // 5. Versioning (FR-031): Never overwrite existing baseline
    const versionRes = await this.db.query(`
      SELECT MAX(version_number) as max_version 
      FROM case_assessments 
      WHERE case_id = '${caseId}';
    `);
    const currentMax = Number((versionRes.rows || versionRes)[0].max_version) || 0;
    const newVersionNumber = currentMax + 1;

    // Mark previous versions as non-latest
    if (currentMax > 0) {
      await this.db.query(`
        UPDATE case_assessments SET is_latest = false, updated_at = NOW() WHERE case_id = '${caseId}';
      `);
    }

    // 6. Insert new Versioned Case Assessment
    const insertSql = `
      INSERT INTO case_assessments (
        case_id, template_id, version_number, is_latest, assessor_id,
        assessment_date, do_not_contact_father, do_not_contact_reason,
        primary_outcome_goal, calculated_risk_level, calculated_risk_score,
        final_risk_level, risk_override_applied, risk_override_reason,
        strengths_summary, needs_summary, risks_summary, priorities_summary,
        urgent_safeguarding_alert, urgent_safeguarding_notes, created_by
      ) VALUES (
        '${caseId}', '${templateId}', ${newVersionNumber}, true, '${user.id}',
        CURRENT_DATE, ${assessmentData.doNotContactFather || false},
        ${assessmentData.doNotContactReason ? `'${assessmentData.doNotContactReason.replace(/'/g, "''")}'` : 'NULL'},
        '${assessmentData.primaryOutcomeGoal || 'safety'}',
        '${calc.calculatedRiskLevel}', ${calc.calculatedScore},
        '${finalRiskLevel}', ${riskOverrideApplied},
        ${overrideReason ? `'${overrideReason.replace(/'/g, "''")}'` : 'NULL'},
        ${assessmentData.strengthsSummary ? `'${assessmentData.strengthsSummary.replace(/'/g, "''")}'` : 'NULL'},
        ${assessmentData.needsSummary ? `'${assessmentData.needsSummary.replace(/'/g, "''")}'` : 'NULL'},
        ${assessmentData.risksSummary ? `'${assessmentData.risksSummary.replace(/'/g, "''")}'` : 'NULL'},
        ${assessmentData.prioritiesSummary ? `'${assessmentData.prioritiesSummary.replace(/'/g, "''")}'` : 'NULL'},
        ${calc.alertTriggered || finalRiskLevel === 'critical'},
        ${calc.alertReason ? `'${calc.alertReason.replace(/'/g, "''")}'` : 'NULL'},
        '${user.id}'
      ) RETURNING *;
    `;

    const res = await this.db.query(insertSql);
    const assessment = (res.rows || res)[0];

    // 7. Insert Assessment Responses
    for (const r of responses) {
      const valJson = JSON.stringify(r.responseValue);
      await this.db.query(`
        INSERT INTO assessment_responses (
          assessment_id, question_id, response_value, score_contribution, notes, created_by
        ) VALUES (
          '${assessment.id}', '${r.questionId}', '${valJson.replace(/'/g, "''")}'::jsonb,
          ${r.scoreContribution || 0},
          ${r.notes ? `'${r.notes.replace(/'/g, "''")}'` : 'NULL'},
          '${user.id}'
        );
      `);
    }

    // 8. Urgent Safeguarding Alert Trigger (FR-030)
    let alertRecord = null;
    if (calc.alertTriggered || finalRiskLevel === 'critical') {
      const alertRes = await this.db.query(`
        INSERT INTO assessment_alerts (
          assessment_id, case_id, alert_type, severity, trigger_reason, created_by
        ) VALUES (
          '${assessment.id}', '${caseId}', 'safeguarding_crisis',
          '${finalRiskLevel === 'critical' ? 'critical' : 'high'}',
          '${(calc.alertReason || 'Critical risk level detected').replace(/'/g, "''")}',
          '${user.id}'
        ) RETURNING *;
      `);
      alertRecord = (alertRes.rows || alertRes)[0];

      await this.auditLogger.log({
        userId: user.id,
        actionType: 'ASSESSMENT_ALERT_TRIGGERED',
        entityType: 'assessment_alerts',
        entityId: alertRecord.id,
        deviceSessionId,
        details: {
          caseId,
          assessmentId: assessment.id,
          triggerReason: calc.alertReason,
          severity: alertRecord.severity,
        },
        createdBy: user.id,
      });
    }

    // 9. Update Case Risk Level & Status
    await this.db.query(`
      UPDATE cases
      SET risk_level = '${finalRiskLevel}', updated_at = NOW()
      WHERE id = '${caseId}';
    `);

    // 10. Audit Logging
    await this.auditLogger.log({
      userId: user.id,
      actionType: 'ASSESSMENT_SAVED',
      entityType: 'case_assessments',
      entityId: assessment.id,
      deviceSessionId,
      details: {
        caseId,
        versionNumber: newVersionNumber,
        calculatedRiskLevel: calc.calculatedRiskLevel,
        calculatedRiskScore: calc.calculatedScore,
        finalRiskLevel,
        riskOverrideApplied,
        doNotContactFather: assessment.do_not_contact_father,
        primaryOutcomeGoal: assessment.primary_outcome_goal,
      },
      createdBy: user.id,
    });

    return {
      assessment,
      calculated: calc,
      alert: alertRecord,
    };
  }

  /**
   * Retrieve versioned assessment history for a case (FR-031)
   */
  async getAssessmentHistory(caseId) {
    const res = await this.db.query(`
      SELECT a.*, u.name as assessor_name
      FROM case_assessments a
      JOIN users u ON u.id = a.assessor_id
      WHERE a.case_id = '${caseId}'
      ORDER BY a.version_number ASC;
    `);

    const versions = res.rows || res;
    for (const v of versions) {
      const respRes = await this.db.query(`
        SELECT ar.*, q.question_code, q.question_text, q.framing
        FROM assessment_responses ar
        JOIN assessment_questions q ON q.id = ar.question_id
        WHERE ar.assessment_id = '${v.id}';
      `);
      v.responses = respRes.rows || respRes;
    }

    return versions;
  }
}

module.exports = AssessmentService;
