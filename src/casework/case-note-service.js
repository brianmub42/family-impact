/**
 * Case Note, Encounters & Interventions Service for FI-CMIS
 * Compliant with FR-038, FR-039, FR-040, FR-041, FR-042, and BR-08 (Separation of Duties)
 */

const caseworkConfig = require('../config/casework-config');

class CaseNoteService {
  constructor(db, rbacEngine, auditLogger) {
    this.db = db;
    this.rbac = rbacEngine;
    this.auditLogger = auditLogger;
  }

  /**
   * List configurable case note / intervention types (FR-038)
   */
  async listNoteTypes() {
    const res = await this.db.query(`
      SELECT * FROM case_note_types
      WHERE is_active = true
      ORDER BY display_order ASC;
    `);
    return res.rows || res;
  }

  /**
   * Create a new structured case note (FR-039, FR-040)
   * 
   * @param {Object} params
   * @param {Object} params.user Authoring caseworker
   * @param {string} params.caseId UUID of case
   * @param {Object} params.noteData Form fields including 4 structured sections
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async createCaseNote({ user, caseId, noteData, deviceSessionId = null }) {
    // 1. RBAC authorization check for case narrative authoring
    const authz = await this.rbac.authorize({
      user,
      action: 'cases:write_narrative',
      resource: { id: caseId, entity_type: 'cases' },
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    // 1.5. Enforce read-only status on closed cases (FR-072 / UAT-11)
    const caseRes = await this.db.query(`SELECT id, status FROM cases WHERE id = '${caseId}';`);
    const caseRecord = (caseRes.rows || caseRes)[0];
    if (caseRecord && (caseRecord.status === 'Closed' || caseRecord.status === 'Archived')) {
      throw new Error(`Cannot add note: Case '${caseId}' is closed and in read-only status (FR-072). It must be formally reopened by an authorized supervisor before casework can resume.`);
    }

    // 2. Validate required core fields (FR-039)
    if (!noteData.noteTypeId) {
      throw new Error('Case note requires a noteTypeId.');
    }
    if (!noteData.location || !noteData.location.trim()) {
      throw new Error('Case note requires a location.');
    }
    if (!noteData.summary || !noteData.summary.trim()) {
      throw new Error('Case note requires a summary.');
    }

    // 3. Enforce structured 4-section documentation (FR-040)
    const requiredSections = [
      { key: 'factualObservations', name: 'factual observations' },
      { key: 'participantStatements', name: 'participant statements' },
      { key: 'professionalAssessment', name: 'professional assessment' },
      { key: 'plannedAction', name: 'planned action' },
    ];

    for (const sec of requiredSections) {
      if (!noteData[sec.key] || !noteData[sec.key].trim()) {
        throw new Error(`Structured documentation requirement (FR-040): ${sec.name} must be recorded in its dedicated section.`);
      }
    }

    const noteDate = this.formatDate(noteData.noteDate || new Date());
    const participantsPresentJson = JSON.stringify(noteData.participantsPresent || []);

    // 4. Insert case note record
    const res = await this.db.query(`
      INSERT INTO case_notes (
        case_id,
        note_type_id,
        note_date,
        location,
        participants_present,
        summary,
        factual_observations,
        participant_statements,
        professional_assessment,
        planned_action,
        risks_identified,
        next_steps,
        author_id,
        is_locked,
        created_by
      ) VALUES (
        '${caseId}',
        '${noteData.noteTypeId}',
        '${noteDate}',
        '${this.escapeStr(noteData.location)}',
        '${participantsPresentJson.replace(/'/g, "''")}'::jsonb,
        '${this.escapeStr(noteData.summary)}',
        '${this.escapeStr(noteData.factualObservations)}',
        '${this.escapeStr(noteData.participantStatements)}',
        '${this.escapeStr(noteData.professionalAssessment)}',
        '${this.escapeStr(noteData.plannedAction)}',
        ${noteData.risksIdentified ? `'${this.escapeStr(noteData.risksIdentified)}'` : 'NULL'},
        ${noteData.nextSteps ? `'${this.escapeStr(noteData.nextSteps)}'` : 'NULL'},
        '${user.id}',
        false,
        '${user.id}'
      ) RETURNING *;
    `);
    const createdNote = (res.rows || res)[0];

    // 5. Audit Logging
    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'CASE_NOTE_CREATED',
        entityType: 'case_notes',
        entityId: createdNote.id,
        deviceSessionId,
        details: {
          caseId,
          noteTypeId: noteData.noteTypeId,
          noteDate,
          location: noteData.location,
        },
      });
    }

    return createdNote;
  }

  /**
   * Check if a note is currently locked (FR-041)
   */
  isNoteLocked(note) {
    if (note.is_locked) return true;
    if (!note.created_at) return false;

    const createdAtTime = new Date(note.created_at).getTime();
    const now = Date.now();
    const elapsedHours = (now - createdAtTime) / (1000 * 60 * 60);

    return elapsedHours >= caseworkConfig.NOTE_LOCK_HOURS;
  }

  /**
   * Explicitly lock a case note (FR-041, manual lock or simulated passage of time)
   */
  async lockCaseNote({ user, noteId, reason = 'Locking window reached (48h)', deviceSessionId = null }) {
    const res = await this.db.query(`
      UPDATE case_notes
      SET is_locked = true,
          locked_at = now(),
          lock_reason = '${this.escapeStr(reason)}',
          updated_at = now()
      WHERE id = '${noteId}'
      RETURNING *;
    `);
    const locked = (res.rows || res)[0];
    if (!locked) {
      throw new Error(`Case note '${noteId}' not found.`);
    }

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'CASE_NOTE_LOCKED',
        entityType: 'case_notes',
        entityId: locked.id,
        deviceSessionId,
        details: { reason },
      });
    }

    return locked;
  }

  /**
   * Edit an existing case note before it is locked (FR-041, BR-08)
   */
  async editCaseNote({ user, noteId, updatedData, deviceSessionId = null }) {
    // 1. Fetch note
    const noteRes = await this.db.query(`
      SELECT cn.*, c.status AS case_status, c.programme_stream, c.assigned_worker_id
      FROM case_notes cn
      JOIN cases c ON cn.case_id = c.id
      WHERE cn.id = '${noteId}';
    `);
    const note = (noteRes.rows || noteRes)[0];
    if (!note) {
      throw new Error(`Case note '${noteId}' not found.`);
    }

    // 1.5. Enforce read-only status on closed cases (FR-072 / UAT-11)
    if (note.case_status === 'Closed' || note.case_status === 'Archived') {
      throw new Error(`Cannot edit note: Case '${note.case_id}' is closed and in read-only status (FR-072). It must be formally reopened by an authorized supervisor before casework can resume.`);
    }

    // 2. Check Note Lock Status (FR-041)
    if (this.isNoteLocked(note)) {
      throw new Error('Case note is locked. Corrections after locking must be submitted as an appended amendment, not an edit to original text (FR-041).');
    }

    // 3. RBAC Author Verification & BR-08 Separation of Duties
    const authz = await this.rbac.authorize({
      user,
      action: 'cases:edit_note',
      resource: {
        id: note.id,
        entity_type: 'case_notes',
        author_id: note.author_id,
        programme_stream: note.programme_stream,
        assigned_worker_id: note.assigned_worker_id,
      },
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    // 4. Update Note
    const summary = updatedData.summary !== undefined ? updatedData.summary : note.summary;
    const factualObservations = updatedData.factualObservations !== undefined ? updatedData.factualObservations : note.factual_observations;
    const participantStatements = updatedData.participantStatements !== undefined ? updatedData.participantStatements : note.participant_statements;
    const professionalAssessment = updatedData.professionalAssessment !== undefined ? updatedData.professionalAssessment : note.professional_assessment;
    const plannedAction = updatedData.plannedAction !== undefined ? updatedData.plannedAction : note.planned_action;
    const risksIdentified = updatedData.risksIdentified !== undefined ? updatedData.risksIdentified : note.risks_identified;
    const nextSteps = updatedData.nextSteps !== undefined ? updatedData.nextSteps : note.next_steps;
    const location = updatedData.location !== undefined ? updatedData.location : note.location;

    const res = await this.db.query(`
      UPDATE case_notes
      SET summary = '${this.escapeStr(summary)}',
          factual_observations = '${this.escapeStr(factualObservations)}',
          participant_statements = '${this.escapeStr(participantStatements)}',
          professional_assessment = '${this.escapeStr(professionalAssessment)}',
          planned_action = '${this.escapeStr(plannedAction)}',
          risks_identified = ${risksIdentified ? `'${this.escapeStr(risksIdentified)}'` : 'NULL'},
          next_steps = ${nextSteps ? `'${this.escapeStr(nextSteps)}'` : 'NULL'},
          location = '${this.escapeStr(location)}',
          updated_at = now()
      WHERE id = '${note.id}'
      RETURNING *;
    `);
    const updated = (res.rows || res)[0];

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'CASE_NOTE_EDITED',
        entityType: 'case_notes',
        entityId: updated.id,
        deviceSessionId,
        details: { caseId: note.case_id },
      });
    }

    return updated;
  }

  /**
   * Submit an appended amendment to a locked (or completed) case note (FR-041)
   */
  async addAmendment({ user, noteId, amendmentReason, amendmentText, deviceSessionId = null }) {
    if (!amendmentReason || !amendmentReason.trim()) {
      throw new Error('Case note amendment strictly requires a documented amendmentReason (FR-041).');
    }
    if (!amendmentText || !amendmentText.trim()) {
      throw new Error('Case note amendment requires amendmentText.');
    }

    // Verify note exists
    const noteRes = await this.db.query(`
      SELECT cn.*, c.programme_stream, c.assigned_worker_id
      FROM case_notes cn
      JOIN cases c ON cn.case_id = c.id
      WHERE cn.id = '${noteId}';
    `);
    const note = (noteRes.rows || noteRes)[0];
    if (!note) {
      throw new Error(`Case note '${noteId}' not found.`);
    }

    // RBAC check
    const authz = await this.rbac.authorize({
      user,
      action: 'cases:write_narrative',
      resource: { id: note.case_id, programme_stream: note.programme_stream },
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    const res = await this.db.query(`
      INSERT INTO case_note_amendments (
        case_note_id,
        amendment_reason,
        amendment_text,
        author_id,
        created_by
      ) VALUES (
        '${note.id}',
        '${this.escapeStr(amendmentReason)}',
        '${this.escapeStr(amendmentText)}',
        '${user.id}',
        '${user.id}'
      ) RETURNING *;
    `);
    const amendment = (res.rows || res)[0];

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'CASE_NOTE_AMENDED',
        entityType: 'case_note_amendments',
        entityId: amendment.id,
        deviceSessionId,
        details: {
          caseNoteId: note.id,
          amendmentReason,
        },
      });
    }

    return amendment;
  }

  /**
   * Add a supervisor review comment (BR-08 / Separation of Duties)
   * Dedicated supervisor feedback channel without modifying worker note text
   */
  async addSupervisorComment({
    user,
    noteId,
    commentType = 'supervisory_guidance',
    commentText,
    deviceSessionId = null,
  }) {
    if (!commentText || !commentText.trim()) {
      throw new Error('Supervisor review comment requires commentText.');
    }

    const noteRes = await this.db.query(`
      SELECT cn.*, c.programme_stream, c.assigned_worker_id
      FROM case_notes cn
      JOIN cases c ON cn.case_id = c.id
      WHERE cn.id = '${noteId}';
    `);
    const note = (noteRes.rows || noteRes)[0];
    if (!note) {
      throw new Error(`Case note '${noteId}' not found.`);
    }

    // RBAC check: user must have supervisor/management role or cases:approve permission
    const authz = await this.rbac.authorize({
      user,
      action: 'cases:read_narrative',
      resource: { id: note.case_id, programme_stream: note.programme_stream },
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    if (!['case_supervisor', 'safeguarding_focal_person', 'programme_manager', 'auditor'].includes(user.role)) {
      throw new Error('Only designated supervisors and safeguarding focal persons can post review comments (BR-08).');
    }

    const res = await this.db.query(`
      INSERT INTO case_note_supervisor_comments (
        case_note_id,
        supervisor_id,
        comment_type,
        comment_text,
        created_by
      ) VALUES (
        '${note.id}',
        '${user.id}',
        '${commentType}',
        '${this.escapeStr(commentText)}',
        '${user.id}'
      ) RETURNING *;
    `);
    const comment = (res.rows || res)[0];

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'CASE_NOTE_SUPERVISOR_COMMENT_ADDED',
        entityType: 'case_note_supervisor_comments',
        entityId: comment.id,
        deviceSessionId,
        details: {
          caseNoteId: note.id,
          commentType,
        },
      });
    }

    return comment;
  }

  /**
   * Attach file evidence to a case note (FR-042)
   */
  async attachEvidence({ user, noteId, attachmentData, deviceSessionId = null }) {
    const {
      fileName,
      fileType,
      fileSizeBytes,
      fileHash,
      storagePath,
      attachmentCategory = 'field_evidence',
      confidentialityTier = 'confidential',
    } = attachmentData;

    if (!fileName || !fileType || !fileSizeBytes || !fileHash || !storagePath) {
      throw new Error('Attachment requires fileName, fileType, fileSizeBytes, fileHash, and storagePath.');
    }

    // Size limit check
    if (fileSizeBytes > caseworkConfig.MAX_ATTACHMENT_SIZE_BYTES) {
      throw new Error(`File size ${fileSizeBytes} exceeds maximum allowable limit of ${caseworkConfig.MAX_ATTACHMENT_SIZE_BYTES} bytes.`);
    }

    // MIME type check
    if (!caseworkConfig.ALLOWED_ATTACHMENT_MIME_TYPES.includes(fileType)) {
      throw new Error(`File type '${fileType}' is not permitted.`);
    }

    const noteRes = await this.db.query(`
      SELECT cn.*, c.programme_stream
      FROM case_notes cn
      JOIN cases c ON cn.case_id = c.id
      WHERE cn.id = '${noteId}';
    `);
    const note = (noteRes.rows || noteRes)[0];
    if (!note) {
      throw new Error(`Case note '${noteId}' not found.`);
    }

    // RBAC check
    const authz = await this.rbac.authorize({
      user,
      action: 'cases:write_narrative',
      resource: { id: note.case_id, programme_stream: note.programme_stream },
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    const res = await this.db.query(`
      INSERT INTO case_note_attachments (
        case_note_id,
        file_name,
        file_type,
        file_size_bytes,
        file_hash,
        storage_path,
        attachment_category,
        confidentiality_tier,
        created_by
      ) VALUES (
        '${note.id}',
        '${this.escapeStr(fileName)}',
        '${fileType}',
        ${fileSizeBytes},
        '${fileHash}',
        '${this.escapeStr(storagePath)}',
        '${attachmentCategory}',
        '${confidentialityTier}',
        '${user.id}'
      ) RETURNING *;
    `);
    const attachment = (res.rows || res)[0];

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'CASE_NOTE_ATTACHMENT_ADDED',
        entityType: 'case_note_attachments',
        entityId: attachment.id,
        deviceSessionId,
        details: {
          caseNoteId: note.id,
          fileName,
          attachmentCategory,
        },
      });
    }

    return attachment;
  }

  /**
   * Get case note by ID with structured sections, amendments, comments, and attachments
   */
  async getCaseNote(noteId) {
    const res = await this.db.query(`
      SELECT cn.*,
             cnt.code AS note_type_code,
             cnt.name AS note_type_name,
             u.name AS author_name,
             u.role AS author_role
      FROM case_notes cn
      JOIN case_note_types cnt ON cn.note_type_id = cnt.id
      JOIN users u ON cn.author_id = u.id
      WHERE cn.id = '${noteId}';
    `);
    const note = (res.rows || res)[0];
    if (!note) return null;

    const amendRes = await this.db.query(`
      SELECT a.*, u.name AS author_name
      FROM case_note_amendments a
      JOIN users u ON a.author_id = u.id
      WHERE a.case_note_id = '${note.id}'
      ORDER BY a.created_at ASC;
    `);
    const amendments = amendRes.rows || amendRes;

    const supRes = await this.db.query(`
      SELECT sc.*, u.name AS supervisor_name
      FROM case_note_supervisor_comments sc
      JOIN users u ON sc.supervisor_id = u.id
      WHERE sc.case_note_id = '${note.id}'
      ORDER BY sc.created_at ASC;
    `);
    const supervisorComments = supRes.rows || supRes;

    const attRes = await this.db.query(`
      SELECT * FROM case_note_attachments
      WHERE case_note_id = '${note.id}'
      ORDER BY created_at ASC;
    `);
    const attachments = attRes.rows || attRes;

    return {
      ...note,
      is_locked: this.isNoteLocked(note),
      amendments,
      supervisor_comments: supervisorComments,
      attachments,
    };
  }

  /**
   * List all notes for a case
   */
  async getCaseNotesForCase(caseIdOrParams) {
    const caseId = typeof caseIdOrParams === 'object' && caseIdOrParams !== null && caseIdOrParams.caseId
      ? caseIdOrParams.caseId
      : caseIdOrParams;

    const res = await this.db.query(`
      SELECT cn.*,
             cnt.code AS note_type_code,
             cnt.name AS note_type_name,
             u.name AS author_name
      FROM case_notes cn
      JOIN case_note_types cnt ON cn.note_type_id = cnt.id
      JOIN users u ON cn.author_id = u.id
      WHERE cn.case_id = '${caseId}'
      ORDER BY cn.note_date DESC, cn.created_at DESC;
    `);
    const notes = res.rows || res;
    return notes.map(n => ({
      ...n,
      is_locked: this.isNoteLocked(n),
    }));
  }

  /**
   * Attempt deletion of case note (Structurally barred for non-admin roles)
   */
  async deleteCaseNote({ user, noteId, deviceSessionId = null }) {
    const authz = await this.rbac.authorize({
      user,
      action: 'cases:delete_note',
      resource: { id: noteId, entity_type: 'case_notes' },
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    await this.db.query(`DELETE FROM case_notes WHERE id = '${noteId}';`);

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'CASE_NOTE_DELETED',
        entityType: 'case_notes',
        entityId: noteId,
        deviceSessionId,
        details: { deletedByAdmin: user.id },
      });
    }

    return { success: true };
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

module.exports = CaseNoteService;
