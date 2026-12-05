/**
 * Migration 6: Registration Extensions, Location Hierarchy, & Uncertain Data Support
 * 
 * Implements:
 *  - Unique household identifier on households (FR-008).
 *  - Current and usual residence, household composition (FR-011).
 *  - Uncertain demographic data support (dob_certainty, demographic_metadata) (FR-012).
 *  - Relaxed DOB check constraint allowing unknown/declined certainty without inventing dummy values.
 *  - Standardized relationship types check constraint on relationships (FR-010).
 *  - Update data classification catalog with new attributes.
 * 
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  // 1. Households: Unique household identifier, residence, and composition
  await knex.raw(`
    ALTER TABLE households
      ADD COLUMN IF NOT EXISTS unique_household_number VARCHAR(100) UNIQUE,
      ADD COLUMN IF NOT EXISTS current_residence TEXT,
      ADD COLUMN IF NOT EXISTS usual_residence TEXT,
      ADD COLUMN IF NOT EXISTS household_composition JSONB NOT NULL DEFAULT '{}'::jsonb;
  `);

  // 2. Participants: Uncertain demographic data support
  await knex.raw(`
    ALTER TABLE participants
      ADD COLUMN IF NOT EXISTS dob_certainty VARCHAR(30) NOT NULL DEFAULT 'known',
      ADD COLUMN IF NOT EXISTS demographic_metadata JSONB NOT NULL DEFAULT '{}'::jsonb;
  `);

  // 3. Relax DOB/Age check constraint to support uncertain data (FR-012)
  await knex.raw(`
    ALTER TABLE participants DROP CONSTRAINT IF EXISTS chk_participant_dob_or_age;
    ALTER TABLE participants ADD CONSTRAINT chk_participant_dob_or_age CHECK (
      (dob_certainty IN ('unknown', 'declined')) OR
      (date_of_birth IS NOT NULL OR estimated_age IS NOT NULL)
    );
  `);

  // 4. Relationships: Validate supported relationship types
  await knex.raw(`
    ALTER TABLE relationships DROP CONSTRAINT IF EXISTS chk_relationship_type;
    ALTER TABLE relationships ADD CONSTRAINT chk_relationship_type CHECK (
      relationship_type IN (
        'mother', 'father', 'child', 'sibling', 'caregiver',
        'grandmother', 'grandfather', 'aunt', 'uncle',
        'legal_guardian', 'other'
      )
    );
  `);

  // 5. Update Data Classification Catalog
  const newClassifications = [
    { table: 'households', column: 'unique_household_number', tier: 'confidential', rationale: 'Household unique reference code' },
    { table: 'households', column: 'current_residence', tier: 'confidential', rationale: 'Current living address' },
    { table: 'households', column: 'usual_residence', tier: 'confidential', rationale: 'Habitual or legal residence' },
    { table: 'participants', column: 'dob_certainty', tier: 'internal', rationale: 'Certainty tag for participant age' },
    { table: 'participants', column: 'demographic_metadata', tier: 'confidential', rationale: 'Notes and certainty justifications on demographics' },
  ];

  for (const item of newClassifications) {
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
  await knex.raw(`ALTER TABLE relationships DROP CONSTRAINT IF EXISTS chk_relationship_type;`);

  await knex.raw(`
    ALTER TABLE participants DROP CONSTRAINT IF EXISTS chk_participant_dob_or_age;
    ALTER TABLE participants ADD CONSTRAINT chk_participant_dob_or_age CHECK (
      date_of_birth IS NOT NULL OR estimated_age IS NOT NULL
    );
    ALTER TABLE participants
      DROP COLUMN IF EXISTS dob_certainty,
      DROP COLUMN IF EXISTS demographic_metadata;
  `);

  await knex.raw(`
    ALTER TABLE households
      DROP COLUMN IF EXISTS unique_household_number,
      DROP COLUMN IF EXISTS current_residence,
      DROP COLUMN IF EXISTS usual_residence,
      DROP COLUMN IF EXISTS household_composition;
  `);
};
