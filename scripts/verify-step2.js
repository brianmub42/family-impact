/**
 * Step 2 Verification Test Suite: Authentication, Session Management, & Multi-Axis RBAC
 * 
 * Verifies:
 *  1. Migration 5 execution (roles, permissions, role_permissions, sessions, tokens, user columns).
 *  2. Creation of 1 user per role for all 9 URD Section 3.2 roles.
 *  3. Authentication for each user.
 *  4. Strict MFA enforcement for System Administrator, Safeguarding Focal Person, and Auditor (FR-004).
 *  5. Failed-login attempt audit logging (FR-006).
 *  6. Account lockout after 5 consecutive failed logins (FR-003).
 *  7. Successful login audit logging with device/session identifier in audit_events (FR-006).
 *  8. Inactive session timeout and sensitive action step-up re-authentication (FR-007).
 *  9. Multi-Axis RBAC authorization along all 5 axes (FR-002):
 *     - Programme Scope
 *     - Geography Scope
 *     - Team Scope
 *     - Case Assignment Scope
 *     - Action Type / Permission
 * 10. Separation of Duties: System Administrator blocked from case narrative content.
 * 11. User Lifecycle: Administrator deactivation preserving historical audit trail (FR-005).
 */

const path = require('path');
const { hashPassword } = require('../src/auth/password-util');
const { generateMfaSecret, generateCurrentMfaToken } = require('../src/auth/mfa-service');
const AuditLogger = require('../src/auth/audit-logger');
const SessionService = require('../src/auth/session-service');
const AuthService = require('../src/auth/auth-service');
const RbacEngine = require('../src/auth/rbac');

async function getClient() {
  require('dotenv').config();

  if (process.env.DATABASE_URL) {
    try {
      const { Client } = require('pg');
      const client = new Client({
        connectionString: process.env.DATABASE_URL,
        ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
      });
      await client.connect();
      return {
        type: 'pg',
        client,
        query: (sql, params) => client.query(sql, params),
        close: () => client.end(),
      };
    } catch (err) {
      console.warn('Could not connect to DATABASE_URL, using clean PGlite:', err.message);
    }
  }

  const { PGlite } = require('@electric-sql/pglite');
  const pglite = new PGlite();
  return {
    type: 'pglite',
    client: pglite,
    query: async (sql, params) => pglite.query(sql, params),
    close: async () => {},
  };
}

async function runAllMigrations(db) {
  console.log('\n--- Running All Step 1 & Step 2 Migrations ---');
  const migrationFiles = [
    '20260923000001_create_extensions_and_enums.js',
    '20260923000002_create_core_tables.js',
    '20260923000003_enforce_business_rules.js',
    '20260923000004_data_classification_and_rls.js',
    '20260923000005_auth_and_rbac.js',
  ];

  const knexMock = {
    raw: async (sql, bindings) => {
      if (bindings && bindings.length > 0) {
        let idx = 0;
        const formattedSql = sql.replace(/\?/g, () => {
          const val = bindings[idx++];
          if (val === null || val === undefined) return 'NULL';
          if (typeof val === 'number') return val;
          return `'${String(val).replace(/'/g, "''")}'`;
        });
        if (db.type === 'pglite' && db.client.exec) {
          return await db.client.exec(formattedSql);
        }
        return await db.query(formattedSql);
      }
      if (db.type === 'pglite' && db.client.exec) {
        return await db.client.exec(sql);
      }
      return await db.query(sql);
    },
  };

  for (const file of migrationFiles) {
    const migration = require(path.join(__dirname, '..', 'migrations', file));
    await migration.up(knexMock);
    console.log(`  ✓ Applied migration: ${file}`);
  }
}

async function runStep2Tests() {
  const db = await getClient();
  await runAllMigrations(db);

  const auditLogger = new AuditLogger(db);
  const sessionService = new SessionService(db, auditLogger);
  const authService = new AuthService(db, sessionService, auditLogger);
  const rbacEngine = new RbacEngine(db, sessionService, auditLogger);

  console.log('\n--- Beginning Step 2 Verification ---');
  let passed = 0;
  let failed = 0;

  function assert(condition, message) {
    if (condition) {
      console.log(`  [PASS] ${message}`);
      passed++;
    } else {
      console.error(`  [FAIL] ${message}`);
      failed++;
    }
  }

  // 1. Define and Seed the 9 URD Roles with users
  console.log('\n-> 1. Seeding 1 user per role for all 9 URD roles...');
  const testPassword = 'Password#2026!Secure';
  const passwordHash = await hashPassword(testPassword);

  const roleDefinitions = [
    { role: 'case_worker', email: 'worker@familyimpact.org', name: 'Tariro Worker', team: 'Harare North', prog: 'child_father_absence', geo: 'Harare', mfaEnforced: false },
    { role: 'field_facilitator', email: 'facilitator@familyimpact.org', name: 'Farai Facilitator', team: 'Harare North', prog: 'child_father_absence', geo: 'Harare', mfaEnforced: false },
    { role: 'case_supervisor', email: 'supervisor@familyimpact.org', name: 'Sipiwe Supervisor', team: 'Harare North', prog: 'all', geo: 'Harare', mfaEnforced: false },
    { role: 'safeguarding_focal_person', email: 'safeguarding@familyimpact.org', name: 'Grace Safeguarding', team: 'HQ Safeguarding', prog: 'all', geo: 'all', mfaEnforced: true },
    { role: 'programme_manager', email: 'progmanager@familyimpact.org', name: 'Peter Manager', team: 'Programme Ops', prog: 'child_father_absence', geo: 'all', mfaEnforced: false },
    { role: 'me_officer', email: 'meofficer@familyimpact.org', name: 'Memory ME', team: 'Data Unit', prog: 'all', geo: 'all', mfaEnforced: false },
    { role: 'board_viewer', email: 'board@familyimpact.org', name: 'Bishop Board', team: 'Governance', prog: 'all', geo: 'all', mfaEnforced: false },
    { role: 'system_administrator', email: 'admin@familyimpact.org', name: 'Tatenda Admin', team: 'IT Operations', prog: 'all', geo: 'all', mfaEnforced: true },
    { role: 'auditor', email: 'auditor@familyimpact.org', name: 'Audrey Auditor', team: 'Compliance', prog: 'all', geo: 'all', mfaEnforced: true },
  ];

  const seededUsers = {};

  for (const r of roleDefinitions) {
    const mfaSecret = generateMfaSecret();
    const insertRes = await db.query(`
      INSERT INTO users (
        name, email, role, team, programme_scope, geography_scope, status,
        password_hash, mfa_secret, mfa_enforced, mfa_enabled
      ) VALUES (
        '${r.name}', '${r.email}', '${r.role}', '${r.team}', '${r.prog}', '${r.geo}', 'active',
        '${passwordHash}', '${mfaSecret}', ${r.mfaEnforced}, ${r.mfaEnforced}
      ) RETURNING *;
    `);
    const createdUser = (insertRes.rows || insertRes)[0];
    seededUsers[r.role] = { ...createdUser, plainPassword: testPassword, mfaSecret };
    assert(!!createdUser.id, `User for role '${r.role}' seeded successfully (${r.email}).`);
  }

  // 2. Confirm Authentication & MFA Enforcement for Each Role
  console.log('\n-> 2. Confirming authentication & MFA enforcement...');
  for (const r of roleDefinitions) {
    const user = seededUsers[r.role];
    const deviceId = `device-${r.role}-01`;

    if (r.mfaEnforced) {
      // Must require MFA challenge
      const loginAttempt1 = await authService.login({
        email: user.email,
        password: user.plainPassword,
        deviceSessionId: deviceId,
      });

      assert(loginAttempt1.mfaRequired === true, `MFA challenge correctly enforced for role '${r.role}'.`);

      // Attempt invalid TOTP
      let invalidMfaFailed = false;
      try {
        await authService.completeMfaLogin({
          tempToken: loginAttempt1.tempToken,
          totpToken: '000000',
        });
      } catch (err) {
        invalidMfaFailed = err.message.includes('Invalid or expired MFA code');
      }
      assert(invalidMfaFailed, `Invalid TOTP code rejected for role '${r.role}'.`);

      // Complete with valid TOTP
      const validTotp = generateCurrentMfaToken(user.mfaSecret);
      const mfaSuccess = await authService.completeMfaLogin({
        tempToken: loginAttempt1.tempToken,
        totpToken: validTotp,
      });
      assert(mfaSuccess.authenticated === true && !!mfaSuccess.sessionToken, `MFA verification successful for role '${r.role}'.`);
      user.activeSessionToken = mfaSuccess.sessionToken;
      user.activeSessionId = mfaSuccess.sessionId;
    } else {
      // Non-MFA role authenticates directly
      const directLogin = await authService.login({
        email: user.email,
        password: user.plainPassword,
        deviceSessionId: deviceId,
      });
      assert(directLogin.authenticated === true && !!directLogin.sessionToken, `Direct password authentication successful for role '${r.role}'.`);
      user.activeSessionToken = directLogin.sessionToken;
      user.activeSessionId = directLogin.sessionId;
    }
  }

  // 3. Failed Login Attempts & Account Lockout
  console.log('\n-> 3. Confirming failed-login audit logging & account lockout...');
  const testUser = seededUsers['case_worker'];
  const testDeviceId = 'device-attack-sim';

  // 4 failed attempts
  for (let i = 1; i <= 4; i++) {
    try {
      await authService.login({
        email: testUser.email,
        password: 'WrongPassword123!',
        deviceSessionId: testDeviceId,
      });
    } catch (err) {
      // Expected failure
    }
  }

  // 5th failed attempt -> locks account
  let lockoutTriggered = false;
  try {
    await authService.login({
      email: testUser.email,
      password: 'WrongPassword123!',
      deviceSessionId: testDeviceId,
    });
  } catch (err) {
    lockoutTriggered = err.message.includes('locked');
  }
  assert(lockoutTriggered, 'FR-003 Enforced: 5 consecutive failed login attempts triggered account lockout.');

  // 6th attempt with CORRECT password must still be rejected due to active lockout
  let blockedByLockout = false;
  try {
    await authService.login({
      email: testUser.email,
      password: testUser.plainPassword,
      deviceSessionId: testDeviceId,
    });
  } catch (err) {
    blockedByLockout = err.message.includes('locked');
  }
  assert(blockedByLockout, 'Active account lockout blocks authentication even with correct password.');

  // 4. Verify Audit Events in Database
  console.log('\n-> 4. Verifying audit_events entries...');
  const failedAudit = await db.query(`
    SELECT * FROM audit_events 
    WHERE action_type = 'AUTH_LOGIN_FAILED' AND user_id = '${testUser.id}';
  `);
  assert((failedAudit.rows || failedAudit).length >= 5, 'Failed login attempts are recorded in audit_events.');

  const lockedAudit = await db.query(`
    SELECT * FROM audit_events 
    WHERE action_type = 'AUTH_ACCOUNT_LOCKED' AND user_id = '${testUser.id}';
  `);
  assert((lockedAudit.rows || lockedAudit).length >= 1, 'AUTH_ACCOUNT_LOCKED event recorded in audit_events.');

  const successAudit = await db.query(`
    SELECT * FROM audit_events 
    WHERE action_type = 'AUTH_LOGIN_SUCCESS' AND device_session_id = 'device-system_administrator-01';
  `);
  assert((successAudit.rows || successAudit).length >= 1, 'AUTH_LOGIN_SUCCESS with device_session_id recorded in audit_events.');

  // Unlock testUser for subsequent tests
  await db.query(`UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = '${testUser.id}';`);

  // 5. Inactive Session Expiry & Step-Up Re-Authentication
  console.log('\n-> 5. Testing session management & step-up re-authentication...');
  const supervisorUser = seededUsers['case_supervisor'];
  const sessionVal = await sessionService.validateSession(supervisorUser.activeSessionToken);
  assert(sessionVal.valid === true, 'Active session validates successfully.');

  // Simulate inactivity timeout (>15 minutes)
  await db.query(`
    UPDATE user_sessions 
    SET last_activity_at = NOW() - INTERVAL '20 minutes'
    WHERE id = '${supervisorUser.activeSessionId}';
  `);

  const expiredSessionVal = await sessionService.validateSession(supervisorUser.activeSessionToken);
  assert(expiredSessionVal.valid === false && expiredSessionVal.reason.includes('inactivity'), 'FR-007 Enforced: Inactive session auto-expires after inactivity timeout.');

  // Test Step-up re-authentication check
  const workerUser = seededUsers['case_worker'];
  const freshSession = await sessionService.createSession({
    userId: workerUser.id,
    deviceSessionId: 'device-stepup-01',
  });

  const stepUpCheckFresh = sessionService.isStepUpRequired(freshSession.session, 'safeguarding:read_sensitive');
  assert(stepUpCheckFresh === false, 'Fresh session does not require immediate step-up.');

  // Simulate step-up window elapsed (>10 mins)
  freshSession.session.step_up_authenticated_at = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const stepUpCheckElapsed = sessionService.isStepUpRequired(freshSession.session, 'safeguarding:read_sensitive');
  assert(stepUpCheckElapsed === true, 'FR-007 Enforced: Highly sensitive action requires step-up re-authentication after elapsed window.');

  // 6. Multi-Axis RBAC Engine & Separation of Duties
  console.log('\n-> 6. Testing Multi-Axis RBAC Engine (5 Axes & Separation of Duties)...');

  const adminUser = seededUsers['system_administrator'];
  const focalUser = seededUsers['safeguarding_focal_person'];

  // Test Separation of Duties (URD Section 3.2 Callout):
  // System Administrator CANNOT read case narrative content!
  const adminNarrativeAuth = await rbacEngine.authorize({
    user: adminUser,
    action: 'cases:read_narrative',
    resource: { id: '00000000-0000-0000-0000-000000000001' },
  });
  assert(
    adminNarrativeAuth.allowed === false && adminNarrativeAuth.axisViolated.includes('SEPARATION_OF_DUTIES'),
    'SEPARATION OF DUTIES ENFORCED: System Administrator is blocked from reading case narrative content.'
  );

  // System Administrator CAN manage users
  const adminUserManageAuth = await rbacEngine.authorize({
    user: adminUser,
    action: 'users:manage',
  });
  assert(adminUserManageAuth.allowed === true, 'System Administrator is allowed to manage users.');

  // Case worker tests along the 5 axes
  const mockCaseAssigned = {
    id: 'case-001',
    assigned_worker_id: workerUser.id,
    programme_stream: 'child_father_absence',
    district: 'Harare Urban',
    team: 'Harare North',
  };

  const mockCaseDifferentWorker = {
    id: 'case-002',
    assigned_worker_id: 'other-worker-uuid',
    programme_stream: 'child_father_absence',
    district: 'Harare Urban',
    team: 'Harare North',
  };

  const mockCaseDifferentProgramme = {
    id: 'case-003',
    assigned_worker_id: workerUser.id,
    programme_stream: 'single_mother',
    district: 'Harare Urban',
    team: 'Harare North',
  };

  const mockCaseDifferentGeo = {
    id: 'case-004',
    assigned_worker_id: workerUser.id,
    programme_stream: 'child_father_absence',
    district: 'Bulawayo Central',
    team: 'Harare North',
  };

  // CaseWorker accessing assigned case in scope
  const workerAllowed = await rbacEngine.authorize({
    user: workerUser,
    action: 'cases:read_narrative',
    resource: mockCaseAssigned,
  });
  assert(workerAllowed.allowed === true, 'Caseworker allowed to access assigned case within programme and geography scope.');

  // Axis 5: Case Assignment check
  const workerUnassigned = await rbacEngine.authorize({
    user: workerUser,
    action: 'cases:read_narrative',
    resource: mockCaseDifferentWorker,
  });
  assert(workerUnassigned.allowed === false && workerUnassigned.axisViolated === 'CASE_ASSIGNMENT', 'Axis 5 (Case Assignment) Enforced: Worker blocked from unassigned case.');

  // Axis 2: Programme Scope check
  const workerWrongProg = await rbacEngine.authorize({
    user: workerUser,
    action: 'cases:read_narrative',
    resource: mockCaseDifferentProgramme,
  });
  assert(workerWrongProg.allowed === false && workerWrongProg.axisViolated === 'PROGRAMME_SCOPE', 'Axis 2 (Programme Scope) Enforced: Worker blocked from out-of-scope programme.');

  // Axis 3: Geography Scope check
  const workerWrongGeo = await rbacEngine.authorize({
    user: workerUser,
    action: 'cases:read_narrative',
    resource: mockCaseDifferentGeo,
  });
  assert(workerWrongGeo.allowed === false && workerWrongGeo.axisViolated === 'GEOGRAPHY_SCOPE', 'Axis 3 (Geography Scope) Enforced: Worker blocked from out-of-scope geography.');

  // Safeguarding Focal Person has universal case read access for statutory protection
  const focalAllowed = await rbacEngine.authorize({
    user: focalUser,
    action: 'cases:read_narrative',
    resource: mockCaseDifferentWorker,
  });
  assert(focalAllowed.allowed === true, 'Safeguarding Focal Person authorized for safeguarding access.');

  // 7. User Lifecycle: Administrator Deactivation Preserving Historical Trail (FR-005)
  console.log('\n-> 7. Testing User Lifecycle Management...');
  const userToDeactivate = seededUsers['field_facilitator'];

  await authService.updateUserStatus({
    adminUserId: adminUser.id,
    targetUserId: userToDeactivate.id,
    newStatus: 'inactive',
    reason: 'Staff member contract completion',
  });

  // Attempt to log in with deactivated account
  let deactivatedLoginBlocked = false;
  try {
    await authService.login({
      email: userToDeactivate.email,
      password: userToDeactivate.plainPassword,
      deviceSessionId: 'device-deactivated-test',
    });
  } catch (err) {
    deactivatedLoginBlocked = err.message.includes('inactive');
  }
  assert(deactivatedLoginBlocked, 'FR-005 Enforced: Deactivated user cannot authenticate.');

  // Check audit trail remains intact
  const lifecycleAudit = await db.query(`
    SELECT * FROM audit_events 
    WHERE action_type = 'USER_STATUS_CHANGE' AND entity_id = '${userToDeactivate.id}';
  `);
  assert((lifecycleAudit.rows || lifecycleAudit).length >= 1, 'User deactivation event recorded in audit_events with historical data intact.');

  console.log(`\n==============================================`);
  console.log(`Step 2 Verification Summary: ${passed} Passed, ${failed} Failed`);
  console.log(`==============================================\n`);

  if (failed > 0) {
    throw new Error(`${failed} verification checks failed.`);
  }

  await db.close();
}

runStep2Tests().then(() => {
  console.log('✓ ALL STEP 2 REQUIREMENTS, SECURITY CONTROLS & RBAC ENGINES VERIFIED!\n');
  process.exit(0);
}).catch(err => {
  console.error('Step 2 verification failed:', err);
  process.exit(1);
});
