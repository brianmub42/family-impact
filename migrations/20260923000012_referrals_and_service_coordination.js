/**
 * Migration 12: Referrals & Service Coordination
 * 
 * Implements:
 *  - referral_partners (FR-044: configurable partner directory)
 *  - referrals (FR-045, FR-046: consent-gated referrals with minimum-necessary payload)
 *  - referral_status_history (FR-046: 8-status lifecycle tracking)
 *  - referral_partner_feedback (FR-047: isolated one-way partner feedback intake)
 *  - RLS enabled on all new tables with baseline stub policies.
 * 
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  // 1. Referral Partner Directory (FR-044)
  await knex.raw(`
    CREATE TABLE referral_partners (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name VARCHAR(150) NOT NULL,
      partner_type VARCHAR(100) NOT NULL,
      services_offered JSONB NOT NULL DEFAULT '[]'::jsonb,
      eligibility_criteria TEXT,
      locations JSONB NOT NULL DEFAULT '[]'::jsonb,
      contact_person VARCHAR(150),
      contact_phone VARCHAR(50),
      contact_email VARCHAR(150),
      physical_address TEXT,
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  // Pre-seed sample partner organizations
  await knex.raw(`
    INSERT INTO referral_partners (id, name, partner_type, services_offered, eligibility_criteria, locations, contact_person, contact_phone, contact_email, physical_address) VALUES
      ('c2000001-0000-0000-0000-000000000001', 'Highfield Community Health Clinic', 'health_clinic', '["general_health", "trauma_triage", "adolescent_health"]'::jsonb, 'Children aged 0-18 and single mothers resident in Highfield district', '["Harare", "Highfield"]'::jsonb, 'Sister Chitsike', '+263-242-661101', 'clinic@highfieldhealth.org.zw', 'Stand 402, Highfield, Harare'),
      ('c2000001-0000-0000-0000-000000000002', 'Legal Aid & Women Rights Trust', 'legal_aid', '["child_maintenance", "birth_registration", "inheritance_rights"]'::jsonb, 'Female single mothers seeking civil documentation or maintenance orders', '["Harare", "Chitungwiza"]'::jsonb, 'Advocate Moyo', '+263-242-772202', 'help@legalaidtrust.org.zw', '12 Nelson Mandela Ave, Harare'),
      ('c2000001-0000-0000-0000-000000000003', 'Grassroots Soccer Mentorship Trust', 'youth_mentorship', '["sports_mentorship", "life_skills", "male_role_model"]'::jsonb, 'Boys aged 9-17 experiencing absent fathers', '["Harare"]'::jsonb, 'Coach Dube', '+263-772-998877', 'info@grassrootsmentor.org.zw', 'Highfield Community Grounds, Harare'),
      ('c2000001-0000-0000-0000-000000000004', 'ChildLine Zimbabwe', 'child_protection', '["emergency_protection", "child_helpline", "counselling"]'::jsonb, 'Children subject to urgent safeguarding or abuse risks', '["National", "Harare"]'::jsonb, 'Help Desk Intake', '+263-800-3222', 'intake@childline.org.zw', '31 Frank Johnson Ave, Eastlea, Harare');
  `);

  // 2. Referrals Table (FR-045, FR-046)
  await knex.raw(`
    CREATE TABLE referrals (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      referral_number VARCHAR(50) UNIQUE NOT NULL,
      case_id UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      participant_id UUID NOT NULL REFERENCES participants(id) ON DELETE RESTRICT,
      partner_id UUID NOT NULL REFERENCES referral_partners(id) ON DELETE RESTRICT,
      consent_record_id UUID NOT NULL REFERENCES consent_records(id) ON DELETE RESTRICT,
      reason TEXT NOT NULL,
      urgency VARCHAR(20) NOT NULL DEFAULT 'medium',
      service_requested VARCHAR(150) NOT NULL,
      status VARCHAR(50) NOT NULL DEFAULT 'drafted',
      responsible_worker_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      follow_up_date DATE NOT NULL,
      consented_sharing_scope JSONB NOT NULL DEFAULT '[]'::jsonb,
      transmitted_data_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      sent_at TIMESTAMPTZ,
      closed_at TIMESTAMPTZ,
      closure_reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_referral_urgency CHECK (
        urgency IN ('low', 'medium', 'high', 'critical')
      ),
      CONSTRAINT chk_referral_status CHECK (
        status IN ('drafted', 'sent', 'accepted', 'appointment_made', 'service_received', 'declined', 'unsuccessful', 'closed')
      )
    );
  `);

  await knex.raw(`CREATE INDEX idx_referrals_case_id ON referrals(case_id);`);
  await knex.raw(`CREATE INDEX idx_referrals_participant ON referrals(participant_id);`);
  await knex.raw(`CREATE INDEX idx_referrals_partner ON referrals(partner_id);`);
  await knex.raw(`CREATE INDEX idx_referrals_status ON referrals(status);`);

  // 3. Referral Status History Table (FR-046)
  await knex.raw(`
    CREATE TABLE referral_status_history (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      referral_id UUID NOT NULL REFERENCES referrals(id) ON DELETE CASCADE,
      from_status VARCHAR(50),
      to_status VARCHAR(50) NOT NULL,
      transition_date TIMESTAMPTZ NOT NULL DEFAULT now(),
      transition_notes TEXT,
      actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  await knex.raw(`CREATE INDEX idx_ref_status_hist_ref_id ON referral_status_history(referral_id);`);

  // 4. Referral Partner Feedback Table (FR-047 - Isolated One-Way Intake)
  await knex.raw(`
    CREATE TABLE referral_partner_feedback (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      referral_id UUID NOT NULL REFERENCES referrals(id) ON DELETE CASCADE,
      feedback_date DATE NOT NULL DEFAULT CURRENT_DATE,
      partner_contact_name VARCHAR(150) NOT NULL,
      partner_contact_role VARCHAR(100),
      outcome_status VARCHAR(50) NOT NULL,
      service_date DATE,
      feedback_notes TEXT NOT NULL,
      next_steps TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_feedback_outcome_status CHECK (
        outcome_status IN ('accepted', 'service_delivered', 'appointment_missed', 'declined', 'ineligible', 'ongoing')
      )
    );
  `);

  await knex.raw(`CREATE INDEX idx_ref_feedback_ref_id ON referral_partner_feedback(referral_id);`);

  // 5. Enable Row-Level Security & Stub Policies
  const newTables = [
    'referral_partners',
    'referrals',
    'referral_status_history',
    'referral_partner_feedback',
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

  // 6. Register in Data Classification Catalog
  await knex.raw(`
    INSERT INTO data_classification_catalog (table_name, column_name, classification_tier, sensitivity_rationale)
    VALUES
      ('referrals', 'transmitted_data_payload', 'confidential', 'External transmitted payload governed strictly by consent authorizations'),
      ('referrals', 'reason', 'confidential', 'Vulnerability justification for service coordination referral'),
      ('referral_partner_feedback', 'feedback_notes', 'confidential', 'Partner organization feedback regarding service delivery outcome');
  `);
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.down = async function (knex) {
  await knex.raw(`DROP TABLE IF EXISTS referral_partner_feedback CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS referral_status_history CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS referrals CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS referral_partners CASCADE;`);
};
