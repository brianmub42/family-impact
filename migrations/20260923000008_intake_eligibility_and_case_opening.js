/**
 * Migration 8: Intake, Configurable Eligibility, Annex B Case Statuses, & Case Transfers
 * 
 * Implements:
 *  - Annex B Canonical Case Statuses constraint on cases table (FR-023).
 *  - Enforces waitlist_reason and waitlist_review_date when status is 'Wait-listed'.
 *  - intakes table (FR-020, FR-022).
 *  - eligibility_questions and intake_eligibility_responses (FR-021, FR-086).
 *  - case_transfers table (FR-024).
 *  - Row-Level Security on all new tables with baseline stub policies.
 *  - Updates data classification catalog with highly_restricted / confidential tiers.
 * 
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  // 1. Update cases table to support Annex B Canonical Statuses and Wait-list fields
  await knex.raw(`
    ALTER TABLE cases
      ADD COLUMN IF NOT EXISTS waitlist_reason TEXT,
      ADD COLUMN IF NOT EXISTS waitlist_review_date DATE;
  `);

  // Convert status column type if needed and apply Annex B constraint
  await knex.raw(`
    ALTER TABLE cases ALTER COLUMN status TYPE VARCHAR(50);
    ALTER TABLE cases DROP CONSTRAINT IF EXISTS chk_cases_canonical_status;
    ALTER TABLE cases ADD CONSTRAINT chk_cases_canonical_status CHECK (
      status IN (
        'Intake received',
        'Eligibility review',
        'Wait-listed',
        'Assessment',
        'Active support',
        'Review due',
        'Pending transfer',
        'Pending closure',
        'Closed',
        'Reopened',
        'Archived'
      )
    );
  `);

  // Enforce wait-listed prerequisites per Annex B definition
  await knex.raw(`
    ALTER TABLE cases DROP CONSTRAINT IF EXISTS chk_case_waitlist;
    ALTER TABLE cases ADD CONSTRAINT chk_case_waitlist CHECK (
      status != 'Wait-listed' OR (waitlist_reason IS NOT NULL AND waitlist_review_date IS NOT NULL)
    );
  `);

  // 2. Intakes Table (FR-020, FR-022)
  await knex.raw(`
    CREATE TABLE intakes (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      intake_number VARCHAR(100) UNIQUE NOT NULL,
      participant_id UUID NOT NULL REFERENCES participants(id) ON DELETE RESTRICT,
      programme_stream programme_stream_enum NOT NULL,
      referral_source VARCHAR(100) NOT NULL,
      presenting_concern TEXT NOT NULL,
      urgency VARCHAR(50) NOT NULL DEFAULT 'medium',
      community VARCHAR(100) NOT NULL,
      ward VARCHAR(100) NOT NULL,
      district VARCHAR(100) NOT NULL,
      province VARCHAR(100) NOT NULL,
      referring_party_name VARCHAR(255),
      referring_party_organization VARCHAR(255),
      referring_party_contact VARCHAR(255),
      status VARCHAR(50) NOT NULL DEFAULT 'Intake received',
      decision VARCHAR(50),
      decision_reason TEXT,
      decision_date TIMESTAMPTZ,
      decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
      waitlist_review_date DATE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_intake_urgency CHECK (
        urgency IN ('low', 'medium', 'high', 'emergency_crisis')
      ),
      CONSTRAINT chk_intake_decision CHECK (
        decision IS NULL OR decision IN ('accept', 'wait_list', 'redirect', 'decline', 'refer')
      ),
      CONSTRAINT chk_intake_waitlist CHECK (
        decision != 'wait_list' OR (decision_reason IS NOT NULL AND waitlist_review_date IS NOT NULL)
      )
    );
  `);

  await knex.raw(`CREATE INDEX idx_intakes_participant ON intakes(participant_id);`);
  await knex.raw(`CREATE INDEX idx_intakes_programme ON intakes(programme_stream);`);

  // 3. Configurable Eligibility Questions Table (FR-021, FR-086)
  await knex.raw(`
    CREATE TABLE eligibility_questions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      programme_stream programme_stream_enum NOT NULL,
      question_code VARCHAR(100) UNIQUE NOT NULL,
      question_text TEXT NOT NULL,
      question_type VARCHAR(50) NOT NULL DEFAULT 'boolean',
      options JSONB NOT NULL DEFAULT '[]'::jsonb,
      is_mandatory BOOLEAN NOT NULL DEFAULT true,
      expected_eligible_answer JSONB NOT NULL,
      active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  // 4. Intake Eligibility Responses Table
  await knex.raw(`
    CREATE TABLE intake_eligibility_responses (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      intake_id UUID NOT NULL REFERENCES intakes(id) ON DELETE CASCADE,
      question_id UUID NOT NULL REFERENCES eligibility_questions(id) ON DELETE RESTRICT,
      response_value JSONB NOT NULL,
      is_eligible BOOLEAN NOT NULL,
      notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT uq_intake_question UNIQUE (intake_id, question_id)
    );
  `);

  // 5. Case Transfers Table (FR-024)
  await knex.raw(`
    CREATE TABLE case_transfers (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      case_id UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      from_worker_id UUID REFERENCES users(id) ON DELETE SET NULL,
      to_worker_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      from_team VARCHAR(100),
      to_team VARCHAR(100) NOT NULL,
      from_location VARCHAR(100),
      to_location VARCHAR(100),
      handover_note TEXT NOT NULL,
      transfer_reason TEXT NOT NULL,
      supervisor_id UUID REFERENCES users(id) ON DELETE SET NULL,
      approval_status VARCHAR(50) NOT NULL DEFAULT 'pending',
      approved_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_transfer_status CHECK (
        approval_status IN ('pending', 'approved', 'rejected')
      )
    );
  `);

  // 6. Seed Configurable Eligibility Questions (FR-021)
  const initialQuestions = [
    // Child Father-Absence Stream
    {
      stream: 'child_father_absence',
      code: 'cfa_child_age_under_18',
      text: 'Is the subject child under 18 years of age at the time of intake?',
      type: 'boolean',
      options: ['true', 'false'],
      expected: true,
    },
    {
      stream: 'child_father_absence',
      code: 'cfa_father_absence_duration',
      text: 'Has the biological/legal father been absent, deceased, or non-contributing for 6 months or longer?',
      type: 'boolean',
      options: ['true', 'false'],
      expected: true,
    },
    {
      stream: 'child_father_absence',
      code: 'cfa_emotional_economic_impact',
      text: 'Is there documented emotional, behavioral, educational, or economic vulnerability resulting from parental absence?',
      type: 'boolean',
      options: ['true', 'false'],
      expected: true,
    },

    // Single-Mother Stream
    {
      stream: 'single_mother',
      code: 'sm_female_primary_caregiver',
      text: 'Is the participant a female single caregiver heading the household?',
      type: 'boolean',
      options: ['true', 'false'],
      expected: true,
    },
    {
      stream: 'single_mother',
      code: 'sm_dependent_children',
      text: 'Does the mother have one or more dependent children living in the household?',
      type: 'boolean',
      options: ['true', 'false'],
      expected: true,
    },
    {
      stream: 'single_mother',
      code: 'sm_socioeconomic_vulnerability',
      text: 'Does the household demonstrate severe livelihood, psychosocial, or housing vulnerability?',
      type: 'boolean',
      options: ['true', 'false'],
      expected: true,
    },
  ];

  for (const q of initialQuestions) {
    await knex.raw(`
      INSERT INTO eligibility_questions (
        programme_stream, question_code, question_text, question_type,
        options, expected_eligible_answer, active
      ) VALUES (
        ?::programme_stream_enum, ?, ?, ?,
        ?::jsonb, ?::jsonb, true
      )
      ON CONFLICT (question_code) DO NOTHING;
    `, [q.stream, q.code, q.text, q.type, JSON.stringify(q.options), JSON.stringify(q.expected)]);
  }

  // 7. Enable RLS and stub policies
  const newTables = [
    'intakes',
    'eligibility_questions',
    'intake_eligibility_responses',
    'case_transfers',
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

  // 8. Update Data Classification Catalog
  const classifications = [
    { table: 'intakes', column: null, tier: 'highly_restricted', rationale: 'Intake disclosures of family crisis and presenting vulnerability' },
    { table: 'intakes', column: 'presenting_concern', tier: 'highly_restricted', rationale: 'Narrative detail of child neglect, absence, or crisis' },
    { table: 'eligibility_questions', column: null, tier: 'internal', rationale: 'Configurable programme eligibility questionnaire' },
    { table: 'intake_eligibility_responses', column: null, tier: 'confidential', rationale: 'Vulnerability questionnaire responses' },
    { table: 'case_transfers', column: null, tier: 'highly_restricted', rationale: 'Caseworker handover notes detailing sensitive safeguarding progress' },
    { table: 'case_transfers', column: 'handover_note', tier: 'highly_restricted', rationale: 'Comprehensive caseworker narrative on client safety and progress' },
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
    'case_transfers',
    'intake_eligibility_responses',
    'eligibility_questions',
    'intakes',
  ];

  for (const table of newTables) {
    await knex.raw(`DROP TABLE IF EXISTS ${table} CASCADE;`);
  }

  await knex.raw(`
    ALTER TABLE cases
      DROP CONSTRAINT IF EXISTS chk_case_waitlist,
      DROP CONSTRAINT IF EXISTS chk_cases_canonical_status,
      DROP COLUMN IF EXISTS waitlist_reason,
      DROP COLUMN IF EXISTS waitlist_review_date;
  `);
};
