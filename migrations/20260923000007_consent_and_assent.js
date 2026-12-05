/**
 * Migration 7: Consent & Assent Framework, Evidence Attachments, & Sharing Scopes
 * 
 * Implements:
 *  - consent_records (FR-015, FR-016)
 *  - consent_evidence_attachments (FR-018)
 *  - consent_sharing_authorizations (FR-019)
 *  - Row-Level Security on all new tables with baseline stub policies.
 *  - Updates data classification catalog with highly_restricted tier.
 * 
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  // 1. Consent Records Table (FR-015, FR-016)
  await knex.raw(`
    CREATE TABLE consent_records (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      participant_id UUID NOT NULL REFERENCES participants(id) ON DELETE RESTRICT,
      consent_category VARCHAR(50) NOT NULL,
      caregiver_id UUID REFERENCES participants(id) ON DELETE SET NULL,
      linked_consent_id UUID REFERENCES consent_records(id) ON DELETE SET NULL,
      consent_type VARCHAR(100) NOT NULL DEFAULT 'programme_participation',
      consent_status VARCHAR(50) NOT NULL DEFAULT 'active',
      grant_date DATE NOT NULL DEFAULT CURRENT_DATE,
      expiry_date DATE,
      method VARCHAR(50) NOT NULL DEFAULT 'written_signature',
      language VARCHAR(50) NOT NULL DEFAULT 'English',
      scope VARCHAR(100) NOT NULL DEFAULT 'full_programme',
      witness_name VARCHAR(255),
      witness_contact VARCHAR(255),
      withdrawn_at TIMESTAMPTZ,
      withdrawal_reason TEXT,
      withdrawn_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_consent_category CHECK (
        consent_category IN ('adult_participant', 'caregiver_consent', 'child_assent')
      ),
      CONSTRAINT chk_consent_status CHECK (
        consent_status IN ('active', 'expired', 'withdrawn', 'refused')
      ),
      CONSTRAINT chk_consent_method CHECK (
        method IN ('written_signature', 'verbal_witnessed', 'thumbprint', 'electronic', 'sms')
      )
    );
  `);

  await knex.raw(`CREATE INDEX idx_consent_participant_status ON consent_records(participant_id, consent_status);`);
  await knex.raw(`CREATE INDEX idx_consent_linked_id ON consent_records(linked_consent_id);`);

  // 2. Consent Evidence Attachments Table (FR-018)
  await knex.raw(`
    CREATE TABLE consent_evidence_attachments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      consent_record_id UUID NOT NULL REFERENCES consent_records(id) ON DELETE CASCADE,
      evidence_type VARCHAR(50) NOT NULL,
      file_name VARCHAR(255) NOT NULL,
      file_type VARCHAR(100) NOT NULL,
      file_size_bytes INT,
      file_hash VARCHAR(64),
      storage_path TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_evidence_type CHECK (
        evidence_type IN ('signed_form_scan', 'photograph_of_form', 'audio_recording', 'digital_acknowledgement_receipt')
      )
    );
  `);

  // 3. Structured Information-Sharing Authorizations Table (FR-019)
  await knex.raw(`
    CREATE TABLE consent_sharing_authorizations (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      consent_record_id UUID NOT NULL REFERENCES consent_records(id) ON DELETE CASCADE,
      allowed_partner_types JSONB NOT NULL DEFAULT '[]'::jsonb,
      allowed_partner_names JSONB NOT NULL DEFAULT '[]'::jsonb,
      allowed_data_categories JSONB NOT NULL DEFAULT '[]'::jsonb,
      prohibited_data_categories JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  // 4. Enable Row-Level Security & Stub Policies
  const newTables = [
    'consent_records',
    'consent_evidence_attachments',
    'consent_sharing_authorizations',
  ];

  for (const table of newTables) {
    await knex.raw(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`);
    await knex.raw(`
      CREATE POLICY ${table}_rls_stub_policy ON ${table}
      FOR ALL
      USING (true)
      WITH CHECK (true);
    `);
  }

  // 5. Update Data Classification Catalog
  const classifications = [
    { table: 'consent_records', column: null, tier: 'highly_restricted', rationale: 'Legal consent and minor child assent records' },
    { table: 'consent_records', column: 'withdrawal_reason', tier: 'confidential', rationale: 'Reasons for terminating programme participation' },
    { table: 'consent_evidence_attachments', column: null, tier: 'highly_restricted', rationale: 'Direct biometric signatures and physical evidence documents' },
    { table: 'consent_sharing_authorizations', column: null, tier: 'confidential', rationale: 'Authorized data sharing partner matrices' },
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
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.down = async function (knex) {
  const newTables = [
    'consent_sharing_authorizations',
    'consent_evidence_attachments',
    'consent_records',
  ];

  for (const table of newTables) {
    await knex.raw(`DROP TABLE IF EXISTS ${table} CASCADE;`);
  }
};
