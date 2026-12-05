/**
 * Multi-Axis RBAC Authorization Engine for FI-CMIS
 * Compliant with URD FR-002, Section 3.2, and Section 6.2
 * 
 * Simultaneously evaluates authorization across FIVE axes:
 *   1. Action Type / Permission Set (with strict Separation of Duties)
 *   2. Programme Scope Axis
 *   3. Geography Scope Axis
 *   4. Team Scope Axis
 *   5. Case Assignment Axis
 */

const { sensitiveActions } = require('../config/auth-config');

class RbacEngine {
  constructor(db, sessionService, auditLogger) {
    this.db = db;
    this.sessionService = sessionService;
    this.auditLogger = auditLogger;
    this.permissionCache = new Map(); // role -> Set of permission codes
  }

  /**
   * Load role permissions from database (cached)
   * @param {string} roleCode 
   * @returns {Promise<Set<string>>}
   */
  async getPermissionsForRole(roleCode) {
    if (this.permissionCache.has(roleCode)) {
      return this.permissionCache.get(roleCode);
    }

    const res = await this.db.query(`
      SELECT p.code 
      FROM permissions p
      JOIN role_permissions rp ON rp.permission_id = p.id
      JOIN roles r ON r.id = rp.role_id
      WHERE r.code = '${roleCode}';
    `);

    const codes = new Set((res.rows || res).map(r => r.code));
    this.permissionCache.set(roleCode, codes);
    return codes;
  }

  /**
   * Reusable authorization function checkable along all five axes
   * 
   * @param {Object} context
   * @param {Object} context.user Current authenticated user object
   * @param {string} context.action Permission code requested (e.g. 'cases:read_narrative')
   * @param {Object} [context.resource] Target resource (case, participant, household, user)
   * @param {Object} [context.session] Current session for step-up verification
   * @param {string} [context.deviceSessionId]
   * @returns {Promise<{ allowed: boolean, reason?: string, axisViolated?: string }>}
   */
  async authorize({ user, action, resource = null, session = null, deviceSessionId = null }) {
    if (!user || user.status !== 'active') {
      return { allowed: false, reason: 'User is inactive or not authenticated', axisViolated: 'USER_STATUS' };
    }

    // =========================================================================
    // AXIS 1: ACTION TYPE & PERMISSION SET (WITH SEPARATION OF DUTIES)
    // =========================================================================
    
    // Explicit Separation of Duties (URD Section 3.2):
    // System Administrators manage config/users/devices, but MUST NOT access case narrative content!
    const narrativeAndSafeguardingActions = [
      'cases:read_narrative',
      'cases:write_narrative',
      'safeguarding:read_sensitive',
      'safeguarding:intervene',
      'safeguarding:escalate',
      'participants:view_safe_contact',
    ];

    if (user.role === 'system_administrator' && narrativeAndSafeguardingActions.includes(action)) {
      await this._auditDenial(user, action, resource, 'SEPARATION_OF_DUTIES', 'System Administrator is strictly forbidden from viewing or modifying casework narrative content.', deviceSessionId);
      return {
        allowed: false,
        reason: 'Separation of duties: System Administrators are strictly partitioned from casework narrative and child safeguarding content.',
        axisViolated: 'ACTION_PERMISSION_SEPARATION_OF_DUTIES',
      };
    }

    const permissions = await this.getPermissionsForRole(user.role);
    if (!permissions.has(action)) {
      await this._auditDenial(user, action, resource, 'PERMISSION_NOT_GRANTED', `Role '${user.role}' lacks permission '${action}'.`, deviceSessionId);
      return {
        allowed: false,
        reason: `Role '${user.role}' does not have the '${action}' permission.`,
        axisViolated: 'ACTION_TYPE',
      };
    }

    // Structural Deletion Prohibition: Ordinary users (non-admin) cannot delete case notes
    if (action === 'cases:delete_note' && user.role !== 'system_administrator') {
      await this._auditDenial(user, action, resource, 'DELETE_PROHIBITED', `Role '${user.role}' is structurally barred from deleting casework notes.`, deviceSessionId);
      return {
        allowed: false,
        reason: 'Casework notes are permanent legal safeguarding records and cannot be deleted by non-admin roles.',
        axisViolated: 'STRUCTURAL_DELETE_PROHIBITION',
      };
    }

    // Check Step-Up Re-Authentication for Highly Sensitive Actions (FR-007)
    if (session && this.sessionService && this.sessionService.isStepUpRequired(session, action)) {
      return {
        allowed: false,
        reason: 'Re-authentication required: this highly sensitive action requires recent password/MFA confirmation.',
        axisViolated: 'STEP_UP_REAUTH_REQUIRED',
      };
    }

    // If no specific resource context is passed (e.g. global list or creation), role permission check suffices
    if (!resource) {
      return { allowed: true };
    }

    // BR-08 Separation of Duties: A supervisor/other staff must NEVER edit another worker's case note body!
    // Case note editing is strictly limited to the original author (author_id === user.id)
    if (action === 'cases:edit_note' && resource && resource.author_id) {
      if (resource.author_id !== user.id) {
        await this._auditDenial(
          user,
          action,
          resource,
          'SEPARATION_OF_DUTIES_BR08',
          `Separation of duties (BR-08): User '${user.id}' (${user.role}) cannot edit note authored by '${resource.author_id}'. Supervisors must use review comments.`,
          deviceSessionId
        );
        return {
          allowed: false,
          reason: 'Separation of duties (BR-08): Supervisors and other staff cannot edit the original author\'s note text. Use supervisor review comments instead.',
          axisViolated: 'AUTHOR_SEPARATION_OF_DUTIES',
        };
      }
    }

    // FR-072: Closed cases are strictly read-only!
    // Any write action (write_narrative, edit_note, delete_note) on a closed case is rejected unless explicitly reopening.
    const writeActions = ['cases:write_narrative', 'cases:edit_note', 'cases:delete_note'];
    if (writeActions.includes(action) && resource && resource.status === 'Closed') {
      await this._auditDenial(
        user,
        action,
        resource,
        'CLOSED_CASE_READ_ONLY',
        `Case '${resource.id}' is Closed and read-only. Reopening approval required prior to editing.`,
        deviceSessionId
      );
      return {
        allowed: false,
        reason: 'Closed Case Constraint (FR-072): This case is Closed and strictly read-only. An authorised reopening is required before new records or modifications can be made.',
        axisViolated: 'CLOSED_CASE_READ_ONLY',
      };
    }

    // =========================================================================
    // AXIS 2: PROGRAMME SCOPE AXIS
    // =========================================================================
    if (resource.programme_stream || resource.programme) {
      const resourceProgramme = resource.programme_stream || resource.programme;
      const userProgramme = user.programme_scope;

      if (userProgramme !== 'all' && userProgramme !== resourceProgramme) {
        await this._auditDenial(user, action, resource, 'PROGRAMME_MISMATCH', `User scope '${userProgramme}' cannot access resource in programme '${resourceProgramme}'.`, deviceSessionId);
        return {
          allowed: false,
          reason: `Programme scope restriction: user is assigned to '${userProgramme}', but case is under '${resourceProgramme}'.`,
          axisViolated: 'PROGRAMME_SCOPE',
        };
      }
    }

    // =========================================================================
    // AXIS 3: GEOGRAPHY SCOPE AXIS
    // =========================================================================
    const resourceGeo = resource.province || resource.district || resource.geography_scope;
    if (resourceGeo && user.geography_scope !== 'all') {
      const allowedGeos = user.geography_scope.split(',').map(s => s.trim().toLowerCase());
      const targetGeo = resourceGeo.toLowerCase();

      const geoMatch = allowedGeos.some(geo => targetGeo.includes(geo) || geo.includes(targetGeo));
      if (!geoMatch) {
        await this._auditDenial(user, action, resource, 'GEOGRAPHY_MISMATCH', `User geography '${user.geography_scope}' does not cover '${resourceGeo}'.`, deviceSessionId);
        return {
          allowed: false,
          reason: `Geography scope restriction: user scope '${user.geography_scope}' does not cover '${resourceGeo}'.`,
          axisViolated: 'GEOGRAPHY_SCOPE',
        };
      }
    }

    // =========================================================================
    // AXIS 4: TEAM SCOPE AXIS
    // =========================================================================
    if (resource.team && user.team !== 'all' && user.team !== 'leadership') {
      if (user.role === 'case_supervisor') {
        // Supervisor must match team
        if (resource.team !== user.team) {
          await this._auditDenial(user, action, resource, 'TEAM_MISMATCH', `Supervisor team '${user.team}' does not match case team '${resource.team}'.`, deviceSessionId);
          return {
            allowed: false,
            reason: `Team scope restriction: Supervisor of '${user.team}' cannot access cases for team '${resource.team}'.`,
            axisViolated: 'TEAM_SCOPE',
          };
        }
      }
    }

    // =========================================================================
    // AXIS 5: CASE ASSIGNMENT AXIS
    // =========================================================================
    // Case workers and Field facilitators are strictly limited to cases assigned to them,
    // unless they hold an administrative/supervisory/safeguarding role.
    if (['case_worker', 'field_facilitator'].includes(user.role) && resource.assigned_worker_id) {
      if (resource.assigned_worker_id !== user.id) {
        await this._auditDenial(user, action, resource, 'NOT_ASSIGNED_WORKER', `Caseworker '${user.id}' is not assigned to case (assigned to '${resource.assigned_worker_id}').`, deviceSessionId);
        return {
          allowed: false,
          reason: 'Case assignment restriction: Caseworkers may only access cases specifically assigned to them.',
          axisViolated: 'CASE_ASSIGNMENT',
        };
      }
    }

    return { allowed: true };
  }

  async _auditDenial(user, action, resource, reasonCode, message, deviceSessionId) {
    if (!this.auditLogger) return;
    try {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'AUTHZ_ACCESS_DENIED',
        entityType: resource ? (resource.entity_type || 'case') : 'system',
        entityId: resource ? (resource.id || 'N/A') : 'N/A',
        deviceSessionId,
        details: {
          action,
          role: user.role,
          reasonCode,
          message,
        },
      });
    } catch (err) {
      // Never throw on audit logging error during authorization
      console.error('Failed to write authorization denial audit log:', err.message);
    }
  }

  /**
   * Express middleware factory for route protection
   */
  middleware(action, getResource = () => null) {
    return async (req, res, next) => {
      const user = req.user;
      const session = req.session;
      const resource = typeof getResource === 'function' ? getResource(req) : null;
      const deviceSessionId = req.headers['x-device-session-id'] || null;

      const authz = await this.authorize({ user, action, resource, session, deviceSessionId });
      if (!authz.allowed) {
        return res.status(403).json({
          error: 'Forbidden',
          reason: authz.reason,
          axisViolated: authz.axisViolated,
        });
      }
      next();
    };
  }
}

module.exports = RbacEngine;
