/**
 * Security Audit Logger for FI-CMIS
 * Compliant with FR-006 & URD Section 6.3
 * 
 * Enforces INSERT-ONLY logging directly into audit_events.
 */

class AuditLogger {
  constructor(db) {
    this.db = db;
  }

  /**
   * Record a security or casework audit event
   * @param {Object} event
   * @param {string|null} event.userId
   * @param {string} event.actionType e.g. AUTH_LOGIN_SUCCESS, AUTH_LOGIN_FAILED, AUTH_LOCKED
   * @param {string} event.entityType e.g. 'users', 'cases', 'sessions'
   * @param {string} event.entityId UUID or identifier
   * @param {string|null} event.deviceSessionId
   * @param {Object} event.details Contextual payload
   * @param {string|null} event.createdBy
   */
  async log({
    userId = null,
    actionType,
    entityType,
    entityId,
    deviceSessionId = null,
    details = {},
    createdBy = null,
  }) {
    if (!actionType || !entityType || !entityId) {
      throw new Error('Audit log requires actionType, entityType, and entityId.');
    }

    const payload = JSON.stringify(details);

    if (this.db.raw) {
      // Knex instance
      await this.db.raw(`
        INSERT INTO audit_events (
          user_id, action_type, entity_type, entity_id, device_session_id, details, created_by
        ) VALUES (?, ?, ?, ?, ?, ?::jsonb, ?)
      `, [userId, actionType, entityType, String(entityId), deviceSessionId, payload, createdBy || userId]);
    } else {
      // Standard db adapter / pglite
      const sql = `
        INSERT INTO audit_events (
          user_id, action_type, entity_type, entity_id, device_session_id, details, created_by
        ) VALUES (
          ${userId ? `'${userId}'` : 'NULL'},
          '${actionType}',
          '${entityType}',
          '${String(entityId)}',
          ${deviceSessionId ? `'${deviceSessionId}'` : 'NULL'},
          '${payload.replace(/'/g, "''")}'::jsonb,
          ${createdBy || userId ? `'${createdBy || userId}'` : 'NULL'}
        )
      `;
      await this.db.query(sql);
    }
  }
}

module.exports = AuditLogger;
