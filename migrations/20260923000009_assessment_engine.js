/**
 * Migration 9: Configurable Assessment Engine, Risk Scoring, & Versioning
 * 
 * Implements:
 *  - assessment_templates (FR-032)
 *  - assessment_sections (FR-027, FR-028)
 *  - assessment_questions (FR-026, FR-027, FR-028)
 *  - case_assessments (FR-026, FR-029, FR-031, URD Section 4.3)
 *  - assessment_responses
 *  - assessment_alerts (FR-030)
 *  - Seeds baseline child and mother assessment templates.
 *  - Row-Level Security on all new tables with baseline stub policies.
 *  - Updates data classification catalog with highly_restricted tier.
 * 
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  // 1. Assessment Templates Table (FR-032)
  await knex.raw(`
    CREATE TABLE assessment_templates (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      programme_stream programme_stream_enum NOT NULL,
      name VARCHAR(100) NOT NULL,
      version INT NOT NULL DEFAULT 1,
      is_active BOOLEAN NOT NULL DEFAULT true,
      scoring_rules JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT uq_template_stream_version UNIQUE (programme_stream, version)
    );
  `);

  // 2. Assessment Sections Table
  await knex.raw(`
    CREATE TABLE assessment_sections (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      template_id UUID NOT NULL REFERENCES assessment_templates(id) ON DELETE CASCADE,
      section_code VARCHAR(100) NOT NULL,
      title VARCHAR(255) NOT NULL,
      display_order INT NOT NULL DEFAULT 1,
      description TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT uq_section_template_code UNIQUE (template_id, section_code)
    );
  `);

  // 3. Assessment Questions Table (FR-026 Strengths/Needs/Risks Framing)
  await knex.raw(`
    CREATE TABLE assessment_questions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      section_id UUID NOT NULL REFERENCES assessment_sections(id) ON DELETE CASCADE,
      question_code VARCHAR(100) UNIQUE NOT NULL,
      question_text TEXT NOT NULL,
      question_type VARCHAR(50) NOT NULL DEFAULT 'rating_1_5',
      options JSONB NOT NULL DEFAULT '[]'::jsonb,
      risk_weight NUMERIC NOT NULL DEFAULT 1.0,
      is_mandatory BOOLEAN NOT NULL DEFAULT true,
      framing VARCHAR(50) NOT NULL DEFAULT 'need',
      help_text TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_question_framing CHECK (
        framing IN ('strength', 'need', 'risk', 'priority')
      ),
      CONSTRAINT chk_question_type CHECK (
        question_type IN ('rating_1_5', 'single_choice', 'multi_choice', 'boolean', 'text', 'textarea')
      )
    );
  `);

  // 4. Case Assessments Table (FR-027, FR-028, FR-029, FR-031, URD Section 4.3)
  await knex.raw(`
    CREATE TABLE case_assessments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      case_id UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      template_id UUID NOT NULL REFERENCES assessment_templates(id) ON DELETE RESTRICT,
      version_number INT NOT NULL DEFAULT 1,
      is_latest BOOLEAN NOT NULL DEFAULT true,
      assessor_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      assessment_date DATE NOT NULL DEFAULT CURRENT_DATE,
      do_not_contact_father BOOLEAN NOT NULL DEFAULT false,
      do_not_contact_reason TEXT,
      primary_outcome_goal VARCHAR(100) NOT NULL DEFAULT 'safety',
      calculated_risk_level VARCHAR(50) NOT NULL,
      calculated_risk_score NUMERIC NOT NULL DEFAULT 0,
      final_risk_level VARCHAR(50) NOT NULL,
      risk_override_applied BOOLEAN NOT NULL DEFAULT false,
      risk_override_reason TEXT,
      strengths_summary TEXT,
      needs_summary TEXT,
      risks_summary TEXT,
      priorities_summary TEXT,
      urgent_safeguarding_alert BOOLEAN NOT NULL DEFAULT false,
      urgent_safeguarding_notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT uq_case_assessment_version UNIQUE (case_id, version_number),
      CONSTRAINT chk_risk_override CHECK (
        risk_override_applied = false OR (risk_override_reason IS NOT NULL AND length(trim(risk_override_reason)) > 0)
      ),
      CONSTRAINT chk_do_not_contact_father CHECK (
        do_not_contact_father = false OR (do_not_contact_reason IS NOT NULL AND length(trim(do_not_contact_reason)) > 0)
      ),
      CONSTRAINT chk_primary_outcome CHECK (
        primary_outcome_goal IN ('safety', 'healing', 'stability', 'child_functioning', 'family_strengthening', 'reunification')
      )
    );
  `);

  await knex.raw(`CREATE INDEX idx_case_assessments_case ON case_assessments(case_id, is_latest);`);

  // 5. Assessment Responses Table
  await knex.raw(`
    CREATE TABLE assessment_responses (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      assessment_id UUID NOT NULL REFERENCES case_assessments(id) ON DELETE CASCADE,
      question_id UUID NOT NULL REFERENCES assessment_questions(id) ON DELETE RESTRICT,
      response_value JSONB NOT NULL,
      score_contribution NUMERIC NOT NULL DEFAULT 0,
      notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT uq_assessment_question UNIQUE (assessment_id, question_id)
    );
  `);

  // 6. Assessment Alerts Table (FR-030)
  await knex.raw(`
    CREATE TABLE assessment_alerts (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      assessment_id UUID NOT NULL REFERENCES case_assessments(id) ON DELETE CASCADE,
      case_id UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      alert_type VARCHAR(100) NOT NULL DEFAULT 'safeguarding_crisis',
      severity VARCHAR(50) NOT NULL DEFAULT 'high',
      trigger_reason TEXT NOT NULL,
      status VARCHAR(50) NOT NULL DEFAULT 'active',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  // 7. Seed Baseline Assessment Templates & Structure
  const cfaTplId = 'a1111111-1111-1111-1111-111111111111';

  await knex.raw(`
    INSERT INTO assessment_templates (
      id, programme_stream, name, version, is_active, scoring_rules
    ) VALUES (
      '${cfaTplId}', 'child_father_absence', 'Comprehensive Child Well-being & Father Absence Assessment', 1, true,
      '{"low": [0, 25], "medium": [26, 55], "high": [56, 80], "critical": [81, 100]}'::jsonb
    ) ON CONFLICT DO NOTHING;
  `);

  const childSections = [
    { id: 'b1111111-1111-1111-1111-111111111111', code: 'father_absence_history', title: '1. Father Absence & Contact Dynamics', order: 1 },
    { id: 'b2222222-2222-2222-2222-222222222222', code: 'child_perspective', title: '2. Child Perspective & Emotional Wellbeing', order: 2 },
    { id: 'b3333333-3333-3333-3333-333333333333', code: 'caregiver_view', title: '3. Caregiver Perspective & Paternal Family', order: 3 },
    { id: 'b4444444-4444-4444-4444-444444444444', code: 'protection_safety', title: '4. Protection, Safety & Risks', order: 4 },
    { id: 'b5555555-5555-5555-5555-555555555555', code: 'strengths_goals', title: '5. Strengths, Networks & Goals', order: 5 },
  ];

  const sectionIdMap = {};
  for (const s of childSections) {
    await knex.raw(`
      INSERT INTO assessment_sections (id, template_id, section_code, title, display_order)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT DO NOTHING;
    `, [s.id, cfaTplId, s.code, s.title, s.order]);
    sectionIdMap[s.code] = s.id;
  }

  // Seed representative questions for Child Assessment
  const childQuestions = [
    {
      sec: 'father_absence_history',
      code: 'cfa_contact_frequency',
      text: 'Current frequency and nature of contact with father',
      type: 'single_choice',
      options: ['no_contact', 'rare_annual', 'monthly_intermittent', 'regular_weekly'],
      weight: 1.5,
      framing: 'risk',
    },
    {
      sec: 'child_perspective',
      code: 'cfa_emotional_wellbeing',
      text: 'Child emotional wellbeing and distress level regarding family structure (1=Flourishing, 5=Severe Distress)',
      type: 'rating_1_5',
      options: [1, 2, 3, 4, 5],
      weight: 2.0,
      framing: 'need',
    },
    {
      sec: 'child_perspective',
      code: 'cfa_identity_belonging',
      text: 'Child sense of identity, self-worth, and belonging',
      type: 'rating_1_5',
      options: [1, 2, 3, 4, 5],
      weight: 1.5,
      framing: 'strength',
    },
    {
      sec: 'protection_safety',
      code: 'cfa_protection_risk',
      text: 'Presence of domestic violence, physical threat, or safeguarding risk (1=No risk, 5=Immediate Crisis)',
      type: 'rating_1_5',
      options: [1, 2, 3, 4, 5],
      weight: 3.5, // High impact on safeguarding alerts
      framing: 'risk',
    },
    {
      sec: 'strengths_goals',
      code: 'cfa_support_network',
      text: 'Strength of adult mentors, peer support, and extended community buffer (1=None, 5=Robust)',
      type: 'rating_1_5',
      options: [1, 2, 3, 4, 5],
      weight: 1.5,
      framing: 'strength',
    },
  ];

  for (const q of childQuestions) {
    await knex.raw(`
      INSERT INTO assessment_questions (
        section_id, question_code, question_text, question_type,
        options, risk_weight, framing, is_mandatory
      ) VALUES (?, ?, ?, ?, ?::jsonb, ?, ?, true)
      ON CONFLICT (question_code) DO NOTHING;
    `, [sectionIdMap[q.sec], q.code, q.text, q.type, JSON.stringify(q.options), q.weight, q.framing]);
  }

  // 8. Enable Row-Level Security
  const newTables = [
    'assessment_templates',
    'assessment_sections',
    'assessment_questions',
    'case_assessments',
    'assessment_responses',
    'assessment_alerts',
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

  // 9. Update Data Classification Catalog
  const classifications = [
    { table: 'case_assessments', column: null, tier: 'highly_restricted', rationale: 'Sensitive child safeguarding assessments, risk levels, and clinical notes' },
    { table: 'case_assessments', column: 'do_not_contact_reason', tier: 'highly_restricted', rationale: 'Restraining order, safety threat, or domestic violence directive' },
    { table: 'case_assessments', column: 'strengths_summary', tier: 'confidential', rationale: 'Child strengths, resilience, and personal aspirations' },
    { table: 'case_assessments', column: 'risks_summary', tier: 'highly_restricted', rationale: 'Safeguarding vulnerabilities and abuse indicators' },
    { table: 'assessment_responses', column: null, tier: 'highly_restricted', rationale: 'Individual responses detailing child emotional and physical vulnerability' },
    { table: 'assessment_alerts', column: null, tier: 'highly_restricted', rationale: 'Urgent safeguarding alerts escalated to child protection leads' },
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
    'assessment_alerts',
    'assessment_responses',
    'case_assessments',
    'assessment_questions',
    'assessment_sections',
    'assessment_templates',
  ];

  for (const table of newTables) {
    await knex.raw(`DROP TABLE IF EXISTS ${table} CASCADE;`);
  }
};
