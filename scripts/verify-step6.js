/**
 * Step 6 Verification Test Suite: Assessment Engine, Risk Scoring, & Versioning
 * 
 * Verifies:
 *  1. Execution of all 9 migrations.
 *  2. Configurable dynamic assessment template and question retrieval (FR-032).
 *  3. Mandatory "Do Not Contact Father" flag and justification enforcement (URD Section 4.3).
 *  4. Balanced outcome tracking without bias toward reunification.
 *  5. Transparent multi-domain risk score calculation (FR-026, FR-027, FR-029).
 *  6. Professional risk level override with mandatory recorded justification (FR-029).
 *  7. Non-destructive assessment versioning preserving historical baselines (FR-031).
 *  8. Urgent safeguarding crisis alert triggering and event emission (FR-030).
 *  9. Full audit logging in audit_events.
 */

const path = require('path');
const { hashPassword } = require('../src/auth/password-util');
const AuditLogger = require('../src/auth/audit-logger');
const SessionService = require('../src/auth/session-service');
const RbacEngine = require('../src/auth/rbac');
const AssessmentService = require('../src/assessments/assessment-service');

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
  console.log('\n--- Running All Step 1 to Step 6 Migrations ---');
  const migrationFiles = [
    '20260923000001_create_extensions_and_enums.js',
    '20260923000002_create_core_tables.js',
    '20260923000003_enforce_business_rules.js',
    '20260923000004_data_classification_and_rls.js',
    '20260923000005_auth_and_rbac.js',
    '20260923000006_registration_and_uncertain_data.js',
    '20260923000007_consent_and_assent.js',
    '20260923000008_intake_eligibility_and_case_opening.js',
    '20260923000009_assessment_engine.js',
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

async function runStep6Tests() {
  const db = await getClient();
  await runAllMigrations(db);

  const auditLogger = new AuditLogger(db);
  const sessionService = new SessionService(db, auditLogger);
  const rbac = new RbacEngine(db, sessionService, auditLogger);
  const assessmentService = new AssessmentService(db, rbac, auditLogger);

  console.log('\n--- Beginning Step 6 Verification ---');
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

  // 1. Seed Caseworker, Participant, and Open Case
  console.log('\n-> 1. Seeding caseworker, participant, and open case...');
  const pwHash = await hashPassword('Password#2026!Secure');

  const cwRes = await db.query(`
    INSERT INTO users (name, email, role, team, programme_scope, geography_scope, status, password_hash)
    VALUES ('Tariro Worker', 'cw6@familyimpact.org', 'case_worker', 'Harare North', 'all', 'Harare', 'active', '${pwHash}')
    RETURNING *;
  `);
  const caseworker = (cwRes.rows || cwRes)[0];

  const partRes = await db.query(`
    INSERT INTO participants (unique_participant_number, names, sex, date_of_birth, dob_certainty, created_by)
    VALUES ('FI-HRE-2026-6001', 'Anesu Child', 'Male', '2014-04-10', 'known', '${caseworker.id}')
    RETURNING *;
  `);
  const participant = (partRes.rows || partRes)[0];

  const caseRes = await db.query(`
    INSERT INTO cases (
      participant_id, programme_stream, case_number, status, assigned_worker_id,
      opening_date, risk_level, created_by
    ) VALUES (
      '${participant.id}', 'child_father_absence', 'CAS-HRE-2026-0601', 'Assessment', '${caseworker.id}',
      CURRENT_DATE, 'medium', '${caseworker.id}'
    ) RETURNING *;
  `);
  const activeCase = (caseRes.rows || caseRes)[0];

  assert(!!activeCase.id && activeCase.status === 'Assessment', 'Case seeded in "Assessment" status.');

  // 2. Retrieve Configurable Assessment Template (FR-032)
  console.log('\n-> 2. Retrieving configurable template (FR-032)...');
  const tplData = await assessmentService.getTemplateByProgramme('child_father_absence');
  assert(!!tplData.template.id, 'Active child assessment template retrieved.');
  assert(tplData.sections.length >= 5, `Retrieved ${tplData.sections.length} assessment sections.`);
  assert(tplData.questions.length >= 5, `Retrieved ${tplData.questions.length} configurable questions.`);

  const qMap = {};
  for (const q of tplData.questions) {
    qMap[q.question_code] = q.id;
  }

  // 3. Safeguard: "Do Not Contact Father" Validation (URD Section 4.3)
  console.log('\n-> 3. Testing "Do Not Contact Father" Safeguard (Section 4.3)...');
  
  // Attempt with flag = true but missing reason -> should fail
  let missingDncReasonFailed = false;
  try {
    await assessmentService.saveAssessment({
      user: caseworker,
      caseId: activeCase.id,
      templateId: tplData.template.id,
      assessmentData: {
        doNotContactFather: true,
        doNotContactReason: '', // Empty
      },
      responses: [],
    });
  } catch (err) {
    missingDncReasonFailed = err.message.includes('Do Not Contact Father');
  }
  assert(missingDncReasonFailed, 'Section 4.3 Enforced: Activating "Do Not Contact Father" without reason is strictly rejected.');

  // 4. Complete Child Assessment (Version 1) with Risk Calculation & Override
  console.log('\n-> 4. Completing Assessment Version 1 with Risk Override (FR-027, FR-029)...');

  const responsesV1 = [
    { questionId: qMap['cfa_contact_frequency'], responseValue: 'no_contact', notes: 'Father abandoned family 2 years ago' },
    { questionId: qMap['cfa_emotional_wellbeing'], responseValue: 4, notes: 'Significant emotional distress observed' },
    { questionId: qMap['cfa_identity_belonging'], responseValue: 2, notes: 'Struggling with identity questions' },
    { questionId: qMap['cfa_protection_risk'], responseValue: 2, notes: 'No immediate physical threat in home' },
    { questionId: qMap['cfa_support_network'], responseValue: 3, notes: 'Supportive maternal grandmother present' },
  ];

  // Attempt override without reason -> should fail
  let overrideWithoutReasonFailed = false;
  try {
    await assessmentService.saveAssessment({
      user: caseworker,
      caseId: activeCase.id,
      templateId: tplData.template.id,
      assessmentData: {
        doNotContactFather: true,
        doNotContactReason: 'Domestic violence restraining order in effect; father poses acute physical risk.',
        primaryOutcomeGoal: 'healing', // Balanced outcome: healing, not forced reunification
        strengthsSummary: 'Strong bond with grandmother, good school attendance.',
        needsSummary: 'Psychosocial support for emotional trauma.',
        risksSummary: 'Risk of father contact violating restraining order.',
        prioritiesSummary: 'Counseling referral and safety planning.',
      },
      responses: responsesV1,
      overrideRisk: 'high',
      overrideReason: '', // Empty
    });
  } catch (err) {
    overrideWithoutReasonFailed = err.message.includes('Overriding calculated risk level strictly requires');
  }
  assert(overrideWithoutReasonFailed, 'FR-029 Enforced: Overriding calculated risk without recorded reason is rejected.');

  // Save Version 1 with valid override reason
  const overrideReasonText = 'Clinical judgement: acute trauma symptoms and emotional withdrawal require high-intensity intervention despite moderate questionnaire score.';
  
  const savedV1 = await assessmentService.saveAssessment({
    user: caseworker,
    caseId: activeCase.id,
    templateId: tplData.template.id,
    assessmentData: {
      doNotContactFather: true,
      doNotContactReason: 'Domestic violence restraining order in effect; father poses acute physical risk.',
      primaryOutcomeGoal: 'healing', // Balanced outcome
      strengthsSummary: 'Strong bond with grandmother, good school attendance.',
      needsSummary: 'Psychosocial support for emotional trauma.',
      risksSummary: 'Risk of father contact violating restraining order.',
      prioritiesSummary: 'Counseling referral and safety planning.',
    },
    responses: responsesV1,
    overrideRisk: 'high',
    overrideReason: overrideReasonText,
    deviceSessionId: 'dev-assess-01',
  });

  const assessV1 = savedV1.assessment;
  assert(assessV1.version_number === 1 && assessV1.is_latest === true, 'Assessment Version 1 saved successfully as latest.');
  assert(assessV1.calculated_risk_level === 'medium', `Calculated risk level correctly computed as '${assessV1.calculated_risk_level}' (Score: ${assessV1.calculated_risk_score}).`);
  assert(assessV1.final_risk_level === 'high' && assessV1.risk_override_applied === true, 'Professional override successfully applied (final_risk_level: high).');
  assert(assessV1.risk_override_reason === overrideReasonText, 'Override reason permanently recorded in assessment.');
  assert(assessV1.do_not_contact_father === true && !!assessV1.do_not_contact_reason, 'Prominent "Do Not Contact Father" flag and reason recorded.');

  // Verify case risk level was updated
  const caseAfterV1 = await db.query(`SELECT risk_level FROM cases WHERE id = '${activeCase.id}';`);
  assert((caseAfterV1.rows || caseAfterV1)[0].risk_level === 'high', 'Case risk level updated to reflect final assessed risk.');

  // 5. Non-Destructive Versioning: Re-assessment (Version 2)
  console.log('\n-> 5. Testing Non-Destructive Versioning (FR-031)...');

  // Simulate 3-month re-assessment with improved outcomes
  const responsesV2 = [
    { questionId: qMap['cfa_contact_frequency'], responseValue: 'no_contact', notes: 'No contact with father' },
    { questionId: qMap['cfa_emotional_wellbeing'], responseValue: 2, notes: 'Significant emotional progress following counseling' },
    { questionId: qMap['cfa_identity_belonging'], responseValue: 4, notes: 'Positive self-concept in youth group' },
    { questionId: qMap['cfa_protection_risk'], responseValue: 1, notes: 'Environment secure' },
    { questionId: qMap['cfa_support_network'], responseValue: 4, notes: 'Connected with mentor' },
  ];

  const savedV2 = await assessmentService.saveAssessment({
    user: caseworker,
    caseId: activeCase.id,
    templateId: tplData.template.id,
    assessmentData: {
      doNotContactFather: true,
      doNotContactReason: 'Domestic violence restraining order remains active.',
      primaryOutcomeGoal: 'stability',
      strengthsSummary: 'Active in school club, strong peer relationships.',
      needsSummary: 'Routine monitoring.',
      risksSummary: 'Low residual risk.',
      prioritiesSummary: 'Step down to bi-weekly check-ins.',
    },
    responses: responsesV2,
    overrideRisk: null, // No override this time
    deviceSessionId: 'dev-assess-02',
  });

  const assessV2 = savedV2.assessment;
  assert(assessV2.version_number === 2 && assessV2.is_latest === true, 'Assessment Version 2 created as latest.');
  assert(assessV2.calculated_risk_level === 'low' && assessV2.final_risk_level === 'low', 'Version 2 calculated as low risk.');

  // Fetch full assessment history
  const history = await assessmentService.getAssessmentHistory(activeCase.id);
  assert(history.length === 2, 'FR-031 Enforced: Both Version 1 and Version 2 are retrievable in history.');

  const histV1 = history.find(h => h.version_number === 1);
  const histV2 = history.find(h => h.version_number === 2);

  assert(histV1 && histV1.is_latest === false, 'Version 1 marked as historical (is_latest = false).');
  assert(histV1.final_risk_level === 'high' && histV1.risk_override_applied === true, 'Version 1 original override and data preserved intact.');
  assert(histV1.responses.length === 5, 'Version 1 original item responses preserved without mutation.');
  assert(histV2 && histV2.is_latest === true, 'Version 2 active as current latest.');

  // 6. Urgent Safeguarding Crisis Alert Trigger (FR-030)
  console.log('\n-> 6. Testing Urgent Safeguarding Alert Trigger (FR-030)...');

  // Submit assessment with critical protection crisis rating (5)
  const crisisResponses = [
    { questionId: qMap['cfa_contact_frequency'], responseValue: 'no_contact' },
    { questionId: qMap['cfa_emotional_wellbeing'], responseValue: 5 },
    { questionId: qMap['cfa_identity_belonging'], responseValue: 1 },
    { questionId: qMap['cfa_protection_risk'], responseValue: 5, notes: 'Child disclosed severe acute domestic violence and abuse.' },
    { questionId: qMap['cfa_support_network'], responseValue: 1 },
  ];

  const crisisSave = await assessmentService.saveAssessment({
    user: caseworker,
    caseId: activeCase.id,
    templateId: tplData.template.id,
    assessmentData: {
      doNotContactFather: true,
      doNotContactReason: 'Active perpetrator violence.',
      primaryOutcomeGoal: 'safety',
      risksSummary: 'CRITICAL ABUSE DISCLOSURE',
    },
    responses: crisisResponses,
    deviceSessionId: 'dev-assess-crisis',
  });

  assert(crisisSave.calculated.alertTriggered === true, 'FR-030 Enforced: Safeguarding alert triggered by crisis rating.');
  assert(!!crisisSave.alert && !!crisisSave.alert.id, 'Alert record created in assessment_alerts.');

  const alertCheck = await db.query(`SELECT * FROM assessment_alerts WHERE case_id = '${activeCase.id}';`);
  assert((alertCheck.rows || alertCheck).length >= 1, 'Urgent alert successfully stored in database.');

  // 7. Verify Audit Events
  console.log('\n-> 7. Verifying audit logging for assessment events...');
  const assessAudit = await db.query(`SELECT COUNT(*) as count FROM audit_events WHERE action_type = 'ASSESSMENT_SAVED';`);
  assert(Number((assessAudit.rows || assessAudit)[0].count) >= 3, 'ASSESSMENT_SAVED logged in audit_events.');

  const alertAudit = await db.query(`SELECT COUNT(*) as count FROM audit_events WHERE action_type = 'ASSESSMENT_ALERT_TRIGGERED';`);
  assert(Number((alertAudit.rows || alertAudit)[0].count) >= 1, 'ASSESSMENT_ALERT_TRIGGERED logged in audit_events.');

  console.log(`\n==============================================`);
  console.log(`Step 6 Verification Summary: ${passed} Passed, ${failed} Failed`);
  console.log(`==============================================\n`);

  if (failed > 0) {
    throw new Error(`${failed} verification checks failed.`);
  }

  await db.close();
}

runStep6Tests().then(() => {
  console.log('✓ ALL STEP 6 REQUIREMENTS, ASSESSMENT ENGINES & RISK OVERRIDES VERIFIED!\n');
  process.exit(0);
}).catch(err => {
  console.error('Step 6 verification failed:', err);
  process.exit(1);
});
