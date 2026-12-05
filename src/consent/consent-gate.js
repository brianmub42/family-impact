/**
 * Consent Gate & Casework Authorization Engine for FI-CMIS
 * Compliant with FR-017
 * 
 * Reusable gate verified prior to executing non-emergency casework:
 *  - Case Opening (Step 5)
 *  - Safeguarding Assessments (Step 7)
 *  - Referral Partner Transmittals (Step 9)
 */

class ConsentGate {
  constructor(db, auditLogger) {
    this.db = db;
    this.auditLogger = auditLogger;
  }

  /**
   * Determine if casework can proceed for a participant
   * 
   * @param {Object} params
   * @param {string} params.participantId UUID of target participant
   * @param {string} [params.actionType='case_opening']
   * @param {boolean} [params.isEmergency=false] Emergency bypass flag
   * @param {string} [params.emergencyOverrideReason] Justification if isEmergency is true
   * @param {Object} params.user Current caseworker
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<{ allowed: boolean, reason?: string, emergencyOverride?: boolean, missingElements?: string[] }>}
   */
  async canProceedWithCasework({
    participantId,
    actionType = 'case_opening',
    isEmergency = false,
    emergencyOverrideReason = null,
    user,
    deviceSessionId = null,
  }) {
    if (!participantId) {
      throw new Error('participantId is required for consent gate verification.');
    }

    // =========================================================================
    // 1. EMERGENCY OVERRIDE PATH (FR-017)
    // =========================================================================
    if (isEmergency) {
      if (!emergencyOverrideReason || !emergencyOverrideReason.trim()) {
        return {
          allowed: false,
          reason: 'Emergency consent override requires an explicit, documented justification reason.',
        };
      }

      await this.auditLogger.log({
        userId: user ? user.id : null,
        actionType: 'CONSENT_GATE_EMERGENCY_OVERRIDE',
        entityType: 'participants',
        entityId: participantId,
        deviceSessionId,
        details: {
          actionType,
          overrideReason: emergencyOverrideReason,
          timestamp: new Date().toISOString(),
        },
        createdBy: user ? user.id : null,
      });

      return {
        allowed: true,
        emergencyOverride: true,
        reason: emergencyOverrideReason,
      };
    }

    // =========================================================================
    // 2. FETCH PARTICIPANT DETAILS & ASSESS MINOR STATUS
    // =========================================================================
    const partRes = await this.db.query(`SELECT * FROM participants WHERE id = '${participantId}';`);
    const participant = (partRes.rows || partRes)[0];
    if (!participant) {
      return { allowed: false, reason: `Participant '${participantId}' not found.` };
    }

    let isMinor = false;
    let participantAge = null;

    if (participant.date_of_birth) {
      const birthDate = new Date(participant.date_of_birth);
      const today = new Date();
      participantAge = today.getFullYear() - birthDate.getFullYear();
      isMinor = participantAge < 18;
    } else if (participant.estimated_age !== null && participant.estimated_age !== undefined) {
      participantAge = Number(participant.estimated_age);
      isMinor = participantAge < 18;
    } else {
      // If DOB/age is unknown/declined, check if they have a caregiver linked in households
      const caregiverRes = await this.db.query(`
        SELECT primary_caregiver_id FROM households h
        JOIN household_membership hm ON hm.household_id = h.id AND hm.end_date IS NULL
        WHERE hm.participant_id = '${participantId}';
      `);
      const rows = caregiverRes.rows || caregiverRes;
      if (rows.length > 0 && rows[0].primary_caregiver_id && rows[0].primary_caregiver_id !== participantId) {
        isMinor = true;
      }
    }

    // =========================================================================
    // 3. QUERY ACTIVE UNEXPIRED CONSENT RECORDS
    // =========================================================================
    const consentRes = await this.db.query(`
      SELECT * FROM consent_records
      WHERE participant_id = '${participantId}'
        AND consent_status = 'active'
        AND (expiry_date IS NULL OR expiry_date >= CURRENT_DATE);
    `);
    const activeConsents = consentRes.rows || consentRes;

    const hasCaregiverConsent = activeConsents.some(c => c.consent_category === 'caregiver_consent');
    const hasChildAssent = activeConsents.some(c => c.consent_category === 'child_assent');
    const hasAdultConsent = activeConsents.some(c => c.consent_category === 'adult_participant');

    // =========================================================================
    // 4. VALIDATE CONSENT CRITERIA
    // =========================================================================
    const missingElements = [];

    if (isMinor) {
      if (!hasCaregiverConsent) {
        missingElements.push('caregiver_consent');
      }
      // Child assent required if child is aged 7 or older (or age unknown in child caseload)
      const assentRequired = participantAge === null || participantAge >= 7;
      if (assentRequired && !hasChildAssent) {
        missingElements.push('child_assent');
      }

      if (missingElements.length > 0) {
        await this._auditGateBlocked(participantId, actionType, missingElements, user, deviceSessionId);
        return {
          allowed: false,
          reason: `Consent gate blocked: Missing active required safeguarding consent: ${missingElements.join(', ')}.`,
          missingElements,
        };
      }
    } else {
      // Adult participant
      if (!hasAdultConsent && !hasCaregiverConsent) {
        missingElements.push('adult_participant_consent');
        await this._auditGateBlocked(participantId, actionType, missingElements, user, deviceSessionId);
        return {
          allowed: false,
          reason: 'Consent gate blocked: No active consent on file for adult participant.',
          missingElements,
        };
      }
    }

    // Passed
    return {
      allowed: true,
      activeConsents,
    };
  }

  async _auditGateBlocked(participantId, actionType, missingElements, user, deviceSessionId) {
    if (!this.auditLogger) return;
    try {
      await this.auditLogger.log({
        userId: user ? user.id : null,
        actionType: 'CONSENT_GATE_BLOCKED',
        entityType: 'participants',
        entityId: participantId,
        deviceSessionId,
        details: {
          actionType,
          missingElements,
          reason: 'Missing active required consent records',
        },
        createdBy: user ? user.id : null,
      });
    } catch (err) {
      console.error('Failed to log consent gate audit:', err.message);
    }
  }
}

module.exports = ConsentGate;
