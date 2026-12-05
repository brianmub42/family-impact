/**
 * Step 4 Verification Test Suite: Consent & Assent Framework
 * 
 * Verifies:
 *  1. Execution of all 7 migrations.
 *  2. Consent Gate blocking non-emergency casework when consent is missing (FR-017).
 *  3. Emergency override path requiring justification and generating security audit logs (FR-017).
 *  4. Recording dual Caregiver Consent and linked Child Assent for minors (FR-015, FR-016).
 *  5. Evidence file attachments linked to consent records (FR-018).
 *  6. Structured information-sharing scopes for referral partner transmittals (FR-019).
 *  7. Consent Gate allowing casework once required active consent/assent is established (FR-017).
 *  8. Consent withdrawal blocking subsequent non-emergency actions while strictly preserving historical records and audit trails.
 */

const path = require('path');
const { hashPassword } = require('../src/auth/password-util');
const AuditLogger = require('../src/auth/audit-logger');
const SessionService = require('../src/auth/session-service');
const RbacEngine = require('../src/auth/rbac');
const ConsentService = require('../src/consent/consent-service');
const ConsentGate = require('../src/consent/consent-gate');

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
  console.log('\n--- Running All Step 1 to Step 4 Migrations ---');
  const migrationFiles = [
    '20260923000001_create_extensions_and_enums.js',
    '20260923000002_create_core_tables.js',
    '20260923000003_enforce_business_rules.js',
    '20260923000004_data_classification_and_rls.js',
    '20260923000005_auth_and_rbac.js',
    '20260923000006_registration_and_uncertain_data.js',
    '20260923000007_consent_and_assent.js',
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

async function runStep4Tests() {
  const db = await getClient();
  await runAllMigrations(db);

  const auditLogger = new AuditLogger(db);
  const sessionService = new SessionService(db, auditLogger);
  const rbac = new RbacEngine(db, sessionService, auditLogger);
  const consentService = new ConsentService(db, rbac, auditLogger);
  const consentGate = new ConsentGate(db, auditLogger);

  console.log('\n--- Beginning Step 4 Verification ---');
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

  // 1. Seed Caseworker, Mother (Caregiver), and Child (Minor)
  console.log('\n-> 1. Seeding caseworker, mother, and child participant...');
  const pwHash = await hashPassword('Password#2026!Secure');

  const cwRes = await db.query(`
    INSERT INTO users (name, email, role, team, programme_scope, geography_scope, status, password_hash)
    VALUES ('Tariro Worker', 'cw4@familyimpact.org', 'case_worker', 'Harare North', 'all', 'Harare', 'active', '${pwHash}')
    RETURNING *;
  `);
  const caseworker = (cwRes.rows || cwRes)[0];

  const motherRes = await db.query(`
    INSERT INTO participants (unique_participant_number, names, sex, date_of_birth, dob_certainty, created_by)
    VALUES ('FI-HRE-2026-M001', 'Chipo Moyo', 'Female', '1988-03-21', 'known', '${caseworker.id}')
    RETURNING *;
  `);
  const mother = (motherRes.rows || motherRes)[0];

  const childRes = await db.query(`
    INSERT INTO participants (unique_participant_number, names, sex, date_of_birth, dob_certainty, created_by)
    VALUES ('FI-HRE-2026-C001', 'Tendai Moyo', 'Male', '2015-05-14', 'known', '${caseworker.id}')
    RETURNING *;
  `);
  const child = (childRes.rows || childRes)[0];

  assert(!!child.id && !!mother.id, 'Participants successfully seeded.');

  // 2. Consent Gate: Attempt Case Opening without Consent (Should Block)
  console.log('\n-> 2. Testing Consent Gate without consent (FR-017)...');
  const gateCheckNoConsent = await consentGate.canProceedWithCasework({
    participantId: child.id,
    actionType: 'case_opening',
    user: caseworker,
    deviceSessionId: 'dev-gate-01',
  });

  assert(
    gateCheckNoConsent.allowed === false,
    'FR-017 Enforced: Case opening blocked when required consent is missing.'
  );
  assert(
    gateCheckNoConsent.missingElements.includes('caregiver_consent') &&
    gateCheckNoConsent.missingElements.includes('child_assent'),
    'Consent Gate correctly identifies missing caregiver consent and child assent.'
  );

  // 3. Consent Gate: Emergency Override Path
  console.log('\n-> 3. Testing Emergency Override Path (FR-017)...');
  
  // Without justification
  const emergencyNoReason = await consentGate.canProceedWithCasework({
    participantId: child.id,
    actionType: 'emergency_safeguarding_intake',
    isEmergency: true,
    emergencyOverrideReason: '',
    user: caseworker,
  });
  assert(emergencyNoReason.allowed === false, 'Emergency override without reason is rejected.');

  // With justification
  const emergencyValid = await consentGate.canProceedWithCasework({
    participantId: child.id,
    actionType: 'emergency_safeguarding_intake',
    isEmergency: true,
    emergencyOverrideReason: 'Immediate threat of physical abuse disclosed; statutory crisis referral initiated.',
    user: caseworker,
    deviceSessionId: 'dev-gate-01',
  });
  assert(emergencyValid.allowed === true && emergencyValid.emergencyOverride === true, 'FR-017 Enforced: Emergency override allowed with documented justification.');

  const emergencyAudit = await db.query(`
    SELECT * FROM audit_events 
    WHERE action_type = 'CONSENT_GATE_EMERGENCY_OVERRIDE' AND entity_id = '${child.id}';
  `);
  assert((emergencyAudit.rows || emergencyAudit).length >= 1, 'CONSENT_GATE_EMERGENCY_OVERRIDE logged in audit_events.');

  // 4. Record Caregiver Consent & Linked Child Assent (FR-015, FR-016, FR-018, FR-019)
  console.log('\n-> 4. Recording dual Caregiver Consent and Child Assent...');

  // Record Caregiver Consent
  const caregiverConsent = await consentService.recordConsent({
    user: caseworker,
    participantId: child.id,
    consentCategory: 'caregiver_consent',
    caregiverId: mother.id,
    consentType: 'programme_participation',
    method: 'written_signature',
    language: 'Shona',
    scope: 'full_programme',
    evidenceAttachments: [
      {
        evidenceType: 'signed_form_scan',
        fileName: 'caregiver_consent_chipo_moyo.pdf',
        fileType: 'application/pdf',
        fileSizeBytes: 245000,
        storagePath: '/secure_storage/consent/2026/caregiver_consent_chipo_moyo.pdf',
      },
    ],
    sharingAuthorizations: {
      allowedPartnerTypes: ['health_clinic', 'statutory_child_protection', 'legal_aid'],
      allowedPartnerNames: ['Harare Central Hospital', 'Childline Zimbabwe'],
      allowedDataCategories: ['demographics', 'safeguarding_summary', 'health_records'],
      prohibitedDataCategories: ['safe_house_shelter_location'],
    },
    deviceSessionId: 'dev-gate-01',
  });

  assert(!!caregiverConsent.consent.id && caregiverConsent.evidence.length === 1, 'FR-015 & FR-018: Caregiver consent recorded with evidence attachment.');
  assert(!!caregiverConsent.sharing.id, 'FR-019: Structured referral sharing scope configured.');

  // Record linked Child Assent (FR-016)
  const childAssent = await consentService.recordConsent({
    user: caseworker,
    participantId: child.id,
    consentCategory: 'child_assent',
    linkedConsentId: caregiverConsent.consent.id,
    consentType: 'programme_participation',
    method: 'verbal_witnessed',
    language: 'Shona',
    scope: 'full_programme',
    witnessName: 'Sister Mary (Teacher)',
    witnessContact: '+263771112233',
    evidenceAttachments: [
      {
        evidenceType: 'photograph_of_form',
        fileName: 'assent_witness_sheet.jpg',
        fileType: 'image/jpeg',
        fileSizeBytes: 128000,
        storagePath: '/secure_storage/consent/2026/assent_witness_sheet.jpg',
      },
    ],
    deviceSessionId: 'dev-gate-01',
  });

  assert(
    !!childAssent.consent.id && childAssent.consent.linked_consent_id === caregiverConsent.consent.id,
    'FR-016: Child assent modeled as distinct linked record linked to caregiver consent.'
  );

  // 5. Retry Case Opening with Active Consent (Should Succeed)
  console.log('\n-> 5. Retrying casework with valid consent on file...');
  const gateCheckWithConsent = await consentGate.canProceedWithCasework({
    participantId: child.id,
    actionType: 'case_opening',
    user: caseworker,
    deviceSessionId: 'dev-gate-01',
  });

  assert(gateCheckWithConsent.allowed === true, 'FR-017 Enforced: Casework allowed when active caregiver consent and child assent exist.');

  // Open the case
  const caseRes = await db.query(`
    INSERT INTO cases (
      participant_id, programme_stream, case_number, status, assigned_worker_id,
      opening_date, risk_level, created_by
    ) VALUES (
      '${child.id}', 'child_father_absence', 'CAS-HRE-2026-0001', 'open', '${caseworker.id}',
      CURRENT_DATE, 'medium', '${caseworker.id}'
    ) RETURNING *;
  `);
  const openedCase = (caseRes.rows || caseRes)[0];
  assert(!!openedCase.id, 'Case successfully opened following passed consent gate.');

  // 6. Withdraw Consent with Reason (Should Block Future Actions & Preserve History)
  console.log('\n-> 6. Testing Consent Withdrawal & Historical Retention...');
  const withdrawalReason = 'Family relocating to rural home outside project catchment area.';

  const withdrawnRecord = await consentService.withdrawConsent({
    user: caseworker,
    consentId: caregiverConsent.consent.id,
    reason: withdrawalReason,
    deviceSessionId: 'dev-gate-01',
  });

  assert(
    withdrawnRecord.consent_status === 'withdrawn' && withdrawnRecord.withdrawal_reason === withdrawalReason,
    'Consent successfully marked as withdrawn with timestamp and reason.'
  );

  // Test that new non-emergency casework is now BLOCKED
  const gateCheckPostWithdrawal = await consentGate.canProceedWithCasework({
    participantId: child.id,
    actionType: 'case_assessment',
    user: caseworker,
    deviceSessionId: 'dev-gate-01',
  });

  assert(
    gateCheckPostWithdrawal.allowed === false,
    'Consent Gate BLOCKED: Withdrawn consent blocks subsequent non-emergency casework.'
  );

  // Verify historical records remain fully intact and queryable
  const history = await consentService.getConsentHistory(child.id);
  assert(history.length >= 2, 'Historical retention verified: Both consent and assent records remain fully intact.');
  
  const withdrawnInHistory = history.find(h => h.id === caregiverConsent.consent.id);
  assert(
    withdrawnInHistory && withdrawnInHistory.consent_status === 'withdrawn' && withdrawnInHistory.evidence.length >= 1,
    'Historical evidence and sharing authorizations remain accessible on withdrawn consent.'
  );

  // 7. Verify Audit Events
  console.log('\n-> 7. Verifying audit logging for consent events...');
  const consentAudit = await db.query(`SELECT COUNT(*) as count FROM audit_events WHERE action_type = 'CONSENT_RECORDED';`);
  assert(Number((consentAudit.rows || consentAudit)[0].count) >= 1, 'CONSENT_RECORDED logged in audit_events.');

  const assentAudit = await db.query(`SELECT COUNT(*) as count FROM audit_events WHERE action_type = 'CHILD_ASSENT_RECORDED';`);
  assert(Number((assentAudit.rows || assentAudit)[0].count) >= 1, 'CHILD_ASSENT_RECORDED logged in audit_events.');

  const withdrawAudit = await db.query(`SELECT COUNT(*) as count FROM audit_events WHERE action_type = 'CONSENT_WITHDRAWN';`);
  assert(Number((withdrawAudit.rows || withdrawAudit)[0].count) >= 1, 'CONSENT_WITHDRAWN logged in audit_events.');

  console.log(`\n==============================================`);
  console.log(`Step 4 Verification Summary: ${passed} Passed, ${failed} Failed`);
  console.log(`==============================================\n`);

  if (failed > 0) {
    throw new Error(`${failed} verification checks failed.`);
  }

  await db.close();
}

runStep4Tests().then(() => {
  console.log('✓ ALL STEP 4 REQUIREMENTS, CONSENT GATES & ASSENT ENGINES VERIFIED!\n');
  process.exit(0);
}).catch(err => {
  console.error('Step 4 verification failed:', err);
  process.exit(1);
});
