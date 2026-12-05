/**
 * Migration 15: Safeguarding Records, Incidents, Alert Routing & Responses
 * 
 * Implements:
 *  - safeguarding_records (FR-058, FR-061, BR-04, BR-05, BR-06: structurally separate from ordinary case notes)
 *  - safeguarding_responses (FR-060: timestamped safety actions, referrals, escalations, closures)
 *  - RLS enabled on all new tables with baseline stub policies.
 * 
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  // 1. Safeguarding Records Table (FR-058, FR-061, BR-05)
  await knex.raw(`
    CREATE TABLE safeguarding_records (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      incident_number VARCHAR(50) UNIQUE NOT NULL,
      case_id UUID REFERENCES cases(id) ON DELETE CASCADE,
      participant_id UUID NOT NULL REFERENCES participants(id) ON DELETE RESTRICT,
      incident_type VARCHAR(50) NOT NULL,
      severity_level VARCHAR(20) NOT NULL,
      is_enhanced_confidentiality BOOLEAN NOT NULL DEFAULT false,
      incident_date DATE NOT NULL,
      incident_summary TEXT NOT NULL,
      incident_details TEXT NOT NULL,
      assigned_responsible_person_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      supervisor_or_focal_person_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      next_action_date DATE NOT NULL,
      status VARCHAR(30) NOT NULL DEFAULT 'open',
      acknowledged_at TIMESTAMPTZ,
      acknowledged_by UUID REFERENCES users(id) ON DELETE SET NULL,
      closure_approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
      closure_approval_date TIMESTAMPTZ,
      closure_reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_safeguarding_severity CHECK (
        severity_level IN ('critical', 'high', 'moderate', 'low_watch')
      ),
      CONSTRAINT chk_safeguarding_status CHECK (
        status IN ('open', 'acknowledged', 'investigating', 'action_taken', 'closed')
      ),
      CONSTRAINT chk_safeguarding_closure CHECK (
        status != 'closed' OR (closure_approved_by IS NOT NULL AND closure_reason IS NOT NULL AND length(trim(closure_reason)) > 0)
      )
    );
  `);

  await knex.raw(`CREATE INDEX idx_safeguarding_participant ON safeguarding_records(participant_id);`);
  await knex.raw(`CREATE INDEX idx_safeguarding_case ON safeguarding_records(case_id);`);
  await knex.raw(`CREATE INDEX idx_safeguarding_severity ON safeguarding_records(severity_level);`);
  await knex.raw(`CREATE INDEX idx_safeguarding_focal_person ON safeguarding_records(supervisor_or_focal_person_id);`);
  await knex.raw(`CREATE INDEX idx_safeguarding_enhanced ON safeguarding_records(is_enhanced_confidentiality);`);

  // 2. Safeguarding Responses Table (FR-060)
  await knex.raw(`
    CREATE TABLE safeguarding_responses (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      safeguarding_record_id UUID NOT NULL REFERENCES safeguarding_records(id) ON DELETE CASCADE,
      response_type VARCHAR(50) NOT NULL,
      action_taken TEXT NOT NULL,
      action_timestamp TIMESTAMPTZ NOT NULL DEFAULT now(),
      statutory_agency_notified VARCHAR(100),
      outcome_notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_safeguarding_response_type CHECK (
        response_type IN (
          'immediate_safety_action',
          'medical_referral',
          'legal_police_notification',
          'statutory_referral',
          'protective_placement',
          'counselling_intervention',
          'case_decision',
          'follow_up_review',
          'acknowledgement'
        )
      )
    );
  `);

  await knex.raw(`CREATE INDEX idx_safeguarding_resp_record ON safeguarding_responses(safeguarding_record_id);`);
  await knex.raw(`CREATE INDEX idx_safeguarding_resp_time ON safeguarding_responses(action_timestamp);`);

  // 3. Enable Row-Level Security & Stub Policies
  const newTables = [
    'safeguarding_records',
    'safeguarding_responses',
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
};

exports.down = async function (knex) {
  await knex.raw(`DROP TABLE IF EXISTS safeguarding_responses CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS safeguarding_records CASCADE;`);
};
