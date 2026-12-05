/**
 * Step 8 Verification Test Suite: Case Notes, Visits & Interventions
 * 
 * Verifies:
 *  1. Execution of all 11 migrations.
 *  2. Configurable case note / intervention types catalog (FR-038).
 *  3. Mandatory structured 4-section documentation enforcement (FR-039, FR-040).
 *  4. BR-08 Separation of Duties: Supervisor is strictly blocked from editing worker's note body.
 *  5. Supervisor review comment channel functional without modifying note text (BR-08).
 *  6. Note locking (FR-041) and enforcement that locked notes cannot have original text edited.
 *  7. Appended amendments with recorded justification on locked notes (FR-041).
 *  8. File attachments with size and MIME type safeguarding validation (FR-042).
 *  9. Structural deletion prohibition for non-admin roles.
 *  10. Full audit trail in audit_events table.
 */

const path = require('path');
const { hashPassword } = require('../src/auth/password-util');
const AuditLogger = require('../src/auth/audit-logger');
const SessionService = require('../src/auth/session-service');
const RbacEngine = require('../src/auth/rbac');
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
  console.log('\n--- Running All Step 1 to Step 11 Migrations ---');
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

async function runStep8Tests() {
  const db = await getClient();
  await runAllMigrations(db);

  const auditLogger = new AuditLogger(db);
  const sessionService = new SessionService(db, auditLogger);
  const rbac = new RbacEngine(db, sessionService, auditLogger);
  const caseNoteService = new CaseNoteService(db, rbac, auditLogger);

  console.log('\n--- Beginning Step 8 Verification ---');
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

  // 1. Seed Users (Caseworker & Supervisor), Participant, and Case
  console.log('\n-> 1. Seeding caseworker, supervisor, participant, and case...');
  const pwHash = await hashPassword('Password#2026!Secure');

  const cwRes = await db.query(`
    INSERT INTO users (name, email, role, team, programme_scope, geography_scope, status, password_hash)
    VALUES ('Chipo Caseworker', 'chipo8@familyimpact.org', 'case_worker', 'Harare East', 'all', 'Harare', 'active', '${pwHash}')
    RETURNING *;
  `);
  const caseworker = (cwRes.rows || cwRes)[0];

  const supRes = await db.query(`
    INSERT INTO users (name, email, role, team, programme_scope, geography_scope, status, password_hash)
    VALUES ('Simba Supervisor', 'simba8@familyimpact.org', 'case_supervisor', 'Harare East', 'all', 'Harare', 'active', '${pwHash}')
    RETURNING *;
  `);
  const supervisor = (supRes.rows || supRes)[0];

  const partRes = await db.query(`
    INSERT INTO participants (unique_participant_number, names, sex, date_of_birth, dob_certainty, created_by)
    VALUES ('FI-HRE-2026-8001', 'Tafadzwa Minor', 'Male', '2012-05-18', 'known', '${caseworker.id}')
    RETURNING *;
  `);
  const participant = (partRes.rows || partRes)[0];

  const caseRes = await db.query(`
    INSERT INTO cases (
      case_number, participant_id, status, risk_level, programme_stream,
      assigned_worker_id, supervisor_id, opening_date, review_due_date, created_by
    ) VALUES (
      'CAS-HRE-2026-8001', '${participant.id}', 'Active support', 'medium', 'child_father_absence',
      '${caseworker.id}', '${supervisor.id}', CURRENT_DATE - 5, CURRENT_DATE + 25, '${caseworker.id}'
    )
    RETURNING *;
  `);
  const caseRecord = (caseRes.rows || caseRes)[0];

  // 2. Configurable Case Note Types (FR-038)
  console.log('\n-> 2. Verifying configurable case note types catalog (FR-038)...');
  const noteTypes = await caseNoteService.listNoteTypes();
  assert(noteTypes.length >= 8, `Configured ${noteTypes.length} case note types (expected >= 8).`);
  const homeVisitType = noteTypes.find(t => t.code === 'home_visit');
  assert(homeVisitType !== undefined, 'Found canonical type: "Home Visit".');
  const mentoringType = noteTypes.find(t => t.code === 'mentoring');
  assert(mentoringType !== undefined, 'Found canonical type: "Mentoring Session".');

  // 3. Structured Note Section Enforcement (FR-040)
  console.log('\n-> 3. Testing structured 4-section documentation enforcement (FR-040)...');
  let missingSectionCaught = false;
  try {
    await caseNoteService.createCaseNote({
      user: caseworker,
      caseId: caseRecord.id,
      noteData: {
        noteTypeId: homeVisitType.id,
        location: 'Highfield, Harare',
        summary: 'Home visit conducted.',
        factualObservations: 'Child was present with maternal grandmother. Home was clean and secure.',
        // participantStatements omitted!
        professionalAssessment: 'Grandmother is supportive but under financial strain.',
        plannedAction: 'Link to school fee assistance fund.',
      },
    });
  } catch (err) {
    missingSectionCaught = true;
    assert(err.message.includes('participant statements'), 'Rejected note missing participant statements section.');
  }
  assert(missingSectionCaught, 'FR-040 enforced: structured sections must not be blended or omitted.');

  // 4. Successful Authoring of Structured Note (FR-039, FR-040)
  console.log('\n-> 4. Authoring complete structured case note...');
  const note = await caseNoteService.createCaseNote({
    user: caseworker,
    caseId: caseRecord.id,
    noteData: {
      noteTypeId: homeVisitType.id,
      noteDate: '2026-09-23',
      location: 'Section 4, Highfield, Harare',
      participantsPresent: [
        { participantId: participant.id, name: 'Tafadzwa Minor', role: 'child' },
        { name: 'Mbuya Agnes', role: 'maternal_grandmother' },
      ],
      summary: 'Home visit to assess living conditions, school attendance, and emotional adjustment.',
      factualObservations: 'Child was dressed in clean clothes, doing homework at kitchen table. Grandmother was present and engaged. Refrigerator had basic groceries.',
      participantStatements: 'Tafadzwa stated: "I miss playing football with my uncle, and I feel lonely on weekends when other boys are with their fathers."',
      professionalAssessment: 'Child exhibits sadness related to paternal absence, but demonstrates positive school engagement. Grandmother is providing stable caregiving with strong emotional warmth.',
      plannedAction: '1. Refer child to community soccer mentorship group. 2. Follow up on fee voucher application with headmaster.',
      risksIdentified: 'Mild social isolation during weekend periods.',
      nextSteps: 'Check in with soccer mentor on October 2nd.',
    },
  });

  assert(note && note.id, 'Case note created successfully.');
  assert(note.author_id === caseworker.id, 'Author correctly recorded as caseworker.');
  assert(note.is_locked === false, 'Newly authored note is initially unlocked.');

  // 5. Pre-lock Edit by Original Author
  console.log('\n-> 5. Testing author edit before locking...');
  const editedNote = await caseNoteService.editCaseNote({
    user: caseworker,
    noteId: note.id,
    updatedData: {
      nextSteps: 'Check in with soccer mentor on October 2nd, and confirm school uniform delivery.',
    },
  });
  assert(editedNote.next_steps.includes('school uniform delivery'), 'Original author successfully edited unlocked note.');

  // 6. BR-08 / Separation of Duties: Supervisor CANNOT edit worker's note body
  console.log('\n-> 6. Testing BR-08 Separation of Duties: supervisor blocked from editing worker note...');
  let supervisorEditBlocked = false;
  try {
    await caseNoteService.editCaseNote({
      user: supervisor,
      noteId: note.id,
      updatedData: {
        professionalAssessment: 'Supervisor altering clinical opinion directly.',
      },
    });
  } catch (err) {
    supervisorEditBlocked = true;
    assert(
      err.message.includes('BR-08') || err.message.includes('Separation of duties') || err.message.includes('Forbidden'),
      'Supervisor edit of worker note body strictly blocked by RBAC under BR-08.'
    );
  }
  assert(supervisorEditBlocked, 'BR-08 enforced: Supervisor cannot edit worker note body.');

  // 7. Supervisor Review Comment Channel (BR-08)
  console.log('\n-> 7. Testing supervisor review comment channel (BR-08)...');
  const supComment = await caseNoteService.addSupervisorComment({
    user: supervisor,
    noteId: note.id,
    commentType: 'supervisory_guidance',
    commentText: 'Commendable engagement with grandmother. Please verify whether the soccer coach has completed FI child safeguarding clearance before first session.',
  });
  assert(supComment && supComment.id, 'Supervisor review comment added successfully via dedicated channel.');
  assert(supComment.supervisor_id === supervisor.id, 'Supervisor identity attached to review comment.');

  // 8. Note Locking & Rejection of Edits on Locked Notes (FR-041 - User Required Test)
  console.log('\n-> 8. Locking note and testing edit rejection on locked note (User Scenario)...');
  const lockedNote = await caseNoteService.lockCaseNote({
    user: caseworker,
    noteId: note.id,
    reason: 'Lock window elapsed (simulated 48 hours for test)',
  });
  assert(lockedNote.is_locked === true, 'Case note is now locked.');

  let lockedEditBlocked = false;
  try {
    await caseNoteService.editCaseNote({
      user: caseworker,
      noteId: note.id,
      updatedData: {
        summary: 'Attempting to overwrite text on a locked note.',
      },
    });
  } catch (err) {
    lockedEditBlocked = true;
    assert(err.message.includes('locked'), 'Rejected edit attempt on locked note (FR-041).');
  }
  assert(lockedEditBlocked, 'FR-041 enforced: locked note body is permanently immutable.');

  // 9. Appended Amendments Post-Lock (FR-041 - User Required Test)
  console.log('\n-> 9. Submitting appended amendment to locked note (User Scenario)...');
  // Attempt amendment without reason (should fail)
  let blankReasonCaught = false;
  try {
    await caseNoteService.addAmendment({
      user: caseworker,
      noteId: note.id,
      amendmentReason: '   ',
      amendmentText: 'Correcting child soccer coach contact detail.',
    });
  } catch (err) {
    blankReasonCaught = true;
    assert(err.message.includes('amendmentReason'), 'Amendment without documented reason rejected.');
  }
  assert(blankReasonCaught, 'Amendment requires documented justification reason.');

  // Successful amendment submission
  const amendment = await caseNoteService.addAmendment({
    user: caseworker,
    noteId: note.id,
    amendmentReason: 'Factual clarification following call with Headmaster regarding soccer club schedule.',
    amendmentText: 'AMENDMENT (2026-09-24): Confirmed with Coach Moyo that youth soccer practices take place Saturdays at 09:00 AM at Highfield Community Grounds. Coach has up-to-date safeguarding clearance (Vetting Ref #AGY-2026-V88).',
  });

  assert(amendment && amendment.id, 'Appended amendment created successfully.');
  assert(amendment.case_note_id === note.id, 'Amendment is linked to original case note.');
  assert(amendment.amendment_reason.includes('Factual clarification'), 'Amendment reason preserved.');

  // Confirm both versions remain viewable and traceable
  console.log('\n-> 10. Verifying full note retrieval with amendments and comments...');
  const retrievedNote = await caseNoteService.getCaseNote(note.id);
  assert(retrievedNote.id === note.id, 'Retrieved original note.');
  assert(
    retrievedNote.participant_statements.includes('feel lonely on weekends'),
    'Original note body text preserved completely intact and unmodified.'
  );
  assert(retrievedNote.amendments.length === 1, 'Appended amendment is attached to note.');
  assert(
    retrievedNote.amendments[0].amendment_text.includes('Coach Moyo'),
    'Amendment text is retrievable alongside original note.'
  );
  assert(retrievedNote.supervisor_comments.length === 1, 'Supervisor comment is attached to note.');
  assert(
    retrievedNote.supervisor_comments[0].comment_text.includes('safeguarding clearance'),
    'Supervisor comment is retrievable in review channel.'
  );

  // 11. Evidence Attachment Validation (FR-042)
  console.log('\n-> 11. Testing file evidence attachment safeguarding rules (FR-042)...');
  // Unpermitted file type
  let invalidMimeBlocked = false;
  try {
    await caseNoteService.attachEvidence({
      user: caseworker,
      noteId: note.id,
      attachmentData: {
        fileName: 'script.exe',
        fileType: 'application/x-msdownload',
        fileSizeBytes: 2048,
        fileHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        storagePath: '/secure/notes/script.exe',
      },
    });
  } catch (err) {
    invalidMimeBlocked = true;
    assert(err.message.includes('not permitted'), 'Rejected unpermitted attachment MIME type.');
  }
  assert(invalidMimeBlocked, 'Attachment type validation enforced.');

  // Valid attachment
  const attachment = await caseNoteService.attachEvidence({
    user: caseworker,
    noteId: note.id,
    attachmentData: {
      fileName: 'tafadzwa_home_visit_activity_sheet.pdf',
      fileType: 'application/pdf',
      fileSizeBytes: 1048576, // 1MB
      fileHash: '2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae',
      storagePath: '/secure/casework/2026/tafadzwa_visit_sheet.pdf',
      attachmentCategory: 'activity_sheet',
      confidentialityTier: 'confidential',
    },
  });
  assert(attachment && attachment.id, 'Valid evidence attachment added successfully.');

  // 12. Structural Deletion Prevention for Non-Admin Roles
  console.log('\n-> 12. Testing structural deletion prevention for non-admins...');
  let workerDeleteBlocked = false;
  try {
    await caseNoteService.deleteCaseNote({
      user: caseworker,
      noteId: note.id,
    });
  } catch (err) {
    workerDeleteBlocked = true;
    assert(err.message.includes('Forbidden') || err.message.includes('permanent legal safeguarding records'), 'Caseworker note deletion strictly blocked.');
  }
  assert(workerDeleteBlocked, 'Caseworker structurally unable to delete case note.');

  let supervisorDeleteBlocked = false;
  try {
    await caseNoteService.deleteCaseNote({
      user: supervisor,
      noteId: note.id,
    });
  } catch (err) {
    supervisorDeleteBlocked = true;
    assert(err.message.includes('Forbidden') || err.message.includes('permanent legal safeguarding records'), 'Supervisor note deletion strictly blocked.');
  }
  assert(supervisorDeleteBlocked, 'Supervisor structurally unable to delete case note.');

  // 13. Audit Trail Verification
  console.log('\n-> 13. Verifying immutable audit trail in audit_events...');
  const auditRes = await db.query(`
    SELECT action_type, entity_type, entity_id, details
    FROM audit_events
    WHERE action_type IN (
      'CASE_NOTE_CREATED',
      'CASE_NOTE_EDITED',
      'CASE_NOTE_LOCKED',
      'CASE_NOTE_AMENDED',
      'CASE_NOTE_SUPERVISOR_COMMENT_ADDED',
      'CASE_NOTE_ATTACHMENT_ADDED'
    )
    ORDER BY created_at ASC;
  `);
  const events = auditRes.rows || auditRes;
  assert(events.length >= 6, `Captured ${events.length} casework audit events (expected >= 6).`);

  const createdEv = events.find(e => e.action_type === 'CASE_NOTE_CREATED');
  assert(createdEv !== undefined, 'CASE_NOTE_CREATED logged.');
  const lockedEv = events.find(e => e.action_type === 'CASE_NOTE_LOCKED');
  assert(lockedEv !== undefined, 'CASE_NOTE_LOCKED logged.');
  const amendedEv = events.find(e => e.action_type === 'CASE_NOTE_AMENDED');
  assert(amendedEv !== undefined, 'CASE_NOTE_AMENDED logged.');
  const commentEv = events.find(e => e.action_type === 'CASE_NOTE_SUPERVISOR_COMMENT_ADDED');
  assert(commentEv !== undefined, 'CASE_NOTE_SUPERVISOR_COMMENT_ADDED logged.');
  const attachEv = events.find(e => e.action_type === 'CASE_NOTE_ATTACHMENT_ADDED');
  assert(attachEv !== undefined, 'CASE_NOTE_ATTACHMENT_ADDED logged.');

  console.log(`\n========================================`);
  console.log(`Step 8 Verification Complete: ${passed} passed, ${failed} failed.`);
  console.log(`========================================\n`);

  await db.close();
  if (failed > 0) {
    process.exit(1);
  }
}

runStep8Tests().catch((err) => {
  console.error('Fatal error during Step 8 verification:', err);
  process.exit(1);
});
