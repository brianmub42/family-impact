/**
 * Step 5 Verification Test Suite: Intake, Eligibility, & Case Opening
 * 
 * Verifies:
 *  1. Execution of all 8 migrations (including Annex B statuses).
 *  2. Intake registration capturing presenting concern and urgency (FR-020).
 *  3. Dynamic configurable eligibility questions evaluated for programme stream (FR-021, FR-086).
 *  4. Intake decisions and strict Wait-list prerequisites (FR-022, Annex B).
 *  5. Case opening with unique case number, Annex B initial status 'Assessment', and initial review due date (FR-023).
 *  6. Mandatory Consent Gate blocking non-emergency case opening when consent is absent, and permitting when consent is established (FR-017, FR-023).
 *  7. Case transfer workflow requiring mandatory handover note and supervisor RBAC approval (FR-024).
 *  8. Comprehensive audit logging in audit_events.
 */

const path = require('path');
const { hashPassword } = require('../src/auth/password-util');
const AuditLogger = require('../src/auth/audit-logger');
const SessionService = require('../src/auth/session-service');
const RbacEngine = require('../src/auth/rbac');
const ConsentService = require('../src/consent/consent-service');
const ConsentGate = require('../src/consent/consent-gate');
const IntakeService = require('../src/intake/intake-service');
const CaseService = require('../src/cases/case-service');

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
  console.log('\n--- Running All Step 1 to Step 5 Migrations ---');
  const migrationFiles = [
    '20260923000001_create_extensions_and_enums.js',
    '20260923000002_create_core_tables.js',
    '20260923000003_enforce_business_rules.js',
    '20260923000004_data_classification_and_rls.js',
    '20260923000005_auth_and_rbac.js',
    '20260923000006_registration_and_uncertain_data.js',
    '20260923000007_consent_and_assent.js',
    '20260923000008_intake_eligibility_and_case_opening.js',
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

async function runStep5Tests() {
  const db = await getClient();
  await runAllMigrations(db);

  const auditLogger = new AuditLogger(db);
  const sessionService = new SessionService(db, auditLogger);
  const rbac = new RbacEngine(db, sessionService, auditLogger);
  const consentService = new ConsentService(db, rbac, auditLogger);
  const consentGate = new ConsentGate(db, auditLogger);
  const intakeService = new IntakeService(db, rbac, auditLogger);
  const caseService = new CaseService(db, rbac, consentGate, auditLogger);

  console.log('\n--- Beginning Step 5 Verification ---');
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

  // 1. Seed Users (Caseworker 1, Caseworker 2, Supervisor) and Participants
  console.log('\n-> 1. Seeding users and participants...');
  const pwHash = await hashPassword('Password#2026!Secure');

  const cw1Res = await db.query(`
    INSERT INTO users (name, email, role, team, programme_scope, geography_scope, status, password_hash)
    VALUES ('Tariro Worker 1', 'cw1@familyimpact.org', 'case_worker', 'Harare North', 'child_father_absence', 'Harare', 'active', '${pwHash}')
    RETURNING *;
  `);
  const worker1 = (cw1Res.rows || cw1Res)[0];

  const cw2Res = await db.query(`
    INSERT INTO users (name, email, role, team, programme_scope, geography_scope, status, password_hash)
    VALUES ('Farai Worker 2', 'cw2@familyimpact.org', 'case_worker', 'Bulawayo Central', 'all', 'all', 'active', '${pwHash}')
    RETURNING *;
  `);
  const worker2 = (cw2Res.rows || cw2Res)[0];

  const supRes = await db.query(`
    INSERT INTO users (name, email, role, team, programme_scope, geography_scope, status, password_hash)
    VALUES ('Sipiwe Supervisor', 'sup@familyimpact.org', 'case_supervisor', 'Harare North', 'all', 'all', 'active', '${pwHash}')
    RETURNING *;
  `);
  const supervisor = (supRes.rows || supRes)[0];

  const motherRes = await db.query(`
    INSERT INTO participants (unique_participant_number, names, sex, date_of_birth, dob_certainty, created_by)
    VALUES ('FI-HRE-2026-M501', 'Chipo Caregiver', 'Female', '1987-05-10', 'known', '${worker1.id}')
    RETURNING *;
  `);
  const mother = (motherRes.rows || motherRes)[0];

  const childRes = await db.query(`
    INSERT INTO participants (unique_participant_number, names, sex, date_of_birth, dob_certainty, created_by)
    VALUES ('FI-HRE-2026-C501', 'Simba Child', 'Male', '2016-08-12', 'known', '${worker1.id}')
    RETURNING *;
  `);
  const child = (childRes.rows || childRes)[0];

  assert(!!worker1.id && !!worker2.id && !!supervisor.id && !!child.id, 'Users and participants seeded successfully.');

  // 2. Intake Registration (FR-020)
  console.log('\n-> 2. Registering Intake Record (FR-020)...');
  const intake = await intakeService.createIntake({
    user: worker1,
    intakeData: {
      participantId: child.id,
      programmeStream: 'child_father_absence',
      referralSource: 'school',
      presentingConcern: 'Student exhibiting severe withdrawal and hunger symptoms following father abandonment 10 months ago.',
      urgency: 'high',
      community: 'Mbare Central',
      ward: 'Ward 3',
      district: 'Harare Urban',
      province: 'Harare',
      referringPartyName: 'Mr. Nhema',
      referringPartyOrganization: 'Mbare Primary School',
      referringPartyContact: '+263772223344',
    },
    deviceSessionId: 'dev-intake-01',
  });

  assert(!!intake.id && intake.status === 'Intake received', `FR-020 Enforced: Intake record created (${intake.intake_number}) in 'Intake received' status.`);

  // 3. Configurable Eligibility Evaluation (FR-021)
  console.log('\n-> 3. Testing Configurable Eligibility Questions (FR-021)...');
  const questions = await intakeService.getEligibilityQuestions('child_father_absence');
  assert(questions.length >= 3, `Retrieved ${questions.length} configurable eligibility questions for programme stream.`);

  const responses = questions.map(q => ({
    questionId: q.id,
    responseValue: true,
    notes: 'Verified via school and mother interview',
  }));

  const evalResult = await intakeService.submitEligibilityResponses({
    user: worker1,
    intakeId: intake.id,
    responses,
    deviceSessionId: 'dev-intake-01',
  });

  assert(evalResult.allEligible === true, 'FR-021 Enforced: Participant confirmed eligible across configurable questionnaire.');

  // 4. Intake Decisions & Wait-List Constraints (FR-022, Annex B)
  console.log('\n-> 4. Testing Intake Decisions & Wait-List Constraints (FR-022)...');
  
  // Wait-list without review date should fail
  let waitlistFailedWithoutDate = false;
  try {
    await intakeService.recordIntakeDecision({
      user: worker1,
      intakeId: intake.id,
      decision: 'wait_list',
      reason: 'Catchment caseworker caseload currently at capacity',
      waitlistReviewDate: null,
    });
  } catch (err) {
    waitlistFailedWithoutDate = err.message.includes('Wait-listed strictly requires');
  }
  assert(waitlistFailedWithoutDate, 'Annex B Enforced: Setting status to Wait-listed without review date strictly rejected.');

  // Wait-list with review date succeeds
  const waitlistSuccess = await intakeService.recordIntakeDecision({
    user: worker1,
    intakeId: intake.id,
    decision: 'wait_list',
    reason: 'Caseworker capacity full until next cycle',
    waitlistReviewDate: '2026-11-01',
    deviceSessionId: 'dev-intake-01',
  });
  assert(waitlistSuccess.status === 'Wait-listed' && !!waitlistSuccess.waitlist_review_date, 'Intake successfully transitioned to Wait-listed with review date.');

  // Now transition to accept for case opening
  const acceptedIntake = await intakeService.recordIntakeDecision({
    user: worker1,
    intakeId: intake.id,
    decision: 'accept',
    reason: 'High urgency safeguarding vulnerability meets emergency cohort criteria',
    deviceSessionId: 'dev-intake-01',
  });
  assert(acceptedIntake.decision === 'accept', 'Intake decision updated to accept.');

  // 5. Consent Gate Integration for Case Opening (FR-017, FR-023)
  console.log('\n-> 5. Testing Consent Gate for Case Opening (FR-017, FR-023)...');
  
  // Attempt case opening without consent -> MUST FAIL
  let caseOpeningBlocked = false;
  try {
    await caseService.openCaseFromIntake({
      user: worker1,
      intakeId: intake.id,
      assignedWorkerId: worker1.id,
      supervisorId: supervisor.id,
      isEmergency: false,
    });
  } catch (err) {
    caseOpeningBlocked = err.message.includes('Consent Gate Violation');
  }
  assert(caseOpeningBlocked, 'FR-017 & FR-023 Enforced: Case opening blocked by Consent Gate when consent is missing.');

  // Record caregiver consent and child assent
  const cgConsent = await consentService.recordConsent({
    user: worker1,
    participantId: child.id,
    consentCategory: 'caregiver_consent',
    caregiverId: mother.id,
    method: 'written_signature',
    language: 'Shona',
  });

  await consentService.recordConsent({
    user: worker1,
    participantId: child.id,
    consentCategory: 'child_assent',
    linkedConsentId: cgConsent.consent.id,
    method: 'verbal_witnessed',
    witnessName: 'Mr. Nhema',
  });

  // Retry case opening with active consent -> MUST SUCCEED
  const openedCase = await caseService.openCaseFromIntake({
    user: worker1,
    intakeId: intake.id,
    assignedWorkerId: worker1.id,
    supervisorId: supervisor.id,
    openingDate: '2026-09-23',
    riskLevel: 'high',
    deviceSessionId: 'dev-case-01',
  });

  assert(!!openedCase.id && !!openedCase.case_number, `FR-023 Enforced: Case opened with case number (${openedCase.case_number}).`);
  assert(openedCase.status === 'Assessment', 'Annex B Enforced: Case opened with initial canonical status "Assessment".');
  assert(!!openedCase.review_due_date, `Initial review due date assigned (${openedCase.review_due_date}).`);

  // 6. Case Transfer Workflow & Supervisor RBAC Approval (FR-024)
  console.log('\n-> 6. Testing Case Transfer Workflow & Supervisor RBAC (FR-024)...');

  // Worker 1 initiates transfer with handover note
  const transfer = await caseService.requestCaseTransfer({
    user: worker1,
    caseId: openedCase.id,
    toWorkerId: worker2.id,
    toTeam: 'Bulawayo Central',
    toLocation: 'Bulawayo',
    handoverNote: 'Child stabilized at school. Safe contact directive in place against absent father. Family relocating to Bulawayo with maternal aunt.',
    transferReason: 'Inter-district family relocation',
    deviceSessionId: 'dev-transfer-01',
  });

  assert(!!transfer.id && transfer.approval_status === 'pending', 'Case transfer requested with mandatory handover note.');

  // Verify case status transitioned to 'Pending transfer' (Annex B canonical status)
  const caseAfterTransferReq = await db.query(`SELECT status FROM cases WHERE id = '${openedCase.id}';`);
  assert((caseAfterTransferReq.rows || caseAfterTransferReq)[0].status === 'Pending transfer', 'Case status set to "Pending transfer".');

  // Attempt self-approval by Caseworker 1 -> MUST BE BLOCKED by RBAC
  let unauthorizedApprovalBlocked = false;
  try {
    await caseService.approveCaseTransfer({
      supervisorUser: worker1, // Worker1 is NOT a supervisor!
      transferId: transfer.id,
    });
  } catch (err) {
    unauthorizedApprovalBlocked = err.message.includes('Forbidden') || err.message.includes('Supervisor authorization');
  }
  assert(unauthorizedApprovalBlocked, 'FR-024 & RBAC Enforced: Non-supervisor is strictly blocked from approving case transfer.');

  // Supervisor approves transfer -> MUST SUCCEED
  const approvalResult = await caseService.approveCaseTransfer({
    supervisorUser: supervisor,
    transferId: transfer.id,
    deviceSessionId: 'dev-sup-01',
  });

  assert(approvalResult.success === true, 'Supervisor successfully approved case transfer.');

  // Verify case updated: assigned to Worker 2, status set to 'Active support'
  const finalCase = await db.query(`SELECT assigned_worker_id, status FROM cases WHERE id = '${openedCase.id}';`);
  const finalRow = (finalCase.rows || finalCase)[0];
  assert(finalRow.assigned_worker_id === worker2.id, 'Case assigned worker successfully transferred to Worker 2.');
  assert(finalRow.status === 'Active support', 'Annex B Canonical Status: Case transitioned to "Active support" following transfer.');

  // 7. Verify Audit Events
  console.log('\n-> 7. Verifying audit logging for intake and case lifecycle...');
  const intakeAudit = await db.query(`SELECT COUNT(*) as count FROM audit_events WHERE action_type = 'INTAKE_CREATED';`);
  assert(Number((intakeAudit.rows || intakeAudit)[0].count) >= 1, 'INTAKE_CREATED logged in audit_events.');

  const caseAudit = await db.query(`SELECT COUNT(*) as count FROM audit_events WHERE action_type = 'CASE_OPENED';`);
  assert(Number((caseAudit.rows || caseAudit)[0].count) >= 1, 'CASE_OPENED logged in audit_events.');

  const transferAudit = await db.query(`SELECT COUNT(*) as count FROM audit_events WHERE action_type = 'CASE_TRANSFER_APPROVED';`);
  assert(Number((transferAudit.rows || transferAudit)[0].count) >= 1, 'CASE_TRANSFER_APPROVED with handover note logged in audit_events.');

  console.log(`\n==============================================`);
  console.log(`Step 5 Verification Summary: ${passed} Passed, ${failed} Failed`);
  console.log(`==============================================\n`);

  if (failed > 0) {
    throw new Error(`${failed} verification checks failed.`);
  }

  await db.close();
}

runStep5Tests().then(() => {
  console.log('✓ ALL STEP 5 REQUIREMENTS, INTAKE WORKFLOWS, CASE OPENING & TRANSFERS VERIFIED!\n');
  process.exit(0);
}).catch(err => {
  console.error('Step 5 verification failed:', err);
  process.exit(1);
});
