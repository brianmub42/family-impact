/**
 * Migration 5: Authentication, Session Management, & Multi-Axis RBAC Engine
 * 
 * Implements:
 *  - User authentication attributes (password_hash, lockout tracking, MFA enforcement, last_login_at).
 *  - Configurable roles, permissions, and role_permissions catalog (URD Section 3.2).
 *  - Session management table (user_sessions) with idle expiry and step-up sensitive action authentication tracking.
 *  - Password reset tokens table (password_reset_tokens) for secure self-service reset flow.
 *  - Seeds 9 official URD roles and their permission matrices, strictly enforcing Separation of Duties.
 *  - Row-Level Security on all new tables with baseline stub policies.
 * 
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  // 1. Extend users table for authentication and MFA
  await knex.raw(`
    ALTER TABLE users
      ADD COLUMN IF NOT EXISTS password_hash VARCHAR(255),
      ADD COLUMN IF NOT EXISTS failed_login_attempts INT NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS mfa_secret VARCHAR(255),
      ADD COLUMN IF NOT EXISTS mfa_enforced BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;
  `);

  // 2. Roles table
  await knex.raw(`
    CREATE TABLE roles (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      code VARCHAR(50) UNIQUE NOT NULL,
      name VARCHAR(100) NOT NULL,
      description TEXT,
      is_system_role BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  // 3. Permissions table
  await knex.raw(`
    CREATE TABLE permissions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      code VARCHAR(100) UNIQUE NOT NULL,
      category VARCHAR(50) NOT NULL,
      description TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  // 4. Role Permissions join table
  await knex.raw(`
    CREATE TABLE role_permissions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      permission_id UUID NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT uq_role_permission UNIQUE (role_id, permission_id)
    );
  `);

  // 5. User Sessions table (FR-007)
  await knex.raw(`
    CREATE TABLE user_sessions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      session_token_hash VARCHAR(255) UNIQUE NOT NULL,
      device_session_id VARCHAR(255) NOT NULL,
      ip_address VARCHAR(45),
      user_agent TEXT,
      last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      step_up_authenticated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      expires_at TIMESTAMPTZ NOT NULL,
      is_revoked BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  // 6. Password Reset Tokens table (FR-003)
  await knex.raw(`
    CREATE TABLE password_reset_tokens (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash VARCHAR(255) UNIQUE NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  // 7. Seed Permissions
  const permissions = [
    // Cases & Narrative
    { code: 'cases:read_assigned', category: 'cases', description: 'Read metadata of assigned cases' },
    { code: 'cases:read_team', category: 'cases', description: 'Read metadata of team cases' },
    { code: 'cases:read_programme', category: 'cases', description: 'Read metadata of programme cases' },
    { code: 'cases:read_all', category: 'cases', description: 'Read metadata of all cases across organization' },
    { code: 'cases:read_narrative', category: 'cases', description: 'Read sensitive case narrative notes and assessments' },
    { code: 'cases:write_narrative', category: 'cases', description: 'Create and update case narrative notes and assessments' },
    { code: 'cases:create', category: 'cases', description: 'Open new case files' },
    { code: 'cases:assign', category: 'cases', description: 'Assign or reassign cases to caseworkers' },
    { code: 'cases:approve', category: 'cases', description: 'Approve case reviews and closures' },

    // Safeguarding (Highly Restricted)
    { code: 'safeguarding:read_sensitive', category: 'safeguarding', description: 'Read critical child protection and abuse records' },
    { code: 'safeguarding:intervene', category: 'safeguarding', description: 'Record emergency child protection interventions' },
    { code: 'safeguarding:escalate', category: 'safeguarding', description: 'Escalate cases to statutory bodies / police' },

    // Participants & Households
    { code: 'participants:read_assigned', category: 'participants', description: 'View participant records assigned to worker' },
    { code: 'participants:read_team', category: 'participants', description: 'View participant records within team' },
    { code: 'participants:read_all', category: 'participants', description: 'View all participant records across organization' },
    { code: 'participants:write', category: 'participants', description: 'Create or update participant profiles' },
    { code: 'participants:view_safe_contact', category: 'participants', description: 'View restraining directives and safe contact restrictions' },
    { code: 'households:read_assigned', category: 'households', description: 'View household information for assigned participants' },
    { code: 'households:read_team', category: 'households', description: 'View household information for team' },
    { code: 'households:write', category: 'households', description: 'Create and modify household records' },

    // M&E and Reporting
    { code: 'reports:view_aggregate', category: 'reporting', description: 'View high-level de-identified aggregate reports' },
    { code: 'reports:view_team', category: 'reporting', description: 'View operational team reports' },
    { code: 'reports:view_programme', category: 'reporting', description: 'View programmatic performance reports' },
    { code: 'data:export_aggregate', category: 'data', description: 'Export de-identified aggregated datasets' },
    { code: 'data:export_confidential', category: 'data', description: 'Export identifiable case data (Requires Step-Up Re-Authentication)' },
    { code: 'data_quality:inspect', category: 'data', description: 'Inspect data quality anomalies across caseload' },

    // Administration & Separation of Duties
    { code: 'users:read', category: 'administration', description: 'View staff user accounts' },
    { code: 'users:manage', category: 'administration', description: 'Create, update, activate, and deactivate staff users' },
    { code: 'system:config', category: 'administration', description: 'Manage system settings, timeouts, and parameters' },
    { code: 'audit:read', category: 'audit', description: 'Read operational audit trail logs' },
    { code: 'audit:read_all', category: 'audit', description: 'Comprehensive audit inspection for statutory review' },
  ];

  for (const p of permissions) {
    await knex.raw(`
      INSERT INTO permissions (code, category, description)
      VALUES (?, ?, ?)
      ON CONFLICT (code) DO NOTHING;
    `, [p.code, p.category, p.description]);
  }

  // 8. Seed the 9 URD Roles
  const roles = [
    {
      code: 'case_worker',
      name: 'Social Worker / Case Worker',
      description: 'Frontline caseworker providing direct support and recording case notes.',
      mfa_default: false,
      permissions: [
        'cases:read_assigned',
        'cases:read_narrative',
        'cases:write_narrative',
        'cases:create',
        'participants:read_assigned',
        'participants:write',
        'participants:view_safe_contact',
        'households:read_assigned',
        'households:write',
      ],
    },
    {
      code: 'field_facilitator',
      name: 'Field Facilitator',
      description: 'Community-based facilitator assisting with household visits and event tracking.',
      mfa_default: false,
      permissions: [
        'cases:read_assigned',
        'participants:read_assigned',
        'households:read_assigned',
      ],
    },
    {
      code: 'case_supervisor',
      name: 'Case Supervisor',
      description: 'Supervises caseworkers, assigns cases, and approves reviews.',
      mfa_default: false,
      permissions: [
        'cases:read_assigned',
        'cases:read_team',
        'cases:read_narrative',
        'cases:write_narrative',
        'cases:assign',
        'cases:approve',
        'participants:read_team',
        'participants:write',
        'participants:view_safe_contact',
        'households:read_team',
        'reports:view_team',
      ],
    },
    {
      code: 'safeguarding_focal_person',
      name: 'Safeguarding Focal Person',
      description: 'Senior safeguarding officer managing child protection crises and abuse disclosures.',
      mfa_default: true, // FR-004 Mandatory MFA
      permissions: [
        'cases:read_all',
        'cases:read_narrative',
        'cases:write_narrative',
        'safeguarding:read_sensitive',
        'safeguarding:intervene',
        'safeguarding:escalate',
        'participants:read_all',
        'participants:view_safe_contact',
        'audit:read',
      ],
    },
    {
      code: 'programme_manager',
      name: 'Programme Manager',
      description: 'Oversees programme stream execution, resource allocation, and team milestones.',
      mfa_default: false,
      permissions: [
        'cases:read_programme',
        'reports:view_programme',
        'data:export_aggregate',
        'reports:view_aggregate',
      ],
    },
    {
      code: 'me_officer',
      name: 'M&E / Data Quality Officer',
      description: 'Monitors data integrity, indicator progress, and data quality across cases.',
      mfa_default: false,
      permissions: [
        'reports:view_aggregate',
        'data:export_aggregate',
        'data_quality:inspect',
        'cases:read_programme',
      ],
    },
    {
      code: 'board_viewer',
      name: 'Senior Management / Board Viewer',
      description: 'Executive governance viewer with read-only access to aggregate KPIs only.',
      mfa_default: false,
      permissions: [
        'reports:view_aggregate',
      ],
    },
    {
      code: 'system_administrator',
      name: 'System Administrator',
      description: 'Manages user accounts, permissions, system settings, and technical operations. Explicitly blocked from case narrative content (Separation of Duties).',
      mfa_default: true, // FR-004 Mandatory MFA
      permissions: [
        'users:read',
        'users:manage',
        'system:config',
        'audit:read',
      ],
    },
    {
      code: 'auditor',
      name: 'Auditor / Quality Reviewer',
      description: 'Independent auditor conducting compliance and safeguarding review samples.',
      mfa_default: true, // FR-004 Mandatory MFA
      permissions: [
        'audit:read_all',
        'cases:read_all',
        'reports:view_aggregate',
      ],
    },
  ];

  for (const r of roles) {
    // Insert role
    await knex.raw(`
      INSERT INTO roles (code, name, description)
      VALUES (?, ?, ?)
      ON CONFLICT (code) DO UPDATE
      SET name = EXCLUDED.name,
          description = EXCLUDED.description;
    `, [r.code, r.name, r.description]);

    // Attach role permissions
    for (const pCode of r.permissions) {
      await knex.raw(`
        INSERT INTO role_permissions (role_id, permission_id)
        SELECT r.id, p.id
        FROM roles r, permissions p
        WHERE r.code = ? AND p.code = ?
        ON CONFLICT (role_id, permission_id) DO NOTHING;
      `, [r.code, pCode]);
    }
  }

  // 9. Enable RLS and create stub policies on new tables
  const newTables = [
    'roles',
    'permissions',
    'role_permissions',
    'user_sessions',
    'password_reset_tokens',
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

  // 10. Update Data Classification Catalog for authentication tables
  const authClassifications = [
    { table: 'users', column: 'password_hash', tier: 'highly_restricted', rationale: 'Bcrypt password hash; critical authentication secret' },
    { table: 'users', column: 'mfa_secret', tier: 'highly_restricted', rationale: 'TOTP secret key; critical two-factor credential' },
    { table: 'user_sessions', column: null, tier: 'confidential', rationale: 'Active session tokens and client metadata' },
    { table: 'user_sessions', column: 'session_token_hash', tier: 'highly_restricted', rationale: 'Session token bearer credential' },
    { table: 'password_reset_tokens', column: null, tier: 'highly_restricted', rationale: 'Time-limited recovery credentials' },
  ];

  for (const item of authClassifications) {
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
    'password_reset_tokens',
    'user_sessions',
    'role_permissions',
    'permissions',
    'roles',
  ];

  for (const table of newTables) {
    await knex.raw(`DROP TABLE IF EXISTS ${table} CASCADE;`);
  }

  await knex.raw(`
    ALTER TABLE users
      DROP COLUMN IF EXISTS password_hash,
      DROP COLUMN IF EXISTS failed_login_attempts,
      DROP COLUMN IF EXISTS locked_until,
      DROP COLUMN IF EXISTS mfa_secret,
      DROP COLUMN IF EXISTS mfa_enforced,
      DROP COLUMN IF EXISTS last_login_at,
      DROP COLUMN IF EXISTS password_changed_at;
  `);
};
