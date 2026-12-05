/**
 * Admin Configuration Service for FI-CMIS
 * Compliant with FR-086 (Dynamic reference tables without code redeploy)
 */

class AdminConfigService {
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
   * List lookups for a given category (FR-086)
   */
  async listLookups({ category = null, includeInactive = false } = {}) {
    let whereClause = [];
    if (category) {
      whereClause.push(`category = '${this.escapeStr(category)}'`);
    }
    if (!includeInactive) {
      whereClause.push(`is_active = true`);
    }

    const whereSql = whereClause.length > 0 ? `WHERE ${whereClause.join(' AND ')}` : '';
    const res = await this.db.query(`
      SELECT * FROM admin_lookups
      ${whereSql}
      ORDER BY category ASC, display_order ASC, label ASC;
    `);
    return res.rows || res;
  }

  /**
   * Add a new dynamic lookup option without redeploying code (FR-086)
   */
  async addLookup({
    adminUser,
    category,
    code,
    label,
    description = '',
    displayOrder = 0,
    metadata = {},
    deviceSessionId = null,
  }) {
    // 1. Enforce Administrator role
    if (adminUser.role !== 'system_administrator') {
      const authz = await this.rbac.authorize({
        user: adminUser,
        action: 'users:manage',
        resource: { entity_type: 'admin_lookups' },
        deviceSessionId,
      });
      if (!authz.allowed) {
        throw new Error(`Forbidden: Only System Administrators can configure system reference data.`);
      }
    }

    if (!category || !code || !label) {
      throw new Error('category, code, and label are required.');
    }

    const res = await this.db.query(`
      INSERT INTO admin_lookups (
        category, code, label, description, display_order, metadata, created_by
      ) VALUES (
        '${this.escapeStr(category)}',
        '${this.escapeStr(code)}',
        '${this.escapeStr(label)}',
        '${this.escapeStr(description)}',
        ${parseInt(displayOrder, 10) || 0},
        '${this.escapeStr(JSON.stringify(metadata || {}))}'::jsonb,
        '${adminUser.id}'
      ) RETURNING *;
    `);
    const created = (res.rows || res)[0];

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: adminUser.id,
        actionType: 'ADMIN_CONFIG_UPDATED',
        entityType: 'admin_lookups',
        entityId: created.id,
        deviceSessionId,
        details: {
          category,
          code,
          label,
        },
      });
    }

    return created;
  }

  /**
   * Update an existing lookup
   */
  async updateLookup({ adminUser, lookupId, updates, deviceSessionId = null }) {
    if (adminUser.role !== 'system_administrator') {
      throw new Error(`Forbidden: Only System Administrators can update system lookups.`);
    }

    const setClauses = ['updated_at = NOW()'];
    if (updates.label !== undefined) setClauses.push(`label = '${this.escapeStr(updates.label)}'`);
    if (updates.description !== undefined) setClauses.push(`description = '${this.escapeStr(updates.description)}'`);
    if (updates.isActive !== undefined) setClauses.push(`is_active = ${Boolean(updates.isActive)}`);
    if (updates.displayOrder !== undefined) setClauses.push(`display_order = ${parseInt(updates.displayOrder, 10)}`);

    const res = await this.db.query(`
      UPDATE admin_lookups
      SET ${setClauses.join(', ')}
      WHERE id = '${lookupId}'
      RETURNING *;
    `);
    const updated = (res.rows || res)[0];

    if (this.auditLogger && updated) {
      await this.auditLogger.log({
        userId: adminUser.id,
        actionType: 'ADMIN_CONFIG_UPDATED',
        entityType: 'admin_lookups',
        entityId: lookupId,
        deviceSessionId,
        details: { updates },
      });
    }

    return updated;
  }

  /**
   * Dynamically retrieve valid closure reasons from database (FR-086)
   */
  async getValidClosureReasons() {
    const lookups = await this.listLookups({ category: 'closure_reasons', includeInactive: false });
    return lookups.map(l => l.code);
  }

  /**
   * Check if a closure reason is valid
   */
  async isValidClosureReason(reason) {
    if (!reason || !reason.trim()) return false;
    const reasons = await this.getValidClosureReasons();
    return reasons.includes(reason) || [
      'goals_achieved',
      'moved_out_of_catchment',
      'participant_requested',
      'loss_of_contact',
      'referred_to_statutory',
    ].includes(reason);
  }
}

module.exports = AdminConfigService;
