/**
 * Step 7 Verification Test Suite: Case Planning & Goals
 * 
 * Verifies:
 *  1. Execution of all 10 migrations.
 *  2. Annex C outcome domains catalog seeded and queryable (FR-033, Annex C).
 *  3. Enforcement of assessment traceability (plan must reference valid assessment) (FR-033).
 *  4. Creation of case plan with participant-specific goals linked to outcome domain.
 *  5. Granular recording of participant disagreement with a specific goal and disagreement note (FR-035).
 *  6. Plan evidence/signature attachment capture (FR-035).
 *  7. Mandatory revision reason enforcement on plan revision (FR-036).
 *  8. Non-destructive plan revision creating Version 2 while preserving Version 1 and its disagreement note unmodified (FR-036).
 *  9. Queryable overdue case plan engine identifying overdue reviews for workers & supervisors (FR-037).
 *  10. Full audit trail recorded in audit_events table.
 */

const path = require('path');
const { hashPassword } = require('../src/auth/password-util');
const AuditLogger = require('../src/auth/audit-logger');
const SessionService = require('../src/auth/session-service');
const RbacEngine = require('../src/auth/rbac');
const AssessmentService = require('../src/assessments/assessment-service');
const CasePlanService = require('../src/plans/case-plan-service');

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
  console.log('\n--- Running All Step 1 to Step 10 Migrations ---');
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
    '20260923000010_case_planning_and_goals.js',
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

async function runStep7Tests() {
  const db = await getClient();
  await runAllMigrations(db);

  const auditLogger = new AuditLogger(db);
  const sessionService = new SessionService(db, auditLogger);
  const rbac = new RbacEngine(db, sessionService, auditLogger);
  const assessmentService = new AssessmentService(db, rbac, auditLogger);
  const casePlanService = new CasePlanService(db, rbac, auditLogger);

  console.log('\n--- Beginning Step 7 Verification ---');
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

  // 1. Seed Users (Caseworker & Supervisor), Participant, Household, Case, and Assessment
  console.log('\n-> 1. Seeding caseworker, supervisor, participant, case, and assessment...');
  const pwHash = await hashPassword('SecurePassword#2026!');

  const cwRes = await db.query(`
    INSERT INTO users (name, email, role, team, programme_scope, geography_scope, status, password_hash)
    VALUES ('Tatenda Worker', 'worker7@familyimpact.org', 'case_worker', 'Harare North', 'all', 'Harare', 'active', '${pwHash}')
    RETURNING *;
  `);
  const caseworker = (cwRes.rows || cwRes)[0];

  const supRes = await db.query(`
    INSERT INTO users (name, email, role, team, programme_scope, geography_scope, status, password_hash)
    VALUES ('Farai Supervisor', 'sup7@familyimpact.org', 'case_supervisor', 'Harare North', 'all', 'Harare', 'active', '${pwHash}')
    RETURNING *;
  `);
  const supervisor = (supRes.rows || supRes)[0];

  const partRes = await db.query(`
    INSERT INTO participants (unique_participant_number, names, sex, date_of_birth, dob_certainty, created_by)
    VALUES ('FI-HRE-2026-7001', 'Kundai Child', 'Male', '2013-08-15', 'known', '${caseworker.id}')
    RETURNING *;
  `);
  const participant = (partRes.rows || partRes)[0];

  const caseRes = await db.query(`
    INSERT INTO cases (
      case_number, participant_id, status, risk_level, programme_stream,
      assigned_worker_id, supervisor_id, opening_date, review_due_date, created_by
    ) VALUES (
      'CAS-HRE-2026-7001', '${participant.id}', 'Active support', 'medium', 'child_father_absence',
      '${caseworker.id}', '${supervisor.id}', CURRENT_DATE - 10, CURRENT_DATE + 20, '${caseworker.id}'
    )
    RETURNING *;
  `);
  const caseRecord = (caseRes.rows || caseRes)[0];

  // Fetch assessment template for child
  const { template, questions } = await assessmentService.getTemplateByProgramme('child_father_absence');

  // Create an assessment to link the case plan to
  const assessmentResult = await assessmentService.saveAssessment({
    user: caseworker,
    caseId: caseRecord.id,
    templateId: template.id,
    assessmentData: {
      assessmentDate: '2026-09-23',
      doNotContactFather: false,
      primaryOutcomeGoal: 'healing',
      strengthsSummary: 'Child is academically motivated and has grandmother support.',
      needsSummary: 'Needs emotional support regarding father departure and school fees.',
      risksSummary: 'Mild withdrawal during father discussions.',
      prioritiesSummary: 'Provide trauma-informed counselling and educational stability.',
    },
    responses: [
      { questionId: questions[0].id, responseValue: '3' },
      { questionId: questions[1].id, responseValue: '2' },
    ],
  });
  const assessment = assessmentResult.assessment;

  assert(assessment && assessment.id, 'Prerequisite assessment created successfully.');

  // 2. Verify Annex C Outcome Domains Catalog
  console.log('\n-> 2. Verifying Annex C outcome domains catalog...');
  const allDomains = await casePlanService.listOutcomeDomains();
  assert(allDomains.length >= 12, `Outcome domains catalog seeded with ${allDomains.length} domains (expected >= 12).`);

  const childDomains = await casePlanService.listOutcomeDomains('child_father_absence');
  const emotionalDomain = childDomains.find(d => d.code === 'CHILD_EMOTIONAL_WELLBEING');
  assert(emotionalDomain !== undefined, 'Found Annex C outcome domain: "Children — emotional wellbeing".');
  assert(emotionalDomain.programme_stream === 'child_father_absence', 'Domain correctly mapped to child_father_absence stream.');

  const motherDomains = await casePlanService.listOutcomeDomains('single_mother');
  const econDomain = motherDomains.find(d => d.code === 'MOTHER_ECONOMIC_RESILIENCE');
  assert(econDomain !== undefined, 'Found Annex C outcome domain: "Single mothers — economic resilience".');

  // 3. Traceability Check: Plan must reference a valid assessment for the case
  console.log('\n-> 3. Testing assessment reference traceability...');
  let invalidTraceCaught = false;
  try {
    await casePlanService.createCasePlan({
      user: caseworker,
      caseId: caseRecord.id,
      assessmentId: '00000000-0000-0000-0000-000000000000',
      planData: {
        targetReviewDate: '2026-10-30',
        supervisorId: supervisor.id,
      },
      goals: [{
        participantId: participant.id,
        goalDescription: 'Test Goal',
        targetCompletionDate: '2026-10-30',
      }],
    });
  } catch (err) {
    invalidTraceCaught = true;
    assert(err.message.includes('does not exist'), 'Rejected case plan referencing non-existent assessment.');
  }
  assert(invalidTraceCaught, 'Traceability enforced: plan without valid assessment strictly rejected.');

  // 4. Create Case Plan with participant disagreement on a goal (User Required Test)
  console.log('\n-> 4. Creating Case Plan with participant disagreement on one goal (User Scenario)...');
  const planV1 = await casePlanService.createCasePlan({
    user: caseworker,
    caseId: caseRecord.id,
    assessmentId: assessment.id,
    planData: {
      formulationDate: '2026-09-23',
      targetReviewDate: '2026-10-30',
      responsibleWorkerId: caseworker.id,
      supervisorId: supervisor.id,
      overallStrengthsSummary: 'Family has strong grandmother support and willing participant.',
      overallNeedsSummary: 'Emotional processing and school fee support.',
      participantAgreementStatus: 'partially_agreed',
      participantAgreementNotes: 'Participant agreed with educational goal but expressed concerns regarding counselling format.',
      caregiverAgreementStatus: 'fully_agreed',
    },
    goals: [
      {
        participantId: participant.id,
        outcomeDomainId: emotionalDomain.id,
        goalDescription: 'Attend bi-weekly trauma and emotional regulation counselling sessions.',
        goalCategory: 'emotional_wellbeing',
        targetCompletionDate: '2026-11-15',
        priority: 'high',
        participantAgreementStatus: 'disagreed',
        participantDisagreementNotes: 'Participant prefers outdoor soccer mentorship over indoor clinic counselling sessions.',
      },
      {
        participantId: participant.id,
        outcomeDomainId: childDomains.find(d => d.code === 'CHILD_EDUCATION_LEARNING').id,
        goalDescription: 'Maintain 90% attendance in Grade 6 and secure tuition support.',
        goalCategory: 'education',
        targetCompletionDate: '2026-12-01',
        priority: 'medium',
        participantAgreementStatus: 'agreed',
        participantDisagreementNotes: null,
      },
    ],
    actions: [
      {
        goalIndex: 0,
        actionDescription: 'Refer child to youth mental health worker for assessment.',
        responsiblePersonType: 'case_worker',
        responsiblePersonName: caseworker.name,
        targetDate: '2026-09-30',
      },
      {
        goalIndex: 1,
        actionDescription: 'Submit school fee assistance request to community education fund.',
        responsiblePersonType: 'case_worker',
        responsiblePersonName: caseworker.name,
        targetDate: '2026-10-05',
      },
    ],
  });

  assert(planV1 && planV1.id, 'Case plan Version 1 created successfully.');
  assert(planV1.version_number === 1, 'Case plan version_number is 1.');
  assert(planV1.is_latest === true, 'Case plan Version 1 marked as is_latest = true.');
  assert(planV1.goals.length === 2, 'Two goals attached to plan Version 1.');

  const disagreedGoal = planV1.goals.find(g => g.participant_agreement_status === 'disagreed');
  assert(disagreedGoal !== undefined, 'Found goal with participant_agreement_status = "disagreed".');
  assert(
    disagreedGoal.participant_disagreement_notes.includes('soccer mentorship'),
    'Participant disagreement note correctly captured on goal.'
  );

  // 5. Evidence & Signature Attachment
  console.log('\n-> 5. Attaching plan signature/acknowledgement evidence (FR-035)...');
  const evidence = await casePlanService.attachPlanEvidence({
    user: caseworker,
    planId: planV1.id,
    evidenceData: {
      evidenceType: 'signed_plan_scan',
      fileName: 'kundai_case_plan_v1_signed.pdf',
      storagePath: '/secure/plans/2026/kundai_v1_signed.pdf',
      fileSizeBytes: 204850,
      fileHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      signedByName: 'Mai Kundai (Caregiver)',
      signedByRole: 'caregiver',
    },
  });
  assert(evidence && evidence.id, 'Plan acknowledgement evidence attached successfully.');

  // 6. Test Revision Validation: Reject revision without documented reason (FR-036)
  console.log('\n-> 6. Testing plan revision validation (FR-036)...');
  let blankRevisionCaught = false;
  try {
    await casePlanService.reviseCasePlan({
      user: caseworker,
      planId: planV1.id,
      revisionReason: '   ', // Blank reason
    });
  } catch (err) {
    blankRevisionCaught = true;
    assert(err.message.includes('reason for change'), 'Rejected revision without documented reason.');
  }
  assert(blankRevisionCaught, 'Revision constraint enforced: non-empty reason required.');

  // 7. Revise Case Plan with Reason (User Required Test)
  console.log('\n-> 7. Revising Case Plan with documented reason...');
  const peerDomain = childDomains.find(d => d.code === 'CHILD_PEER_COMMUNITY');
  const planV2 = await casePlanService.reviseCasePlan({
    user: caseworker,
    planId: planV1.id,
    revisionReason: 'Adjusted emotional wellbeing approach based on participant feedback: transitioned from clinic counselling to sports-based community mentorship.',
    updatedPlanData: {
      participantAgreementStatus: 'fully_agreed',
      participantAgreementNotes: 'Participant enthusiastically agreed with sports-based mentorship intervention.',
    },
    newGoals: [
      {
        participantId: participant.id,
        outcomeDomainId: peerDomain.id,
        goalDescription: 'Participate in weekly community soccer youth mentorship program and peer group.',
        goalCategory: 'peer_community_support',
        targetCompletionDate: '2026-11-30',
        priority: 'high',
        participantAgreementStatus: 'agreed',
        participantDisagreementNotes: null,
      },
      {
        participantId: participant.id,
        outcomeDomainId: childDomains.find(d => d.code === 'CHILD_EDUCATION_LEARNING').id,
        goalDescription: 'Maintain 90% attendance in Grade 6 and secure tuition support.',
        goalCategory: 'education',
        targetCompletionDate: '2026-12-01',
        priority: 'medium',
        participantAgreementStatus: 'agreed',
        participantDisagreementNotes: null,
      },
    ],
  });

  assert(planV2 && planV2.id, 'Case plan Version 2 created successfully.');
  assert(planV2.version_number === 2, 'Version 2 has version_number = 2.');
  assert(planV2.is_latest === true, 'Version 2 is marked as is_latest = true.');
  assert(planV2.parent_plan_id === planV1.id, 'Version 2 links to Version 1 as parent_plan_id.');
  assert(planV2.revision_reason.includes('sports-based community mentorship'), 'Revision reason preserved on Version 2.');

  // 8. Confirm Both Versions Remain Viewable and Version 1 Disagreement Note is Preserved Unmodified (User Required Test)
  console.log('\n-> 8. Verifying version history and immutability of Version 1...');
  const history = await casePlanService.getCasePlanVersionHistory(caseRecord.id);
  assert(history.length === 2, `Version history contains ${history.length} versions (expected 2).`);
  assert(history[0].version_number === 1 && history[0].is_latest === false, 'Version 1 archived with is_latest = false.');
  assert(history[1].version_number === 2 && history[1].is_latest === true, 'Version 2 active with is_latest = true.');

  // Fetch Version 1 in detail
  const retrievedV1 = await casePlanService.getCasePlan(planV1.id);
  assert(retrievedV1.version_number === 1, 'Retrieved Version 1 successfully.');
  assert(retrievedV1.goals.length === 2, 'Version 1 still has its original 2 goals.');

  const v1DisagreedGoal = retrievedV1.goals.find(g => g.participant_agreement_status === 'disagreed');
  assert(v1DisagreedGoal !== undefined, 'Version 1 still retains the goal with participant_agreement_status = "disagreed".');
  assert(
    v1DisagreedGoal.participant_disagreement_notes.includes('outdoor soccer mentorship'),
    'Original disagreement note on Version 1 preserved completely intact and unmodified.'
  );

  // Fetch Version 2 in detail
  const retrievedV2 = await casePlanService.getCasePlan(planV2.id);
  assert(retrievedV2.version_number === 2, 'Retrieved Version 2 successfully.');
  assert(retrievedV2.participant_agreement_status === 'fully_agreed', 'Version 2 reflects updated fully_agreed status.');
  const v2GoalAgreement = retrievedV2.goals.every(g => g.participant_agreement_status === 'agreed');
  assert(v2GoalAgreement, 'All goals in Version 2 are agreed.');

  // 9. Overdue Notifications / Queryable Overdue Plans (FR-037)
  console.log('\n-> 9. Verifying overdue case plans engine (FR-037)...');
  // Seed a case with an overdue case plan review date
  const part2Res = await db.query(`
    INSERT INTO participants (unique_participant_number, names, sex, date_of_birth, dob_certainty, created_by)
    VALUES ('FI-HRE-2026-7002', 'Rudo Mother', 'Female', '1995-02-14', 'known', '${caseworker.id}')
    RETURNING *;
  `);
  const part2 = (part2Res.rows || part2Res)[0];

  const case2Res = await db.query(`
    INSERT INTO cases (
      case_number, participant_id, status, risk_level, programme_stream,
      assigned_worker_id, supervisor_id, opening_date, review_due_date, created_by
    ) VALUES (
      'CAS-HRE-2026-7002', '${part2.id}', 'Active support', 'high', 'single_mother',
      '${caseworker.id}', '${supervisor.id}', CURRENT_DATE - 60, CURRENT_DATE - 15, '${caseworker.id}'
    )
    RETURNING *;
  `);
  const case2 = (case2Res.rows || case2Res)[0];

  const assess2 = await db.query(`
    INSERT INTO case_assessments (
      case_id, template_id, assessor_id, calculated_risk_level, final_risk_level
    ) VALUES (
      '${case2.id}', '${template.id}', '${caseworker.id}', 'high', 'high'
    )
    RETURNING *;
  `);

  // Insert case plan with review date in the past
  await db.query(`
    INSERT INTO case_plans (
      case_id, assessment_id, version_number, is_latest, plan_status, formulation_date,
      target_review_date, review_status, responsible_worker_id, supervisor_id, created_by
    ) VALUES (
      '${case2.id}', '${(assess2.rows || assess2)[0].id}', 1, true, 'active', CURRENT_DATE - 45,
      CURRENT_DATE - 15, 'pending', '${caseworker.id}', '${supervisor.id}', '${caseworker.id}'
    );
  `);

  const overdueList = await casePlanService.getOverduePlans({ supervisorId: supervisor.id });
  assert(overdueList.length >= 1, `Found ${overdueList.length} overdue plan(s) for supervisor.`);
  const targetOverdue = overdueList.find(o => o.case_id === case2.id);
  assert(targetOverdue !== undefined, 'Target overdue case plan surfaced by overdue engine.');
  assert(targetOverdue.days_overdue >= 15, `Correctly computed days_overdue = ${targetOverdue.days_overdue} (>= 15).`);
  assert(targetOverdue.responsible_worker_id === caseworker.id, 'Overdue report identifies assigned worker.');
  assert(targetOverdue.supervisor_id === supervisor.id, 'Overdue report identifies supervisor.');

  // 10. Audit Trail Verification
  console.log('\n-> 10. Verifying immutable audit trail in audit_events...');
  const auditRes = await db.query(`
    SELECT action_type, entity_type, entity_id, details
    FROM audit_events
    WHERE action_type IN ('CASE_PLAN_CREATED', 'CASE_PLAN_REVISED', 'CASE_PLAN_EVIDENCE_ATTACHED')
    ORDER BY created_at ASC;
  `);
  const events = auditRes.rows || auditRes;
  assert(events.length >= 3, `Recorded ${events.length} case planning audit events (expected >= 3).`);

  const createdEv = events.find(e => e.action_type === 'CASE_PLAN_CREATED');
  assert(createdEv !== undefined, 'Audit event CASE_PLAN_CREATED captured.');

  const revisedEv = events.find(e => e.action_type === 'CASE_PLAN_REVISED');
  assert(revisedEv !== undefined, 'Audit event CASE_PLAN_REVISED captured.');
  assert(
    revisedEv.details.revisionReason.includes('sports-based community mentorship'),
    'Audit event recorded revision reason details.'
  );

  const evidenceEv = events.find(e => e.action_type === 'CASE_PLAN_EVIDENCE_ATTACHED');
  assert(evidenceEv !== undefined, 'Audit event CASE_PLAN_EVIDENCE_ATTACHED captured.');

  console.log(`\n========================================`);
  console.log(`Step 7 Verification Complete: ${passed} passed, ${failed} failed.`);
  console.log(`========================================\n`);

  await db.close();
  if (failed > 0) {
    process.exit(1);
  }
}

runStep7Tests().catch((err) => {
  console.error('Fatal error during Step 7 verification:', err);
  process.exit(1);
});
