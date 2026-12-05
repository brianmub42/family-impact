const bcrypt = require('bcryptjs');
const { passwordPolicy } = require('../config/auth-config');

/**
 * Validates password strength against policy
 * @param {string} password 
 * @returns {{ valid: boolean, errors: string[] }}
 */
function validatePasswordStrength(password) {
  const errors = [];
  if (!password || typeof password !== 'string') {
    return { valid: false, errors: ['Password is required.'] };
  }

  if (password.length < passwordPolicy.minLength) {
    errors.push(`Password must be at least ${passwordPolicy.minLength} characters long.`);
  }
  if (passwordPolicy.requireUppercase && !/[A-Z]/.test(password)) {
    errors.push('Password must contain at least one uppercase letter.');
  }
  if (passwordPolicy.requireLowercase && !/[a-z]/.test(password)) {
    errors.push('Password must contain at least one lowercase letter.');
  }
  if (passwordPolicy.requireNumbers && !/[0-9]/.test(password)) {
    errors.push('Password must contain at least one number.');
  }
  if (passwordPolicy.requireSymbols && !/[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(password)) {
    errors.push('Password must contain at least one special character.');
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Hash password securely
 * @param {string} password 
 * @returns {Promise<string>}
 */
async function hashPassword(password) {
  const validation = validatePasswordStrength(password);
  if (!validation.valid) {
    throw new Error(`Password policy violation: ${validation.errors.join(' ')}`);
  }
  return await bcrypt.hash(password, passwordPolicy.saltRounds);
}

/**
 * Compare plain password against hash
 * @param {string} password 
 * @param {string} hash 
 * @returns {Promise<boolean>}
 */
async function verifyPassword(password, hash) {
  if (!password || !hash) return false;
  return await bcrypt.compare(password, hash);
}

module.exports = {
  validatePasswordStrength,
  hashPassword,
  verifyPassword,
};
