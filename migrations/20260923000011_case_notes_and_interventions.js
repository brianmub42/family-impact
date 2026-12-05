/**
 * Migration 11: Case Notes, Visits, Interventions, Locking & Amendments
 * 
 * Implements:
 *  - case_note_types (FR-038: configurable intervention types)
 *  - case_notes (FR-039, FR-040: required fields, structured 4-section documentation, locking)
 *  - case_note_amendments (FR-041: appended amendments post-lock)
 *  - case_note_supervisor_comments (BR-08: supervisor review channel without edit access to note body)
 *  - case_note_attachments (FR-042: evidence file attachments)
 *  - RLS enabled on all new tables with baseline stub policies.
 * 
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  // 1. Configurable Case Note Types (FR-038)
  await knex.raw(`
    CREATE TABLE case_note_types (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      code VARCHAR(50) UNIQUE NOT NULL,
      name VARCHAR(100) NOT NULL,
      description TEXT,
      requires_location BOOLEAN NOT NULL DEFAULT true,
      is_active BOOLEAN NOT NULL DEFAULT true,
      display_order INT NOT NULL DEFAULT 1,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  // Pre-seed canonical types
  await knex.raw(`
    INSERT INTO case_note_types (id, code, name, description, requires_location, display_order) VALUES
      ('c1000001-0000-0000-0000-000000000001', 'home_visit', 'Home Visit', 'Face-to-face visit at participant or caregiver residence', true, 1),
      ('c1000001-0000-0000-0000-000000000002', 'office_session', 'Office Session', 'In-person meeting at Family Impact centre or clinic', true, 2),
      ('c1000001-0000-0000-0000-000000000003', 'phone_call', 'Phone Call', 'Telephonic check-in or follow-up conversation', false, 3),
      ('c1000001-0000-0000-0000-000000000004', 'school_contact', 'School Contact', 'Direct engagement with school administration or teachers', true, 4),
      ('c1000001-0000-0000-0000-000000000005', 'counselling', 'Counselling Session', 'Structured one-on-one or group psychosocial counselling', true, 5),
      ('c1000001-0000-0000-0000-000000000006', 'mentoring', 'Mentoring Session', 'Community, peer, or father-figure mentorship interaction', true, 6),
      ('c1000001-0000-0000-0000-000000000007', 'workshop', 'Workshop / Group Activity', 'Group training, life-skills, or parenting workshop', true, 7),
      ('c1000001-0000-0000-0000-000000000008', 'other_intervention', 'Other Approved Intervention', 'Specialized casework engagement', false, 8);
  `);

  // 2. Case Notes Table (FR-039, FR-040, FR-041)
  await knex.raw(`
    CREATE TABLE case_notes (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      case_id UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      note_type_id UUID NOT NULL REFERENCES case_note_types(id) ON DELETE RESTRICT,
      note_date DATE NOT NULL DEFAULT CURRENT_DATE,
      location VARCHAR(255) NOT NULL,
      participants_present JSONB NOT NULL DEFAULT '[]'::jsonb,
      summary TEXT NOT NULL,
      factual_observations TEXT NOT NULL,
      participant_statements TEXT NOT NULL,
      professional_assessment TEXT NOT NULL,
      planned_action TEXT NOT NULL,
      risks_identified TEXT,
      next_steps TEXT,
      author_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      is_locked BOOLEAN NOT NULL DEFAULT false,
      locked_at TIMESTAMPTZ,
      lock_reason VARCHAR(100),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  await knex.raw(`CREATE INDEX idx_case_notes_case_id ON case_notes(case_id);`);
  await knex.raw(`CREATE INDEX idx_case_notes_author ON case_notes(author_id);`);
  await knex.raw(`CREATE INDEX idx_case_notes_date ON case_notes(note_date);`);
  await knex.raw(`CREATE INDEX idx_case_notes_locked ON case_notes(is_locked);`);

  // 3. Appended Amendments Table (FR-041)
  await knex.raw(`
    CREATE TABLE case_note_amendments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      case_note_id UUID NOT NULL REFERENCES case_notes(id) ON DELETE CASCADE,
      amendment_reason TEXT NOT NULL,
      amendment_text TEXT NOT NULL,
      author_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  await knex.raw(`CREATE INDEX idx_amendments_note_id ON case_note_amendments(case_note_id);`);

  // 4. Supervisor Review Channel Table (BR-08)
  await knex.raw(`
    CREATE TABLE case_note_supervisor_comments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      case_note_id UUID NOT NULL REFERENCES case_notes(id) ON DELETE CASCADE,
      supervisor_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      comment_type VARCHAR(50) NOT NULL DEFAULT 'supervisory_guidance',
      comment_text TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_supervisor_comment_type CHECK (
        comment_type IN ('supervisory_guidance', 'clarification_requested', 'safeguarding_directive', 'quality_review')
      )
    );
  `);

  await knex.raw(`CREATE INDEX idx_sup_comments_note_id ON case_note_supervisor_comments(case_note_id);`);

  // 5. Case Note Attachments Table (FR-042)
  await knex.raw(`
    CREATE TABLE case_note_attachments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      case_note_id UUID NOT NULL REFERENCES case_notes(id) ON DELETE CASCADE,
      file_name VARCHAR(255) NOT NULL,
      file_type VARCHAR(100) NOT NULL,
      file_size_bytes INT NOT NULL,
      file_hash VARCHAR(64) NOT NULL,
      storage_path TEXT NOT NULL,
      attachment_category VARCHAR(50) NOT NULL DEFAULT 'field_evidence',
      confidentiality_tier classification_tier_enum NOT NULL DEFAULT 'confidential',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_attachment_category CHECK (
        attachment_category IN ('field_evidence', 'school_report', 'medical_report', 'activity_sheet', 'photograph', 'other')
      )
    );
  `);

  await knex.raw(`CREATE INDEX idx_note_attachments_note_id ON case_note_attachments(case_note_id);`);

  // 6. Enable Row-Level Security & Stub Policies
  const newTables = [
    'case_note_types',
    'case_notes',
    'case_note_amendments',
    'case_note_supervisor_comments',
    'case_note_attachments',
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

  // 7. Register in Data Classification Catalog
  await knex.raw(`
    INSERT INTO data_classification_catalog (table_name, column_name, classification_tier, sensitivity_rationale)
    VALUES
      ('case_notes', 'factual_observations', 'confidential', 'Objective observations of vulnerable participant residence and behaviour'),
      ('case_notes', 'participant_statements', 'highly_restricted', 'Direct statements and disclosures by child or mother'),
      ('case_notes', 'professional_assessment', 'confidential', 'Caseworker clinical interpretation and safety analysis'),
      ('case_notes', 'risks_identified', 'highly_restricted', 'Documented safeguarding risks and child protection concerns'),
      ('case_note_amendments', 'amendment_text', 'confidential', 'Post-locking clinical amendments and additions'),
      ('case_note_supervisor_comments', 'comment_text', 'internal', 'Supervisor clinical feedback and directive notes'),
      ('case_note_attachments', 'storage_path', 'confidential', 'Attachment file system path for field evidence');
  `);

  // 8. Seed Case Note Permissions & Role Permissions
  await knex.raw(`
    INSERT INTO permissions (code, category, description) VALUES
      ('cases:edit_note', 'cases', 'Edit an authored case note before locking'),
      ('cases:add_supervisor_comment', 'cases', 'Add supervisor review comment to a case note'),
      ('cases:delete_note', 'cases', 'Delete case notes (Administrative only)')
    ON CONFLICT (code) DO NOTHING;

    INSERT INTO role_permissions (role_id, permission_id)
    SELECT r.id, p.id
    FROM roles r, permissions p
    WHERE p.code = 'cases:edit_note'
      AND r.code IN ('case_worker', 'case_supervisor', 'field_facilitator', 'safeguarding_focal_person')
    ON CONFLICT DO NOTHING;

    INSERT INTO role_permissions (role_id, permission_id)
    SELECT r.id, p.id
    FROM roles r, permissions p
    WHERE p.code = 'cases:add_supervisor_comment'
      AND r.code IN ('case_supervisor', 'safeguarding_focal_person', 'programme_manager', 'auditor')
    ON CONFLICT DO NOTHING;

    INSERT INTO role_permissions (role_id, permission_id)
    SELECT r.id, p.id
    FROM roles r, permissions p
    WHERE p.code = 'cases:delete_note'
      AND r.code = 'system_administrator'
    ON CONFLICT DO NOTHING;
  `);
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.down = async function (knex) {
  await knex.raw(`DROP TABLE IF EXISTS case_note_attachments CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS case_note_supervisor_comments CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS case_note_amendments CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS case_notes CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS case_note_types CASCADE;`);
};
