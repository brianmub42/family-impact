/**
 * Data Quality Management & Historical Import Service for FI-CMIS
 * Compliant with FR-089 (Actionable data quality worklists) and FR-090 (Historical CSV import)
 */

const crypto = require('crypto');

class DataQualityService {
  constructor(db, rbacEngine, auditLogger) {
    this.db = db;
    this.rbac = rbacEngine;
    this.auditLogger = auditLogger;
  }

  escapeStr(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/'/g, "''");
  }

  /**
   * Generate actionable data quality report (FR-089)
   * 
   * @param {Object} params
   * @param {Object} params.user Querying user
   * @param {Object} [params.filters]
   * @returns {Promise<Object>} Actionable worklist and summary
   */
  async generateDataQualityReport({ user, filters = {} } = {}) {
    const actionableIssues = [];

    // 1. Missing Mandatory Fields: Active cases without review_due_date
    const missingReviewDateRes = await this.db.query(`
      SELECT c.id AS case_id, c.case_number, c.status, c.opening_date,
             p.id AS participant_id, p.names AS participant_name,
             u.id AS worker_id, u.name AS worker_name
      FROM cases c
      JOIN participants p ON c.participant_id = p.id
      LEFT JOIN users u ON c.assigned_worker_id = u.id
      WHERE c.status IN ('Assessment', 'Active support')
        AND (c.review_due_date IS NULL);
    `);
    const missingReviewDates = missingReviewDateRes.rows || missingReviewDateRes;
    for (const r of missingReviewDates) {
      actionableIssues.push({
        id: `dq-miss-rev-${r.case_id}`,
        category: 'missing_mandatory_fields',
        severity: 'high',
        entityType: 'cases',
        caseId: r.case_id,
        caseNumber: r.case_number,
        participantId: r.participant_id,
        participantName: r.participant_name,
        assignedWorkerId: r.worker_id,
        assignedWorkerName: r.worker_name || 'Unassigned',
        description: `Active case '${r.case_number}' is missing an initial review due date.`,
        actionRequired: 'Update case record with a valid review due date to schedule mandatory casework reviews.',
        detectedAt: new Date().toISOString(),
      });
    }

    // 2. Missing Mandatory Fields: Participants without DOB and without Estimated Age
    const missingDobAgeRes = await this.db.query(`
      SELECT p.id AS participant_id, p.unique_participant_number, p.names AS participant_name,
             c.id AS case_id, c.case_number, u.id AS worker_id, u.name AS worker_name
      FROM participants p
      LEFT JOIN cases c ON c.participant_id = p.id
      LEFT JOIN users u ON c.assigned_worker_id = u.id
      WHERE p.date_of_birth IS NULL AND p.estimated_age IS NULL;
    `);
    const missingDobAge = missingDobAgeRes.rows || missingDobAgeRes;
    for (const r of missingDobAge) {
      actionableIssues.push({
        id: `dq-miss-dob-${r.participant_id}`,
        category: 'missing_mandatory_fields',
        severity: 'critical',
        entityType: 'participants',
        caseId: r.case_id,
        caseNumber: r.case_number || 'N/A',
        participantId: r.participant_id,
        participantName: r.participant_name,
        assignedWorkerId: r.worker_id,
        assignedWorkerName: r.worker_name || 'Unassigned',
        description: `Participant '${r.participant_name}' has neither date of birth nor estimated age.`,
        actionRequired: 'Conduct age assessment or verify civil birth documentation.',
        detectedAt: new Date().toISOString(),
      });
    }

    // 3. Inconsistent Dates: Closure date earlier than opening date
    const inconsistentClosureRes = await this.db.query(`
      SELECT c.id AS case_id, c.case_number, c.opening_date, c.closure_date,
             p.id AS participant_id, p.names AS participant_name,
             u.id AS worker_id, u.name AS worker_name
      FROM cases c
      JOIN participants p ON c.participant_id = p.id
      LEFT JOIN users u ON c.assigned_worker_id = u.id
      WHERE c.closure_date IS NOT NULL
        AND c.closure_date < c.opening_date;
    `);
    const inconsistentClosures = inconsistentClosureRes.rows || inconsistentClosureRes;
    for (const r of inconsistentClosures) {
      actionableIssues.push({
        id: `dq-date-close-${r.case_id}`,
        category: 'inconsistent_dates',
        severity: 'critical',
        entityType: 'cases',
        caseId: r.case_id,
        caseNumber: r.case_number,
        participantId: r.participant_id,
        participantName: r.participant_name,
        assignedWorkerId: r.worker_id,
        assignedWorkerName: r.worker_name || 'Unassigned',
        description: `Case '${r.case_number}' has closure date (${r.closure_date}) earlier than opening date (${r.opening_date}).`,
        actionRequired: 'Correct chronology in case closure and opening timeline.',
        detectedAt: new Date().toISOString(),
      });
    }

    // 4. Inconsistent Dates: Active cases with severely overdue reviews (> 30 days past due)
    const overdueReviewRes = await this.db.query(`
      SELECT c.id AS case_id, c.case_number, c.review_due_date,
             p.id AS participant_id, p.names AS participant_name,
             u.id AS worker_id, u.name AS worker_name
      FROM cases c
      JOIN participants p ON c.participant_id = p.id
      LEFT JOIN users u ON c.assigned_worker_id = u.id
      WHERE c.status = 'Active support'
        AND c.review_due_date < CURRENT_DATE - INTERVAL '14 days';
    `);
    const overdueReviews = overdueReviewRes.rows || overdueReviewRes;
    for (const r of overdueReviews) {
      actionableIssues.push({
        id: `dq-date-overdue-${r.case_id}`,
        category: 'inconsistent_dates',
        severity: 'high',
        entityType: 'cases',
        caseId: r.case_id,
        caseNumber: r.case_number,
        participantId: r.participant_id,
        participantName: r.participant_name,
        assignedWorkerId: r.worker_id,
        assignedWorkerName: r.worker_name || 'Unassigned',
        description: `Active case '${r.case_number}' has review date overdue since ${r.review_due_date}.`,
        actionRequired: 'Schedule periodic review and revise case plan in supervision portal.',
        detectedAt: new Date().toISOString(),
      });
    }

    // 5. Inconsistent Dates: Date of Birth in the future
    const futureDobRes = await this.db.query(`
      SELECT p.id AS participant_id, p.unique_participant_number, p.names AS participant_name, p.date_of_birth
      FROM participants p
      WHERE p.date_of_birth > CURRENT_DATE;
    `);
    const futureDobs = futureDobRes.rows || futureDobRes;
    for (const r of futureDobs) {
      actionableIssues.push({
        id: `dq-date-future-dob-${r.participant_id}`,
        category: 'inconsistent_dates',
        severity: 'critical',
        entityType: 'participants',
        participantId: r.participant_id,
        participantName: r.participant_name,
        description: `Participant '${r.participant_name}' has invalid future birth date: ${r.date_of_birth}.`,
        actionRequired: 'Correct participant date of birth.',
        detectedAt: new Date().toISOString(),
      });
    }

    // 6. Overdue Documentation: Cases in Assessment > 30 days without assessment
    const stalledAssessmentsRes = await this.db.query(`
      SELECT c.id AS case_id, c.case_number, c.opening_date,
             p.id AS participant_id, p.names AS participant_name,
             u.id AS worker_id, u.name AS worker_name
      FROM cases c
      JOIN participants p ON c.participant_id = p.id
      LEFT JOIN users u ON c.assigned_worker_id = u.id
      WHERE c.status = 'Assessment'
        AND c.opening_date < CURRENT_DATE - INTERVAL '30 days'
        AND NOT EXISTS (
          SELECT 1 FROM case_assessments ca WHERE ca.case_id = c.id
        );
    `);
    const stalledAssessments = stalledAssessmentsRes.rows || stalledAssessmentsRes;
    for (const r of stalledAssessments) {
      actionableIssues.push({
        id: `dq-stalled-assess-${r.case_id}`,
        category: 'overdue_documentation',
        severity: 'high',
        entityType: 'cases',
        caseId: r.case_id,
        caseNumber: r.case_number,
        participantId: r.participant_id,
        participantName: r.participant_name,
        assignedWorkerId: r.worker_id,
        assignedWorkerName: r.worker_name || 'Unassigned',
        description: `Case '${r.case_number}' has been in Assessment status for over 30 days without completed assessment form.`,
        actionRequired: 'Finalize initial risk & needs assessment or escalate to supervisor.',
        detectedAt: new Date().toISOString(),
      });
    }

    // Category aggregations
    const counts = {
      missing_mandatory_fields: actionableIssues.filter(i => i.category === 'missing_mandatory_fields').length,
      inconsistent_dates: actionableIssues.filter(i => i.category === 'inconsistent_dates').length,
      duplicate_records: actionableIssues.filter(i => i.category === 'duplicate_records').length,
      overdue_documentation: actionableIssues.filter(i => i.category === 'overdue_documentation').length,
    };

    return {
      generatedAt: new Date().toISOString(),
      summary: {
        totalIssues: actionableIssues.length,
        criticalCount: actionableIssues.filter(i => i.severity === 'critical').length,
        highCount: actionableIssues.filter(i => i.severity === 'high').length,
        mediumCount: actionableIssues.filter(i => i.severity === 'medium').length,
        breakdownByCategory: counts,
      },
      actionableWorklist: actionableIssues,
    };
  }

  /**
   * Historical Data Import via CSV (FR-090)
   * 
   * @param {Object} params
   * @param {Object} params.user Current user (system administrator or data quality officer)
   * @param {string} params.csvContent Plain CSV text
   * @param {string} params.filename Original file name
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>} Import audit batch record and error log
   */
  async importHistoricalParticipants({ user, csvContent, filename = 'historical_participants.csv', deviceSessionId = null }) {
    if (!csvContent || !csvContent.trim()) {
      throw new Error('CSV content cannot be empty.');
    }

    const lines = csvContent.trim().split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);
    if (lines.length < 2) {
      throw new Error('CSV must contain a header row and at least one data row.');
    }

    const headers = lines[0].split(',').map(h => h.trim().toLowerCase());
    const expectedFields = ['names', 'sex'];
    for (const f of expectedFields) {
      if (!headers.includes(f)) {
        throw new Error(`CSV missing mandatory header: '${f}'. Required: names, sex, and date_of_birth or estimated_age.`);
      }
    }

    const nameIdx = headers.indexOf('names');
    const sexIdx = headers.indexOf('sex');
    const dobIdx = headers.indexOf('date_of_birth');
    const ageIdx = headers.indexOf('estimated_age');
    const contactIdx = headers.indexOf('contact_details');
    const preferredNameIdx = headers.indexOf('preferred_name');

    let importedCount = 0;
    const errors = [];
    const createdParticipants = [];

    for (let i = 1; i < lines.length; i++) {
      const rowNum = i + 1;
      const values = lines[i].split(',').map(v => v.trim().replace(/^["']|["']$/g, ''));

      const names = values[nameIdx];
      const sex = (values[sexIdx] || '').toLowerCase();
      const dob = dobIdx !== -1 && values[dobIdx] ? values[dobIdx] : null;
      const age = ageIdx !== -1 && values[ageIdx] ? parseInt(values[ageIdx], 10) : null;
      const contact = contactIdx !== -1 && values[contactIdx] ? values[contactIdx] : '';
      const preferredName = preferredNameIdx !== -1 && values[preferredNameIdx] ? values[preferredNameIdx] : null;

      // Validation
      if (!names) {
        errors.push({ row: rowNum, error: 'Validation failure: missing mandatory participant name.' });
        continue;
      }
      if (!['male', 'female', 'other'].includes(sex)) {
        errors.push({ row: rowNum, error: `Validation failure: invalid sex '${sex}'. Must be female or male.` });
        continue;
      }
      if (!dob && (isNaN(age) || age === null)) {
        errors.push({ row: rowNum, error: 'Validation failure: must provide either date_of_birth (YYYY-MM-DD) or estimated_age.' });
        continue;
      }

      try {
        const participantId = crypto.randomUUID();
        const upn = `FI-IMP-2026-${Math.floor(1000 + Math.random() * 9000)}`;
        const dobVal = dob ? `'${dob}'` : 'NULL';
        const ageVal = !isNaN(age) && age !== null ? age : 'NULL';
        const contactJson = JSON.stringify({ address: contact });

        const res = await this.db.query(`
          INSERT INTO participants (
            id, unique_participant_number, names, preferred_name, sex,
            date_of_birth, estimated_age, contact_details, created_by
          ) VALUES (
            '${participantId}',
            '${this.escapeStr(upn)}',
            '${this.escapeStr(names)}',
            ${preferredName ? `'${this.escapeStr(preferredName)}'` : 'NULL'},
            '${this.escapeStr(sex)}',
            ${dobVal},
            ${ageVal},
            '${this.escapeStr(contactJson)}'::jsonb,
            '${user.id}'
          ) RETURNING *;
        `);
        const participant = (res.rows || res)[0];
        createdParticipants.push(participant);
        importedCount++;
      } catch (err) {
        errors.push({ row: rowNum, error: `Database insert failed: ${err.message}` });
      }
    }

    // Save batch record in data_import_batches
    const failedCount = errors.length;
    const batchRes = await this.db.query(`
      INSERT INTO data_import_batches (
        filename, file_format, total_rows, imported_rows, failed_rows, error_log, imported_by, created_by
      ) VALUES (
        '${this.escapeStr(filename)}',
        'csv',
        ${lines.length - 1},
        ${importedCount},
        ${failedCount},
        '${this.escapeStr(JSON.stringify(errors))}'::jsonb,
        '${user.id}',
        '${user.id}'
      ) RETURNING *;
    `);
    const batch = (batchRes.rows || batchRes)[0];

    // Audit log import
    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'DATA_IMPORT_COMPLETED',
        entityType: 'data_import_batches',
        entityId: batch.id,
        deviceSessionId,
        details: {
          filename,
          totalRows: lines.length - 1,
          importedRows: importedCount,
          failedRows: failedCount,
        },
      });
    }

    return {
      batchId: batch.id,
      filename,
      totalRows: lines.length - 1,
      importedCount,
      failedCount,
      errors,
      createdParticipants,
    };
  }
}

module.exports = DataQualityService;
