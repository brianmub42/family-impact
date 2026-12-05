/**
 * Migration 10: Case Planning, Participant-Specific Goals, & Annex C Outcome Domains
 * 
 * Implements:
 *  - outcome_domains (Annex C of source URD)
 *  - case_plans (FR-033, FR-035, FR-036, FR-037)
 *  - case_plan_goals (participant-specific, linked to outcome domains)
 *  - case_plan_actions (actionable steps, responsible parties, linked services)
 *  - case_plan_evidence_attachments (signatures, acknowledgements, scans)
 *  - view_overdue_case_plans (queryable overdue reviews and formulations)
 *  - RLS enabled on all new tables with baseline stub policies.
 * 
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  // 1. Outcome Domains Reference Table (Annex C of source URD)
  await knex.raw(`
    CREATE TABLE outcome_domains (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      code VARCHAR(50) UNIQUE NOT NULL,
      programme_stream programme_stream_enum NOT NULL,
      domain_name VARCHAR(150) NOT NULL,
      description TEXT,
      display_order INT NOT NULL DEFAULT 1,
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  // Seed Annex C Outcome Domains
  await knex.raw(`
    INSERT INTO outcome_domains (id, code, programme_stream, domain_name, description, display_order) VALUES
      ('d1000001-0000-0000-0000-000000000001', 'CHILD_EMOTIONAL_WELLBEING', 'child_father_absence', 'Children — emotional wellbeing', 'Emotional regulation, trauma processing, self-esteem, grief and absence coping', 1),
      ('d1000001-0000-0000-0000-000000000002', 'CHILD_IDENTITY_BELONGING', 'child_father_absence', 'Children — identity & belonging', 'Personal identity, heritage exploration, father-absence understanding, family belonging', 2),
      ('d1000001-0000-0000-0000-000000000003', 'CHILD_EDUCATION_LEARNING', 'child_father_absence', 'Children — education & school stability', 'School attendance, academic stability, tuition and learning materials support', 3),
      ('d1000001-0000-0000-0000-000000000004', 'CHILD_SAFETY_PROTECTION', 'child_father_absence', 'Children — safety & protection', 'Safe living environment, physical protection from abuse, neglect, and exploitation', 4),
      ('d1000001-0000-0000-0000-000000000005', 'CHILD_FAMILY_RELATIONSHIPS', 'child_father_absence', 'Children — family & paternal relationships', 'Caregiver relationship quality, healthy boundaries, paternal/extended family contact when safe', 5),
      ('d1000001-0000-0000-0000-000000000006', 'CHILD_PEER_COMMUNITY', 'child_father_absence', 'Children — peer & community support', 'Pro-social peer networks, community mentorship, social inclusion', 6),
      ('d1000002-0000-0000-0000-000000000001', 'MOTHER_ECONOMIC_RESILIENCE', 'single_mother', 'Single mothers — economic resilience', 'Sustainable income, livelihood skills, savings discipline, household financial security', 1),
      ('d1000002-0000-0000-0000-000000000002', 'MOTHER_EMOTIONAL_HEALTH', 'single_mother', 'Single mothers — emotional wellbeing', 'Stress reduction, maternal mental health, coping strategies, psychosocial support groups', 2),
      ('d1000002-0000-0000-0000-000000000003', 'MOTHER_PARENTING_CAPACITY', 'single_mother', 'Single mothers — parenting capacity', 'Positive discipline, developmental understanding, mother-child communication', 3),
      ('d1000002-0000-0000-0000-000000000004', 'MOTHER_LEGAL_RIGHTS', 'single_mother', 'Single mothers — legal rights & maintenance', 'Child maintenance enforcement, civil documentation, birth certificates, inheritance rights', 4),
      ('d1000002-0000-0000-0000-000000000005', 'MOTHER_SUPPORT_NETWORKS', 'single_mother', 'Single mothers — community support networks', 'Peer support groups, faith-based support, communal childcare networks', 5),
      ('d1000002-0000-0000-0000-000000000006', 'MOTHER_SAFETY_PROTECTION', 'single_mother', 'Single mothers — safety & GBV protection', 'Protection from gender-based violence, safe housing, legal protection orders', 6);
  `);

  // 2. Case Plans Table (FR-033, FR-035, FR-036, FR-037)
  await knex.raw(`
    CREATE TABLE case_plans (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      case_id UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      assessment_id UUID NOT NULL REFERENCES case_assessments(id) ON DELETE RESTRICT,
      version_number INT NOT NULL DEFAULT 1,
      is_latest BOOLEAN NOT NULL DEFAULT true,
      parent_plan_id UUID REFERENCES case_plans(id) ON DELETE SET NULL,
      plan_status VARCHAR(50) NOT NULL DEFAULT 'active',
      formulation_date DATE NOT NULL DEFAULT CURRENT_DATE,
      target_review_date DATE NOT NULL,
      actual_review_date DATE,
      review_status VARCHAR(50) NOT NULL DEFAULT 'pending',
      responsible_worker_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      supervisor_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      overall_strengths_summary TEXT,
      overall_needs_summary TEXT,
      participant_agreement_status VARCHAR(50) NOT NULL DEFAULT 'fully_agreed',
      participant_agreement_notes TEXT,
      caregiver_agreement_status VARCHAR(50) NOT NULL DEFAULT 'fully_agreed',
      caregiver_agreement_notes TEXT,
      revision_reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT uq_case_plan_version UNIQUE (case_id, version_number),
      CONSTRAINT chk_plan_status CHECK (
        plan_status IN ('draft', 'active', 'revised', 'completed', 'closed')
      ),
      CONSTRAINT chk_review_status CHECK (
        review_status IN ('pending', 'in_progress', 'completed', 'overdue')
      ),
      CONSTRAINT chk_plan_participant_agreement CHECK (
        participant_agreement_status IN ('fully_agreed', 'partially_agreed', 'disagreed', 'not_consulted')
      ),
      CONSTRAINT chk_plan_caregiver_agreement CHECK (
        caregiver_agreement_status IN ('fully_agreed', 'partially_agreed', 'disagreed', 'not_applicable')
      ),
      CONSTRAINT chk_revision_reason CHECK (
        version_number = 1 OR (revision_reason IS NOT NULL AND trim(revision_reason) != '')
      )
    );
  `);

  await knex.raw(`CREATE INDEX idx_case_plans_case_latest ON case_plans(case_id, is_latest);`);
  await knex.raw(`CREATE INDEX idx_case_plans_worker ON case_plans(responsible_worker_id);`);
  await knex.raw(`CREATE INDEX idx_case_plans_supervisor ON case_plans(supervisor_id);`);
  await knex.raw(`CREATE INDEX idx_case_plans_review_date ON case_plans(target_review_date, review_status);`);

  // 3. Case Plan Goals Table (FR-033, FR-035)
  await knex.raw(`
    CREATE TABLE case_plan_goals (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      case_plan_id UUID NOT NULL REFERENCES case_plans(id) ON DELETE CASCADE,
      participant_id UUID NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
      outcome_domain_id UUID REFERENCES outcome_domains(id) ON DELETE RESTRICT,
      goal_description TEXT NOT NULL,
      goal_category VARCHAR(100),
      target_completion_date DATE NOT NULL,
      status VARCHAR(50) NOT NULL DEFAULT 'in_progress',
      participant_agreement_status VARCHAR(50) NOT NULL DEFAULT 'agreed',
      participant_disagreement_notes TEXT,
      priority VARCHAR(20) NOT NULL DEFAULT 'medium',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_goal_status CHECK (
        status IN ('not_started', 'in_progress', 'achieved', 'partially_achieved', 'discontinued')
      ),
      CONSTRAINT chk_goal_participant_agreement CHECK (
        participant_agreement_status IN ('agreed', 'disagreed', 'neutral', 'not_consulted')
      ),
      CONSTRAINT chk_goal_priority CHECK (
        priority IN ('low', 'medium', 'high', 'critical')
      )
    );
  `);

  await knex.raw(`CREATE INDEX idx_goals_plan_id ON case_plan_goals(case_plan_id);`);
  await knex.raw(`CREATE INDEX idx_goals_participant ON case_plan_goals(participant_id);`);
  await knex.raw(`CREATE INDEX idx_goals_domain ON case_plan_goals(outcome_domain_id);`);

  // 4. Case Plan Actions Table (FR-033)
  await knex.raw(`
    CREATE TABLE case_plan_actions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      case_plan_id UUID NOT NULL REFERENCES case_plans(id) ON DELETE CASCADE,
      goal_id UUID NOT NULL REFERENCES case_plan_goals(id) ON DELETE CASCADE,
      action_description TEXT NOT NULL,
      responsible_person_type VARCHAR(50) NOT NULL DEFAULT 'case_worker',
      responsible_person_name VARCHAR(150),
      responsible_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      target_date DATE NOT NULL,
      completion_date DATE,
      status VARCHAR(50) NOT NULL DEFAULT 'pending',
      linked_service_name VARCHAR(150),
      notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_action_resp_type CHECK (
        responsible_person_type IN ('case_worker', 'caregiver', 'participant', 'external_provider', 'school_official', 'other')
      ),
      CONSTRAINT chk_action_status CHECK (
        status IN ('pending', 'in_progress', 'completed', 'cancelled')
      )
    );
  `);

  await knex.raw(`CREATE INDEX idx_actions_goal_id ON case_plan_actions(goal_id);`);
  await knex.raw(`CREATE INDEX idx_actions_plan_id ON case_plan_actions(case_plan_id);`);

  // 5. Case Plan Evidence Attachments Table (FR-035 - Reusing Step 4 Pattern)
  await knex.raw(`
    CREATE TABLE case_plan_evidence_attachments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      case_plan_id UUID NOT NULL REFERENCES case_plans(id) ON DELETE CASCADE,
      evidence_type VARCHAR(50) NOT NULL,
      file_name VARCHAR(255) NOT NULL,
      file_type VARCHAR(100) NOT NULL,
      file_size_bytes INT,
      file_hash VARCHAR(64),
      storage_path TEXT NOT NULL,
      signed_by_name VARCHAR(150),
      signed_by_role VARCHAR(50),
      signature_date DATE NOT NULL DEFAULT CURRENT_DATE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_plan_evidence_type CHECK (
        evidence_type IN ('signed_plan_scan', 'photograph_of_plan', 'audio_recording', 'digital_acknowledgement_receipt')
      ),
      CONSTRAINT chk_plan_signed_by_role CHECK (
        signed_by_role IN ('participant', 'caregiver', 'witness', 'worker', 'supervisor')
      )
    );
  `);

  await knex.raw(`CREATE INDEX idx_plan_evidence_plan_id ON case_plan_evidence_attachments(case_plan_id);`);

  // 6. Overdue Plans Queryable View (FR-037)
  await knex.raw(`
    CREATE OR REPLACE VIEW view_overdue_case_plans AS
    SELECT 
      cp.id AS plan_id,
      cp.case_id,
      c.case_number,
      c.status AS case_status,
      cp.version_number,
      cp.responsible_worker_id,
      u_worker.name AS responsible_worker_name,
      cp.supervisor_id,
      u_super.name AS supervisor_name,
      cp.target_review_date,
      cp.actual_review_date,
      cp.review_status,
      CURRENT_DATE - cp.target_review_date AS days_overdue,
      'review_overdue'::text AS overdue_type
    FROM case_plans cp
    JOIN cases c ON cp.case_id = c.id
    JOIN users u_worker ON cp.responsible_worker_id = u_worker.id
    JOIN users u_super ON cp.supervisor_id = u_super.id
    WHERE cp.is_latest = true
      AND cp.plan_status = 'active'
      AND cp.target_review_date < CURRENT_DATE
      AND (cp.actual_review_date IS NULL OR cp.review_status != 'completed')
      AND c.status NOT IN ('Closed', 'Archived');
  `);

  // 7. Enable Row-Level Security & Stub Policies
  const newTables = [
    'outcome_domains',
    'case_plans',
    'case_plan_goals',
    'case_plan_actions',
    'case_plan_evidence_attachments'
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

  // 8. Register in Data Classification Catalog
  await knex.raw(`
    INSERT INTO data_classification_catalog (table_name, column_name, classification_tier, sensitivity_rationale)
    VALUES
      ('case_plans', 'overall_needs_summary', 'highly_restricted', 'Case narrative and identified vulnerable needs'),
      ('case_plans', 'revision_reason', 'confidential', 'Audit justification for casework alterations'),
      ('case_plan_goals', 'goal_description', 'confidential', 'Specific goals set for vulnerable participant'),
      ('case_plan_goals', 'participant_disagreement_notes', 'highly_restricted', 'Preserved record of participant dissenting views'),
      ('case_plan_evidence_attachments', 'storage_path', 'confidential', 'Digital signature and plan scan evidence');
  `);
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.down = async function (knex) {
  await knex.raw(`DROP VIEW IF EXISTS view_overdue_case_plans CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS case_plan_evidence_attachments CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS case_plan_actions CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS case_plan_goals CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS case_plans CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS outcome_domains CASCADE;`);
};
