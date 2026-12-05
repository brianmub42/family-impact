/**
 * Migration 18: Admin Configuration and Data Quality
 * 
 * Implements:
 *  - admin_lookups table for dynamic reference values (closure reasons, service types, programmes) (FR-086)
 *  - data_import_batches table for tracking bulk historical CSV imports (FR-090)
 *  - Default seeds for case closure reasons
 *  - Row-Level Security (RLS) policies and data classification catalog entries
 */

exports.up = async function(knex) {
  // 1. admin_lookups table
  await knex.raw(`
    CREATE TABLE IF NOT EXISTS admin_lookups (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      category VARCHAR(100) NOT NULL,
      code VARCHAR(100) NOT NULL,
      label VARCHAR(255) NOT NULL,
      description TEXT,
      is_active BOOLEAN NOT NULL DEFAULT true,
      display_order INTEGER NOT NULL DEFAULT 0,
      metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT uq_admin_lookup_category_code UNIQUE (category, code)
    );

    CREATE INDEX IF NOT EXISTS idx_admin_lookups_category ON admin_lookups(category);
    CREATE INDEX IF NOT EXISTS idx_admin_lookups_active ON admin_lookups(is_active);
  `);

  // 2. data_import_batches table
  await knex.raw(`
    CREATE TABLE IF NOT EXISTS data_import_batches (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      filename VARCHAR(255) NOT NULL,
      file_format VARCHAR(20) NOT NULL DEFAULT 'csv',
      total_rows INTEGER NOT NULL DEFAULT 0,
      imported_rows INTEGER NOT NULL DEFAULT 0,
      failed_rows INTEGER NOT NULL DEFAULT 0,
      error_log JSONB NOT NULL DEFAULT '[]'::jsonb,
      imported_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_data_import_batches_user ON data_import_batches(imported_by);
  `);

  // 3. Row-Level Security & Relax Dynamic Closure Reasons Check
  await knex.raw(`
    ALTER TABLE case_closures DROP CONSTRAINT IF EXISTS chk_closure_reason;

    ALTER TABLE admin_lookups ENABLE ROW LEVEL SECURITY;
    ALTER TABLE data_import_batches ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS admin_lookups_rls_stub_policy ON admin_lookups;
    CREATE POLICY admin_lookups_rls_stub_policy ON admin_lookups
      FOR ALL
      USING (true)
      WITH CHECK (true);

    DROP POLICY IF EXISTS data_import_batches_rls_stub_policy ON data_import_batches;
    CREATE POLICY data_import_batches_rls_stub_policy ON data_import_batches
      FOR ALL
      USING (true)
      WITH CHECK (true);
  `);

  // 4. Data Classification Catalog Entries
  await knex.raw(`
    INSERT INTO data_classification_catalog (table_name, column_name, classification_tier, sensitivity_rationale)
    VALUES
      ('admin_lookups', NULL, 'internal', 'System administrative configuration parameters and lookups'),
      ('data_import_batches', NULL, 'confidential', 'Audit logs and error reports of bulk historical data imports')
    ON CONFLICT (table_name, column_name) DO UPDATE 
      SET classification_tier = EXCLUDED.classification_tier,
          sensitivity_rationale = EXCLUDED.sensitivity_rationale,
          updated_at = NOW();
  `);

  // 5. Seed Initial Closure Reasons (FR-086)
  await knex.raw(`
    INSERT INTO admin_lookups (category, code, label, description, display_order)
    VALUES
      ('closure_reasons', 'goals_achieved', 'Goals fully achieved', 'Case plan goals met; family stability secured', 1),
      ('closure_reasons', 'moved_out_of_catchment', 'Family moved out of catchment area', 'Relocated outside active operating geography', 2),
      ('closure_reasons', 'participant_requested', 'Participant/caregiver requested closure', 'Informed withdrawal of participation', 3),
      ('closure_reasons', 'loss_of_contact', 'Loss of contact after multiple attempts', 'Exhausted tracing procedures without response', 4),
      ('closure_reasons', 'referred_to_statutory', 'Transferred to statutory child protection agency', 'Escalated to Department of Social Development or court', 5)
    ON CONFLICT (category, code) DO NOTHING;
  `);
};

exports.down = async function(knex) {
  await knex.raw(`
    DROP TABLE IF EXISTS data_import_batches CASCADE;
    DROP TABLE IF EXISTS admin_lookups CASCADE;
  `);
};
