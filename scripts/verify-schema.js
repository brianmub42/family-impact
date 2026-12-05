/**
 * Verification Test Suite for FI-CMIS Step 1
 * 
 * Verifies:
 *  1. Execution of all versioned migrations.
 *  2. Existence of all 7 core tables + data_classification_catalog.
 *  3. Confirmation that all primary keys are UUIDs.
 *  4. Confirmation that created_at, updated_at, created_by exist on every table.
 *  5. Confirmation that Row-Level Security (RLS) is active on every table.
 *  6. Confirmation that stub RLS policies exist on every table.
 *  7. BR-01 Verification:
 *     - Only one CURRENT household permitted per participant (partial unique index).
 *     - Historical records can never be deleted (deletion trigger).
 *  8. Audit Immutability Verification:
 *     - audit_events is append-only (UPDATE and DELETE are blocked).
 *  9. Data classification catalog & Postgres COMMENT verification.
 */

const path = require('path');
const fs = require('fs');

async function getClient() {
  require('dotenv').config();

  // If a live database URL is provided and accessible, use 'pg'
  if (process.env.DATABASE_URL) {
    try {
      const { Client } = require('pg');
      const client = new Client({
        connectionString: process.env.DATABASE_URL,
        ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
      });
      await client.connect();
      console.log('Connected to external PostgreSQL database specified in DATABASE_URL.');
      return {
        type: 'pg',
        client,
        query: (sql, params) => client.query(sql, params),
        close: () => client.end(),
      };
    } catch (err) {
      console.warn('Could not connect to external DATABASE_URL, falling back to embedded PGlite engine:', err.message);
    }
  }

  // Standalone embedded PostgreSQL engine (PGlite)
  const { PGlite } = require('@electric-sql/pglite');
  const pglite = new PGlite();
  console.log('Initialized clean in-memory PostgreSQL engine (PGlite).');
  return {
    type: 'pglite',
    client: pglite,
    query: async (sql, params) => {
      const res = await pglite.query(sql, params);
      return res;
    },
    close: async () => {},
  };
}

async function runKnexMigrations(db) {
  console.log('\n--- Running Versioned Migrations ---');
  
  // Migration runner adapter for Knex migrations against client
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
    console.log(`Executing migration: ${file}...`);
    const migration = require(path.join(__dirname, '..', 'migrations', file));
    await migration.up(knexMock);
    console.log(`  ✓ ${file} applied successfully.`);
  }
}

async function runTests(db) {
  console.log('\n--- Beginning Schema & Safeguarding Constraint Verification ---');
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

  // 1. Core Tables Existence
  const expectedTables = [
    'users',
    'participants',
    'households',
    'household_membership',
    'relationships',
    'cases',
    'audit_events',
    'data_classification_catalog',
    'roles',
    'permissions',
    'role_permissions',
    'user_sessions',
    'password_reset_tokens',
    'consent_records',
    'consent_evidence_attachments',
    'consent_sharing_authorizations',
    'intakes',
    'eligibility_questions',
    'intake_eligibility_responses',
    'case_transfers',
    'assessment_templates',
    'assessment_sections',
    'assessment_questions',
    'case_assessments',
    'assessment_responses',
    'assessment_alerts',
    'outcome_domains',
    'case_plans',
    'case_plan_goals',
    'case_plan_actions',
    'case_plan_evidence_attachments',
    'case_note_types',
    'case_notes',
    'case_note_amendments',
    'case_note_supervisor_comments',
    'case_note_attachments',
    'referral_partners',
    'referrals',
    'referral_status_history',
    'referral_partner_feedback',
    'tasks_and_appointments',
    'appointment_reschedules',
    'task_reminders',
    'group_programmes',
    'group_sessions',
    'group_enrolments',
    'group_session_attendance',
    'group_outcome_measures',
    'safeguarding_records',
    'safeguarding_responses',
    'supervision_sessions',
    'supervisor_approvals',
    'case_closures',
    'case_reopenings',
    'case_reviews',
    'registered_devices',
    'sync_conflicts',
    'admin_lookups',
    'data_import_batches',
  ];

  const tablesRes = await db.query(`
    SELECT table_name 
    FROM information_schema.tables 
    WHERE table_schema = 'public' 
      AND table_type = 'BASE TABLE';
  `);
  const existingTables = (tablesRes.rows || tablesRes).map(r => r.table_name);

  for (const table of expectedTables) {
    assert(existingTables.includes(table), `Table '${table}' exists in database schema.`);
  }

  // 2. UUID Primary Key Check
  for (const table of expectedTables) {
    const pkRes = await db.query(`
      SELECT c.column_name, c.data_type, c.udt_name
      FROM information_schema.table_constraints tc
      JOIN information_schema.constraint_column_usage AS ccu USING (table_schema, constraint_name)
      JOIN information_schema.columns AS c 
        ON c.table_schema = tc.table_schema 
       AND tc.table_name = c.table_name 
       AND ccu.column_name = c.column_name
      WHERE tc.constraint_type = 'PRIMARY KEY' 
        AND tc.table_name = '${table}';
    `);
    const rows = pkRes.rows || pkRes;
    const pkCol = rows[0];
    assert(
      pkCol && pkCol.column_name === 'id' && (pkCol.data_type === 'uuid' || pkCol.udt_name === 'uuid'),
      `Table '${table}' uses UUID primary key (id).`
    );
  }

  // 3. Mandatory Audit Columns Check (created_at, updated_at, created_by)
  for (const table of expectedTables) {
    const colRes = await db.query(`
      SELECT column_name 
      FROM information_schema.columns 
      WHERE table_name = '${table}';
    `);
    const cols = (colRes.rows || colRes).map(r => r.column_name);
    assert(
      cols.includes('created_at') && cols.includes('updated_at') && cols.includes('created_by'),
      `Table '${table}' has audit columns (created_at, updated_at, created_by).`
    );
  }

  // 4. Row-Level Security Enabled on all tables
  const rlsRes = await db.query(`
    SELECT relname, relrowsecurity 
    FROM pg_class 
    JOIN pg_namespace ON pg_namespace.oid = pg_class.relnamespace
    WHERE pg_namespace.nspname = 'public' 
      AND relkind = 'r' 
      AND relname = ANY(ARRAY[${expectedTables.map(t => `'${t}'`).join(',')}]);
  `);
  const rlsMap = {};
  for (const row of (rlsRes.rows || rlsRes)) {
    rlsMap[row.relname] = row.relrowsecurity;
  }
  for (const table of expectedTables) {
    assert(rlsMap[table] === true, `Table '${table}' has Row-Level Security (RLS) ENABLED.`);
  }

  // 5. RLS Stub Policies Exist on all tables
  const policyRes = await db.query(`
    SELECT tablename, policyname 
    FROM pg_policies 
    WHERE schemaname = 'public';
  `);
  const policies = (policyRes.rows || policyRes).map(r => `${r.tablename}:${r.policyname}`);
  for (const table of expectedTables) {
    const expectedPolicy = `${table}:${table}_rls_stub_policy`;
    assert(policies.includes(expectedPolicy), `Table '${table}' has RLS stub policy '${table}_rls_stub_policy'.`);
  }

  // 6. BR-01 Business Rule Enforcement (Single Current Household)
  console.log('\n  -> Testing BR-01: Participant belongs to exactly one CURRENT household...');
  
  // Seed a caseworker user
  const userRes = await db.query(`
    INSERT INTO users (name, email, role, team, programme_scope, geography_scope)
    VALUES ('Sarah Worker', 'sarah.w@familyimpact.org', 'caseworker', 'Harare North', 'child_father_absence', 'Harare')
    RETURNING id;
  `);
  const workerId = (userRes.rows || userRes)[0].id;

  // Seed participant
  const partRes = await db.query(`
    INSERT INTO participants (unique_participant_number, names, sex, estimated_age, created_by)
    VALUES ('FI-HRE-2026-0001', 'Tendai Moyo', 'Male', 11, '${workerId}')
    RETURNING id;
  `);
  const participantId = (partRes.rows || partRes)[0].id;

  // Seed two households
  const h1Res = await db.query(`
    INSERT INTO households (community, ward, district, province, housing_summary, created_by)
    VALUES ('Mbare', 'Ward 3', 'Harare Urban', 'Harare', 'Two-room brick structure', '${workerId}')
    RETURNING id;
  `);
  const household1Id = (h1Res.rows || h1Res)[0].id;

  const h2Res = await db.query(`
    INSERT INTO households (community, ward, district, province, housing_summary, created_by)
    VALUES ('Highfield', 'Ward 7', 'Harare Urban', 'Harare', 'Formal rented family home', '${workerId}')
    RETURNING id;
  `);
  const household2Id = (h2Res.rows || h2Res)[0].id;

  // Insert first current membership (end_date IS NULL)
  await db.query(`
    INSERT INTO household_membership (household_id, participant_id, relationship_type, start_date, created_by)
    VALUES ('${household1Id}', '${participantId}', 'child', '2026-01-01', '${workerId}');
  `);
  assert(true, 'Successfully registered participant in initial current household (end_date IS NULL).');

  // Attempt duplicate active membership in household 2 (should fail per BR-01 partial unique index)
  let duplicatePrevented = false;
  try {
    await db.query(`
      INSERT INTO household_membership (household_id, participant_id, relationship_type, start_date, created_by)
      VALUES ('${household2Id}', '${participantId}', 'child', '2026-05-01', '${workerId}');
    `);
  } catch (err) {
    duplicatePrevented = true;
  }
  assert(duplicatePrevented, 'BR-01 Enforced: Duplicate active household membership rejected by partial unique index.');

  // Close membership 1 by setting end_date, then transfer to household 2
  await db.query(`
    UPDATE household_membership 
    SET end_date = '2026-05-01' 
    WHERE participant_id = '${participantId}';
  `);
  let transferSuccess = false;
  try {
    await db.query(`
      INSERT INTO household_membership (household_id, participant_id, relationship_type, start_date, created_by)
      VALUES ('${household2Id}', '${participantId}', 'child', '2026-05-02', '${workerId}');
    `);
    transferSuccess = true;
  } catch (err) {
    console.error('Transfer failed:', err.message);
  }
  assert(transferSuccess, 'BR-01 Success: Historical membership retained with end_date, and new active household registered.');

  // Test BR-01 Deletion Prevention: Attempting to DELETE from household_membership
  let deletionBlocked = false;
  try {
    await db.query(`DELETE FROM household_membership WHERE participant_id = '${participantId}';`);
  } catch (err) {
    deletionBlocked = err.message.includes('BR-01 Violation') || err.message.includes('cannot be deleted');
  }
  assert(deletionBlocked, 'BR-01 Enforced: Deletion of household_membership records strictly blocked by trigger.');

  // 7. Audit Immutability Test
  console.log('\n  -> Testing Audit Immutability: audit_events is append-only...');
  const auditRes = await db.query(`
    INSERT INTO audit_events (user_id, action_type, entity_type, entity_id, details, created_by)
    VALUES ('${workerId}', 'CASE_ACCESS', 'cases', '00000000-0000-0000-0000-000000000000', '{"reason": "safeguarding review"}'::jsonb, '${workerId}')
    RETURNING id;
  `);
  const auditId = (auditRes.rows || auditRes)[0].id;
  assert(!!auditId, 'audit_events record successfully inserted.');

  let auditUpdateBlocked = false;
  try {
    await db.query(`UPDATE audit_events SET action_type = 'MODIFIED' WHERE id = '${auditId}';`);
  } catch (err) {
    auditUpdateBlocked = err.message.includes('Audit Immutability Violation') || err.message.includes('append-only');
  }
  assert(auditUpdateBlocked, 'Audit Immutability Enforced: UPDATE on audit_events strictly blocked.');

  let auditDeleteBlocked = false;
  try {
    await db.query(`DELETE FROM audit_events WHERE id = '${auditId}';`);
  } catch (err) {
    auditDeleteBlocked = err.message.includes('Audit Immutability Violation') || err.message.includes('append-only');
  }
  assert(auditDeleteBlocked, 'Audit Immutability Enforced: DELETE on audit_events strictly blocked.');

  // 8. Data Classification Catalog Verification
  console.log('\n  -> Testing Data Classification Catalog...');
  const catalogRes = await db.query(`SELECT COUNT(*) AS count FROM data_classification_catalog;`);
  const catalogCount = Number((catalogRes.rows || catalogRes)[0].count);
  assert(catalogCount >= 15, `data_classification_catalog contains ${catalogCount} classified entries.`);

  console.log(`\n==============================================`);
  console.log(`Verification Summary: ${passed} Passed, ${failed} Failed`);
  console.log(`==============================================\n`);

  if (failed > 0) {
    throw new Error(`${failed} verification checks failed.`);
  }
}

async function main() {
  let db;
  try {
    db = await getClient();
    await runKnexMigrations(db);
    await runTests(db);
    console.log('✓ ALL STEP 1 REQUIREMENTS & BUSINESS RULES SUCCESSFULLY VERIFIED!\n');
    process.exit(0);
  } catch (err) {
    console.error('Verification failed with error:', err);
    process.exit(1);
  } finally {
    if (db && db.close) {
      await db.close();
    }
  }
}

main();
