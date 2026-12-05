const crypto = require('crypto');
const { verifyPassword, hashPassword } = require('./password-util');
const { isMfaMandatoryForRole, verifyMfaToken, generateCurrentMfaToken } = require('./mfa-service');
const { lockoutPolicy } = require('../config/auth-config');

class AuthService {
  constructor(db, sessionService, auditLogger) {
    this.db = db;
    this.sessionService = sessionService;
    this.auditLogger = auditLogger;
    this.tempMfaTokens = new Map(); // In-memory short-lived tokens for 2-step MFA login
  }

  /**
   * Primary login method verifying password and determining MFA requirement
   * @param {Object} credentials
   * @param {string} credentials.email
   * @param {string} credentials.password
   * @param {string} credentials.deviceSessionId
   * @param {string} [credentials.ipAddress]
   * @param {string} [credentials.userAgent]
   * @param {string} [credentials.totpToken] Optional if already provided
   * @returns {Promise<Object>}
   */
  async login({ email, password, deviceSessionId, ipAddress = null, userAgent = null, totpToken = null }) {
    if (!email || !password) {
      throw new Error('Email and password are required.');
    }

    // 1. Fetch user by email
    const res = await this.db.query(`
      SELECT * FROM users WHERE LOWER(email) = LOWER('${email.replace(/'/g, "''")}');
    `);
    const user = (res.rows || res)[0];

    if (!user) {
      // Record failed login for non-existent account without disclosing user existence
      await this.auditLogger.log({
        actionType: 'AUTH_LOGIN_FAILED',
        entityType: 'users',
        entityId: 'UNKNOWN_USER',
        deviceSessionId,
        details: { email, reason: 'Invalid credentials' },
      });
      throw new Error('Invalid email or password.');
    }

    // 2. Check if account is suspended or inactive
    if (user.status !== 'active') {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'AUTH_LOGIN_BLOCKED_STATUS',
        entityType: 'users',
        entityId: user.id,
        deviceSessionId,
        details: { status: user.status },
      });
      throw new Error(`Account is currently ${user.status}. Please contact an administrator.`);
    }

    // 3. Check Account Lockout (FR-003)
    const now = new Date();
    if (user.locked_until && new Date(user.locked_until) > now) {
      const remainingMinutes = Math.ceil((new Date(user.locked_until) - now) / (1000 * 60));
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'AUTH_LOGIN_BLOCKED_LOCKOUT',
        entityType: 'users',
        entityId: user.id,
        deviceSessionId,
        details: { remainingMinutes },
      });
      throw new Error(`Account is locked due to repeated failed login attempts. Try again in ${remainingMinutes} minute(s).`);
    }

    // 4. Verify password
    const passwordMatch = await verifyPassword(password, user.password_hash);
    if (!passwordMatch) {
      const newAttempts = (user.failed_login_attempts || 0) + 1;
      let lockedUntilSql = 'NULL';

      if (newAttempts >= lockoutPolicy.maxFailedAttempts) {
        const lockoutTime = new Date(now.getTime() + lockoutPolicy.lockoutDurationMinutes * 60 * 1000);
        lockedUntilSql = `'${lockoutTime.toISOString()}'`;

        await this.auditLogger.log({
          userId: user.id,
          actionType: 'AUTH_ACCOUNT_LOCKED',
          entityType: 'users',
          entityId: user.id,
          deviceSessionId,
          details: { attempts: newAttempts, lockoutMinutes: lockoutPolicy.lockoutDurationMinutes },
        });
      }

      await this.db.query(`
        UPDATE users 
        SET failed_login_attempts = ${newAttempts}, locked_until = ${lockedUntilSql}
        WHERE id = '${user.id}';
      `);

      await this.auditLogger.log({
        userId: user.id,
        actionType: 'AUTH_LOGIN_FAILED',
        entityType: 'users',
        entityId: user.id,
        deviceSessionId,
        details: { failedAttempts: newAttempts },
      });

      if (newAttempts >= lockoutPolicy.maxFailedAttempts) {
        throw new Error(`Account has been locked for ${lockoutPolicy.lockoutDurationMinutes} minutes due to ${lockoutPolicy.maxFailedAttempts} consecutive failed attempts.`);
      }

      throw new Error('Invalid email or password.');
    }

    // 5. Password correct - reset failed attempts & check MFA
    const mfaRequired = isMfaMandatoryForRole(user.role) || user.mfa_enabled || user.mfa_enforced;

    if (mfaRequired) {
      if (!totpToken) {
        // Issue short-lived temp token for MFA challenge
        const tempToken = crypto.randomBytes(24).toString('hex');
        this.tempMfaTokens.set(tempToken, {
          userId: user.id,
          expiresAt: Date.now() + 5 * 60 * 1000, // 5 minutes
          deviceSessionId,
          ipAddress,
          userAgent,
        });

        await this.auditLogger.log({
          userId: user.id,
          actionType: 'AUTH_MFA_CHALLENGE_ISSUED',
          entityType: 'users',
          entityId: user.id,
          deviceSessionId,
          details: { role: user.role, mfaRequired: true },
        });

        return {
          mfaRequired: true,
          tempToken,
          message: 'MFA verification required. Please enter your 6-digit TOTP code.',
        };
      }

      // Verify submitted TOTP token
      const isMfaValid = verifyMfaToken(totpToken, user.mfa_secret);
      if (!isMfaValid) {
        await this.auditLogger.log({
          userId: user.id,
          actionType: 'AUTH_MFA_FAILED',
          entityType: 'users',
          entityId: user.id,
          deviceSessionId,
          details: { reason: 'Invalid or expired TOTP code' },
        });
        throw new Error('Invalid or expired MFA code.');
      }
    }

    // 6. Complete successful authentication
    return await this._completeLoginSuccess(user, deviceSessionId, ipAddress, userAgent);
  }

  /**
   * Complete MFA verification step using tempToken from initial password challenge
   */
  async completeMfaLogin({ tempToken, totpToken }) {
    const sessionData = this.tempMfaTokens.get(tempToken);
    if (!sessionData || sessionData.expiresAt < Date.now()) {
      throw new Error('MFA challenge has expired. Please log in again.');
    }

    const { userId, deviceSessionId, ipAddress, userAgent } = sessionData;

    const res = await this.db.query(`SELECT * FROM users WHERE id = '${userId}';`);
    const user = (res.rows || res)[0];

    const isMfaValid = verifyMfaToken(totpToken, user.mfa_secret);
    if (!isMfaValid) {
      await this.auditLogger.log({
        userId,
        actionType: 'AUTH_MFA_FAILED',
        entityType: 'users',
        entityId: userId,
        deviceSessionId,
        details: { reason: 'Invalid TOTP code during challenge completion' },
      });
      throw new Error('Invalid or expired MFA code.');
    }

    this.tempMfaTokens.delete(tempToken);
    return await this._completeLoginSuccess(user, deviceSessionId, ipAddress, userAgent);
  }

  async _completeLoginSuccess(user, deviceSessionId, ipAddress, userAgent) {
    // Reset failed attempts and clear lockout
    await this.db.query(`
      UPDATE users 
      SET failed_login_attempts = 0, locked_until = NULL, last_login_at = NOW()
      WHERE id = '${user.id}';
    `);

    // Create session
    const { sessionToken, session } = await this.sessionService.createSession({
      userId: user.id,
      deviceSessionId,
      ipAddress,
      userAgent,
    });

    await this.auditLogger.log({
      userId: user.id,
      actionType: 'AUTH_LOGIN_SUCCESS',
      entityType: 'users',
      entityId: user.id,
      deviceSessionId,
      details: { role: user.role, ipAddress },
      createdBy: user.id,
    });

    return {
      authenticated: true,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        team: user.team,
        programme_scope: user.programme_scope,
        geography_scope: user.geography_scope,
      },
      sessionToken,
      sessionId: session.id,
    };
  }

  /**
   * User Lifecycle Management (FR-005)
   * Administrators can activate, suspend, or deactivate users.
   * NEVER deletes or anonymizes historical records or audit trail.
   */
  async updateUserStatus({ adminUserId, targetUserId, newStatus, reason = '' }) {
    if (!['active', 'suspended', 'inactive'].includes(newStatus)) {
      throw new Error(`Invalid status: ${newStatus}`);
    }

    // Verify admin identity
    const adminRes = await this.db.query(`SELECT role FROM users WHERE id = '${adminUserId}';`);
    const admin = (adminRes.rows || adminRes)[0];
    if (!admin || admin.role !== 'system_administrator') {
      throw new Error('Unauthorized: Only System Administrators can modify user lifecycle status.');
    }

    // Update target user
    const res = await this.db.query(`
      UPDATE users 
      SET status = '${newStatus}'::user_status_enum, updated_at = NOW()
      WHERE id = '${targetUserId}'
      RETURNING id, name, email, status;
    `);
    const updatedUser = (res.rows || res)[0];

    // If deactivated or suspended, revoke all active sessions immediately
    if (newStatus !== 'active') {
      await this.db.query(`
        UPDATE user_sessions SET is_revoked = true WHERE user_id = '${targetUserId}';
      `);
    }

    // Audit log (immutable historical record)
    await this.auditLogger.log({
      userId: adminUserId,
      actionType: 'USER_STATUS_CHANGE',
      entityType: 'users',
      entityId: targetUserId,
      details: {
        targetUserId,
        targetEmail: updatedUser.email,
        newStatus,
        reason,
        historicalRecordsPreserved: true,
      },
      createdBy: adminUserId,
    });

    return updatedUser;
  }

  /**
   * Secure Password Reset Flow (FR-003)
   */
  async createPasswordResetToken(email) {
    const res = await this.db.query(`SELECT id FROM users WHERE LOWER(email) = LOWER('${email.replace(/'/g, "''")}');`);
    const user = (res.rows || res)[0];
    if (!user) return null; // Avoid enumeration

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    await this.db.query(`
      INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, created_by)
      VALUES ('${user.id}', '${tokenHash}', '${expiresAt.toISOString()}', '${user.id}');
    `);

    await this.auditLogger.log({
      userId: user.id,
      actionType: 'AUTH_PASSWORD_RESET_REQUESTED',
      entityType: 'users',
      entityId: user.id,
      details: { expiresAt },
    });

    return { rawToken, userId: user.id };
  }

  async resetPasswordWithToken({ rawToken, newPassword, deviceSessionId }) {
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

    const res = await this.db.query(`
      SELECT * FROM password_reset_tokens 
      WHERE token_hash = '${tokenHash}' AND used_at IS NULL AND expires_at > NOW();
    `);
    const tokenRow = (res.rows || res)[0];
    if (!tokenRow) {
      throw new Error('Invalid or expired password reset token.');
    }

    const newHash = await hashPassword(newPassword);

    await this.db.query(`
      UPDATE users 
      SET password_hash = '${newHash}', password_changed_at = NOW(), failed_login_attempts = 0, locked_until = NULL
      WHERE id = '${tokenRow.user_id}';
    `);

    await this.db.query(`
      UPDATE password_reset_tokens SET used_at = NOW() WHERE id = '${tokenRow.id}';
    `);

    // Invalidate existing sessions
    await this.db.query(`
      UPDATE user_sessions SET is_revoked = true WHERE user_id = '${tokenRow.user_id}';
    `);

    await this.auditLogger.log({
      userId: tokenRow.user_id,
      actionType: 'AUTH_PASSWORD_RESET_COMPLETED',
      entityType: 'users',
      entityId: tokenRow.user_id,
      deviceSessionId,
      details: { timestamp: new Date().toISOString() },
    });

    return { success: true };
  }
}

module.exports = AuthService;
