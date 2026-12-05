/**
 * Group Programmes, Cohorts, Attendance & Outcomes Service for FI-CMIS
 * Compliant with FR-054, FR-055, FR-056, FR-057, and Section 3.2 Access Principles
 */

class GroupService {
  constructor(db, rbacEngine, auditLogger) {
    this.db = db;
    this.rbac = rbacEngine;
    this.auditLogger = auditLogger;
  }

  /**
   * Create a group/cohort/workshop programme (FR-054)
   * 
   * @param {Object} params
   * @param {Object} params.user
   * @param {Object} params.data
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async createGroupProgramme({ user, data, deviceSessionId = null }) {
    const authz = await this.rbac.authorize({
      user,
      action: 'groups:write',
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    if (!data.code || !data.name || !data.programmeStream || !data.location || !data.primaryFacilitatorId || !data.startDate) {
      throw new Error('Missing required group programme fields (code, name, programmeStream, location, primaryFacilitatorId, startDate).');
    }

    const coFacilitatorVal = data.coFacilitatorId ? `'${data.coFacilitatorId}'` : 'NULL';
    const endDateVal = data.endDate ? `'${this.formatDate(data.endDate)}'` : 'NULL';
    const descriptionVal = data.description ? `'${this.escapeStr(data.description)}'` : 'NULL';
    const startDate = this.formatDate(data.startDate);

    const res = await this.db.query(`
      INSERT INTO group_programmes (
        code,
        name,
        description,
        programme_stream,
        location,
        primary_facilitator_id,
        co_facilitator_id,
        start_date,
        end_date,
        status,
        created_by
      ) VALUES (
        '${this.escapeStr(data.code)}',
        '${this.escapeStr(data.name)}',
        ${descriptionVal},
        '${data.programmeStream}',
        '${this.escapeStr(data.location)}',
        '${data.primaryFacilitatorId}',
        ${coFacilitatorVal},
        '${startDate}',
        ${endDateVal},
        '${data.status || 'planned'}',
        '${user.id}'
      ) RETURNING *;
    `);

    const created = (res.rows || res)[0];

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'GROUP_PROGRAMME_CREATED',
        entityType: 'group_programmes',
        entityId: created.id,
        deviceSessionId,
        details: { code: created.code, name: created.name },
      });
    }

    return created;
  }

  /**
   * Schedule a group session (FR-054)
   * 
   * @param {Object} params
   * @param {Object} params.user
   * @param {string} params.groupProgrammeId
   * @param {Object} params.sessionData
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async createSession({ user, groupProgrammeId, sessionData, deviceSessionId = null }) {
    const authz = await this.rbac.authorize({
      user,
      action: 'groups:write',
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    if (!sessionData.sessionNumber || !sessionData.title || !sessionData.sessionDate) {
      throw new Error('Group session requires sessionNumber, title, and sessionDate.');
    }

    const sessionDate = this.formatDate(sessionData.sessionDate);
    const startTimeVal = sessionData.startTime ? `'${sessionData.startTime}'` : 'NULL';
    const endTimeVal = sessionData.endTime ? `'${sessionData.endTime}'` : 'NULL';
    const notesVal = sessionData.generalSessionNotes ? `'${this.escapeStr(sessionData.generalSessionNotes)}'` : 'NULL';
    const facilitatorId = sessionData.facilitatorId || user.id;

    const res = await this.db.query(`
      INSERT INTO group_sessions (
        group_programme_id,
        session_number,
        title,
        session_date,
        start_time,
        end_time,
        location,
        facilitator_id,
        general_session_notes,
        status,
        created_by
      ) VALUES (
        '${groupProgrammeId}',
        ${sessionData.sessionNumber},
        '${this.escapeStr(sessionData.title)}',
        '${sessionDate}',
        ${startTimeVal},
        ${endTimeVal},
        '${this.escapeStr(sessionData.location || 'Community Center')}',
        '${facilitatorId}',
        ${notesVal},
        '${sessionData.status || 'scheduled'}',
        '${user.id}'
      ) RETURNING *;
    `);

    const created = (res.rows || res)[0];

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'GROUP_SESSION_CREATED',
        entityType: 'group_sessions',
        entityId: created.id,
        deviceSessionId,
        details: { groupProgrammeId, sessionNumber: created.session_number, title: created.title },
      });
    }

    return created;
  }

  /**
   * Enrol a participant into a group programme (FR-055)
   * 
   * @param {Object} params
   * @param {Object} params.user
   * @param {string} params.groupProgrammeId
   * @param {string} params.participantId
   * @param {string} [params.caseId]
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async enrolParticipant({ user, groupProgrammeId, participantId, caseId = null, deviceSessionId = null }) {
    const authz = await this.rbac.authorize({
      user,
      action: 'groups:write',
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    const caseIdVal = caseId ? `'${caseId}'` : 'NULL';

    const res = await this.db.query(`
      INSERT INTO group_enrolments (
        group_programme_id,
        participant_id,
        case_id,
        completion_status,
        created_by
      ) VALUES (
        '${groupProgrammeId}',
        '${participantId}',
        ${caseIdVal},
        'enrolled',
        '${user.id}'
      ) RETURNING *;
    `);

    const created = (res.rows || res)[0];

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'GROUP_PARTICIPANT_ENROLLED',
        entityType: 'group_enrolments',
        entityId: created.id,
        deviceSessionId,
        details: { groupProgrammeId, participantId, caseId },
      });
    }

    return created;
  }

  /**
   * Record attendance for a group session (FR-055)
   * Permitted for Field Facilitators per their access principle.
   * 
   * @param {Object} params
   * @param {Object} params.user
   * @param {string} params.sessionId
   * @param {Array<Object>} params.attendanceRecords [{ participantId, attendanceStatus, individualParticipationNotes }]
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Array<Object>>}
   */
  async recordSessionAttendance({ user, sessionId, attendanceRecords = [], deviceSessionId = null }) {
    const authz = await this.rbac.authorize({
      user,
      action: 'groups:record_attendance',
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    // Get session & programme details
    const sessRes = await this.db.query(`
      SELECT * FROM group_sessions WHERE id = '${sessionId}';
    `);
    const session = (sessRes.rows || sessRes)[0];
    if (!session) {
      throw new Error(`Session ${sessionId} not found.`);
    }

    const recorded = [];

    for (const record of attendanceRecords) {
      // Find enrolment
      const enrolRes = await this.db.query(`
        SELECT id FROM group_enrolments
        WHERE group_programme_id = '${session.group_programme_id}'
          AND participant_id = '${record.participantId}';
      `);
      const enrolment = (enrolRes.rows || enrolRes)[0];
      if (!enrolment) {
        throw new Error(`Participant ${record.participantId} is not enrolled in this programme.`);
      }

      const notesVal = record.individualParticipationNotes
        ? `'${this.escapeStr(record.individualParticipationNotes)}'`
        : 'NULL';

      const res = await this.db.query(`
        INSERT INTO group_session_attendance (
          session_id,
          enrolment_id,
          participant_id,
          attendance_status,
          individual_participation_notes,
          created_by
        ) VALUES (
          '${sessionId}',
          '${enrolment.id}',
          '${record.participantId}',
          '${record.attendanceStatus || 'present'}',
          ${notesVal},
          '${user.id}'
        )
        ON CONFLICT (session_id, participant_id) DO UPDATE
        SET attendance_status = EXCLUDED.attendance_status,
            individual_participation_notes = EXCLUDED.individual_participation_notes,
            updated_at = now()
        RETURNING *;
      `);

      recorded.push((res.rows || res)[0]);
    }

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'GROUP_ATTENDANCE_RECORDED',
        entityType: 'group_sessions',
        entityId: sessionId,
        deviceSessionId,
        details: { count: recorded.length },
      });
    }

    return recorded;
  }

  /**
   * Update completion or drop-out status (FR-055)
   * 
   * @param {Object} params
   * @param {Object} params.user
   * @param {string} params.enrolmentId
   * @param {string} params.status 'enrolled'|'in_progress'|'completed'|'dropped_out'|'transferred'
   * @param {string} [params.dropOutReason] Required if dropped_out
   * @param {string|Date} [params.completionDate]
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async updateEnrolmentStatus({
    user,
    enrolmentId,
    status,
    dropOutReason = null,
    completionDate = null,
    deviceSessionId = null,
  }) {
    const authz = await this.rbac.authorize({
      user,
      action: 'groups:write',
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    if (status === 'dropped_out' && (!dropOutReason || !dropOutReason.trim())) {
      throw new Error('Mandatory drop-out reason required when marking participant as dropped_out (FR-055).');
    }

    const dropOutVal = dropOutReason ? `'${this.escapeStr(dropOutReason)}'` : 'NULL';
    const compDateVal = completionDate ? `'${this.formatDate(completionDate)}'` : (status === 'completed' ? 'CURRENT_DATE' : 'NULL');

    const res = await this.db.query(`
      UPDATE group_enrolments
      SET completion_status = '${status}',
          drop_out_reason = ${dropOutVal},
          completion_date = ${compDateVal},
          updated_at = now()
      WHERE id = '${enrolmentId}'
      RETURNING *;
    `);

    const updated = (res.rows || res)[0];

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'GROUP_ENROLMENT_STATUS_UPDATED',
        entityType: 'group_enrolments',
        entityId: enrolmentId,
        deviceSessionId,
        details: { status, dropOutReason },
      });
    }

    return updated;
  }

  /**
   * Record pre/post outcome measurement linked to Annex C outcome domain (FR-057)
   * 
   * @param {Object} params
   * @param {Object} params.user
   * @param {Object} params.measureData
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async recordOutcomeMeasure({ user, measureData, deviceSessionId = null }) {
    const authz = await this.rbac.authorize({
      user,
      action: 'groups:record_measures',
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    const domainVal = measureData.outcomeDomainId ? `'${measureData.outcomeDomainId}'` : 'NULL';
    const sessionVal = measureData.sessionId ? `'${measureData.sessionId}'` : 'NULL';
    const notesVal = measureData.notes ? `'${this.escapeStr(measureData.notes)}'` : 'NULL';

    const res = await this.db.query(`
      INSERT INTO group_outcome_measures (
        group_programme_id,
        participant_id,
        enrolment_id,
        outcome_domain_id,
        timing,
        session_id,
        score,
        measure_instrument,
        notes,
        created_by
      ) VALUES (
        '${measureData.groupProgrammeId}',
        '${measureData.participantId}',
        '${measureData.enrolmentId}',
        ${domainVal},
        '${measureData.timing}',
        ${sessionVal},
        ${measureData.score},
        '${this.escapeStr(measureData.measureInstrument || 'Baseline Rubric')}',
        ${notesVal},
        '${user.id}'
      ) RETURNING *;
    `);

    const created = (res.rows || res)[0];

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'GROUP_OUTCOME_MEASURE_RECORDED',
        entityType: 'group_outcome_measures',
        entityId: created.id,
        deviceSessionId,
        details: { timing: created.timing, score: created.score },
      });
    }

    return created;
  }

  /**
   * Get an individual participant's group service history (FR-056).
   * 
   * CONFIDENTIALITY BOUNDARY ENFORCEMENT:
   * A participant's group attendance appears in THEIR OWN service history.
   * Under NO circumstances may this view reveal the identity, presence, or
   * attendance details of other group cohort members.
   * 
   * @param {Object} params
   * @param {Object} params.user Requesting user
   * @param {string} params.participantId Target participant
   * @returns {Promise<Object>}
   */
  async getParticipantGroupServiceHistory({ user, participantId }) {
    // 1. Fetch enrolments for this participant only
    const enrolRes = await this.db.query(`
      SELECT ge.*,
             gp.code AS programme_code,
             gp.name AS programme_name,
             gp.location AS programme_location,
             gp.start_date,
             gp.end_date,
             u.name AS facilitator_name
      FROM group_enrolments ge
      JOIN group_programmes gp ON ge.group_programme_id = gp.id
      JOIN users u ON gp.primary_facilitator_id = u.id
      WHERE ge.participant_id = '${participantId}'
      ORDER BY gp.start_date DESC;
    `);

    const enrolments = enrolRes.rows || enrolRes;

    // 2. Fetch session attendance for this participant only
    const attendanceRes = await this.db.query(`
      SELECT gsa.id AS attendance_id,
             gsa.session_id,
             gsa.attendance_status,
             gsa.individual_participation_notes,
             gs.session_number,
             gs.title AS session_title,
             gs.session_date,
             gs.location AS session_location,
             gp.id AS group_programme_id,
             gp.name AS group_programme_name
      FROM group_session_attendance gsa
      JOIN group_sessions gs ON gsa.session_id = gs.id
      JOIN group_programmes gp ON gs.group_programme_id = gp.id
      WHERE gsa.participant_id = '${participantId}'
      ORDER BY gs.session_date DESC, gs.session_number DESC;
    `);

    const attendances = attendanceRes.rows || attendanceRes;

    // 3. Fetch outcome measures for this participant only
    const outcomeRes = await this.db.query(`
      SELECT gom.*,
             od.domain_name,
             od.code AS domain_code
      FROM group_outcome_measures gom
      LEFT JOIN outcome_domains od ON gom.outcome_domain_id = od.id
      WHERE gom.participant_id = '${participantId}'
      ORDER BY gom.created_at ASC;
    `);

    const outcomes = outcomeRes.rows || outcomeRes;

    // Strict confidentiality assertion: The returned structure ONLY contains data for participantId
    return {
      participantId,
      totalProgrammesEnrolled: enrolments.length,
      enrolments,
      sessionsAttended: attendances,
      outcomeMeasures: outcomes,
    };
  }

  /**
   * View group programme roster (Facilitator view).
   * Facilitators can see the list of participants enrolled in the group they facilitate,
   * but their role prevents them from reading confidential case narrative notes.
   * 
   * @param {Object} params
   * @param {Object} params.user
   * @param {string} params.groupProgrammeId
   * @returns {Promise<Object>}
   */
  async getGroupRoster({ user, groupProgrammeId }) {
    const authz = await this.rbac.authorize({
      user,
      action: 'groups:read',
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    const progRes = await this.db.query(`
      SELECT gp.*, u.name AS facilitator_name
      FROM group_programmes gp
      JOIN users u ON gp.primary_facilitator_id = u.id
      WHERE gp.id = '${groupProgrammeId}';
    `);
    const programme = (progRes.rows || progRes)[0];
    if (!programme) {
      throw new Error(`Group programme ${groupProgrammeId} not found.`);
    }

    const rosterRes = await this.db.query(`
      SELECT ge.id AS enrolment_id,
             ge.completion_status,
             ge.enrolment_date,
             p.id AS participant_id,
             p.unique_participant_number,
             p.names AS participant_name,
             p.sex,
             p.date_of_birth
      FROM group_enrolments ge
      JOIN participants p ON ge.participant_id = p.id
      WHERE ge.group_programme_id = '${groupProgrammeId}'
      ORDER BY p.names ASC;
    `);

    const roster = rosterRes.rows || rosterRes;

    return {
      programme,
      roster,
      totalEnrolled: roster.length,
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

  escapeStr(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/'/g, "''");
  }
}

module.exports = GroupService;
