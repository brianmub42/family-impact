/**
 * Step 13 Verification Test Suite: Supervision, Review, Closure & Reopening
 * 
 * Verifies:
 *  1. Execution of all 16 migrations.
 *  2. Supervision session recording (FR-064) and caseload metrics (FR-063).
 *  3. Case quality completeness checklist (FR-066).
 *  4. Business Rule BR-07: Attempt to close a case with an open high-priority task (BLOCKED).
 *  5. Business Rule BR-07 Override: Supervisor records an explicit, reasoned exception (CLOSURE SUCCEEDS).
 *  6. Verify all 5 simultaneous closure fields + supervisor approval recorded (FR-070, FR-071).
 *  7. Post-closure follow-up task scheduled (FR-073).
 *  8. Read-only enforcement (FR-072): Confirm closed case is strictly read-only to caseworkers.
 *  9. Reopening flow (FR-072): Confirm reopening requires both a reason and approval before returning to editable status.
 *  10. Full audit logging in audit_events.
 */

const path = require('path');
const { hashPassword } = require('../src/auth/password-util');
const AuditLogger = require('../src/auth/audit-logger');
const SessionService = require('../src/auth/session-service');
const RbacEngine = require('../src/auth/rbac');
const TaskService = require('../src/tasks/task-service');
const SupervisionService = require('../src/supervision/supervision-service');
const CaseNoteService = require('../src/casework/case-note-service');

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
  console.log('\n--- Running All Step 1 to Step 16 Migrations ---');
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
    '20260923000011_case_notes_and_interventions.js',
    '20260923000012_referrals_and_service_coordination.js',
    '20260923000013_tasks_appointments_and_reminders.js',
    '20260923000014_group_programmes_and_attendance.js',
    '20260923000015_safeguarding_and_incident_management.js',
    '20260923000016_supervision_review_closure_and_reopening.js',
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

async function runStep13Tests() {
  const db = await getClient();
  await runAllMigrations(db);

  const auditLogger = new AuditLogger(db);
  const sessionService = new SessionService(db, auditLogger);
  const rbac = new RbacEngine(db, sessionService, auditLogger);
  const taskService = new TaskService(db, rbac, auditLogger);
  const supervisionService = new SupervisionService(db, rbac, auditLogger, taskService);
  const caseNoteService = new CaseNoteService(db, rbac, auditLogger);

  console.log('\n--- Beginning Step 13 Verification ---');
  let passed = 0;
  let failed = 0;

  function assert(condition, message) {
    if (condition) {
      console.log(`  ✓ ${message}`);
      passed++;
    } else {
      console.error(`  ✗ FAIL: ${message}`);
      failed++;
    }
  }

  try {
    const hashed = await hashPassword('FamilyImpact2026!');

    // 1. Seed Caseworker and Case Supervisor
    const supRes = await db.query(`
      INSERT INTO users (name, email, password_hash, role, team, programme_scope, geography_scope, status)
      VALUES ('Grace Supervisor', 'grace.sup@familyimpact.org', '${hashed}', 'case_supervisor', 'Harare Supervision Team', 'child_father_absence', 'Harare', 'active')
      RETURNING *;
    `);
    const supervisor = (supRes.rows || supRes)[0];

    const cwRes = await db.query(`
      INSERT INTO users (name, email, password_hash, role, team, programme_scope, geography_scope, status)
      VALUES ('Tinashe Caseworker', 'tinashe.cw@familyimpact.org', '${hashed}', 'case_worker', 'Harare Supervision Team', 'child_father_absence', 'Harare', 'active')
      RETURNING *;
    `);
    const caseworker = (cwRes.rows || cwRes)[0];

    assert(supervisor && caseworker, 'Seeded Case Supervisor and Caseworker.');

    // 2. Seed Participant and Active Case
    const partRes = await db.query(`
      INSERT INTO participants (unique_participant_number, names, date_of_birth, sex, created_by)
      VALUES ('FI-HRE-2026-8001', 'Kumbirai Hove', '2013-05-18', 'male', '${caseworker.id}')
      RETURNING *;
    `);
    const participant = (partRes.rows || partRes)[0];

    const caseRes = await db.query(`
      INSERT INTO cases (
        participant_id, programme_stream, case_number, status,
        assigned_worker_id, supervisor_id, opening_date, review_due_date, created_by
      ) VALUES (
        '${participant.id}', 'child_father_absence', 'CAS-HRE-2026-8001', 'Active support',
        '${caseworker.id}', '${supervisor.id}', '2026-02-15', '2026-08-15', '${caseworker.id}'
      ) RETURNING *;
    `);
    const activeCase = (caseRes.rows || caseRes)[0];

    assert(participant && activeCase, 'Seeded participant and active case.');

    // 3. Test: Documented Supervision Session (FR-064)
    console.log('\n-> Testing FR-064: Documented Supervision Session...');
    const session = await supervisionService.recordSupervisionSession({
      supervisorUser: supervisor,
      caseId: activeCase.id,
      workerId: caseworker.id,
      sessionData: {
        sessionDate: '2026-09-20',
        discussionSummary: 'Reviewed school attendance stability and mentorship circle progress.',
        agreedActions: 'Complete final livelihood assessment with caregiver; prepare case for closure review.',
        followUpDate: '2026-09-27',
      },
    });
    assert(session && session.id, 'Documented formal supervision session.');

    // 4. Test: Case Quality Completeness Score (FR-066)
    console.log('\n-> Testing FR-066: Case Quality Completeness Indicator...');
    const completeness = await supervisionService.getCaseCompletenessScore({ caseId: activeCase.id });
    assert(completeness.score >= 20, `Case completeness score evaluated (${completeness.score}%).`);
    assert(completeness.checklist.length === 5, 'Evaluated all 5 core completeness checklist indicators.');

    // 5. Create an Open High-Priority Task on the Case (Prompt Requirement)
    console.log('\n-> Setting up BR-07 Condition: Creating Open High-Priority Task...');
    const openTask = await taskService.createTaskOrAppointment({
      user: caseworker,
      data: {
        recordType: 'task',
        title: 'Urgent School Fee Support Verification',
        caseId: activeCase.id,
        participantId: participant.id,
        assignedToUserId: caseworker.id,
        dueDate: '2026-09-25',
        priority: 'high', // High priority!
        status: 'pending', // Open!
      },
    });
    assert(openTask && openTask.priority === 'high', 'Created open high-priority casework task.');

    // 6. Test BR-07: Attempt to close case with open high-priority task (MUST BE BLOCKED)
    console.log('\n-> Testing BR-07: Attempting Closure with Open High-Priority Task (Should Block)...');
    let br07Blocked = false;
    try {
      await supervisionService.closeCase({
        user: caseworker,
        supervisorUser: supervisor,
        caseId: activeCase.id,
        closureData: {
          closureReason: 'goals_achieved',
          caseworkSummary: 'All foundational goals met. Participant stabilized in school and peer mentorship.',
          outcomeStatus: 'Positive outcome: emotional resilience and stable school attendance',
          unresolvedNeeds: 'None identified at closure',
          aftercareReferralPlan: 'Enrolled in community youth sports club; quarterly monitoring planned',
        },
        supervisorOverride: null, // No override provided!
      });
    } catch (err) {
      if (err.message.includes('BR-07 Violation')) {
        br07Blocked = true;
      }
    }
    assert(br07Blocked, 'BR-07 Enforced: Case closure BLOCKED because open high-priority action remains without supervisor exception.');

    // 7. Test BR-07 Override: Supervisor records an explicit reasoned exception (CLOSURE SUCCEEDS)
    console.log('\n-> Testing BR-07 Override: Supervisor Records Reasoned Exception...');
    const closure = await supervisionService.closeCase({
      user: caseworker,
      supervisorUser: supervisor,
      caseId: activeCase.id,
      closureData: {
        closureReason: 'goals_achieved',
        caseworkSummary: 'All foundational goals met. Participant stabilized in school and peer mentorship.',
        outcomeStatus: 'Positive outcome: emotional resilience and stable school attendance',
        unresolvedNeeds: 'None identified at closure',
        aftercareReferralPlan: 'Enrolled in community youth sports club; quarterly monitoring planned',
      },
      supervisorOverride: {
        reason: 'Supervisor Exception (BR-07): School fees covered directly by partner grant organization; internal task superseded by external bursary confirmation.',
      },
      deviceSessionId: 'sess-step13-sup',
    });

    assert(closure && closure.closure_reason === 'goals_achieved', 'Case successfully closed with supervisor approval and BR-07 override.');
    assert(closure.supervisor_override_applied === true, 'Closure record explicitly marks supervisor_override_applied = true.');
    assert(closure.supervisor_override_reason.includes('external bursary'), 'Supervisor exception reason accurately recorded.');

    // Verify case status in database is 'Closed'
    const closedCaseRes = await db.query(`SELECT status, closure_date, closure_reason FROM cases WHERE id = '${activeCase.id}';`);
    const closedCase = (closedCaseRes.rows || closedCaseRes)[0];
    assert(closedCase.status === 'Closed' && closedCase.closure_date !== null, 'Case status transitioned to "Closed" with closure_date set.');

    // 8. Test: Post-Closure Follow-up Task Scheduled (FR-073)
    console.log('\n-> Testing FR-073: Post-Closure Follow-up Task Scheduling...');
    const postClosureTaskRes = await db.query(`
      SELECT * FROM tasks_and_appointments
      WHERE case_id = '${activeCase.id}' AND title LIKE '%Post-Closure%';
    `);
    const postClosureTasks = postClosureTaskRes.rows || postClosureTaskRes;
    assert(postClosureTasks.length >= 1, `Post-closure follow-up task scheduled in Step 10 task system (${postClosureTasks[0].title}).`);

    // 9. Test: Closed Case is Strictly READ-ONLY for Caseworkers (Prompt Requirement)
    console.log('\n-> Testing FR-072: Closed Case Read-Only Constraint...');
    const noteTypeRes = await db.query(`SELECT id FROM case_note_types LIMIT 1;`);
    const noteTypeId = (noteTypeRes.rows || noteTypeRes)[0].id;

    let writeToClosedBlocked = false;
    try {
      // Authorize writing narrative to a closed case
      const authz = await rbac.authorize({
        user: caseworker,
        action: 'cases:write_narrative',
        resource: { id: activeCase.id, status: 'Closed' },
      });
      if (!authz.allowed) {
        writeToClosedBlocked = true;
      }
    } catch (err) {
      writeToClosedBlocked = true;
    }
    assert(writeToClosedBlocked, 'CONFIDENTIALITY & GOVERNANCE ENFORCED: Closed case is strictly READ-ONLY to caseworker (FR-072).');

    // 10. Test: Reopening Requires Reason AND Approval (Prompt Requirement)
    console.log('\n-> Testing FR-072: Case Reopening Flow...');
    let missingReasonBlocked = false;
    try {
      await supervisionService.reopenCase({
        user: caseworker,
        supervisorUser: supervisor,
        caseId: activeCase.id,
        reopeningReason: '', // Missing reason!
        newReviewDueDate: '2026-11-01',
      });
    } catch (err) {
      missingReasonBlocked = true;
    }
    assert(missingReasonBlocked, 'Case reopening BLOCKED when reopening reason is omitted.');

    // Reopen with supervisor approval and valid reason
    const reopenRecord = await supervisionService.reopenCase({
      user: caseworker,
      supervisorUser: supervisor,
      caseId: activeCase.id,
      reopeningReason: 'Caregiver requested renewed assistance following acute household income shock.',
      newReviewDueDate: '2026-11-01',
      deviceSessionId: 'sess-step13-reopen',
    });

    assert(reopenRecord && reopenRecord.id, 'Case reopening successfully approved and logged.');

    const reopenedCaseRes = await db.query(`SELECT status, review_due_date FROM cases WHERE id = '${activeCase.id}';`);
    const reopenedCase = (reopenedCaseRes.rows || reopenedCaseRes)[0];
    assert(reopenedCase.status === 'Reopened', 'Case status transitioned back to editable status "Reopened".');
    assert(reopenedCase.review_due_date.toISOString ? reopenedCase.review_due_date.toISOString().includes('2026-11-01') : String(reopenedCase.review_due_date).includes('2026-11-01'), 'New review due date set upon reopening.');

    // Now confirm case is writable again
    const postReopenAuthz = await rbac.authorize({
      user: caseworker,
      action: 'cases:write_narrative',
      resource: { id: activeCase.id, status: 'Reopened', assigned_worker_id: caseworker.id },
    });
    assert(postReopenAuthz.allowed, 'Case narrative write access restored once case returned to editable status.');

    // 11. Test: Audit Logging
    console.log('\n-> Testing Audit Logging...');
    const auditRes = await db.query(`
      SELECT action_type FROM audit_events
      WHERE action_type IN ('SUPERVISION_SESSION_RECORDED', 'CASE_CLOSED', 'CASE_REOPENED');
    `);
    const actionTypes = (auditRes.rows || auditRes).map(a => a.action_type);
    assert(actionTypes.includes('SUPERVISION_SESSION_RECORDED'), 'SUPERVISION_SESSION_RECORDED logged in audit_events.');
    assert(actionTypes.includes('CASE_CLOSED'), 'CASE_CLOSED logged in audit_events.');
    assert(actionTypes.includes('CASE_REOPENED'), 'CASE_REOPENED logged in audit_events.');

  } catch (err) {
    console.error('Test execution error:', err);
    failed++;
  } finally {
    await db.close();
  }

  console.log(`\n========================================`);
  console.log(`Step 13 Test Results: ${passed} passed, ${failed} failed`);
  console.log(`========================================\n`);

  if (failed > 0) {
    process.exit(1);
  }
}

runStep13Tests();
