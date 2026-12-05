/**
 * Security & Authentication Configuration for FI-CMIS
 * Compliant with URD FR-001, FR-003, FR-004, FR-006, FR-007
 */

module.exports = {
  // Password Policy (FR-003)
  passwordPolicy: {
    minLength: 12,
    requireUppercase: true,
    requireLowercase: true,
    requireNumbers: true,
    requireSymbols: true,
    saltRounds: 10,
  },

  // Account Lockout Policy (FR-003)
  lockoutPolicy: {
    maxFailedAttempts: 5,
    lockoutDurationMinutes: 15,
  },

  // MFA Enforcement (FR-004)
  mfaPolicy: {
    issuer: 'FI-CMIS',
    mandatoryRoles: [
      'system_administrator',
      'safeguarding_focal_person',
      'auditor',
    ],
  },

  // Session & Inactivity Expiry (FR-007)
  sessionPolicy: {
    inactivityTimeoutMinutes: 15,
    maxSessionDurationHours: 12,
    // Window in which recent password/MFA verification is valid for sensitive actions
    stepUpAuthWindowMinutes: 10,
  },

  // Actions classified as "Highly Sensitive" requiring active re-authentication (FR-007)
  sensitiveActions: [
    'safeguarding:read_sensitive',
    'safeguarding:intervene',
    'safeguarding:escalate',
    'data:export_confidential',
    'cases:approve',
    'users:manage',
    'system:config',
  ],
};
