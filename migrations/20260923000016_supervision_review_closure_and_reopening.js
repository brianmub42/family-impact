/**
 * Migration 16: Supervision, Decision Approvals, Completeness, Reviews, Closure & Reopening
 * 
 * Implements:
 *  - supervision_sessions (FR-064: documented supervisor sessions, actions, follow-up dates)
 *  - supervisor_approvals (FR-065: generic approval gate for high-risk decisions, closures, reopenings)
 *  - case_closures (FR-070, FR-071, BR-07: simultaneous 5-field closure with supervisor approval & BR-07 override)
 *  - case_reopenings (FR-072: authorised reopening flow with documented reason & approval)
 *  - case_reviews (FR-068, FR-069: periodic reviews updating case plans)
 *  - RLS enabled on all new tables with baseline stub policies.
 * 
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  // 1. Supervision Sessions (FR-064)
  await knex.raw(`
    CREATE TABLE supervision_sessions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      case_id UUID REFERENCES cases(id) ON DELETE CASCADE,
      supervisor_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      worker_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      session_date DATE NOT NULL DEFAULT CURRENT_DATE,
      discussion_summary TEXT NOT NULL,
      agreed_actions TEXT NOT NULL,
      follow_up_date DATE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  await knex.raw(`CREATE INDEX idx_supervision_case ON supervision_sessions(case_id);`);
  await knex.raw(`CREATE INDEX idx_supervision_supervisor ON supervision_sessions(supervisor_id);`);
  await knex.raw(`CREATE INDEX idx_supervision_worker ON supervision_sessions(worker_id);`);

  // 2. Supervisor Approvals - Generic Approval Gate (FR-065)
  await knex.raw(`
    CREATE TABLE supervisor_approvals (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      entity_type VARCHAR(50) NOT NULL,
      entity_id UUID NOT NULL,
      case_id UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      decision_type VARCHAR(50) NOT NULL,
      requested_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
      approval_date TIMESTAMPTZ,
      approval_notes TEXT,
      rejection_reason TEXT,
      exception_reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_approval_status CHECK (
        status IN ('pending', 'approved', 'rejected')
      )
    );
  `);

  await knex.raw(`CREATE INDEX idx_approvals_case ON supervisor_approvals(case_id);`);
  await knex.raw(`CREATE INDEX idx_approvals_status ON supervisor_approvals(status);`);

  // 3. Case Closures (FR-070, FR-071, BR-07)
  await knex.raw(`
    CREATE TABLE case_closures (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      case_id UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      closure_reason VARCHAR(50) NOT NULL,
      other_reason_detail TEXT,
      casework_summary TEXT NOT NULL,
      outcome_status VARCHAR(100) NOT NULL,
      unresolved_needs TEXT,
      aftercare_referral_plan TEXT NOT NULL,
      supervisor_approval_id UUID NOT NULL REFERENCES supervisor_approvals(id) ON DELETE RESTRICT,
      supervisor_override_applied BOOLEAN NOT NULL DEFAULT false,
      supervisor_override_reason TEXT,
      closed_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      closed_date DATE NOT NULL DEFAULT CURRENT_DATE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_closure_reason CHECK (
        closure_reason IN (
          'goals_achieved',
          'transferred',
          'disengaged',
          'relocated',
          'no_longer_eligible',
          'deceased',
          'duplicate',
          'other'
        )
      ),
      CONSTRAINT chk_other_reason CHECK (
        closure_reason != 'other' OR (other_reason_detail IS NOT NULL AND length(trim(other_reason_detail)) > 0)
      )
    );
  `);

  await knex.raw(`CREATE INDEX idx_case_closures_case ON case_closures(case_id);`);

  // 4. Case Reopenings (FR-072)
  await knex.raw(`
    CREATE TABLE case_reopenings (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      case_id UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      reopening_reason TEXT NOT NULL,
      requested_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      approved_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      approved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      new_review_due_date DATE NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  await knex.raw(`CREATE INDEX idx_case_reopenings_case ON case_reopenings(case_id);`);

  // 5. Case Reviews (FR-068, FR-069)
  await knex.raw(`
    CREATE TABLE case_reviews (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      case_id UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      prior_case_plan_id UUID REFERENCES case_plans(id) ON DELETE SET NULL,
      updated_case_plan_id UUID REFERENCES case_plans(id) ON DELETE SET NULL,
      review_date DATE NOT NULL DEFAULT CURRENT_DATE,
      review_type VARCHAR(50) NOT NULL DEFAULT 'periodic',
      goals_progress_summary TEXT NOT NULL,
      services_delivered_summary TEXT NOT NULL,
      participant_feedback TEXT NOT NULL,
      outcomes_achieved_summary TEXT NOT NULL,
      next_review_due_date DATE NOT NULL,
      conducted_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_review_type CHECK (
        review_type IN ('periodic', 'critical_incident', 'transition', 'unplanned')
      )
    );
  `);

  await knex.raw(`CREATE INDEX idx_case_reviews_case ON case_reviews(case_id);`);

  // 6. Enable Row-Level Security & Stub Policies
  const newTables = [
    'supervision_sessions',
    'supervisor_approvals',
    'case_closures',
    'case_reopenings',
    'case_reviews',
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
  await knex.raw(`DROP TABLE IF EXISTS case_reviews CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS case_reopenings CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS case_closures CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS supervisor_approvals CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS supervision_sessions CASCADE;`);
};
