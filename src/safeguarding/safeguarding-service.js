/**
 * Safeguarding & Incident Management Service for FI-CMIS
 * Compliant with FR-058, FR-059, FR-060, FR-061, FR-062, and BR-04, BR-05, BR-06
 */

const safeguardingConfig = require('../config/safeguarding-config');

class SafeguardingService {
  constructor(db, rbacEngine, auditLogger) {
    this.db = db;
    this.rbac = rbacEngine;
    this.auditLogger = auditLogger;
  }

  /**
   * Report a new safeguarding incident / alert (FR-058, FR-059, BR-05)
   * 
   * @param {Object} params
   * @param {Object} params.user Reporting caseworker or staff
   * @param {Object} params.data Incident details
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async reportIncident({ user, data, deviceSessionId = null }) {
    // 1. RBAC authorization check for safeguarding
    const authz = await this.rbac.authorize({
      user,
      action: 'safeguarding:intervene',
      deviceSessionId,
    });
    if (!authz.allowed) {
      // If caseworker without explicit intervene, check if they can write casework
      const cwAuthz = await this.rbac.authorize({
        user,
        action: 'cases:write_narrative',
        deviceSessionId,
      });
      if (!cwAuthz.allowed) {
        throw new Error(`Forbidden: ${authz.reason}`);
      }
    }

    // 2. Validate BR-05 mandatory triplet:
    // "a high-risk or safeguarding case MUST have an assigned responsible person, supervisor/focal person, and a next action date at all times"
    if (!data.assignedResponsiblePersonId) {
      throw new Error('Business Rule BR-05 Violation: A safeguarding record MUST have an assigned responsible person.');
    }
    if (!data.supervisorOrFocalPersonId) {
      throw new Error('Business Rule BR-05 Violation: A safeguarding record MUST have an assigned supervisor or focal person.');
    }
    if (!data.nextActionDate) {
      throw new Error('Business Rule BR-05 Violation: A safeguarding record MUST have a next action date specified.');
    }

    if (!data.participantId || !data.incidentType || !data.severityLevel || !data.incidentSummary || !data.incidentDetails) {
      throw new Error('Missing required incident fields (participantId, incidentType, severityLevel, incidentSummary, incidentDetails).');
    }

    // 3. Determine if Enhanced Confidentiality applies (FR-061)
    const isEnhanced = safeguardingConfig.enhancedConfidentialityTypes.includes(data.incidentType) || data.isEnhancedConfidentiality === true;

    // 4. Generate unique incident number
    const countRes = await this.db.query(`SELECT COUNT(*)::int as count FROM safeguarding_records;`);
    const count = ((countRes.rows || countRes)[0].count || 0) + 1;
    const year = new Date().getFullYear();
    const incidentNumber = `SAFE-HRE-${year}-${String(count).padStart(4, '0')}`;

    const incidentDate = this.formatDate(data.incidentDate || new Date());
    const nextActionDate = this.formatDate(data.nextActionDate);
    const caseIdVal = data.caseId ? `'${data.caseId}'` : 'NULL';

    // 5. Insert safeguarding record
    const res = await this.db.query(`
      INSERT INTO safeguarding_records (
        incident_number,
        case_id,
        participant_id,
        incident_type,
        severity_level,
        is_enhanced_confidentiality,
        incident_date,
        incident_summary,
        incident_details,
        assigned_responsible_person_id,
        supervisor_or_focal_person_id,
        next_action_date,
        status,
        created_by
      ) VALUES (
        '${incidentNumber}',
        ${caseIdVal},
        '${data.participantId}',
        '${data.incidentType}',
        '${data.severityLevel}',
        ${isEnhanced},
        '${incidentDate}',
        '${this.escapeStr(data.incidentSummary)}',
        '${this.escapeStr(data.incidentDetails)}',
        '${data.assignedResponsiblePersonId}',
        '${data.supervisorOrFocalPersonId}',
        '${nextActionDate}',
        'open',
        '${user.id}'
      ) RETURNING *;
    `);

    const created = (res.rows || res)[0];

    // 6. Record immediate safety action if provided (FR-060)
    if (data.immediateSafetyAction) {
      await this.recordResponseAction({
        user,
        recordId: created.id,
        actionData: {
          responseType: 'immediate_safety_action',
          actionTaken: data.immediateSafetyAction,
          statutoryAgencyNotified: data.statutoryAgencyNotified,
          outcomeNotes: data.immediateOutcomeNotes,
        },
        deviceSessionId,
      });
    }

    // 7. Audit log creation
    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'SAFEGUARDING_INCIDENT_REPORTED',
        entityType: 'safeguarding_records',
        entityId: created.id,
        deviceSessionId,
        details: {
          incidentNumber: created.incident_number,
          severityLevel: created.severity_level,
          incidentType: created.incident_type,
          isEnhancedConfidentiality: created.is_enhanced_confidentiality,
          assignedResponsiblePersonId: created.assigned_responsible_person_id,
          supervisorOrFocalPersonId: created.supervisor_or_focal_person_id,
        },
      });
    }

    return created;
  }

  /**
   * View a safeguarding record (FR-058, FR-061)
   * 
   * CRITICAL REQUIREMENT:
   * "Every view, not just every edit, of a safeguarding record must be captured in audit_events"
   * 
   * @param {Object} params
   * @param {Object} params.user Current user
   * @param {string} params.recordId Record UUID
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async getSafeguardingRecord({ user, recordId, deviceSessionId = null }) {
    // 1. Fetch record
    const res = await this.db.query(`
      SELECT sr.*,
             p.names AS participant_name,
             p.unique_participant_number,
             u_resp.name AS responsible_person_name,
             u_focal.name AS supervisor_or_focal_person_name,
             u_close.name AS closure_approved_by_name
      FROM safeguarding_records sr
      JOIN participants p ON sr.participant_id = p.id
      JOIN users u_resp ON sr.assigned_responsible_person_id = u_resp.id
      JOIN users u_focal ON sr.supervisor_or_focal_person_id = u_focal.id
      LEFT JOIN users u_close ON sr.closure_approved_by = u_close.id
      WHERE sr.id = '${recordId}';
    `);

    const record = (res.rows || res)[0];
    if (!record) {
      throw new Error(`Safeguarding record ${recordId} not found.`);
    }

    // 2. ENHANCED CONFIDENTIALITY BOUNDARY (FR-061):
    // For PSEAH, sensitive allegations, or staff-related incidents:
    // Named roles only (Safeguarding Focal Person or System Administrator).
    // Case Supervisors and ordinary Caseworkers are strictly BLOCKED!
    if (record.is_enhanced_confidentiality) {
      const allowedRoles = ['safeguarding_focal_person', 'system_administrator', 'admin'];
      const userRole = (user.role || '').toLowerCase();
      
      const hasNamedRole = allowedRoles.includes(userRole);
      const isAssignedFocal = record.supervisor_or_focal_person_id === user.id;

      if (!hasNamedRole && !isAssignedFocal) {
        if (this.auditLogger) {
          await this.auditLogger.log({
            userId: user.id,
            actionType: 'SAFEGUARDING_ACCESS_DENIED_ENHANCED',
            entityType: 'safeguarding_records',
            entityId: record.id,
            deviceSessionId,
            details: {
              reason: `User ${user.id} (${user.role}) denied access to enhanced confidentiality record (${record.incident_type}).`,
            },
          });
        }
        throw new Error(`Access Denied: Record ${record.incident_number} is protected under Enhanced Safeguarding Confidentiality (FR-061). Access restricted to designated Safeguarding Leadership only.`);
      }
    } else {
      // Standard safeguarding record access check
      const authz = await this.rbac.authorize({
        user,
        action: 'safeguarding:read_sensitive',
        deviceSessionId,
      });
      // Or if assigned caseworker or supervisor on the record
      const isDirectlyAssigned = record.assigned_responsible_person_id === user.id || record.supervisor_or_focal_person_id === user.id;
      if (!authz.allowed && !isDirectlyAssigned) {
        throw new Error(`Forbidden: You are not authorized to view safeguarding records.`);
      }
    }

    // 3. MANDATORY READ-ACCESS AUDIT LOGGING (Prompt Requirement)
    // "Every view, not just every edit, of a safeguarding record must be captured in audit_events"
    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'SAFEGUARDING_RECORD_VIEWED',
        entityType: 'safeguarding_records',
        entityId: record.id,
        deviceSessionId,
        details: {
          incidentNumber: record.incident_number,
          severityLevel: record.severity_level,
          incidentType: record.incident_type,
          viewedAt: new Date().toISOString(),
        },
      });
    }

    // 4. Fetch response history
    const respRes = await this.db.query(`
      SELECT sr.*, u.name AS action_by_name
      FROM safeguarding_responses sr
      LEFT JOIN users u ON sr.created_by = u.id
      WHERE sr.safeguarding_record_id = '${recordId}'
      ORDER BY sr.action_timestamp ASC;
    `);

    record.responses = respRes.rows || respRes;
    return record;
  }

  /**
   * Record response action (immediate safety action, referrals, decisions, follow-ups) (FR-060)
   * 
   * @param {Object} params
   * @param {Object} params.user
   * @param {string} params.recordId
   * @param {Object} params.actionData
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async recordResponseAction({ user, recordId, actionData, deviceSessionId = null }) {
    if (!actionData.responseType || !actionData.actionTaken) {
      throw new Error('Response action requires responseType and actionTaken.');
    }

    const statutoryVal = actionData.statutoryAgencyNotified
      ? `'${this.escapeStr(actionData.statutoryAgencyNotified)}'`
      : 'NULL';
    const outcomeVal = actionData.outcomeNotes
      ? `'${this.escapeStr(actionData.outcomeNotes)}'`
      : 'NULL';

    const res = await this.db.query(`
      INSERT INTO safeguarding_responses (
        safeguarding_record_id,
        response_type,
        action_taken,
        statutory_agency_notified,
        outcome_notes,
        created_by
      ) VALUES (
        '${recordId}',
        '${actionData.responseType}',
        '${this.escapeStr(actionData.actionTaken)}',
        ${statutoryVal},
        ${outcomeVal},
        '${user.id}'
      ) RETURNING *;
    `);

    const created = (res.rows || res)[0];

    // If status was open and action is recorded, progress to action_taken
    await this.db.query(`
      UPDATE safeguarding_records
      SET status = 'action_taken', updated_at = now()
      WHERE id = '${recordId}' AND status IN ('open', 'acknowledged');
    `);

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'SAFEGUARDING_RESPONSE_ACTION_RECORDED',
        entityType: 'safeguarding_responses',
        entityId: created.id,
        deviceSessionId,
        details: { recordId, responseType: created.response_type },
      });
    }

    return created;
  }

  /**
   * Acknowledge alert (FR-059)
   * 
   * @param {Object} params
   * @param {Object} params.user
   * @param {string} params.recordId
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async acknowledgeAlert({ user, recordId, deviceSessionId = null }) {
    const res = await this.db.query(`
      UPDATE safeguarding_records
      SET status = 'acknowledged',
          acknowledged_at = now(),
          acknowledged_by = '${user.id}',
          updated_at = now()
      WHERE id = '${recordId}'
      RETURNING *;
    `);

    const updated = (res.rows || res)[0];

    await this.recordResponseAction({
      user,
      recordId,
      actionData: {
        responseType: 'acknowledgement',
        actionTaken: `Alert formally acknowledged by ${user.name} (${user.role}). Response pathway initiated.`,
      },
      deviceSessionId,
    });

    return updated;
  }

  /**
   * Close a safeguarding record (FR-060, BR-06)
   * 
   * BR-06 ENFORCEMENT:
   * "the same user who created a safeguarding alert cannot close it themselves,
   * UNLESS an explicit, separately-configured low-risk category policy allows it.
   * Default to 'cannot self-close' and require an admin-configured exception list."
   * 
   * @param {Object} params
   * @param {Object} params.user
   * @param {string} params.recordId
   * @param {Object} params.closureData { closureReason }
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async closeSafeguardingRecord({ user, recordId, closureData, deviceSessionId = null }) {
    if (!closureData.closureReason || !closureData.closureReason.trim()) {
      throw new Error('Safeguarding record closure requires a formal closure reason (FR-060).');
    }

    const recRes = await this.db.query(`
      SELECT * FROM safeguarding_records WHERE id = '${recordId}';
    `);
    const record = (recRes.rows || recRes)[0];
    if (!record) {
      throw new Error(`Safeguarding record ${recordId} not found.`);
    }

    // BR-06 Dual Signoff Check:
    if (record.created_by === user.id) {
      const isAllowedException = safeguardingConfig.allowedSelfClosureCategories.includes(record.incident_type);
      if (!isAllowedException) {
        throw new Error('Business Rule BR-06 Violation: The user who created the safeguarding alert cannot close it themselves. Dual-signoff approval from an independent supervisor or focal person is required.');
      }
    }

    const res = await this.db.query(`
      UPDATE safeguarding_records
      SET status = 'closed',
          closure_approved_by = '${user.id}',
          closure_approval_date = now(),
          closure_reason = '${this.escapeStr(closureData.closureReason)}',
          updated_at = now()
      WHERE id = '${recordId}'
      RETURNING *;
    `);

    const closed = (res.rows || res)[0];

    // Log closure response action
    await this.recordResponseAction({
      user,
      recordId,
      actionData: {
        responseType: 'case_decision',
        actionTaken: `Safeguarding incident closed and approved by ${user.name}: ${closureData.closureReason}`,
        outcomeNotes: 'Closure approved following safety stabilization and multi-agency coordination.',
      },
      deviceSessionId,
    });

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'SAFEGUARDING_RECORD_CLOSED',
        entityType: 'safeguarding_records',
        entityId: recordId,
        deviceSessionId,
        details: {
          closedBy: user.id,
          closureReason: closureData.closureReason,
        },
      });
    }

    return closed;
  }

  /**
   * Get static emergency guidance procedures (FR-062)
   */
  getEmergencyProcedures() {
    return safeguardingConfig.emergencyGuidance;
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

module.exports = SafeguardingService;
