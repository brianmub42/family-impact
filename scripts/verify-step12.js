/**
 * Step 12 Verification Test Suite: Safeguarding & Incident Management
 * 
 * Verifies:
 *  1. Execution of all 15 migrations.
 *  2. Trigger a Critical-level alert (FR-058, FR-059).
 *  3. Confirm it routes to the correct focal person and requires acknowledgement (FR-059).
 *  4. Business Rule BR-06: Confirm the creating user cannot close the alert themselves (dual-signoff).
 *  5. Enhanced Confidentiality (FR-061): Confirm a Case Supervisor without safeguarding-focal-person
 *     role CANNOT view a PSEAH-flagged record.
 *  6. Confirm an authorized Safeguarding Focal Person CAN view the PSEAH-flagged record.
 *  7. Read-Access Audit Trail: Confirm EVERY view of the record by an authorized user is logged in audit_events.
 *  8. Business Rule BR-05: Confirm a safeguarding record cannot be created without responsible person,
 *     supervisor/focal person, and next action date.
 *  9. Response recording (FR-060): Record immediate safety actions, notifications, and closure approval.
 *  10. Static emergency guidance & contact procedures (FR-062).
 */

const path = require('path');
const { hashPassword } = require('../src/auth/password-util');
const AuditLogger = require('../src/auth/audit-logger');
const SessionService = require('../src/auth/session-service');
const RbacEngine = require('../src/auth/rbac');
const SafeguardingService = require('../src/safeguarding/safeguarding-service');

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
  console.log('\n--- Running All Step 1 to Step 15 Migrations ---');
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

async function runStep12Tests() {
  const db = await getClient();
  await runAllMigrations(db);

  const auditLogger = new AuditLogger(db);
  const sessionService = new SessionService(db, auditLogger);
  const rbac = new RbacEngine(db, sessionService, auditLogger);
  const safeguardingService = new SafeguardingService(db, rbac, auditLogger);

  console.log('\n--- Beginning Step 12 Verification ---');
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

    // 1. Seed Roles: Caseworker, Case Supervisor, Safeguarding Focal Person
    const cwRes = await db.query(`
      INSERT INTO users (name, email, password_hash, role, team, programme_scope, geography_scope, status)
      VALUES ('Tinashe Caseworker', 'tinashe.cw@familyimpact.org', '${hashed}', 'case_worker', 'Harare Safeguarding Team', 'child_father_absence', 'Harare', 'active')
      RETURNING *;
    `);
    const caseworker = (cwRes.rows || cwRes)[0];

    const supRes = await db.query(`
      INSERT INTO users (name, email, password_hash, role, team, programme_scope, geography_scope, status)
      VALUES ('Grace Supervisor', 'grace.sup@familyimpact.org', '${hashed}', 'case_supervisor', 'Harare Safeguarding Team', 'child_father_absence', 'Harare', 'active')
      RETURNING *;
    `);
    const supervisor = (supRes.rows || supRes)[0];

    const focalRes = await db.query(`
      INSERT INTO users (name, email, password_hash, role, team, programme_scope, geography_scope, status, mfa_enabled)
      VALUES ('Dr. Ruth FocalPerson', 'ruth.focal@familyimpact.org', '${hashed}', 'safeguarding_focal_person', 'National Safeguarding Unit', 'all', 'National', 'active', true)
      RETURNING *;
    `);
    const focalPerson = (focalRes.rows || focalRes)[0];

    assert(caseworker && supervisor && focalPerson, 'Seeded Caseworker, Case Supervisor, and Safeguarding Focal Person.');

    // 2. Seed Participant and Active Case
    const partRes = await db.query(`
      INSERT INTO participants (unique_participant_number, names, date_of_birth, sex, created_by)
      VALUES ('FI-HRE-2026-7001', 'Anesu Mavhunga', '2015-08-14', 'female', '${caseworker.id}')
      RETURNING *;
    `);
    const participant = (partRes.rows || partRes)[0];

    const caseRes = await db.query(`
      INSERT INTO cases (
        participant_id, programme_stream, case_number, status,
        assigned_worker_id, supervisor_id, opening_date, created_by
      ) VALUES (
        '${participant.id}', 'child_father_absence', 'CAS-HRE-2026-7001', 'Active support',
        '${caseworker.id}', '${supervisor.id}', '2026-03-01', '${caseworker.id}'
      ) RETURNING *;
    `);
    const activeCase = (caseRes.rows || caseRes)[0];

    assert(participant && activeCase, 'Seeded participant and active case.');

    // 3. Test BR-05 Enforcement: Mandatory Triplet
    console.log('\n-> Testing BR-05: Mandatory Responsible Person, Supervisor/Focal Person, and Next Action Date...');
    let br05Rejected = false;
    try {
      await safeguardingService.reportIncident({
        user: caseworker,
        data: {
          participantId: participant.id,
          caseId: activeCase.id,
          incidentType: 'physical_abuse',
          severityLevel: 'critical',
          incidentSummary: 'Severe physical abuse',
          incidentDetails: 'Visible contusions observed during home visit',
          // Missing assignedResponsiblePersonId, supervisorOrFocalPersonId, nextActionDate
        },
      });
    } catch (err) {
      if (err.message.includes('BR-05')) {
        br05Rejected = true;
      }
    }
    assert(br05Rejected, 'BR-05 Enforced: Incident creation blocked when mandatory triplet is incomplete.');

    // 4. Test: Trigger a Critical-level Alert (Prompt Requirement)
    console.log('\n-> Testing FR-058 & FR-059: Trigger Critical-level Alert and Routing...');
    const criticalAlert = await safeguardingService.reportIncident({
      user: caseworker,
      data: {
        participantId: participant.id,
        caseId: activeCase.id,
        incidentType: 'physical_abuse',
        severityLevel: 'critical',
        incidentDate: '2026-09-23',
        incidentSummary: 'Severe physical assault disclosure by relative',
        incidentDetails: 'Child arrived with traumatic bruising; disclosure made of escalating physical violence.',
        assignedResponsiblePersonId: caseworker.id,
        supervisorOrFocalPersonId: focalPerson.id, // Routes to Focal Person
        nextActionDate: '2026-09-24', // Tomorrow
        immediateSafetyAction: 'Child placed in temporary protective care with maternal aunt; clinic triage initiated.',
        statutoryAgencyNotified: 'ZRP Victim Friendly Unit & Department of Social Development',
      },
      deviceSessionId: 'sess-step12-cw',
    });

    assert(criticalAlert.id && criticalAlert.incident_number, `Created Critical alert with incident number: ${criticalAlert.incident_number}.`);
    assert(criticalAlert.severity_level === 'critical', 'Alert severity recorded as "critical".');
    assert(criticalAlert.supervisor_or_focal_person_id === focalPerson.id, 'Alert routed to Safeguarding Focal Person per Section 8.1 matrix.');
    assert(criticalAlert.status === 'open' || criticalAlert.status === 'action_taken', 'Incident initialized and safety action registered.');

    // Acknowledge alert by focal person
    const ack = await safeguardingService.acknowledgeAlert({
      user: focalPerson,
      recordId: criticalAlert.id,
      deviceSessionId: 'sess-step12-focal',
    });
    assert(ack.status === 'acknowledged' && ack.acknowledged_by === focalPerson.id, 'Alert formally acknowledged by Safeguarding Focal Person.');

    // 5. Test BR-06: Confirm the creating user cannot close it themselves (Prompt Requirement)
    console.log('\n-> Testing BR-06: Dual-Signoff Rule (Creating user cannot close incident)...');
    let selfCloseRejected = false;
    try {
      await safeguardingService.closeSafeguardingRecord({
        user: caseworker, // Caseworker created the record!
        recordId: criticalAlert.id,
        closureData: {
          closureReason: 'I verified the situation is stabilized.',
        },
        deviceSessionId: 'sess-step12-cw',
      });
    } catch (err) {
      if (err.message.includes('BR-06')) {
        selfCloseRejected = true;
      }
    }
    assert(selfCloseRejected, 'BR-06 Enforced: Creating caseworker CANNOT close the safeguarding alert themselves.');

    // Confirm that the independent focal person CAN approve closure
    const closedAlert = await safeguardingService.closeSafeguardingRecord({
      user: focalPerson,
      recordId: criticalAlert.id,
      closureData: {
        closureReason: 'Child safety secured with court protection order, police docket opened, and ongoing counselling arranged.',
      },
      deviceSessionId: 'sess-step12-focal',
    });
    assert(closedAlert.status === 'closed' && closedAlert.closure_approved_by === focalPerson.id, 'Independent Safeguarding Focal Person successfully approved incident closure.');

    // 6. Test Enhanced Confidentiality (FR-061 - Prompt Requirement):
    // Case Supervisor CANNOT view a PSEAH-flagged record; Focal Person CAN view
    console.log('\n-> Testing FR-061: Enhanced Confidentiality for PSEAH Incident...');
    const pseahIncident = await safeguardingService.reportIncident({
      user: caseworker,
      data: {
        participantId: participant.id,
        caseId: activeCase.id,
        incidentType: 'pseah', // Automatically sets is_enhanced_confidentiality = true
        severityLevel: 'critical',
        incidentDate: '2026-09-23',
        incidentSummary: 'PSEAH disclosure involving external volunteer',
        incidentDetails: 'Highly sensitive disclosure of sexual misconduct; strict confidentiality protocols activated.',
        assignedResponsiblePersonId: caseworker.id,
        supervisorOrFocalPersonId: focalPerson.id,
        nextActionDate: '2026-09-24',
      },
      deviceSessionId: 'sess-step12-cw',
    });

    assert(pseahIncident.is_enhanced_confidentiality === true, 'PSEAH incident automatically classified under Enhanced Confidentiality (is_enhanced_confidentiality=true).');

    // Case Supervisor attempts to view the PSEAH record -> MUST BE BLOCKED
    let supAccessBlocked = false;
    try {
      await safeguardingService.getSafeguardingRecord({
        user: supervisor, // Case Supervisor role
        recordId: pseahIncident.id,
        deviceSessionId: 'sess-step12-sup',
      });
    } catch (err) {
      if (err.message.includes('Enhanced Safeguarding Confidentiality')) {
        supAccessBlocked = true;
      }
    }
    assert(supAccessBlocked, 'CONFIDENTIALITY ENFORCED: Case Supervisor without safeguarding focal role CANNOT view PSEAH record (FR-061).');

    // Safeguarding Focal Person views the PSEAH record -> MUST SUCCEED
    const focalView = await safeguardingService.getSafeguardingRecord({
      user: focalPerson, // Safeguarding Focal Person role
      recordId: pseahIncident.id,
      deviceSessionId: 'sess-step12-focal',
    });
    assert(focalView && focalView.id === pseahIncident.id, 'Safeguarding Focal Person successfully viewed PSEAH record.');

    // 7. Test Read-Access Audit Trail (Prompt Requirement)
    console.log('\n-> Testing Mandatory Read-Access Audit Logging...');
    const auditRes = await db.query(`
      SELECT action_type, entity_id, user_id, details
      FROM audit_events
      WHERE action_type = 'SAFEGUARDING_RECORD_VIEWED'
        AND entity_id = '${pseahIncident.id}';
    `);
    const viewAudits = auditRes.rows || auditRes;

    assert(viewAudits.length >= 1, `SAFEGUARDING_RECORD_VIEWED logged in audit_events for record access (count: ${viewAudits.length}).`);
    assert(viewAudits[0].user_id === focalPerson.id, 'Audit log accurately attributes the read event to the focal person.');

    // Also check denial was logged
    const denialAuditRes = await db.query(`
      SELECT action_type, user_id
      FROM audit_events
      WHERE action_type = 'SAFEGUARDING_ACCESS_DENIED_ENHANCED';
    `);
    const denialAudits = denialAuditRes.rows || denialAuditRes;
    assert(denialAudits.length >= 1 && denialAudits[0].user_id === supervisor.id, 'Unauthorized read attempt by Case Supervisor logged as security denial in audit_events.');

    // 8. Test: Static Emergency Guidance Screen (FR-062)
    console.log('\n-> Testing FR-062: Static Emergency Guidance & Contacts...');
    const emergencyGuidance = safeguardingService.getEmergencyProcedures();
    assert(emergencyGuidance.nationalEmergencyHotlines.length >= 3, 'National emergency hotlines available in guidance.');
    assert(emergencyGuidance.fatherReunificationConstraintNotice.includes('BR-04'), 'Guidance explicitly displays BR-04 constraint regarding non-mandatory father contact.');

  } catch (err) {
    console.error('Test execution error:', err);
    failed++;
  } finally {
    await db.close();
  }

  console.log(`\n========================================`);
  console.log(`Step 12 Test Results: ${passed} passed, ${failed} failed`);
  console.log(`========================================\n`);

  if (failed > 0) {
    process.exit(1);
  }
}

runStep12Tests();
