const { generateSecret, generateSync, verifySync, generateURI } = require('otplib');
const { mfaPolicy } = require('../config/auth-config');

/**
 * Check if a role mandatorily requires MFA
 * @param {string} roleCode 
 * @returns {boolean}
 */
function isMfaMandatoryForRole(roleCode) {
  return mfaPolicy.mandatoryRoles.includes(roleCode);
}

/**
 * Generate a new TOTP secret for user onboarding
 * @returns {string} Base32 secret
 */
function generateMfaSecret() {
  return generateSecret();
}

/**
 * Generate keyuri for QR code rendering
 * @param {string} email 
 * @param {string} secret 
 * @returns {string}
 */
function generateMfaKeyUri(email, secret) {
  return generateURI({ issuer: mfaPolicy.issuer, label: email, secret });
}

/**
 * Verify a TOTP token against secret
 * @param {string} token 6-digit TOTP token
 * @param {string} secret 
 * @returns {boolean}
 */
function verifyMfaToken(token, secret) {
  if (!token || !secret) return false;
  try {
    const res = verifySync({ token: String(token).trim(), secret });
    return res && res.valid === true;
  } catch (err) {
    return false;
  }
}

/**
 * Generate current token (useful for test suites)
 * @param {string} secret 
 * @returns {string}
 */
function generateCurrentMfaToken(secret) {
  return generateSync({ secret });
}

module.exports = {
  isMfaMandatoryForRole,
  generateMfaSecret,
  generateMfaKeyUri,
  verifyMfaToken,
  generateCurrentMfaToken,
};
