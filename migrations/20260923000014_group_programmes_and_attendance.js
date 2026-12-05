/**
 * Migration 14: Group Programmes, Cohorts, Sessions, Attendance & Pre/Post Measures
 * 
 * Implements:
 *  - group_programmes (FR-054: cohorts, workshops, support groups linked to programme, location, facilitators)
 *  - group_sessions (FR-054: individual workshop sessions, dates, non-confidential reflections)
 *  - group_enrolments (FR-055: participant enrolment, completion status, drop-out reason)
 *  - group_session_attendance (FR-055, FR-056: attendance per session, confidentiality boundary)
 *  - group_outcome_measures (FR-057: pre/post outcome scoring linked to Annex C outcome domains)
 *  - Seeds group permissions and associates them to field_facilitator, case_worker, case_supervisor, programme_manager
 *  - RLS enabled on all new tables with baseline stub policies.
 * 
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  // 1. Group Programmes (FR-054)
  await knex.raw(`
    CREATE TABLE group_programmes (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      code VARCHAR(50) UNIQUE NOT NULL,
      name VARCHAR(255) NOT NULL,
      description TEXT,
      programme_stream programme_stream_enum NOT NULL,
      location VARCHAR(255) NOT NULL,
      primary_facilitator_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      co_facilitator_id UUID REFERENCES users(id) ON DELETE SET NULL,
      start_date DATE NOT NULL,
      end_date DATE,
      status VARCHAR(30) NOT NULL DEFAULT 'planned',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_group_programme_status CHECK (
        status IN ('planned', 'active', 'completed', 'cancelled')
      )
    );
  `);

  await knex.raw(`CREATE INDEX idx_group_programmes_facilitator ON group_programmes(primary_facilitator_id);`);
  await knex.raw(`CREATE INDEX idx_group_programmes_stream ON group_programmes(programme_stream);`);

  // 2. Group Sessions (FR-054)
  await knex.raw(`
    CREATE TABLE group_sessions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      group_programme_id UUID NOT NULL REFERENCES group_programmes(id) ON DELETE CASCADE,
      session_number INT NOT NULL,
      title VARCHAR(255) NOT NULL,
      session_date DATE NOT NULL,
      start_time TIME,
      end_time TIME,
      location VARCHAR(255) NOT NULL,
      facilitator_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      general_session_notes TEXT,
      status VARCHAR(30) NOT NULL DEFAULT 'scheduled',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_group_session_status CHECK (
        status IN ('scheduled', 'in_progress', 'completed', 'cancelled')
      ),
      CONSTRAINT uq_programme_session UNIQUE (group_programme_id, session_number)
    );
  `);

  await knex.raw(`CREATE INDEX idx_group_sessions_programme ON group_sessions(group_programme_id);`);
  await knex.raw(`CREATE INDEX idx_group_sessions_date ON group_sessions(session_date);`);

  // 3. Group Enrolments (FR-055)
  await knex.raw(`
    CREATE TABLE group_enrolments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      group_programme_id UUID NOT NULL REFERENCES group_programmes(id) ON DELETE CASCADE,
      participant_id UUID NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
      case_id UUID REFERENCES cases(id) ON DELETE SET NULL,
      enrolment_date DATE NOT NULL DEFAULT CURRENT_DATE,
      completion_status VARCHAR(30) NOT NULL DEFAULT 'enrolled',
      completion_date DATE,
      drop_out_reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_enrolment_status CHECK (
        completion_status IN ('enrolled', 'in_progress', 'completed', 'dropped_out', 'transferred')
      ),
      CONSTRAINT chk_drop_out_reason CHECK (
        completion_status != 'dropped_out' OR (drop_out_reason IS NOT NULL AND length(trim(drop_out_reason)) > 0)
      ),
      CONSTRAINT uq_group_participant UNIQUE (group_programme_id, participant_id)
    );
  `);

  await knex.raw(`CREATE INDEX idx_group_enrolments_participant ON group_enrolments(participant_id);`);
  await knex.raw(`CREATE INDEX idx_group_enrolments_case ON group_enrolments(case_id);`);

  // 4. Group Session Attendance (FR-055, FR-056)
  await knex.raw(`
    CREATE TABLE group_session_attendance (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      session_id UUID NOT NULL REFERENCES group_sessions(id) ON DELETE CASCADE,
      enrolment_id UUID NOT NULL REFERENCES group_enrolments(id) ON DELETE CASCADE,
      participant_id UUID NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
      attendance_status VARCHAR(30) NOT NULL DEFAULT 'present',
      individual_participation_notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_attendance_status CHECK (
        attendance_status IN ('present', 'absent', 'excused', 'late')
      ),
      CONSTRAINT uq_session_participant_attendance UNIQUE (session_id, participant_id)
    );
  `);

  await knex.raw(`CREATE INDEX idx_attendance_session ON group_session_attendance(session_id);`);
  await knex.raw(`CREATE INDEX idx_attendance_participant ON group_session_attendance(participant_id);`);

  // 5. Group Outcome Measures (FR-057 - Linked to Annex C)
  await knex.raw(`
    CREATE TABLE group_outcome_measures (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      group_programme_id UUID NOT NULL REFERENCES group_programmes(id) ON DELETE CASCADE,
      participant_id UUID NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
      enrolment_id UUID NOT NULL REFERENCES group_enrolments(id) ON DELETE CASCADE,
      outcome_domain_id UUID REFERENCES outcome_domains(id) ON DELETE SET NULL,
      timing VARCHAR(20) NOT NULL,
      session_id UUID REFERENCES group_sessions(id) ON DELETE SET NULL,
      score NUMERIC NOT NULL,
      measure_instrument VARCHAR(100) NOT NULL,
      notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_outcome_timing CHECK (
        timing IN ('pre', 'post', 'session_pre', 'session_post')
      )
    );
  `);

  await knex.raw(`CREATE INDEX idx_group_outcomes_participant ON group_outcome_measures(participant_id);`);
  await knex.raw(`CREATE INDEX idx_group_outcomes_domain ON group_outcome_measures(outcome_domain_id);`);

  // 6. Seed Group Permissions
  const groupPerms = [
    { code: 'groups:read', category: 'groups', description: 'View group programmes and schedules' },
    { code: 'groups:write', category: 'groups', description: 'Create and update group programmes and sessions' },
    { code: 'groups:record_attendance', category: 'groups', description: 'Record participant session attendance' },
    { code: 'groups:record_measures', category: 'groups', description: 'Capture pre- and post-outcome measures' },
  ];

  for (const p of groupPerms) {
    await knex.raw(`
      INSERT INTO permissions (code, category, description)
      VALUES (?, ?, ?)
      ON CONFLICT (code) DO NOTHING;
    `, [p.code, p.category, p.description]);
  }

  // Assign group permissions to field_facilitator, case_worker, case_supervisor, programme_manager
  const rolesToUpdate = ['field_facilitator', 'case_worker', 'case_supervisor', 'programme_manager'];
  for (const roleCode of rolesToUpdate) {
    for (const p of groupPerms) {
      await knex.raw(`
        INSERT INTO role_permissions (role_id, permission_id)
        SELECT r.id, p.id FROM roles r, permissions p
        WHERE r.code = '${roleCode}' AND p.code = '${p.code}'
        ON CONFLICT DO NOTHING;
      `);
    }
  }

  // 7. Enable Row-Level Security & Stub Policies
  const newTables = [
    'group_programmes',
    'group_sessions',
    'group_enrolments',
    'group_session_attendance',
    'group_outcome_measures',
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
  await knex.raw(`DROP TABLE IF EXISTS group_outcome_measures CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS group_session_attendance CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS group_enrolments CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS group_sessions CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS group_programmes CASCADE;`);
};
