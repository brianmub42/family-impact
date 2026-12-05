const crypto = require('crypto');
const { sessionPolicy, sensitiveActions } = require('../config/auth-config');

class SessionService {
  constructor(db, auditLogger) {
    this.db = db;
    this.auditLogger = auditLogger;
  }

  _hashToken(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  /**
   * Create a new session for an authenticated user
   * @param {Object} params
   * @param {string} params.userId
   * @param {string} params.deviceSessionId
   * @param {string} [params.ipAddress]
   * @param {string} [params.userAgent]
   * @returns {Promise<{ sessionToken: string, session: Object }>}
   */
  async createSession({ userId, deviceSessionId, ipAddress = null, userAgent = null }) {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = this._hashToken(rawToken);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + sessionPolicy.maxSessionDurationHours * 60 * 60 * 1000);

    const query = `
      INSERT INTO user_sessions (
        user_id, session_token_hash, device_session_id, ip_address, user_agent,
        last_activity_at, step_up_authenticated_at, expires_at, is_revoked, created_by
      ) VALUES (
        '${userId}', '${tokenHash}', '${deviceSessionId}',
        ${ipAddress ? `'${ipAddress}'` : 'NULL'},
        ${userAgent ? `'${userAgent.replace(/'/g, "''")}'` : 'NULL'},
        NOW(), NOW(), '${expiresAt.toISOString()}', false, '${userId}'
      ) RETURNING *;
    `;

    const res = await this.db.query(query);
    const session = (res.rows || res)[0];

    await this.auditLogger.log({
      userId,
      actionType: 'AUTH_SESSION_CREATED',
      entityType: 'user_sessions',
      entityId: session.id,
      deviceSessionId,
      details: { ipAddress, expiresAt },
      createdBy: userId,
    });

    return { sessionToken: rawToken, session };
  }

  /**
   * Validate session token and check inactivity timeout
   * @param {string} rawToken
   * @returns {Promise<{ valid: boolean, session?: Object, reason?: string }>}
   */
  async validateSession(rawToken) {
    if (!rawToken) return { valid: false, reason: 'Missing token' };
    const tokenHash = this._hashToken(rawToken);

    const res = await this.db.query(`
      SELECT s.*, u.role, u.status as user_status, u.team, u.programme_scope, u.geography_scope, u.name, u.email
      FROM user_sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.session_token_hash = '${tokenHash}';
    `);

    const rows = res.rows || res;
    if (rows.length === 0) {
      return { valid: false, reason: 'Invalid session' };
    }

    const session = rows[0];

    if (session.is_revoked) {
      return { valid: false, reason: 'Session revoked' };
    }

    if (session.user_status !== 'active') {
      return { valid: false, reason: `User account is ${session.user_status}` };
    }

    const now = new Date();
    const expiresAt = new Date(session.expires_at);
    if (now > expiresAt) {
      return { valid: false, reason: 'Session reached maximum lifetime' };
    }

    const lastActivity = new Date(session.last_activity_at);
    const inactiveMinutes = (now - lastActivity) / (1000 * 60);

    if (inactiveMinutes > sessionPolicy.inactivityTimeoutMinutes) {
      // Mark revoked due to inactivity timeout
      await this.db.query(`
        UPDATE user_sessions SET is_revoked = true WHERE id = '${session.id}';
      `);
      await this.auditLogger.log({
        userId: session.user_id,
        actionType: 'AUTH_SESSION_INACTIVITY_EXPIRED',
        entityType: 'user_sessions',
        entityId: session.id,
        deviceSessionId: session.device_session_id,
        details: { inactiveMinutes },
      });
      return { valid: false, reason: 'Session expired due to inactivity' };
    }

    // Slide inactivity window
    await this.db.query(`
      UPDATE user_sessions SET last_activity_at = NOW() WHERE id = '${session.id}';
    `);

    return { valid: true, session };
  }

  /**
   * Check if a sensitive action requires step-up re-authentication
   * @param {Object} session
   * @param {string} action
   * @returns {boolean} true if step-up re-authentication is required
   */
  isStepUpRequired(session, action) {
    if (!sensitiveActions.includes(action)) {
      return false;
    }

    const now = new Date();
    const stepUpTime = new Date(session.step_up_authenticated_at);
    const elapsedMinutes = (now - stepUpTime) / (1000 * 60);

    return elapsedMinutes > sessionPolicy.stepUpAuthWindowMinutes;
  }

  /**
   * Refresh step-up timestamp upon re-authenticating with password or MFA
   * @param {string} sessionId
   * @param {string} userId
   */
  async recordStepUpSuccess(sessionId, userId, deviceSessionId) {
    await this.db.query(`
      UPDATE user_sessions 
      SET step_up_authenticated_at = NOW(), last_activity_at = NOW()
      WHERE id = '${sessionId}';
    `);

    await this.auditLogger.log({
      userId,
      actionType: 'AUTH_STEP_UP_VERIFIED',
      entityType: 'user_sessions',
      entityId: sessionId,
      deviceSessionId,
      details: { timestamp: new Date().toISOString() },
    });
  }

  /**
   * Revoke session on logout
   * @param {string} sessionId
   * @param {string} userId
   * @param {string} deviceSessionId
   */
  async revokeSession(sessionId, userId, deviceSessionId) {
    await this.db.query(`
      UPDATE user_sessions SET is_revoked = true WHERE id = '${sessionId}';
    `);

    await this.auditLogger.log({
      userId,
      actionType: 'AUTH_LOGOUT',
      entityType: 'user_sessions',
      entityId: sessionId,
      deviceSessionId,
      details: { timestamp: new Date().toISOString() },
    });
  }
}

module.exports = SessionService;
