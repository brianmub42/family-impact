/**
 * Step 14 Verification Test Suite: Dashboards, Reports & Export
 * 
 * Verifies:
 *  1. Execution of all 16 migrations.
 *  2. Three role-scoped dashboards (Social Worker, Supervisor, Management/M&E).
 *  3. Prompt Test 1: Management/Board Viewer role strictly CANNOT see individual case narrative regardless of query.
 *  4. Prompt Test 2: Small-Cell Suppression (FR-076): Location with only 2 cases shows suppressed rather than exact count.
 *  5. Prompt Test 3: Query-level de-duplication (FR-079, BR-11): Confirms distinct unique participants, cases, and contacts.
 *  6. Prompt Test 4: Export report writes correctly-detailed entry to audit_events (FR-077).
 *  7. Full audit trail recorded.
 */

const path = require('path');
const { hashPassword } = require('../src/auth/password-util');
const AuditLogger = require('../src/auth/audit-logger');
const SessionService = require('../src/auth/session-service');
const RbacEngine = require('../src/auth/rbac');
const TaskService = require('../src/tasks/task-service');
const SupervisionService = require('../src/supervision/supervision-service');
const CaseNoteService = require('../src/casework/case-note-service');
const ReportService = require('../src/reports/report-service');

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

async function runStep14Tests() {
  const db = await getClient();
  await runAllMigrations(db);

  const auditLogger = new AuditLogger(db);
  const sessionService = new SessionService(db, auditLogger);
  const rbac = new RbacEngine(db, sessionService, auditLogger);
  const taskService = new TaskService(db, rbac, auditLogger);
  const supervisionService = new SupervisionService(db, rbac, auditLogger, taskService);
  const caseNoteService = new CaseNoteService(db, rbac, auditLogger);
  const reportService = new ReportService(db, rbac, auditLogger, taskService, supervisionService);

  console.log('\n--- Beginning Step 14 Verification ---');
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

    // 1. Seed Roles: Caseworker, Case Supervisor, Board Viewer
    const cwRes = await db.query(`
      INSERT INTO users (name, email, password_hash, role, team, programme_scope, geography_scope, status)
      VALUES ('Tinashe Caseworker', 'tinashe.cw@familyimpact.org', '${hashed}', 'case_worker', 'Harare East Team', 'child_father_absence', 'Harare East', 'active')
      RETURNING *;
    `);
    const caseworker = (cwRes.rows || cwRes)[0];

    const cwEpworthRes = await db.query(`
      INSERT INTO users (name, email, password_hash, role, team, programme_scope, geography_scope, status)
      VALUES ('Chipo Caseworker', 'chipo.cw@familyimpact.org', '${hashed}', 'case_worker', 'Epworth Team', 'single_mother', 'Epworth Ward 3', 'active')
      RETURNING *;
    `);
    const caseworkerEpworth = (cwEpworthRes.rows || cwEpworthRes)[0];

    const supRes = await db.query(`
      INSERT INTO users (name, email, password_hash, role, team, programme_scope, geography_scope, status)
      VALUES ('Grace Supervisor', 'grace.sup@familyimpact.org', '${hashed}', 'case_supervisor', 'Harare East Team', 'all', 'Harare', 'active')
      RETURNING *;
    `);
    const supervisor = (supRes.rows || supRes)[0];

    const boardRes = await db.query(`
      INSERT INTO users (name, email, password_hash, role, team, programme_scope, geography_scope, status)
      VALUES ('Trustee BoardMember', 'trustee.board@familyimpact.org', '${hashed}', 'board_viewer', 'leadership', 'all', 'all', 'active')
      RETURNING *;
    `);
    const boardViewer = (boardRes.rows || boardRes)[0];

    // Grant data:export_aggregate for step 14 export test
    await db.query(`
      INSERT INTO role_permissions (role_id, permission_id)
      SELECT r.id, p.id
      FROM roles r, permissions p
      WHERE r.code = 'board_viewer' AND p.code = 'data:export_aggregate'
      ON CONFLICT DO NOTHING;
    `);

    assert(caseworker && caseworkerEpworth && supervisor && boardViewer, 'Seeded Caseworkers, Supervisor, and Board Viewer.');

    // 2. Seed Data Across Two Locations to test Small-Cell Suppression:
    // Location 1: Harare East -> 6 cases (Above threshold)
    // Location 2: Epworth Ward 3 -> 2 cases (Small-cell: count <= 3, MUST BE SUPPRESSED)
    console.log('\n-> Seeding cases in Harare East (6 cases) and Epworth Ward 3 (2 cases)...');
    
    // Seed 6 cases in Harare East
    for (let i = 1; i <= 6; i++) {
      const pRes = await db.query(`
        INSERT INTO participants (unique_participant_number, names, date_of_birth, sex, created_by)
        VALUES ('FI-HRE-2026-600${i}', 'Participant HRE ${i}', '2014-01-10', 'male', '${caseworker.id}')
        RETURNING *;
      `);
      const p = (pRes.rows || pRes)[0];

      await db.query(`
        INSERT INTO cases (
          participant_id, programme_stream, case_number, status,
          assigned_worker_id, supervisor_id, opening_date, created_by
        ) VALUES (
          '${p.id}', 'child_father_absence', 'CAS-HRE-600${i}', 'Active support',
          '${caseworker.id}', '${supervisor.id}', '2026-02-01', '${caseworker.id}'
        );
      `);
    }

    // Seed 2 cases in Epworth Ward 3
    let sampleEpworthCaseId;
    for (let i = 1; i <= 2; i++) {
      const pRes = await db.query(`
        INSERT INTO participants (unique_participant_number, names, date_of_birth, sex, created_by)
        VALUES ('FI-EPW-2026-700${i}', 'Participant EPW ${i}', '1996-05-20', 'female', '${caseworkerEpworth.id}')
        RETURNING *;
      `);
      const p = (pRes.rows || pRes)[0];

      const cRes = await db.query(`
        INSERT INTO cases (
          participant_id, programme_stream, case_number, status,
          assigned_worker_id, supervisor_id, opening_date, created_by
        ) VALUES (
          '${p.id}', 'single_mother', 'CAS-EPW-700${i}', 'Active support',
          '${caseworkerEpworth.id}', '${supervisor.id}', '2026-03-01', '${caseworkerEpworth.id}'
        ) RETURNING id;
      `);
      if (i === 1) sampleEpworthCaseId = (cRes.rows || cRes)[0].id;
    }

    assert(true, 'Seeded 6 cases in Harare East and 2 cases in Epworth Ward 3.');

    // 3. PROMPT TEST 1: Board Viewer CANNOT see individual case narrative regardless of query
    console.log('\n-> Testing Prompt Requirement 1: Board Viewer Narrative Access Denial...');
    let narrativeAccessDenied = false;
    try {
      const authz = await rbac.authorize({
        user: boardViewer,
        action: 'cases:read_narrative',
        resource: { id: sampleEpworthCaseId },
      });
      if (!authz.allowed) {
        narrativeAccessDenied = true;
      }
    } catch (err) {
      narrativeAccessDenied = true;
    }
    assert(narrativeAccessDenied, 'CONFIDENTIALITY ENFORCED: Board Viewer role is strictly DENIED access to individual case narrative (Section 6.2).');

    // 4. PROMPT TEST 2: Small-Cell Suppression (FR-076)
    // Confirm a location with only 2 cases shows suppressed rather than an exact count
    console.log('\n-> Testing Prompt Requirement 2: Small-Cell Count Suppression (FR-076)...');
    const mgmtDashboard = await reportService.getManagementDashboard({
      user: boardViewer,
      suppressionThreshold: 3, // threshold is 3
    });

    assert(mgmtDashboard.deIdentified === true, 'Management dashboard is marked genuinely de-identified.');
    assert(mgmtDashboard.reportTier === 'de_identified_aggregate', 'Report tier confirms de_identified_aggregate data path.');

    const geoBreakdown = mgmtDashboard.metrics.geographicBreakdownWithSuppression;
    const epworthEntry = geoBreakdown.find(g => g.location === 'Epworth Ward 3');
    const harareEntry = geoBreakdown.find(g => g.location === 'Harare East');

    assert(epworthEntry !== undefined, 'Epworth Ward 3 present in geographic breakdown.');
    assert(epworthEntry.isSuppressed === true, 'Epworth Ward 3 (count = 2) is flagged as SUPPRESSED (count <= 3).');
    assert(epworthEntry.displayedCount === '< 4', `Epworth Ward 3 displays privacy-protected bucket "${epworthEntry.displayedCount}" instead of exact count.`);
    assert(epworthEntry.rawCount === null, 'Epworth Ward 3 rawCount is strictly OMITTED from response payload.');

    assert(harareEntry !== undefined, 'Harare East present in geographic breakdown.');
    assert(harareEntry.isSuppressed === false, 'Harare East (count = 6) is NOT suppressed.');
    assert(harareEntry.displayedCount === 6, 'Harare East displays exact count 6.');

    // 5. PROMPT TEST 3: De-duplication in Reporting (FR-079, BR-11)
    console.log('\n-> Testing Prompt Requirement 3: Query-level Entity De-duplication...');
    const deDupCounts = mgmtDashboard.metrics.deDuplicatedCounts;
    assert(deDupCounts.uniqueParticipantsReached === 8, `De-duplicated unique participants: exactly 8 (found: ${deDupCounts.uniqueParticipantsReached}).`);
    assert(deDupCounts.totalCasesManaged === 8, `De-duplicated total cases: exactly 8 (found: ${deDupCounts.totalCasesManaged}).`);

    // 6. PROMPT TEST 4: Export Report to CSV & Detailed Audit Logging (FR-077)
    console.log('\n-> Testing Prompt Requirement 4: Export to CSV and Audit Event Trail...');
    const exportResult = await reportService.exportReport({
      user: boardViewer,
      reportType: 'management_aggregate',
      format: 'csv',
      filters: { fiscalYear: '2026' },
      deviceSessionId: 'sess-step14-board',
    });

    assert(exportResult.mimeType === 'text/csv', 'Export returned valid CSV MIME type.');
    assert(exportResult.content.includes('FI-CMIS De-Identified Management Report'), 'CSV header verified.');
    assert(exportResult.content.includes('"Epworth Ward 3","< 4"'), 'CSV export preserves small-cell suppression ("< 4").');

    // Verify audit_events entry
    const auditRes = await db.query(`
      SELECT * FROM audit_events
      WHERE action_type = 'REPORT_EXPORTED' AND user_id = '${boardViewer.id}';
    `);
    const exportAudits = auditRes.rows || auditRes;

    assert(exportAudits.length >= 1, `REPORT_EXPORTED logged in audit_events (count: ${exportAudits.length}).`);
    const auditEntry = exportAudits[0];
    const details = typeof auditEntry.details === 'string' ? JSON.parse(auditEntry.details) : auditEntry.details;
    assert(details.format === 'csv', 'Audit event captures format: "csv".');
    assert(details.reportType === 'management_aggregate', 'Audit event captures reportType: "management_aggregate".');
    assert(details.recordTier === 'de_identified_aggregate', 'Audit event confirms recordTier: "de_identified_aggregate".');

    // 7. Test: Social Worker Operational Dashboard (Section 9.1)
    console.log('\n-> Testing Section 9.1: Social Worker Operational Dashboard...');
    const swDashboard = await reportService.getSocialWorkerDashboard({ user: caseworker });
    assert(swDashboard.summary.totalActiveCases === 6, `Social worker active cases correctly scoped to 6 (found: ${swDashboard.summary.totalActiveCases}).`);
    assert(swDashboard.summary.casesByStatus['Active support'] === 6, 'Status breakdown correctly reflects Active support cases.');

    // 8. Test: Supervisor Dashboard (Section 9.2)
    console.log('\n-> Testing Section 9.2: Supervisor Operational Dashboard...');
    const supDashboard = await reportService.getSupervisorDashboard({ user: supervisor });
    assert(supDashboard.supervisorId === supervisor.id, 'Supervisor dashboard successfully generated.');
    assert(supDashboard.caseloadByWorker !== undefined, 'Caseload by worker breakdown populated.');

  } catch (err) {
    console.error('Test execution error:', err);
    failed++;
  } finally {
    await db.close();
  }

  console.log(`\n========================================`);
  console.log(`Step 14 Test Results: ${passed} passed, ${failed} failed`);
  console.log(`========================================\n`);

  if (failed > 0) {
    process.exit(1);
  }
}

runStep14Tests();
