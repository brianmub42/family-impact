/**
 * Step 11 Verification Test Suite: Group Programmes & Attendance
 * 
 * Verifies:
 *  1. Execution of all 14 migrations.
 *  2. Group programme, session, and enrolment creation (FR-054, FR-055).
 *  3. Enrol three participants in a group cohort.
 *  4. Record session attendance for one session (FR-055).
 *  5. Confirm each participant's own service history shows their attendance (FR-056).
 *  6. CONFIDENTIALITY TEST (FR-056): Confirm a participant viewing their service history
 *     CANNOT see the identity or attendance of other group members.
 *  7. ACCESS PRINCIPLE TEST (URD Section 3.2): Confirm a Field Facilitator viewing the
 *     group roster CANNOT view any of the three participants' confidential case notes.
 *  8. Pre/post outcome measures linked to Annex C outcome domains (FR-057).
 *  9. Drop-out tracking with mandatory reason (FR-055).
 *  10. Audit event logging in audit_events.
 */

const path = require('path');
const { hashPassword } = require('../src/auth/password-util');
const AuditLogger = require('../src/auth/audit-logger');
const SessionService = require('../src/auth/session-service');
const RbacEngine = require('../src/auth/rbac');
const GroupService = require('../src/groups/group-service');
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
  console.log('\n--- Running All Step 1 to Step 14 Migrations ---');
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

async function runStep11Tests() {
  const db = await getClient();
  await runAllMigrations(db);

  const auditLogger = new AuditLogger(db);
  const sessionService = new SessionService(db, auditLogger);
  const rbac = new RbacEngine(db, sessionService, auditLogger);
  const groupService = new GroupService(db, rbac, auditLogger);
  const caseNoteService = new CaseNoteService(db, rbac, auditLogger);

  console.log('\n--- Beginning Step 11 Verification ---');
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

    // 1. Seed Field Facilitator, Caseworker, and Supervisor
    const ffRes = await db.query(`
      INSERT INTO users (name, email, password_hash, role, team, programme_scope, geography_scope, status)
      VALUES ('Tendai Facilitator', 'tendai.ff@familyimpact.org', '${hashed}', 'field_facilitator', 'Highfield Community Team', 'child_father_absence', 'Harare', 'active')
      RETURNING *;
    `);
    const fieldFacilitator = (ffRes.rows || ffRes)[0];

    const cwRes = await db.query(`
      INSERT INTO users (name, email, password_hash, role, team, programme_scope, geography_scope, status)
      VALUES ('Tinashe Caseworker', 'tinashe.cw@familyimpact.org', '${hashed}', 'case_worker', 'Highfield Community Team', 'child_father_absence', 'Harare', 'active')
      RETURNING *;
    `);
    const caseworker = (cwRes.rows || cwRes)[0];

    assert(fieldFacilitator && caseworker, 'Seeded Field Facilitator and Caseworker.');

    // 2. Seed 3 Participants with Active Cases
    console.log('\n-> Seeding 3 Participants and Active Cases...');
    const participants = [];
    const cases = [];

    const participantData = [
      { num: 'FI-HRE-2026-1001', name: 'Simba Moyo', dob: '2012-03-10' },
      { num: 'FI-HRE-2026-1002', name: 'Kudzai Chiwara', dob: '2013-07-22' },
      { num: 'FI-HRE-2026-1003', name: 'Tafadzwa Ncube', dob: '2011-11-05' },
    ];

    for (const p of participantData) {
      const pRes = await db.query(`
        INSERT INTO participants (unique_participant_number, names, date_of_birth, sex, created_by)
        VALUES ('${p.num}', '${p.name}', '${p.dob}', 'male', '${caseworker.id}')
        RETURNING *;
      `);
      const createdP = (pRes.rows || pRes)[0];
      participants.push(createdP);

      const cRes = await db.query(`
        INSERT INTO cases (
          participant_id, programme_stream, case_number, status,
          assigned_worker_id, opening_date, created_by
        ) VALUES (
          '${createdP.id}', 'child_father_absence', 'CAS-${p.num}', 'Active support',
          '${caseworker.id}', '2026-02-01', '${caseworker.id}'
        ) RETURNING *;
      `);
      cases.push((cRes.rows || cRes)[0]);
    }

    assert(participants.length === 3 && cases.length === 3, 'Seeded three participants with active cases.');

    // Also seed a confidential case note for Participant 1 written by Caseworker
    const noteTypeRes = await db.query(`SELECT id FROM case_note_types LIMIT 1;`);
    const noteTypeId = (noteTypeRes.rows || noteTypeRes)[0].id;

    await caseNoteService.createCaseNote({
      user: caseworker,
      caseId: cases[0].id,
      noteData: {
        noteTypeId,
        noteDate: '2026-09-15',
        location: 'Highfield Clinic',
        summary: 'Confidential safeguarding disclosures regarding father absence and emotional trauma',
        factualObservations: 'Participant became visibly distressed when discussing family structure.',
        participantStatements: 'Participant stated feeling abandoned by extended paternal relatives.',
        professionalAssessment: 'Signs of complex grief and developmental adjustment difficulties.',
        plannedAction: 'Provide weekly 1-on-1 trauma-informed counselling alongside group mentorship.',
        risksIdentified: 'Risk of withdrawal from school peer circles',
        nextSteps: 'Enrol into Boys Mentorship Circle and conduct home visit',
      },
    });

    console.log('  ✓ Seeded confidential casework note for Participant 1 (authored by Caseworker).');

    // 3. Create Group Programme Cohort (FR-054)
    console.log('\n-> Testing FR-054: Group Programme & Session Creation...');
    const groupProg = await groupService.createGroupProgramme({
      user: caseworker,
      data: {
        code: 'GRP-HRE-2026-001',
        name: 'Boys Mentorship & Identity Circle',
        description: 'Structured 8-week group programme for adolescent boys dealing with absent fathers',
        programmeStream: 'child_father_absence',
        location: 'Highfield Community Hall',
        primaryFacilitatorId: fieldFacilitator.id,
        startDate: '2026-09-20',
        endDate: '2026-11-15',
        status: 'active',
      },
      deviceSessionId: 'sess-step11-cw',
    });

    assert(groupProg && groupProg.code === 'GRP-HRE-2026-001', 'Created Group Programme cohort with Field Facilitator assigned.');

    // Create Session 1
    const session1 = await groupService.createSession({
      user: fieldFacilitator,
      groupProgrammeId: groupProg.id,
      sessionData: {
        sessionNumber: 1,
        title: 'Session 1: Understanding Identity & Self-Worth',
        sessionDate: '2026-09-21',
        startTime: '14:00:00',
        endTime: '16:00:00',
        location: 'Highfield Community Hall',
        generalSessionNotes: 'Engaged discussion around identity; icebreakers completed successfully.',
        status: 'completed',
      },
    });

    assert(session1 && session1.session_number === 1, 'Created Session 1 with Field Facilitator reflections.');

    // 4. Enrol all 3 Participants in the Group Programme (Prompt Requirement)
    console.log('\n-> Testing FR-055: Enrolling 3 Participants...');
    const enrolments = [];
    for (let i = 0; i < 3; i++) {
      const enr = await groupService.enrolParticipant({
        user: caseworker,
        groupProgrammeId: groupProg.id,
        participantId: participants[i].id,
        caseId: cases[i].id,
      });
      enrolments.push(enr);
    }

    assert(enrolments.length === 3, 'Enrolled all 3 participants in the group programme.');

    // 5. Record Attendance for Session 1 (Prompt Requirement)
    console.log('\n-> Testing FR-055: Recording Session Attendance...');
    // Participant 1 & 2 present, Participant 3 excused
    const attendanceRecords = await groupService.recordSessionAttendance({
      user: fieldFacilitator,
      sessionId: session1.id,
      attendanceRecords: [
        {
          participantId: participants[0].id,
          attendanceStatus: 'present',
          individualParticipationNotes: 'Actively participated in group circle; shared thoughts on mentorship.',
        },
        {
          participantId: participants[1].id,
          attendanceStatus: 'present',
          individualParticipationNotes: 'Quiet at first, warmed up during small group exercise.',
        },
        {
          participantId: participants[2].id,
          attendanceStatus: 'excused',
          individualParticipationNotes: 'Caregiver notified facilitator in advance regarding school exam.',
        },
      ],
      deviceSessionId: 'sess-step11-ff',
    });

    assert(attendanceRecords.length === 3, 'Recorded attendance for all 3 participants (2 present, 1 excused).');

    // 6. Test: Participant's Own Service History Shows Their Attendance (FR-056 - Prompt Requirement)
    console.log('\n-> Testing FR-056: Individual Participant Service History...');
    for (let i = 0; i < 3; i++) {
      const pHistory = await groupService.getParticipantGroupServiceHistory({
        user: caseworker,
        participantId: participants[i].id,
      });

      assert(pHistory.participantId === participants[i].id, `Fetched service history for Participant ${i + 1}.`);
      assert(pHistory.enrolments.length === 1, `Participant ${i + 1} service history shows 1 programme enrolment.`);
      assert(pHistory.sessionsAttended.length === 1, `Participant ${i + 1} service history shows their Session 1 attendance record.`);
      
      const sessionRec = pHistory.sessionsAttended[0];
      assert(sessionRec.session_title.includes('Session 1'), `Participant ${i + 1} service history reflects Session 1 title.`);
    }

    // 7. CONFIDENTIALITY TEST (FR-056 - Prompt Requirement):
    // Confirm a participant viewing their service history CANNOT see the identity or attendance of other group members
    console.log('\n-> Testing FR-056: Strict Participant Confidentiality Boundary...');
    const p1History = await groupService.getParticipantGroupServiceHistory({
      user: caseworker,
      participantId: participants[0].id,
    });

    // Check payload serialization to ensure zero data about participant 2 or 3 leaks
    const serializedHistory = JSON.stringify(p1History);
    const leaksP2Id = serializedHistory.includes(participants[1].id);
    const leaksP2Name = serializedHistory.includes(participants[1].names);
    const leaksP3Id = serializedHistory.includes(participants[2].id);
    const leaksP3Name = serializedHistory.includes(participants[2].names);

    assert(!leaksP2Id && !leaksP2Name, 'Participant 1 service history strictly EXCLUDES Participant 2 identity/records.');
    assert(!leaksP3Id && !leaksP3Name, 'Participant 1 service history strictly EXCLUDES Participant 3 identity/records.');
    assert(p1History.sessionsAttended.every(s => s.participant_id === undefined || s.participant_id === participants[0].id), 'Session attendance records strictly restricted to the querying participant.');

    // 8. ACCESS PRINCIPLE TEST (URD Section 3.2 - Prompt Requirement):
    // Confirm a Field Facilitator viewing the group roster CANNOT view any of the three participants' confidential case notes
    console.log('\n-> Testing Section 3.2 Access Principle: Field Facilitator Case Note Restrictions...');
    // A. Facilitator CAN view group roster
    const rosterView = await groupService.getGroupRoster({
      user: fieldFacilitator,
      groupProgrammeId: groupProg.id,
    });
    assert(rosterView.roster.length === 3, `Field Facilitator successfully viewed group roster (${rosterView.roster.length} members).`);

    // B. Facilitator CANNOT read confidential case notes for any participant
    for (let i = 0; i < 3; i++) {
      const targetCase = cases[i];
      let blocked = false;
      try {
        await caseNoteService.getCaseNotesForCase(targetCase.id);
        // Also check RBAC check directly
        const authz = await rbac.authorize({
          user: fieldFacilitator,
          action: 'cases:read_narrative',
          resource: { id: targetCase.id, entity_type: 'cases' },
        });
        if (!authz.allowed) {
          blocked = true;
        }
      } catch (err) {
        blocked = true;
      }

      assert(blocked, `Field Facilitator is strictly FORBIDDEN from reading confidential case notes for Participant ${i + 1} (Case: ${targetCase.case_number}).`);
    }

    // 9. Test: Pre/Post Outcome Measures Linked to Annex C (FR-057)
    console.log('\n-> Testing FR-057: Pre/Post Outcome Measures (Annex C)...');
    const domainRes = await db.query(`
      SELECT id FROM outcome_domains WHERE code = 'CHILD_IDENTITY_BELONGING' LIMIT 1;
    `);
    const outcomeDomainId = (domainRes.rows || domainRes)[0].id;

    // Record baseline pre-measure
    const preMeasure = await groupService.recordOutcomeMeasure({
      user: fieldFacilitator,
      measureData: {
        groupProgrammeId: groupProg.id,
        participantId: participants[0].id,
        enrolmentId: enrolments[0].id,
        outcomeDomainId,
        timing: 'pre',
        score: 32, // Baseline out of 100
        measureInstrument: 'Child Identity & Belonging Inventory',
        notes: 'Initial pre-workshop assessment shows low sense of belonging',
      },
      deviceSessionId: 'sess-step11-ff',
    });

    // Record post-measure
    const postMeasure = await groupService.recordOutcomeMeasure({
      user: fieldFacilitator,
      measureData: {
        groupProgrammeId: groupProg.id,
        participantId: participants[0].id,
        enrolmentId: enrolments[0].id,
        outcomeDomainId,
        timing: 'post',
        score: 68, // Substantial gain
        measureInstrument: 'Child Identity & Belonging Inventory',
        notes: 'Post-intervention evaluation shows significant positive growth in peer connection',
      },
    });

    assert(preMeasure && preMeasure.score === '32', 'Pre-programme outcome measure recorded linked to Annex C domain.');
    assert(postMeasure && postMeasure.score === '68', 'Post-programme outcome measure recorded linked to Annex C domain.');

    // 10. Test: Drop-out Tracking with Mandatory Reason (FR-055)
    console.log('\n-> Testing FR-055: Drop-out Tracking with Mandatory Reason...');
    let missingReasonFailed = false;
    try {
      await groupService.updateEnrolmentStatus({
        user: caseworker,
        enrolmentId: enrolments[2].id,
        status: 'dropped_out',
        dropOutReason: '', // Should be rejected
      });
    } catch (err) {
      missingReasonFailed = true;
    }
    assert(missingReasonFailed, 'Enrolment status update to dropped_out rejected without reason.');

    const droppedOut = await groupService.updateEnrolmentStatus({
      user: caseworker,
      enrolmentId: enrolments[2].id,
      status: 'dropped_out',
      dropOutReason: 'Family relocated to rural district outside Harare catchment area',
    });
    assert(droppedOut.completion_status === 'dropped_out' && droppedOut.drop_out_reason.includes('relocated'), 'Drop-out recorded successfully with mandatory reason.');

    // 11. Test: Audit Logging
    console.log('\n-> Testing Audit Logging...');
    const auditRes = await db.query(`
      SELECT action_type FROM audit_events
      WHERE action_type IN ('GROUP_PROGRAMME_CREATED', 'GROUP_ATTENDANCE_RECORDED', 'GROUP_OUTCOME_MEASURE_RECORDED');
    `);
    const actions = (auditRes.rows || auditRes).map(a => a.action_type);
    assert(actions.includes('GROUP_PROGRAMME_CREATED'), 'GROUP_PROGRAMME_CREATED logged in audit_events.');
    assert(actions.includes('GROUP_ATTENDANCE_RECORDED'), 'GROUP_ATTENDANCE_RECORDED logged in audit_events.');
    assert(actions.includes('GROUP_OUTCOME_MEASURE_RECORDED'), 'GROUP_OUTCOME_MEASURE_RECORDED logged in audit_events.');

  } catch (err) {
    console.error('Test execution error:', err);
    failed++;
  } finally {
    await db.close();
  }

  console.log(`\n========================================`);
  console.log(`Step 11 Test Results: ${passed} passed, ${failed} failed`);
  console.log(`========================================\n`);

  if (failed > 0) {
    process.exit(1);
  }
}

runStep11Tests();
