/**
 * Migration 1: Enable required extensions and define common enums
 * 
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  // 1. Extensions for UUID generation (in Postgres 13+, gen_random_uuid() is built-in)
  await knex.raw(`
    DO $$ BEGIN
      CREATE EXTENSION IF NOT EXISTS "pgcrypto";
    EXCEPTION
      WHEN undefined_file THEN null;
      WHEN OTHERS THEN null;
    END $$;
  `);
  await knex.raw(`
    DO $$ BEGIN
      CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
    EXCEPTION
      WHEN undefined_file THEN null;
      WHEN OTHERS THEN null;
    END $$;
  `);

  // 2. Data classification tiers (Section 6.2 of URD)
  await knex.raw(`
    DO $$ BEGIN
      CREATE TYPE classification_tier_enum AS ENUM (
        'public',
        'internal',
        'confidential',
        'highly_restricted',
        'de_identified_aggregate'
      );
    EXCEPTION
      WHEN duplicate_object THEN null;
    END $$;
  `);

  // 3. Programme stream enum (URD cases requirement)
  await knex.raw(`
    DO $$ BEGIN
      CREATE TYPE programme_stream_enum AS ENUM (
        'child_father_absence',
        'single_mother'
      );
    EXCEPTION
      WHEN duplicate_object THEN null;
    END $$;
  `);

  // 4. Case status & risk level enums
  await knex.raw(`
    DO $$ BEGIN
      CREATE TYPE case_status_enum AS ENUM (
        'open',
        'under_review',
        'pending_action',
        'closed',
        'referred'
      );
    EXCEPTION
      WHEN duplicate_object THEN null;
    END $$;
  `);

  await knex.raw(`
    DO $$ BEGIN
      CREATE TYPE risk_level_enum AS ENUM (
        'low',
        'medium',
        'high',
        'critical'
      );
    EXCEPTION
      WHEN duplicate_object THEN null;
    END $$;
  `);

  // 5. User status enum
  await knex.raw(`
    DO $$ BEGIN
      CREATE TYPE user_status_enum AS ENUM (
        'active',
        'inactive',
        'suspended'
      );
    EXCEPTION
      WHEN duplicate_object THEN null;
    END $$;
  `);
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.down = async function (knex) {
  await knex.raw(`DROP TYPE IF EXISTS user_status_enum CASCADE;`);
  await knex.raw(`DROP TYPE IF EXISTS risk_level_enum CASCADE;`);
  await knex.raw(`DROP TYPE IF EXISTS case_status_enum CASCADE;`);
  await knex.raw(`DROP TYPE IF EXISTS programme_stream_enum CASCADE;`);
  await knex.raw(`DROP TYPE IF EXISTS classification_tier_enum CASCADE;`);
};
