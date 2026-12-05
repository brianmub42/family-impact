/**
 * Step 10 Verification Test Suite: Tasks, Appointments & Reminders
 * 
 * Verifies:
 *  1. Execution of all 13 migrations.
 *  2. Creation of task/appointment linked to participant, case, referral, or safeguarding action (FR-049).
 *  3. Confirmation that a task with a past due date surfaces on assigned worker's personal worklist under overdue (FR-050).
 *  4. Confirmation that supervisor team worklist aggregates supervisee tasks and flags workload exceptions (FR-051).
 *  5. Data minimization in reminder previews: strictly zero leakage of sensitive safeguarding details in SMS/email snippets (FR-052).
 *  6. Missed appointments: recording of cancellation reason and rescheduling preserving original history (FR-053).
 *  7. Integration of Step 7 overdue case plans into personal and team worklists.
 *  8. Integration of Step 9 referral follow-ups into worklists.
 *  9. Full audit logging into audit_events.
 */

const path = require('path');
const { hashPassword } = require('../src/auth/password-util');
const AuditLogger = require('../src/auth/audit-logger');
const SessionService = require('../src/auth/session-service');
const RbacEngine = require('../src/auth/rbac');
const TaskService = require('../src/tasks/task-service');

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
  console.log('\n--- Running All Step 1 to Step 13 Migrations ---');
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

async function runStep10Tests() {
  const db = await getClient();
  await runAllMigrations(db);

  const auditLogger = new AuditLogger(db);
  const sessionService = new SessionService(db, auditLogger);
  const rbac = new RbacEngine(db, sessionService, auditLogger);
  const taskService = new TaskService(db, rbac, auditLogger);

  console.log('\n--- Beginning Step 10 Verification ---');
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

    // 1. Seed Supervisor and Caseworkers
    const supRes = await db.query(`
      INSERT INTO users (name, email, password_hash, role, team, programme_scope, geography_scope, status)
      VALUES ('Grace Supervisor', 'grace.sup@familyimpact.org', '${hashed}', 'Case Supervisor', 'Harare Case Management Team', 'child_father_absence', 'Harare', 'active')
      RETURNING *;
    `);
    const supervisor = (supRes.rows || supRes)[0];

    const cwRes = await db.query(`
      INSERT INTO users (name, email, password_hash, role, team, programme_scope, geography_scope, status)
      VALUES ('Tinashe Caseworker', 'tinashe.cw@familyimpact.org', '${hashed}', 'Social Worker/Case Worker', 'Harare Case Management Team', 'child_father_absence', 'Harare', 'active')
      RETURNING *;
    `);
    const caseworker = (cwRes.rows || cwRes)[0];

    const cw2Res = await db.query(`
      INSERT INTO users (name, email, password_hash, role, team, programme_scope, geography_scope, status)
      VALUES ('Kuda Caseworker', 'kuda.cw@familyimpact.org', '${hashed}', 'Social Worker/Case Worker', 'Harare Case Management Team', 'child_father_absence', 'Harare', 'active')
      RETURNING *;
    `);
    const caseworker2 = (cw2Res.rows || cw2Res)[0];

    assert(supervisor && caseworker && caseworker2, 'Seeded Case Supervisor and Caseworkers with team structure.');

    // 2. Seed Participant and Case
    const partRes = await db.query(`
      INSERT INTO participants (unique_participant_number, names, date_of_birth, sex, created_by)
      VALUES ('FI-HRE-2026-9001', 'Farai Mutasa', '2014-06-15', 'male', '${caseworker.id}')
      RETURNING *;
    `);
    const participant = (partRes.rows || partRes)[0];

    const caseRes = await db.query(`
      INSERT INTO cases (
        participant_id, programme_stream, case_number, status,
        assigned_worker_id, supervisor_id, opening_date, review_due_date, created_by
      ) VALUES (
        '${participant.id}', 'child_father_absence', 'CASE-HRE-2026-9001', 'Active support',
        '${caseworker.id}', '${supervisor.id}', '2026-01-10', '2026-09-25', '${caseworker.id}'
      ) RETURNING *;
    `);
    const activeCase = (caseRes.rows || caseRes)[0];

    assert(participant && activeCase, 'Seeded test participant and active case.');

    // 3. Test: Create Task with a Due Date in the Past (Prompt Test Requirement)
    console.log('\n-> Testing FR-049 & FR-050: Past Due Task Creation and Worklist Detection...');
    const pastDueDate = '2026-09-20'; // Local test context is Sept 23, 2026

    const pastDueTask = await taskService.createTaskOrAppointment({
      user: caseworker,
      data: {
        recordType: 'task',
        title: 'Child Safeguarding Check-in Visit',
        description: 'Conduct urgent in-person check-in on Farai Mutasa following absence assessment',
        caseId: activeCase.id,
        participantId: participant.id,
        assignedToUserId: caseworker.id,
        dueDate: pastDueDate,
        priority: 'high',
        status: 'pending',
        isAlert: true,
        sourceModule: 'case_plan',
      },
      deviceSessionId: 'sess-step10-cw1',
    });

    assert(pastDueTask.id && pastDueTask.due_date, 'Created task with due date in the past (2026-09-20).');

    // 4. Test: Personal Worklist for Assigned Worker (FR-050)
    console.log('\n-> Testing FR-050: Personal Worklist Categorization...');
    const cwWorklist = await taskService.getPersonalWorklist({
      user: caseworker,
      asOfDate: '2026-09-23',
    });

    assert(cwWorklist.overdue.length >= 1, `Task surfaces correctly under OVERDUE on assigned worker's worklist (found: ${cwWorklist.overdue.length}).`);
    assert(cwWorklist.overdue[0].id === pastDueTask.id, 'Overdue item matches created past-due task ID.');
    assert(cwWorklist.summary.totalOverdue >= 1, `Summary reflects totalOverdue >= 1 (${cwWorklist.summary.totalOverdue}).`);
    assert(cwWorklist.alerts.some(a => a.id === pastDueTask.id), 'Task with is_alert=true surfaces in personal worklist alerts collection.');

    // 5. Test: Supervisor Team Worklist (FR-051)
    console.log('\n-> Testing FR-051: Supervisor Team Worklist & Workload Exceptions...');
    const supWorklist = await taskService.getSupervisorTeamWorklist({
      supervisorUser: supervisor,
      asOfDate: '2026-09-23',
      overdueExceptionThreshold: 3,
    });

    assert(supWorklist.teamMembers.length >= 2, `Supervisor sees all team members (${supWorklist.teamMembers.length} members).`);
    const cw1InTeam = supWorklist.teamMembers.find(m => m.worker.id === caseworker.id);
    assert(cw1InTeam && cw1InTeam.worklist.overdue.length >= 1, 'Past-due task surfaces on supervisor team worklist for the supervisee.');

    // Add 2 more overdue tasks to caseworker to trigger workload exception (threshold = 3)
    await taskService.createTaskOrAppointment({
      user: caseworker,
      data: {
        recordType: 'task',
        title: 'School Attendance Records Collection',
        caseId: activeCase.id,
        assignedToUserId: caseworker.id,
        dueDate: '2026-09-15',
        priority: 'medium',
      },
    });

    await taskService.createTaskOrAppointment({
      user: caseworker,
      data: {
        recordType: 'task',
        title: 'Maternal Support Plan Review',
        caseId: activeCase.id,
        assignedToUserId: caseworker.id,
        dueDate: '2026-09-18',
        priority: 'high',
      },
    });

    const supWorklistAfter3 = await taskService.getSupervisorTeamWorklist({
      supervisorUser: supervisor,
      asOfDate: '2026-09-23',
      overdueExceptionThreshold: 3,
    });

    assert(supWorklistAfter3.workloadExceptions.length >= 1, `Workload exception triggered when caseworker overdue items >= 3 (found: ${supWorklistAfter3.workloadExceptions.length}).`);
    assert(supWorklistAfter3.workloadExceptions[0].workerId === caseworker.id, 'Workload exception accurately identifies the overloaded caseworker.');

    // 6. Test: Sanitized Reminder Notification Previews (FR-052 - Prompt Requirement)
    console.log('\n-> Testing FR-052: Reminder Preview Safeguarding Data Minimization...');
    const reminderRes = await db.query(`
      SELECT * FROM task_reminders WHERE task_id = '${pastDueTask.id}';
    `);
    const reminders = reminderRes.rows || reminderRes;

    assert(reminders.length >= 2, `Configured reminders generated (in_app and sms) for task.`);

    for (const rem of reminders) {
      const preview = rem.sanitized_preview_text;
      console.log(`    [Channel: ${rem.channel}] Preview: "${preview}"`);

      // MUST NOT contain sensitive details: participant names, sensitive allegations, case numbers
      const leaksChildName = preview.toLowerCase().includes('farai') || preview.toLowerCase().includes('mutasa');
      const leaksCaseNumber = preview.includes('CASE-HRE-2026-9001');
      const leaksSafeguarding = preview.toLowerCase().includes('safeguarding') || preview.toLowerCase().includes('abuse') || preview.toLowerCase().includes('absence');

      assert(!leaksChildName, `Reminder preview does NOT leak child/participant name ("${preview}").`);
      assert(!leaksCaseNumber, `Reminder preview does NOT leak case number.`);
      assert(!leaksSafeguarding, `Reminder preview does NOT leak safeguarding/allegation details.`);
      assert(preview.includes('due') || preview.includes('scheduled') || preview.includes('FI-CMIS'), `Reminder preview contains appropriate generic operational reminder text.`);
    }

    // 7. Test: Missed Appointment & Rescheduling Flow (FR-053)
    console.log('\n-> Testing FR-053: Missed Appointment, Cancellation Reason & Rescheduling...');
    const appt = await taskService.createTaskOrAppointment({
      user: caseworker,
      data: {
        recordType: 'appointment',
        title: 'Home Caregiver Engagement Session',
        caseId: activeCase.id,
        participantId: participant.id,
        assignedToUserId: caseworker.id,
        dueDate: '2026-09-22',
        dueTime: '10:00:00',
        appointmentLocation: 'Stand 448, Highfield, Harare',
        priority: 'high',
      },
    });

    const rescheduled = await taskService.rescheduleMissedAppointment({
      user: caseworker,
      appointmentId: appt.id,
      cancellationReason: 'Caregiver called to report temporary illness; requested follow-up next week',
      newDate: '2026-09-29',
      newTime: '14:00:00',
      deviceSessionId: 'sess-step10-cw1',
    });

    assert(rescheduled.originalAppointment.status === 'rescheduled', 'Original appointment status updated to "rescheduled".');
    assert(rescheduled.newAppointment.id !== appt.id, 'New appointment created with separate unique ID.');
    assert(rescheduled.newAppointment.due_date.toISOString ? rescheduled.newAppointment.due_date.toISOString().includes('2026-09-29') : String(rescheduled.newAppointment.due_date).includes('2026-09-29'), 'New appointment scheduled for requested new date (2026-09-29).');

    const reschedHistory = await db.query(`
      SELECT * FROM appointment_reschedules WHERE original_appointment_id = '${appt.id}';
    `);
    const historyRows = reschedHistory.rows || reschedHistory;
    assert(historyRows.length === 1, 'Reschedule history record preserved in appointment_reschedules.');
    assert(historyRows[0].cancellation_reason.includes('illness'), 'Cancellation/reschedule reason accurately recorded in history.');

    // 8. Test: Integration of Step 7 Overdue Case Plans into Worklist
    console.log('\n-> Testing Integration with Step 7 Overdue Case Plans View...');
    // Seed an assessment and an overdue case plan
    const assessRes = await db.query(`
      INSERT INTO case_assessments (
        case_id, template_id, calculated_risk_level, calculated_risk_score,
        final_risk_level, assessor_id, created_by
      ) VALUES (
        '${activeCase.id}', 'a1111111-1111-1111-1111-111111111111', 'medium', 45,
        'medium', '${caseworker.id}', '${caseworker.id}'
      )
      RETURNING *;
    `);
    const assessment = (assessRes.rows || assessRes)[0];

    await db.query(`
      INSERT INTO case_plans (
        case_id, assessment_id, version_number, is_latest, plan_status, formulation_date,
        target_review_date, review_status, responsible_worker_id, supervisor_id, created_by
      ) VALUES (
        '${activeCase.id}', '${assessment.id}', 1, true, 'active', '2026-06-01',
        '2026-09-10', 'pending', '${caseworker.id}', '${supervisor.id}', '${caseworker.id}'
      );
    `);

    const refreshedWorklist = await taskService.getPersonalWorklist({
      user: caseworker,
      asOfDate: '2026-09-23',
    });

    assert(refreshedWorklist.upcomingReviews.overdueCasePlans.length >= 1, `Step 7 overdue case plans wired into personal worklist (${refreshedWorklist.upcomingReviews.overdueCasePlans.length} overdue plan found).`);

    // 9. Test: Integration of Step 9 Referral Follow-ups into Worklist
    console.log('\n-> Testing Integration with Step 9 Referral Follow-ups...');
    // Seed consent and referral with past follow up date
    const consentRes = await db.query(`
      INSERT INTO consent_records (
        participant_id, consent_category, consent_type, consent_status,
        grant_date, expiry_date, method, scope, created_by
      ) VALUES (
        '${participant.id}', 'caregiver_consent', 'referral_service_coordination', 'active',
        CURRENT_DATE, CURRENT_DATE + 365, 'written_signature', 'full_support', '${caseworker.id}'
      ) RETURNING *;
    `);
    const consent = (consentRes.rows || consentRes)[0];

    const refPartnerRes = await db.query(`SELECT id FROM referral_partners LIMIT 1;`);
    const partnerId = (refPartnerRes.rows || refPartnerRes)[0].id;

    await db.query(`
      INSERT INTO referrals (
        referral_number, case_id, participant_id, partner_id, consent_record_id,
        reason, service_requested, status, responsible_worker_id, follow_up_date, created_by
      ) VALUES (
        'REF-HRE-2026-9001', '${activeCase.id}', '${participant.id}', '${partnerId}', '${consent.id}',
        'Trauma triage support', 'Psychological assessment', 'sent', '${caseworker.id}', '2026-09-21', '${caseworker.id}'
      );
    `);

    const refreshedWorklistWithRef = await taskService.getPersonalWorklist({
      user: caseworker,
      asOfDate: '2026-09-23',
    });

    assert(refreshedWorklistWithRef.referralFollowUps.length >= 1, `Step 9 referral follow-ups wired into personal worklist (${refreshedWorklistWithRef.referralFollowUps.length} follow-up found).`);

    // 10. Audit Logging
    console.log('\n-> Testing Audit Logging...');
    const auditRes = await db.query(`
      SELECT action_type, entity_type FROM audit_events
      WHERE action_type IN ('TASK_CREATED', 'APPOINTMENT_CREATED', 'APPOINTMENT_RESCHEDULED');
    `);
    const auditEvents = auditRes.rows || auditRes;
    assert(auditEvents.some(e => e.action_type === 'TASK_CREATED'), 'TASK_CREATED logged in audit_events.');
    assert(auditEvents.some(e => e.action_type === 'APPOINTMENT_RESCHEDULED'), 'APPOINTMENT_RESCHEDULED logged in audit_events.');

  } catch (err) {
    console.error('Test execution error:', err);
    failed++;
  } finally {
    await db.close();
  }

  console.log(`\n========================================`);
  console.log(`Step 10 Test Results: ${passed} passed, ${failed} failed`);
  console.log(`========================================\n`);

  if (failed > 0) {
    process.exit(1);
  }
}

runStep10Tests();
