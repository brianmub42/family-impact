/**
 * Migration 3: Enforce Business Rules & Audit Immutability
 * 
 * Implements:
 *  - BR-01: A participant belongs to exactly one CURRENT household (end_date IS NULL).
 *  - BR-01: Historical membership records can NEVER be deleted.
 *  - Audit Immutability: audit_events is strictly INSERT-ONLY (blocks UPDATE and DELETE).
 *  - Auto-updating updated_at timestamp triggers on all mutable entities.
 * 
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  // 1. BR-01: Partial unique index enforcing at most one current household per participant
  await knex.raw(`
    CREATE UNIQUE INDEX idx_household_membership_current_participant
    ON household_membership (participant_id)
    WHERE end_date IS NULL;
  `);

  // 2. BR-01: Deletion prohibition trigger on household_membership
  await knex.raw(`
    CREATE OR REPLACE FUNCTION fn_prevent_household_membership_deletion()
    RETURNS TRIGGER AS $$
    BEGIN
      RAISE EXCEPTION 'BR-01 Violation: Historical household membership records cannot be deleted. Set end_date to close membership instead.';
    END;
    $$ LANGUAGE plpgsql;
  `);

  await knex.raw(`
    CREATE TRIGGER trg_prevent_household_membership_deletion
    BEFORE DELETE ON household_membership
    FOR EACH ROW
    EXECUTE FUNCTION fn_prevent_household_membership_deletion();
  `);

  // 3. Audit Immutability: Prevent UPDATE or DELETE on audit_events
  await knex.raw(`
    CREATE OR REPLACE FUNCTION fn_prevent_audit_events_mutation()
    RETURNS TRIGGER AS $$
    BEGIN
      IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION 'Audit Immutability Violation: audit_events is append-only. Updates are prohibited.';
      ELSIF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Audit Immutability Violation: audit_events is append-only. Deletions are prohibited.';
      END IF;
      RETURN NULL;
    END;
    $$ LANGUAGE plpgsql;
  `);

  await knex.raw(`
    CREATE TRIGGER trg_prevent_audit_events_mutation
    BEFORE UPDATE OR DELETE ON audit_events
    FOR EACH ROW
    EXECUTE FUNCTION fn_prevent_audit_events_mutation();
  `);

  // Revoke UPDATE and DELETE privileges on audit_events from PUBLIC
  await knex.raw(`REVOKE UPDATE, DELETE ON audit_events FROM PUBLIC;`);

  // 4. updated_at automatic timestamp triggers
  await knex.raw(`
    CREATE OR REPLACE FUNCTION fn_update_timestamp()
    RETURNS TRIGGER AS $$
    BEGIN
      NEW.updated_at = now();
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;
  `);

  const mutableTables = [
    'users',
    'participants',
    'households',
    'household_membership',
    'relationships',
    'cases',
  ];

  for (const table of mutableTables) {
    await knex.raw(`
      CREATE TRIGGER trg_${table}_updated_at
      BEFORE UPDATE ON ${table}
      FOR EACH ROW
      EXECUTE FUNCTION fn_update_timestamp();
    `);
  }
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.down = async function (knex) {
  const mutableTables = [
    'users',
    'participants',
    'households',
    'household_membership',
    'relationships',
    'cases',
  ];

  for (const table of mutableTables) {
    await knex.raw(`DROP TRIGGER IF EXISTS trg_${table}_updated_at ON ${table};`);
  }

  await knex.raw(`DROP FUNCTION IF EXISTS fn_update_timestamp CASCADE;`);

  await knex.raw(`DROP TRIGGER IF EXISTS trg_prevent_audit_events_mutation ON audit_events;`);
  await knex.raw(`DROP FUNCTION IF EXISTS fn_prevent_audit_events_mutation CASCADE;`);

  await knex.raw(`DROP TRIGGER IF EXISTS trg_prevent_household_membership_deletion ON household_membership;`);
  await knex.raw(`DROP FUNCTION IF EXISTS fn_prevent_household_membership_deletion CASCADE;`);

  await knex.raw(`DROP INDEX IF EXISTS idx_household_membership_current_participant;`);
};
