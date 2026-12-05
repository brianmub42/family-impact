/**
 * Step 16 Verification Test Suite: Web Portal Shell, Admin Configuration & Data Quality
 * 
 * Verifies:
 *  1. Execution of all 18 migrations.
 *  2. Prompt Test 1: As an Administrator, add a new closure reason option ('relocated_abroad')
 *     and confirm it appears and succeeds in the Step 13 closure workflow without a code redeploy (FR-086).
 *  3. Prompt Test 2: Run the data-quality report and confirm it surfaces an actionable worklist
 *     correctly flagging cases with missing mandatory fields and date inconsistencies (FR-089).
 *  4. Separation of Duties Re-verification: Confirm Administrators are strictly denied access
 *     to case narrative content (cases:read_narrative) and casework notes.
 *  5. Historical Data Import (FR-090): Import CSV with valid and invalid rows, verify validation error log,
 *     data_import_batches tracking, and audit logging.
 *  6. Web Portal Shell: Role-scoped navigation generation with Corporate Trust design tokens.
 */

const path = require('path');
const { hashPassword } = require('../src/auth/password-util');
const AuditLogger = require('../src/auth/audit-logger');
const SessionService = require('../src/auth/session-service');
const RbacEngine = require('../src/auth/rbac');
const SupervisionService = require('../src/supervision/supervision-service');
const AdminConfigService = require('../src/admin/admin-config-service');
const DataQualityService = require('../src/dataquality/data-quality-service');
const PortalShellService = require('../src/portal/portal-shell-service');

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
  console.log('\n--- Running All Step 1 to Step 18 Migrations ---');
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
    '20260923000018_admin_configuration_and_data_quality.js',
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

async function runStep16Tests() {
  const db = await getClient();
  await runAllMigrations(db);

  const auditLogger = new AuditLogger(db);
  const sessionService = new SessionService(db, auditLogger);
  const rbac = new RbacEngine(db, sessionService, auditLogger);
  const supervisionService = new SupervisionService(db, rbac, auditLogger);
  const adminConfigService = new AdminConfigService(db, rbac, auditLogger);
  const dataQualityService = new DataQualityService(db, rbac, auditLogger);
  const portalShellService = new PortalShellService(rbac);

  console.log('\n--- Beginning Step 16 Verification ---');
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

    // 1. Seed Staff Users: Administrator, Supervisor, Caseworker
    const adminRes = await db.query(`
      INSERT INTO users (name, email, password_hash, role, team, programme_scope, geography_scope, status, mfa_enabled)
      VALUES ('Tendai Administrator', 'tendai.admin@familyimpact.org', '${hashed}', 'system_administrator', 'IT & Operations', 'all', 'National', 'active', true)
      RETURNING *;
    `);
    const adminUser = (adminRes.rows || adminRes)[0];

    const supRes = await db.query(`
      INSERT INTO users (name, email, password_hash, role, team, programme_scope, geography_scope, status)
      VALUES ('Grace Supervisor', 'grace.sup@familyimpact.org', '${hashed}', 'case_supervisor', 'Harare East Team', 'child_father_absence', 'Harare East', 'active')
      RETURNING *;
    `);
    const supervisor = (supRes.rows || supRes)[0];

    const cwRes = await db.query(`
      INSERT INTO users (name, email, password_hash, role, team, programme_scope, geography_scope, status)
      VALUES ('Tinashe Caseworker', 'tinashe.cw@familyimpact.org', '${hashed}', 'case_worker', 'Harare East Team', 'child_father_absence', 'Harare East', 'active')
      RETURNING *;
    `);
    const caseworker = (cwRes.rows || cwRes)[0];

    assert(adminUser && supervisor && caseworker, 'Seeded Administrator, Supervisor, and Caseworker.');

    // -------------------------------------------------------------------------
    // Prompt Test 1: Dynamic Admin Configuration & Case Closure Without Redeploy (FR-086)
    // -------------------------------------------------------------------------
    console.log('\n-> Testing Prompt Requirement 1: Dynamic Admin Configuration without Redeploy...');

    // 1. Initial valid closure reasons from admin_lookups
    const initialReasons = await adminConfigService.getValidClosureReasons();
    assert(initialReasons.includes('goals_achieved'), 'Initial dynamic closure reasons populated.');
    assert(!initialReasons.includes('relocated_abroad'), 'New reason relocated_abroad is not yet in system.');

    // 2. Administrator adds new closure reason 'relocated_abroad' via admin API
    const newLookup = await adminConfigService.addLookup({
      adminUser,
      category: 'closure_reasons',
      code: 'relocated_abroad',
      label: 'Family permanently relocated abroad',
      description: 'Caregiver secured external employment; child migrated outside jurisdiction',
      displayOrder: 10,
    });
    assert(newLookup && newLookup.code === 'relocated_abroad', 'Administrator added new closure reason to admin_lookups.');

    // 3. Confirm newly added reason is immediately recognized
    const updatedReasons = await adminConfigService.getValidClosureReasons();
    assert(updatedReasons.includes('relocated_abroad'), 'Newly added reason immediately recognized by dynamic lookup query.');

    // 4. Test Step 13 Closure Workflow with newly configured reason
    const partRes = await db.query(`
      INSERT INTO participants (unique_participant_number, names, sex, date_of_birth, created_by)
      VALUES ('FI-HRE-2026-6001', 'Tariro Muchineripi', 'female', '2016-03-21', '${caseworker.id}')
      RETURNING *;
    `);
    const participant = (partRes.rows || partRes)[0];

    const caseRes = await db.query(`
      INSERT INTO cases (
        participant_id, programme_stream, case_number, status,
        assigned_worker_id, supervisor_id, opening_date, review_due_date, created_by
      ) VALUES (
        '${participant.id}', 'child_father_absence', 'CAS-HRE-2026-6001', 'Active support',
        '${caseworker.id}', '${supervisor.id}', '2026-01-10', '2026-06-10', '${caseworker.id}'
      ) RETURNING *;
    `);
    const testCase = (caseRes.rows || caseRes)[0];

    // Close the case using the dynamically configured closure reason 'relocated_abroad'
    const closureRecord = await supervisionService.closeCase({
      user: caseworker,
      supervisorUser: supervisor,
      caseId: testCase.id,
      closureData: {
        closureReason: 'relocated_abroad', // DYNAMIC REASON!
        caseworkSummary: 'Family finalized documentation and departed for foreign employment.',
        outcomeStatus: 'Safely transitioned with maternal aunt contact verified.',
        unresolvedNeeds: 'None identified within country.',
        aftercareReferralPlan: 'Contact shared with diaspora support network.',
      },
      deviceSessionId: 'sess-step16-closure',
    });

    assert(closureRecord.id, 'Case successfully closed using dynamically added closure reason (FR-086).');
    assert(closureRecord.closure_reason === 'relocated_abroad', 'Closure record stores the new dynamic reason accurately.');

    // -------------------------------------------------------------------------
    // Prompt Test 2: Actionable Data Quality Reporting (FR-089)
    // -------------------------------------------------------------------------
    console.log('\n-> Testing Prompt Requirement 2: Actionable Data Quality Report...');

    // Seed intentional data quality defects:
    // Defect A: Active case missing review_due_date
    const partDefectARes = await db.query(`
      INSERT INTO participants (unique_participant_number, names, sex, date_of_birth, created_by)
      VALUES ('FI-HRE-2026-6002', 'Defect Child Ruva', 'female', '2017-04-10', '${caseworker.id}')
      RETURNING *;
    `);
    const partDefectA = (partDefectARes.rows || partDefectARes)[0];

    const caseDefectARes = await db.query(`
      INSERT INTO cases (
        participant_id, programme_stream, case_number, status,
        assigned_worker_id, supervisor_id, opening_date, review_due_date, created_by
      ) VALUES (
        '${partDefectA.id}', 'child_father_absence', 'CAS-HRE-2026-6002', 'Active support',
        '${caseworker.id}', '${supervisor.id}', '2026-02-01', NULL, '${caseworker.id}'
      ) RETURNING *;
    `);
    const caseDefectA = (caseDefectARes.rows || caseDefectARes)[0];

    // Defect B: Inconsistent / overdue review date in the past (> 14 days overdue)
    const partDefectBRes = await db.query(`
      INSERT INTO participants (unique_participant_number, names, sex, date_of_birth, created_by)
      VALUES ('FI-HRE-2026-6003', 'Defect Child Farai', 'male', '2015-09-05', '${caseworker.id}')
      RETURNING *;
    `);
    const partDefectB = (partDefectBRes.rows || partDefectBRes)[0];

    await db.query(`
      INSERT INTO cases (
        participant_id, programme_stream, case_number, status,
        assigned_worker_id, supervisor_id, opening_date, review_due_date, created_by
      ) VALUES (
        '${partDefectB.id}', 'child_father_absence', 'CAS-HRE-2026-6003', 'Active support',
        '${caseworker.id}', '${supervisor.id}', '2026-01-01', '2026-01-15', '${caseworker.id}'
      );
    `);

    // Run the Data Quality Report
    const dqReport = await dataQualityService.generateDataQualityReport({ user: supervisor });

    assert(dqReport && dqReport.summary.totalIssues >= 2, `Data quality report executed (found ${dqReport.summary.totalIssues} issues).`);
    assert(dqReport.actionableWorklist.length >= 2, 'Actionable worklist generated with individual defect items (FR-089).');

    // Confirm Defect A is identified in actionable worklist
    const defectAItem = dqReport.actionableWorklist.find(i => i.caseId === caseDefectA.id && i.category === 'missing_mandatory_fields');
    assert(defectAItem !== undefined, 'Data quality engine flagged case missing review_due_date.');
    assert(defectAItem.actionRequired.includes('Update case record with a valid review due date'),
      'Defect item contains specific remediation guidance (actionRequired).'
    );

    // Confirm Defect B is identified in actionable worklist
    const defectBItem = dqReport.actionableWorklist.find(i => i.caseNumber === 'CAS-HRE-2026-6003' && i.category === 'inconsistent_dates');
    assert(defectBItem !== undefined, 'Data quality engine flagged severely overdue review date.');

    // -------------------------------------------------------------------------
    // Prompt Requirement: Separation of Duties Re-Confirmation (Step 2 Hard Constraint)
    // -------------------------------------------------------------------------
    console.log('\n-> Testing Separation of Duties: Admin Strictly Blocked from Case Narrative...');

    // 1. RBAC Engine Check: Admin attempts cases:read_narrative
    const adminNarrativeAuthz = await rbac.authorize({
      user: adminUser,
      action: 'cases:read_narrative',
      resource: { id: testCase.id, entity_type: 'cases' },
    });
    assert(
      adminNarrativeAuthz.allowed === false,
      'SEPARATION OF DUTIES ENFORCED: Administrator is strictly DENIED access to cases:read_narrative.'
    );

    // 2. Portal Shell Navigation Check: Admin portal shell blocks narrative paths
    const adminAccessCheck = await portalShellService.canAccessPath({
      user: adminUser,
      path: '/cases/narrative',
    });
    assert(
      adminAccessCheck.allowed === false,
      'Portal navigation router blocks Administrator from case narrative workspace.'
    );

    // -------------------------------------------------------------------------
    // Historical Data Import via CSV (FR-090)
    // -------------------------------------------------------------------------
    console.log('\n-> Testing Historical Data CSV Import (FR-090)...');

    const csvData = [
      'names,sex,date_of_birth,estimated_age,contact_details',
      'Historical Child Chipo,female,2017-08-14,,Mbare Section 3',
      ',female,2018-01-01,,Missing Name Field', // Invalid row (missing name)
      'Historical Child Simba,male,,9,Highfield Ward 2', // Valid row with estimated age
    ].join('\n');

    const importResult = await dataQualityService.importHistoricalParticipants({
      user: adminUser,
      csvContent: csvData,
      filename: 'legacy_beneficiaries_2025.csv',
      deviceSessionId: 'sess-step16-import',
    });

    assert(importResult.totalRows === 3, 'Import recognized 3 data rows in CSV.');
    assert(importResult.importedCount === 2, 'Successfully imported 2 valid participants.');
    assert(importResult.failedCount === 1, 'Successfully rejected 1 invalid row.');
    assert(importResult.errors[0].row === 3, 'Identified line number for validation error.');

    // Confirm batch record saved in data_import_batches
    const batchRes = await db.query(`SELECT * FROM data_import_batches WHERE id = '${importResult.batchId}';`);
    const savedBatch = (batchRes.rows || batchRes)[0];
    assert(savedBatch && savedBatch.imported_rows === 2 && savedBatch.failed_rows === 1, 'Batch summary stored in data_import_batches table.');

    // -------------------------------------------------------------------------
    // Web Portal Shell Navigation & Corporate Trust Preset
    // -------------------------------------------------------------------------
    console.log('\n-> Testing Web Portal Shell Navigation & Corporate Trust Theme...');

    const adminNav = portalShellService.getPortalNavigation({ user: adminUser });
    assert(adminNav.theme.preset === 'Corporate Trust', 'Portal shell utilizes Corporate Trust design preset.');
    assert(adminNav.theme.colors.primary === '#0f172a', 'Corporate Trust deep navy (#0f172a) present.');
    assert(adminNav.navigation.some(i => i.path === '/admin/config'), 'Admin navigation includes Reference Configuration.');
    assert(adminNav.navigation.some(i => i.path === '/admin/data-quality'), 'Admin navigation includes Data Quality Workbench.');

    const supNav = portalShellService.getPortalNavigation({ user: supervisor });
    assert(supNav.navigation.some(i => i.path === '/dashboard/supervisor'), 'Supervisor navigation includes Supervisor Dashboard.');
    assert(supNav.navigation.some(i => i.path === '/supervision/approvals'), 'Supervisor navigation includes Pending Case Approvals.');

    // -------------------------------------------------------------------------
    // Audit Logging Verification
    // -------------------------------------------------------------------------
    console.log('\n-> Testing Step 16 Audit Logging...');
    const auditRes = await db.query(`
      SELECT action_type FROM audit_events
      WHERE action_type IN ('ADMIN_CONFIG_UPDATED', 'DATA_IMPORT_COMPLETED');
    `);
    const auditTypes = (auditRes.rows || auditRes).map(r => r.action_type);
    assert(auditTypes.includes('ADMIN_CONFIG_UPDATED'), 'ADMIN_CONFIG_UPDATED logged in audit_events.');
    assert(auditTypes.includes('DATA_IMPORT_COMPLETED'), 'DATA_IMPORT_COMPLETED logged in audit_events.');

  } catch (err) {
    console.error('Test execution error:', err);
    failed++;
  } finally {
    await db.close();
  }

  console.log(`\n========================================`);
  console.log(`Step 16 Test Results: ${passed} passed, ${failed} failed`);
  console.log(`========================================\n`);

  if (failed > 0) {
    process.exit(1);
  }
}

runStep16Tests();
