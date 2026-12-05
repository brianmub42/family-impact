/**
 * Step 15 Verification Test Suite: Mobile Offline App & Sync Engine
 * 
 * Verifies:
 *  1. Execution of all 17 migrations (including migration 17).
 *  2. Local encrypted storage (FR-081): AES-256-GCM encryption-at-rest.
 *  3. Prompt Test 1: Full offline participant registration (airplane mode), outbox queuing, reconnect and sync to server (FR-080).
 *  4. Sync status visibility (FR-082): Unsynced records count, outbox items, last sync time.
 *  5. Prompt Test 2: Deliberate conflict handling (FR-083): Concurrent offline & server edits detected against baseServerUpdatedAt,
 *     conflict surfaced in sync_conflicts without silent overwrite, and resolved explicitly.
 *  6. Prompt Test 3: Remote device revocation & wipe (FR-084): Admin revokes device, next sync triggers local wipe.
 *  7. Prompt Test 4: Selective caseload download (FR-085, NFR-010): Caseworker only pulls authorized assigned cases.
 *  8. Note locking parity: Offline direct edit on note past 48h locking window blocked and routed to amendment flow.
 *  9. Full audit logging for device management and synchronization.
 */

const path = require('path');
const { hashPassword } = require('../src/auth/password-util');
const AuditLogger = require('../src/auth/audit-logger');
const SessionService = require('../src/auth/session-service');
const RbacEngine = require('../src/auth/rbac');
const CaseNoteService = require('../src/casework/case-note-service');
const SyncService = require('../src/sync/sync-service');
const { OfflineClient } = require('../src/mobile/offline-client');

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
  console.log('\n--- Running All Step 1 to Step 17 Migrations ---');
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
    '20260923000017_mobile_sync_and_device_management.js',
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

async function runStep15Tests() {
  const db = await getClient();
  await runAllMigrations(db);

  const auditLogger = new AuditLogger(db);
  const sessionService = new SessionService(db, auditLogger);
  const rbac = new RbacEngine(db, sessionService, auditLogger);
  const caseNoteService = new CaseNoteService(db, rbac, auditLogger);
  const syncService = new SyncService(db, rbac, auditLogger);

  console.log('\n--- Beginning Step 15 Verification ---');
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

    // 1. Seed Users: Admin, Supervisor, Caseworker 1 (Tinashe), Caseworker 2 (Rudo)
    const adminRes = await db.query(`
      INSERT INTO users (name, email, password_hash, role, team, programme_scope, geography_scope, status, mfa_enabled)
      VALUES ('System Admin', 'admin@familyimpact.org', '${hashed}', 'system_administrator', 'Operations', 'all', 'National', 'active', true)
      RETURNING *;
    `);
    const adminUser = (adminRes.rows || adminRes)[0];

    const cw1Res = await db.query(`
      INSERT INTO users (name, email, password_hash, role, team, programme_scope, geography_scope, status)
      VALUES ('Tinashe Caseworker', 'tinashe.cw@familyimpact.org', '${hashed}', 'case_worker', 'Harare Team', 'child_father_absence', 'Harare East', 'active')
      RETURNING *;
    `);
    const caseworker1 = (cw1Res.rows || cw1Res)[0];

    const cw2Res = await db.query(`
      INSERT INTO users (name, email, password_hash, role, team, programme_scope, geography_scope, status)
      VALUES ('Rudo Caseworker', 'rudo.cw@familyimpact.org', '${hashed}', 'case_worker', 'Harare Team', 'child_father_absence', 'Epworth', 'active')
      RETURNING *;
    `);
    const caseworker2 = (cw2Res.rows || cw2Res)[0];

    const supRes = await db.query(`
      INSERT INTO users (name, email, password_hash, role, team, programme_scope, geography_scope, status)
      VALUES ('Grace Supervisor', 'grace.sup@familyimpact.org', '${hashed}', 'case_supervisor', 'Harare Team', 'child_father_absence', 'Harare', 'active')
      RETURNING *;
    `);
    const supervisor = (supRes.rows || supRes)[0];

    assert(adminUser && caseworker1 && caseworker2 && supervisor, 'Seeded Admin, Supervisor, and two Caseworkers.');

    // 2. Register Mobile Device for Tinashe (FR-084)
    const deviceId = 'DEV-AND-TINASHE-001';
    const registeredDevice = await syncService.registerDevice({
      user: caseworker1,
      deviceIdentifier: deviceId,
      deviceName: "Tinashe's Samsung Galaxy A14",
      platform: 'android',
      appVersion: '1.2.0',
    });
    assert(registeredDevice && registeredDevice.device_identifier === deviceId, 'Mobile device successfully enrolled in registered_devices.');

    // Initialize Mobile Client for Tinashe
    const mobileClient = new OfflineClient({
      deviceIdentifier: deviceId,
      user: caseworker1,
    });

    // -------------------------------------------------------------------------
    // Prompt Test 1: Full Offline Registration (Airplane Mode) & Sync (FR-080, FR-081, FR-082)
    // -------------------------------------------------------------------------
    console.log('\n-> Testing Prompt Requirement 1: Offline Registration in Airplane Mode & Sync...');
    
    // Disconnect client (simulate airplane mode)
    mobileClient.setNetworkStatus(false);
    assert(mobileClient.isOnline === false, 'Mobile client entered offline / Airplane mode.');

    const offlineParticipant = mobileClient.offlineRegisterParticipant({
      names: 'Offline Registered Child Anesu',
      preferredName: 'Anesu',
      sex: 'female',
      dateOfBirth: '2016-06-15',
      contactDetails: 'Mbare Ward 4, Harare',
      safeContactRestrictions: 'Strict: biological father excluded per protection order',
    });

    assert(offlineParticipant.id, `Participant created locally with UUID: ${offlineParticipant.id}.`);
    assert(offlineParticipant._syncStatus === 'queued_in_outbox', 'Record marked queued_in_outbox.');

    // Confirm stored in local encrypted database (FR-081)
    const storedEncrypted = mobileClient.storage.tables.participants.get(offlineParticipant.id);
    assert(storedEncrypted && storedEncrypted.ciphertext && storedEncrypted.iv && storedEncrypted.authTag,
      'Participant record is encrypted-at-rest locally with AES-256-GCM (FR-081).'
    );

    // Confirm sync status visibility (FR-082)
    const offlineStatus = mobileClient.getSyncStatus();
    assert(offlineStatus.isOnline === false, 'Sync status shows app is offline.');
    assert(offlineStatus.unsyncedRecordsCount === 1, 'Sync status displays 1 unsynchronized record (FR-082).');
    assert(offlineStatus.outboxQueue[0].type === 'REGISTER_PARTICIPANT', 'Outbox queue item details visible to user.');

    // Attempting to sync while offline should fail gracefully
    let offlineSyncBlocked = false;
    try {
      await mobileClient.sync(syncService);
    } catch (err) {
      if (err.message.includes('offline') || err.message.includes('Airplane mode')) {
        offlineSyncBlocked = true;
      }
    }
    assert(offlineSyncBlocked, 'Synchronization blocked while in offline / Airplane mode.');

    // Reconnect and perform sync
    mobileClient.setNetworkStatus(true);
    assert(mobileClient.isOnline === true, 'Network connectivity restored.');

    const syncOutcome = await mobileClient.sync(syncService);
    assert(syncOutcome.success === true && syncOutcome.pushedCount === 1, 'Synchronization succeeded and pushed 1 outbox mutation.');

    const postSyncStatus = mobileClient.getSyncStatus();
    assert(postSyncStatus.unsyncedRecordsCount === 0, 'Outbox cleared after successful sync (0 pending).');
    assert(postSyncStatus.lastSyncAt !== null, `Last successful sync time recorded: ${postSyncStatus.lastSyncAt}.`);

    // Verify record exists in server-side PostgreSQL
    const serverPartRes = await db.query(`
      SELECT * FROM participants WHERE id = '${offlineParticipant.id}';
    `);
    const serverParticipant = (serverPartRes.rows || serverPartRes)[0];
    assert(serverParticipant && serverParticipant.names === 'Offline Registered Child Anesu',
      'Participant record successfully landed in PostgreSQL database via sync engine.'
    );
    assert(JSON.stringify(serverParticipant.safe_contact_restrictions).includes('Strict: biological father excluded'),
      'Safeguarding safe_contact_restrictions preserved accurately through sync.'
    );

    // -------------------------------------------------------------------------
    // Prompt Test 2: Deliberate Conflict Handling (FR-083) - Zero Silent Overwrites
    // -------------------------------------------------------------------------
    console.log('\n-> Testing Prompt Requirement 2: Deliberate Conflict Handling & Resolution...');

    // Seed active case for Tinashe and a note type
    const caseRes = await db.query(`
      INSERT INTO cases (
        participant_id, programme_stream, case_number, status,
        assigned_worker_id, supervisor_id, opening_date, created_by
      ) VALUES (
        '${serverParticipant.id}', 'child_father_absence', 'CAS-HRE-2026-9001', 'Active support',
        '${caseworker1.id}', '${supervisor.id}', '2026-09-20', '${caseworker1.id}'
      ) RETURNING *;
    `);
    const activeCase = (caseRes.rows || caseRes)[0];

    const noteTypeRes = await db.query(`SELECT id FROM case_note_types LIMIT 1;`);
    const noteTypeId = (noteTypeRes.rows || noteTypeRes)[0].id;

    // Create an initial case note directly on the server
    const serverNote = await caseNoteService.createCaseNote({
      user: caseworker1,
      caseId: activeCase.id,
      noteData: {
        noteTypeId,
        noteDate: '2026-09-23',
        location: 'Mbare Community Centre',
        participantsPresent: ['Anesu', 'Caregiver'],
        summary: 'Baseline initial session note',
        factualObservations: 'Child engaged well with activities.',
        participantStatements: 'Child expressed happiness in group.',
        professionalAssessment: 'Stable adjustment.',
        plannedAction: 'Continue fortnightly sessions.',
      },
    });
    assert(serverNote.id, 'Initial case note created on server.');

    // 1. Mobile client performs sync to download initial caseload
    await mobileClient.sync(syncService);
    const cachedNote = mobileClient.storage.get('caseNotes', serverNote.id);
    assert(cachedNote && cachedNote.summary === 'Baseline initial session note', 'Mobile client downloaded case note into local encrypted storage.');

    // 2. Mobile client goes offline and edits note
    mobileClient.setNetworkStatus(false);
    mobileClient.offlineEditCaseNote(serverNote.id, {
      summary: 'Offline Client Update: Child reported minor anxiety regarding school resumption',
      factualObservations: 'Child fidgety during discussion.',
      plannedAction: 'Arrange tutor referral.',
    });
    assert(mobileClient.getSyncStatus().unsyncedRecordsCount === 1, 'Client queued offline note update in outbox.');

    // 3. Concurrently, Supervisor edits the same note directly on server (e.g. via Web portal)
    await db.query(`
      UPDATE case_notes
      SET summary = 'Concurrent Server Update: Supervisor updated notes following telephone review',
          planned_action = 'Follow up with clinic directly',
          updated_at = NOW() + INTERVAL '1 second'
      WHERE id = '${serverNote.id}';
    `);
    console.log('  ✓ Concurrently edited note on server to simulate collision.');

    // 4. Mobile client reconnects and triggers sync
    mobileClient.setNetworkStatus(true);
    await mobileClient.sync(syncService);

    // 5. Verify Conflict was detected and surfaced (FR-083)
    const clientStatusWithConflict = mobileClient.getSyncStatus();
    assert(clientStatusWithConflict.activeConflictsCount === 1, 'Conflict successfully detected and surfaced to client (activeConflictsCount = 1).');

    // Confirm conflict logged in sync_conflicts table
    const confDbRes = await db.query(`
      SELECT * FROM sync_conflicts WHERE entity_id = '${serverNote.id}';
    `);
    const recordedConflict = (confDbRes.rows || confDbRes)[0];
    assert(recordedConflict && recordedConflict.status === 'pending_resolution', 'Conflict record stored in sync_conflicts with status pending_resolution.');
    assert(recordedConflict.client_version.summary.includes('Offline Client Update'), 'Client version preserved in conflict record.');
    assert(recordedConflict.server_version.summary.includes('Concurrent Server Update'), 'Server version preserved in conflict record.');

    // CRITICAL REQUIREMENT: Confirm system did NOT silently overwrite server note!
    const noteAfterSyncRes = await db.query(`SELECT summary FROM case_notes WHERE id = '${serverNote.id}';`);
    const noteAfterSync = (noteAfterSyncRes.rows || noteAfterSyncRes)[0];
    assert(
      noteAfterSync.summary.includes('Concurrent Server Update'),
      'ZERO SILENT OVERWRITES (FR-083): Server note was NOT overwritten by client outbox.'
    );

    // 6. Explicit Conflict Resolution Flow (FR-083)
    console.log('\n-> Testing Explicit Conflict Resolution Flow...');
    const resolvedConflict = await syncService.resolveSyncConflict({
      user: caseworker1,
      conflictId: recordedConflict.id,
      resolutionChoice: 'manual_merge',
      mergedData: {
        summary: 'Merged Note: Integrated child school anxiety and supervisor phone review',
        planned_action: 'Arrange tutor referral and clinic follow-up',
      },
    });
    assert(resolvedConflict.status === 'resolved', 'Conflict record transitioned to status resolved.');
    assert(resolvedConflict.resolution_choice === 'manual_merge', 'Resolution choice recorded as manual_merge.');

    const finalNoteRes = await db.query(`SELECT summary, planned_action FROM case_notes WHERE id = '${serverNote.id}';`);
    const finalNote = (finalNoteRes.rows || finalNoteRes)[0];
    assert(finalNote.summary.includes('Merged Note'), 'Target case note updated with resolved merged data.');

    // -------------------------------------------------------------------------
    // Prompt Test 3: Device Revocation & Remote Wipe (FR-084)
    // -------------------------------------------------------------------------
    console.log('\n-> Testing Prompt Requirement 3: Administrative Device Revocation & Remote Wipe...');

    // Enroll a second device for field caseworker
    const stolenDeviceId = 'DEV-AND-STOLEN-002';
    await syncService.registerDevice({
      user: caseworker1,
      deviceIdentifier: stolenDeviceId,
      deviceName: 'Caseworker Field Tablet',
      platform: 'android',
    });

    const fieldClient = new OfflineClient({
      deviceIdentifier: stolenDeviceId,
      user: caseworker1,
    });
    // Initial sync to populate local cache
    await fieldClient.sync(syncService);
    assert(fieldClient.storage.tables.cases.size > 0, 'Field client has locally cached case data.');

    // Administrator revokes the lost/stolen device
    const revokedRecord = await syncService.revokeDevice({
      adminUser,
      deviceIdentifier: stolenDeviceId,
      reason: 'Device reported lost during field visit in Epworth',
    });
    assert(revokedRecord.is_revoked === true, 'Device administratively marked is_revoked = true in registered_devices.');

    // Field client attempts next connection / sync
    let wipeTriggered = false;
    try {
      await fieldClient.sync(syncService);
    } catch (err) {
      if (err.message.includes('REMOTE WIPE TRIGGERED')) {
        wipeTriggered = true;
      }
    }
    assert(wipeTriggered, 'REMOTE WIPE TRIGGERED on next connection attempt (FR-084).');
    assert(fieldClient.isWiped === true, 'Mobile client marked isWiped = true.');
    assert(fieldClient.storage.tables.cases.size === 0, 'Local encrypted cases table completely cleared.');
    assert(fieldClient.storage.tables.participants.size === 0, 'Local encrypted participants table completely cleared.');
    assert(fieldClient.storage.tables.caseNotes.size === 0, 'Local encrypted case notes table completely cleared.');

    // Confirm wipe was acknowledged on server
    const devStatusAfterWipe = await syncService.checkDeviceStatus({ deviceIdentifier: stolenDeviceId });
    assert(devStatusAfterWipe.wipeRequired === false, 'Wipe instruction acknowledged by device and cleared on server.');

    // -------------------------------------------------------------------------
    // Prompt Test 4: Selective Caseload Download (FR-085, NFR-010)
    // -------------------------------------------------------------------------
    console.log('\n-> Testing Prompt Requirement 4: Selective Caseload Scoping (FR-085)...');

    // Create a separate participant and case assigned to Caseworker 2 (Rudo)
    const part2Res = await db.query(`
      INSERT INTO participants (unique_participant_number, names, sex, date_of_birth, created_by)
      VALUES ('FI-EPW-2026-0002', 'Rudo Participant', 'male', '2015-05-20', '${caseworker2.id}')
      RETURNING *;
    `);
    const part2 = (part2Res.rows || part2Res)[0];

    const case2Res = await db.query(`
      INSERT INTO cases (
        participant_id, programme_stream, case_number, status,
        assigned_worker_id, supervisor_id, opening_date, created_by
      ) VALUES (
        '${part2.id}', 'child_father_absence', 'CAS-EPW-2026-0002', 'Active support',
        '${caseworker2.id}', '${supervisor.id}', '2026-09-21', '${caseworker2.id}'
      ) RETURNING *;
    `);
    const case2 = (case2Res.rows || case2Res)[0];

    // Tinashe syncs incremental caseload
    const tinashePull = await syncService.pullIncrementalSync({
      user: caseworker1,
      deviceIdentifier: deviceId,
    });

    const pulledCaseIds = tinashePull.caseload.cases.map(c => c.id);
    assert(pulledCaseIds.includes(activeCase.id), "Tinashe's sync download contains their assigned case (CAS-HRE-2026-9001).");
    assert(!pulledCaseIds.includes(case2.id), "Tinashe's sync download strictly EXCLUDES Rudo's case (CAS-EPW-2026-0002) (FR-085).");

    // -------------------------------------------------------------------------
    // Prompt Test 5: Offline Note Locking Window Parity (Step 8 parity)
    // -------------------------------------------------------------------------
    console.log('\n-> Testing Offline Note Locking Window (48h) Parity...');

    // Seed a locked note in local client (simulating a note created 50 hours ago)
    const oldNoteId = 'b1111111-1111-1111-1111-111111111111';
    const fiftyHoursAgo = new Date(Date.now() - 50 * 60 * 60 * 1000).toISOString();
    mobileClient.storage.set('caseNotes', oldNoteId, {
      id: oldNoteId,
      summary: 'Past session note from last week',
      created_at: fiftyHoursAgo,
      updated_at: fiftyHoursAgo,
      is_locked: false,
    });

    let editLockedBlocked = false;
    try {
      mobileClient.offlineEditCaseNote(oldNoteId, {
        summary: 'Direct edit attempted on locked note',
      });
    } catch (err) {
      if (err.message.includes('locked')) {
        editLockedBlocked = true;
      }
    }
    assert(editLockedBlocked, 'Direct offline edit on note past 48h locking window is strictly blocked.');

    // Confirm submitting via amendment flow works offline
    const amendmentMutation = mobileClient.offlineAmendCaseNote(oldNoteId, {
      amendmentText: 'Corrigendum: Clarifying attendee list from previous visit',
      reasonForAmendment: 'Omission noted upon case file review',
    });
    assert(amendmentMutation.type === 'CREATE_NOTE_AMENDMENT', 'Offline amendment mutation queued successfully in outbox.');

    // -------------------------------------------------------------------------
    // Audit Logging Verification
    // -------------------------------------------------------------------------
    console.log('\n-> Testing Step 15 Audit Logging...');
    const auditRes = await db.query(`
      SELECT action_type FROM audit_events
      WHERE action_type IN (
        'DEVICE_REGISTERED', 'DEVICE_REVOKED', 'MOBILE_SYNC_COMPLETED',
        'SYNC_CONFLICT_DETECTED', 'SYNC_CONFLICT_RESOLVED'
      );
    `);
    const actionTypes = (auditRes.rows || auditRes).map(r => r.action_type);

    assert(actionTypes.includes('DEVICE_REGISTERED'), 'DEVICE_REGISTERED logged in audit_events.');
    assert(actionTypes.includes('DEVICE_REVOKED'), 'DEVICE_REVOKED logged in audit_events.');
    assert(actionTypes.includes('MOBILE_SYNC_COMPLETED'), 'MOBILE_SYNC_COMPLETED logged in audit_events.');
    assert(actionTypes.includes('SYNC_CONFLICT_DETECTED'), 'SYNC_CONFLICT_DETECTED logged in audit_events.');
    assert(actionTypes.includes('SYNC_CONFLICT_RESOLVED'), 'SYNC_CONFLICT_RESOLVED logged in audit_events.');

  } catch (err) {
    console.error('Test execution error:', err);
    failed++;
  } finally {
    await db.close();
  }

  console.log(`\n========================================`);
  console.log(`Step 15 Test Results: ${passed} passed, ${failed} failed`);
  console.log(`========================================\n`);

  if (failed > 0) {
    process.exit(1);
  }
}

runStep15Tests();
