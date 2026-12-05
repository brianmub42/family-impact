/**
 * Migration 4: Data Classification Catalog & Row-Level Security (RLS) Stubs
 * 
 * Implements:
 *  - Section 6.2 Data Classification Tiers (public, internal, confidential, highly_restricted, de_identified_aggregate).
 *  - Native Postgres COMMENT metadata on all tables and sensitive columns.
 *  - Queryable data_classification_catalog metadata table populated with field-level tiers and safeguarding rationale.
 *  - Enables Row-Level Security (RLS) on all tables.
 *  - Creates stub RLS policies on all tables so subsequent steps extend existing policies rather than retrofitting RLS.
 * 
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  // 1. Data Classification Catalog Table
  await knex.raw(`
    CREATE TABLE data_classification_catalog (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      table_name VARCHAR(100) NOT NULL,
      column_name VARCHAR(100),
      classification_tier classification_tier_enum NOT NULL,
      sensitivity_rationale TEXT NOT NULL,
      safeguarding_notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT uq_classification_entry UNIQUE (table_name, column_name)
    );
  `);

  // 2. Populate Data Classification Catalog
  const classifications = [
    // Users
    { table: 'users', column: null, tier: 'internal', rationale: 'Staff and caseworker identity records' },
    { table: 'users', column: 'name', tier: 'internal', rationale: 'Staff member name' },
    { table: 'users', column: 'email', tier: 'confidential', rationale: 'Staff direct contact and login identifier' },
    { table: 'users', column: 'role', tier: 'internal', rationale: 'Authorization and access level control' },

    // Participants
    { table: 'participants', column: null, tier: 'highly_restricted', rationale: 'Child protection subjects and vulnerable single mothers' },
    { table: 'participants', column: 'unique_participant_number', tier: 'confidential', rationale: 'Pseudonymized system identifier' },
    { table: 'participants', column: 'names', tier: 'highly_restricted', rationale: 'Direct participant identifier for protected minors and mothers' },
    { table: 'participants', column: 'preferred_name', tier: 'highly_restricted', rationale: 'Direct participant identity detail' },
    { table: 'participants', column: 'date_of_birth', tier: 'highly_restricted', rationale: 'Exact age determines legal minor status and statutory protection requirements' },
    { table: 'participants', column: 'estimated_age', tier: 'confidential', rationale: 'Age assessment indicator' },
    { table: 'participants', column: 'contact_details', tier: 'highly_restricted', rationale: 'Physical address, phone, geolocation; leak compromises physical safety' },
    { table: 'participants', column: 'safe_contact_restrictions', tier: 'highly_restricted', rationale: 'Legal protection orders, restraining orders, abusive parent exclusions' },

    // Households
    { table: 'households', column: null, tier: 'confidential', rationale: 'Household structure and socio-economic vulnerability indicators' },
    { table: 'households', column: 'housing_summary', tier: 'confidential', rationale: 'Living conditions and shelter vulnerability notes' },

    // Household Membership
    { table: 'household_membership', column: null, tier: 'confidential', rationale: 'Living arrangements connecting children to caregivers' },
    { table: 'household_membership', column: 'relationship_type', tier: 'confidential', rationale: 'Family relationship linkages' },

    // Relationships
    { table: 'relationships', column: null, tier: 'highly_restricted', rationale: 'Inter-family dynamics, parental presence/absence, disputes' },
    { table: 'relationships', column: 'relationship_quality', tier: 'highly_restricted', rationale: 'Subjective safeguarding notes regarding safety and tensions' },
    { table: 'relationships', column: 'safe_contact_restriction', tier: 'highly_restricted', rationale: 'Perpetrator contact bans and safeguarding restraining directives' },

    // Cases
    { table: 'cases', column: null, tier: 'highly_restricted', rationale: 'Child protection case files, abuse disclosures, interventions' },
    { table: 'cases', column: 'risk_level', tier: 'highly_restricted', rationale: 'Immediate harm/threat level evaluation' },
    { table: 'cases', column: 'closure_reason', tier: 'highly_restricted', rationale: 'Outcome notes may detail sensitive investigations or referrals' },

    // Audit Events
    { table: 'audit_events', column: null, tier: 'highly_restricted', rationale: 'Immutable audit trail of access to sensitive case and participant files' },
    { table: 'audit_events', column: 'details', tier: 'highly_restricted', rationale: 'Delta logs of data changes or inspection queries' },
  ];

  for (const item of classifications) {
    await knex.raw(`
      INSERT INTO data_classification_catalog (table_name, column_name, classification_tier, sensitivity_rationale)
      VALUES (?, ?, ?::classification_tier_enum, ?)
      ON CONFLICT (table_name, column_name) DO UPDATE 
      SET classification_tier = EXCLUDED.classification_tier,
          sensitivity_rationale = EXCLUDED.sensitivity_rationale;
    `, [item.table, item.column, item.tier, item.rationale]);
  }

  // 3. PostgreSQL Native COMMENTS on Tables and Sensitive Columns
  await knex.raw(`COMMENT ON TABLE users IS 'Data Classification: internal. FI-CMIS caseworkers, supervisors, and system administrators.';`);
  await knex.raw(`COMMENT ON COLUMN users.email IS 'Data Classification: confidential. PII and authentication identifier.';`);

  await knex.raw(`COMMENT ON TABLE participants IS 'Data Classification: highly_restricted. Core safeguarding entities representing children and single mothers.';`);
  await knex.raw(`COMMENT ON COLUMN participants.names IS 'Data Classification: highly_restricted. Full name of protected minor or vulnerable caregiver.';`);
  await knex.raw(`COMMENT ON COLUMN participants.contact_details IS 'Data Classification: highly_restricted. Physical location and communication channels.';`);
  await knex.raw(`COMMENT ON COLUMN participants.safe_contact_restrictions IS 'Data Classification: highly_restricted. Protection directives, perpetrator bans, and safety warnings.';`);

  await knex.raw(`COMMENT ON TABLE households IS 'Data Classification: confidential. Domiciles and domestic vulnerability summaries.';`);
  await knex.raw(`COMMENT ON TABLE household_membership IS 'Data Classification: confidential. Historical and active cohabitation ties per BR-01.';`);

  await knex.raw(`COMMENT ON TABLE relationships IS 'Data Classification: highly_restricted. Interpersonal ties and safeguarding restrictions.';`);
  await knex.raw(`COMMENT ON COLUMN relationships.safe_contact_restriction IS 'Data Classification: highly_restricted. Active restraining directives.';`);

  await knex.raw(`COMMENT ON TABLE cases IS 'Data Classification: highly_restricted. Sensitive safeguarding casework files, assessments, and review cycles.';`);
  await knex.raw(`COMMENT ON COLUMN cases.risk_level IS 'Data Classification: highly_restricted. Immediate safeguarding threat level.';`);

  await knex.raw(`COMMENT ON TABLE audit_events IS 'Data Classification: highly_restricted. Immutable audit trail of all system interactions.';`);
  await knex.raw(`COMMENT ON TABLE data_classification_catalog IS 'Data Classification: internal. Security metadata tracking classification tiers across schema.';`);

  // 4. Enable Row-Level Security (RLS) on all tables
  const allTables = [
    'users',
    'participants',
    'households',
    'household_membership',
    'relationships',
    'cases',
    'audit_events',
    'data_classification_catalog',
  ];

  for (const table of allTables) {
    await knex.raw(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`);

    // Create stub RLS policy on each table
    // These stub policies act as the foundational extension points for role/scope enforcement in subsequent migrations.
    await knex.raw(`
      CREATE POLICY ${table}_rls_stub_policy ON ${table}
      FOR ALL
      USING (true)
      WITH CHECK (true);
    `);
  }
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.down = async function (knex) {
  const allTables = [
    'users',
    'participants',
    'households',
    'household_membership',
    'relationships',
    'cases',
    'audit_events',
    'data_classification_catalog',
  ];

  for (const table of allTables) {
    await knex.raw(`DROP POLICY IF EXISTS ${table}_rls_stub_policy ON ${table};`);
    await knex.raw(`ALTER TABLE ${table} DISABLE ROW LEVEL SECURITY;`);
  }

  await knex.raw(`DROP TABLE IF EXISTS data_classification_catalog CASCADE;`);
};
