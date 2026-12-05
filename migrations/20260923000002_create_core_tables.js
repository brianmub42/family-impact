/**
 * Migration 2: Create Core Entities
 * 
 * Creates:
 *  - users
 *  - participants
 *  - households
 *  - household_membership
 *  - relationships
 *  - cases
 *  - audit_events
 * 
 * Guarantees:
 *  - All primary keys are UUIDs using gen_random_uuid().
 *  - Every table includes created_at, updated_at, and created_by.
 * 
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  // 1. users
  await knex.raw(`
    CREATE TABLE users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name VARCHAR(255) NOT NULL,
      email VARCHAR(255) UNIQUE NOT NULL,
      role VARCHAR(100) NOT NULL,
      team VARCHAR(100) NOT NULL,
      programme_scope VARCHAR(100) NOT NULL,
      geography_scope VARCHAR(100) NOT NULL,
      status user_status_enum NOT NULL DEFAULT 'active',
      mfa_enabled BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  // 2. participants
  await knex.raw(`
    CREATE TABLE participants (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      unique_participant_number VARCHAR(100) UNIQUE NOT NULL,
      names VARCHAR(255) NOT NULL,
      preferred_name VARCHAR(100),
      sex VARCHAR(20) NOT NULL,
      date_of_birth DATE,
      estimated_age INTEGER,
      contact_details JSONB NOT NULL DEFAULT '{}'::jsonb,
      communication_preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
      safe_contact_restrictions JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_participant_dob_or_age CHECK (
        date_of_birth IS NOT NULL OR estimated_age IS NOT NULL
      )
    );
  `);

  // 3. households
  await knex.raw(`
    CREATE TABLE households (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      primary_caregiver_id UUID REFERENCES participants(id) ON DELETE SET NULL,
      community VARCHAR(100) NOT NULL,
      ward VARCHAR(100) NOT NULL,
      district VARCHAR(100) NOT NULL,
      province VARCHAR(100) NOT NULL,
      housing_summary TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  // 4. household_membership
  await knex.raw(`
    CREATE TABLE household_membership (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      household_id UUID NOT NULL REFERENCES households(id) ON DELETE RESTRICT,
      participant_id UUID NOT NULL REFERENCES participants(id) ON DELETE RESTRICT,
      relationship_type VARCHAR(100) NOT NULL,
      start_date DATE NOT NULL DEFAULT CURRENT_DATE,
      end_date DATE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_membership_date_range CHECK (
        end_date IS NULL OR end_date >= start_date
      )
    );
  `);

  // 5. relationships
  await knex.raw(`
    CREATE TABLE relationships (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      participant_id_a UUID NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
      participant_id_b UUID NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
      relationship_type VARCHAR(100) NOT NULL,
      living_together BOOLEAN NOT NULL DEFAULT false,
      legal_caregiving_responsibility BOOLEAN NOT NULL DEFAULT false,
      contact_frequency VARCHAR(100),
      relationship_quality VARCHAR(100),
      safe_contact_restriction TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_distinct_participants CHECK (participant_id_a <> participant_id_b)
    );
  `);

  // 6. cases
  await knex.raw(`
    CREATE TABLE cases (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      participant_id UUID NOT NULL REFERENCES participants(id) ON DELETE RESTRICT,
      programme_stream programme_stream_enum NOT NULL,
      case_number VARCHAR(100) UNIQUE NOT NULL,
      status case_status_enum NOT NULL DEFAULT 'open',
      assigned_worker_id UUID REFERENCES users(id) ON DELETE SET NULL,
      supervisor_id UUID REFERENCES users(id) ON DELETE SET NULL,
      opening_date DATE NOT NULL DEFAULT CURRENT_DATE,
      review_due_date DATE,
      risk_level risk_level_enum NOT NULL DEFAULT 'medium',
      closure_date DATE,
      closure_reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_case_dates CHECK (
        closure_date IS NULL OR closure_date >= opening_date
      )
    );
  `);

  // 7. audit_events
  await knex.raw(`
    CREATE TABLE audit_events (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      action_type VARCHAR(100) NOT NULL,
      entity_type VARCHAR(100) NOT NULL,
      entity_id VARCHAR(100) NOT NULL,
      timestamp TIMESTAMPTZ NOT NULL DEFAULT now(),
      device_session_id VARCHAR(255),
      details JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  // Helpful lookup indexes on foreign keys
  await knex.raw(`CREATE INDEX idx_participants_upn ON participants(unique_participant_number);`);
  await knex.raw(`CREATE INDEX idx_households_caregiver ON households(primary_caregiver_id);`);
  await knex.raw(`CREATE INDEX idx_household_membership_household ON household_membership(household_id);`);
  await knex.raw(`CREATE INDEX idx_household_membership_participant ON household_membership(participant_id);`);
  await knex.raw(`CREATE INDEX idx_relationships_pair ON relationships(participant_id_a, participant_id_b);`);
  await knex.raw(`CREATE INDEX idx_cases_participant ON cases(participant_id);`);
  await knex.raw(`CREATE INDEX idx_cases_assigned_worker ON cases(assigned_worker_id);`);
  await knex.raw(`CREATE INDEX idx_audit_events_entity ON audit_events(entity_type, entity_id);`);
  await knex.raw(`CREATE INDEX idx_audit_events_timestamp ON audit_events(timestamp);`);
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.down = async function (knex) {
  await knex.raw(`DROP TABLE IF EXISTS audit_events CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS cases CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS relationships CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS household_membership CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS households CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS participants CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS users CASCADE;`);
};
