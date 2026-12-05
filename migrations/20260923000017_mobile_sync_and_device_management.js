/**
 * Migration 17: Mobile Sync and Device Management
 * 
 * Implements:
 *  - registered_devices table for tracking enrolled mobile devices, revocation, and remote-wipe triggers (FR-084)
 *  - sync_conflicts table for logging concurrent offline/server edit collisions without silent overwrite (FR-083)
 *  - Row-Level Security (RLS) policies and data classification catalog entries
 */

exports.up = async function(knex) {
  // 1. registered_devices table
  await knex.raw(`
    CREATE TABLE IF NOT EXISTS registered_devices (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID REFERENCES users(id) ON DELETE CASCADE,
      device_identifier TEXT UNIQUE NOT NULL,
      device_name TEXT,
      platform TEXT DEFAULT 'android',
      is_revoked BOOLEAN DEFAULT false,
      revoked_at TIMESTAMPTZ,
      revoked_by UUID REFERENCES users(id) ON DELETE SET NULL,
      revocation_reason TEXT,
      wipe_acknowledged_at TIMESTAMPTZ,
      last_sync_at TIMESTAMPTZ,
      app_version TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_registered_devices_user ON registered_devices(user_id);
    CREATE INDEX IF NOT EXISTS idx_registered_devices_identifier ON registered_devices(device_identifier);
    CREATE INDEX IF NOT EXISTS idx_registered_devices_revoked ON registered_devices(is_revoked);
  `);

  // 2. sync_conflicts table
  await knex.raw(`
    CREATE TABLE IF NOT EXISTS sync_conflicts (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      device_id UUID REFERENCES registered_devices(id) ON DELETE CASCADE,
      user_id UUID REFERENCES users(id) ON DELETE CASCADE,
      entity_type TEXT NOT NULL,
      entity_id UUID NOT NULL,
      client_version JSONB NOT NULL,
      server_version JSONB NOT NULL,
      base_server_updated_at TIMESTAMPTZ,
      conflict_detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      status TEXT NOT NULL DEFAULT 'pending_resolution' CHECK (status IN ('pending_resolution', 'resolved')),
      resolution_choice TEXT,
      resolved_data JSONB,
      resolved_by UUID REFERENCES users(id) ON DELETE SET NULL,
      resolved_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sync_conflicts_device ON sync_conflicts(device_id);
    CREATE INDEX IF NOT EXISTS idx_sync_conflicts_user ON sync_conflicts(user_id);
    CREATE INDEX IF NOT EXISTS idx_sync_conflicts_status ON sync_conflicts(status);
    CREATE INDEX IF NOT EXISTS idx_sync_conflicts_entity ON sync_conflicts(entity_type, entity_id);
  `);

  // 3. Row-Level Security
  await knex.raw(`
    ALTER TABLE registered_devices ENABLE ROW LEVEL SECURITY;
    ALTER TABLE sync_conflicts ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS registered_devices_rls_stub_policy ON registered_devices;
    CREATE POLICY registered_devices_rls_stub_policy ON registered_devices
      FOR ALL
      USING (true)
      WITH CHECK (true);

    DROP POLICY IF EXISTS sync_conflicts_rls_stub_policy ON sync_conflicts;
    CREATE POLICY sync_conflicts_rls_stub_policy ON sync_conflicts
      FOR ALL
      USING (true)
      WITH CHECK (true);
  `);

  // 4. Data Classification Catalog Entries
  await knex.raw(`
    INSERT INTO data_classification_catalog (table_name, column_name, classification_tier, sensitivity_rationale)
    VALUES
      ('registered_devices', NULL, 'internal', 'Device identifier and platform metadata for mobile sync authorization'),
      ('sync_conflicts', NULL, 'confidential', 'Stores conflicting offline casework payloads including participant and note snapshots')
    ON CONFLICT (table_name, column_name) DO UPDATE 
      SET classification_tier = EXCLUDED.classification_tier,
          sensitivity_rationale = EXCLUDED.sensitivity_rationale,
          updated_at = NOW();
  `);
};

exports.down = async function(knex) {
  await knex.raw(`
    DROP TABLE IF EXISTS sync_conflicts CASCADE;
    DROP TABLE IF EXISTS registered_devices CASCADE;
  `);
};
