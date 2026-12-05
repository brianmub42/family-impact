/**
 * Participant & Household Registration Service for FI-CMIS
 * Compliant with FR-008, FR-009, FR-011, FR-012, FR-014
 */

const { normalizeDobAndAge } = require('../common/uncertain-data');

class RegistrationService {
  constructor(db, rbacEngine, duplicateDetector, auditLogger) {
    this.db = db;
    this.rbac = rbacEngine;
    this.duplicateDetector = duplicateDetector;
    this.auditLogger = auditLogger;
  }

  /**
   * Generate human-readable Unique Participant Number (UPN)
   * Format: FI-{DISTRICT_CODE}-{YEAR}-{SEQUENTIAL}
   */
  async _generateUpn(district = 'HRE') {
    const prefix = district.slice(0, 3).toUpperCase();
    const year = new Date().getFullYear();
    const countRes = await this.db.query(`SELECT COUNT(*) as count FROM participants;`);
    const count = Number((countRes.rows || countRes)[0].count) + 1;
    const seq = String(count).padStart(4, '0');
    return `FI-${prefix}-${year}-${seq}`;
  }

  /**
   * Generate human-readable Unique Household Identifier
   * Format: HH-{DISTRICT_CODE}-{YEAR}-{SEQUENTIAL}
   */
  async _generateHouseholdNumber(district = 'HRE') {
    const prefix = district.slice(0, 3).toUpperCase();
    const year = new Date().getFullYear();
    const countRes = await this.db.query(`SELECT COUNT(*) as count FROM households;`);
    const count = Number((countRes.rows || countRes)[0].count) + 1;
    const seq = String(count).padStart(4, '0');
    return `HH-${prefix}-${year}-${seq}`;
  }

  /**
   * Register a single participant with synchronous duplicate detection
   * 
   * @param {Object} params
   * @param {Object} params.user Current caseworker user
   * @param {Object} params.participantData
   * @param {boolean} [params.allowDuplicateOverride=false]
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async registerParticipant({ user, participantData, allowDuplicateOverride = false, deviceSessionId = null }) {
    // 1. RBAC Check
    const authz = await this.rbac.authorize({
      user,
      action: 'participants:write',
      resource: { province: participantData.province, district: participantData.district },
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    // 2. Synchronous Duplicate Detection (FR-009)
    const dupCheck = await this.duplicateDetector.checkDuplicate({
      names: participantData.names,
      sex: participantData.sex,
      dateOfBirth: participantData.dateOfBirth,
      estimatedAge: participantData.estimatedAge,
      phone: participantData.contactDetails ? participantData.contactDetails.phone : null,
      district: participantData.district,
      ward: participantData.ward,
      caregiverId: participantData.primaryCaregiverId,
    });

    if (dupCheck.isLikelyDuplicate && !allowDuplicateOverride) {
      // Audit log the duplicate detection event
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'DUPLICATE_CHECK_WARNING',
        entityType: 'participants',
        entityId: 'NEW_REGISTRATION',
        deviceSessionId,
        details: {
          candidateNames: participantData.names,
          highestScore: dupCheck.highestScore,
          candidateCount: dupCheck.matches.length,
          matches: dupCheck.matches,
        },
      });

      return {
        duplicateWarning: true,
        message: 'Synchronous duplicate detection identified potential matching participant(s). Please review candidate records before proceeding.',
        highestScore: dupCheck.highestScore,
        matches: dupCheck.matches,
      };
    }

    // 3. Normalize Uncertain Demographic Data (FR-012)
    const dobInfo = normalizeDobAndAge({
      dateOfBirth: participantData.dateOfBirth,
      estimatedAge: participantData.estimatedAge,
      dobCertainty: participantData.dobCertainty,
      notes: participantData.dobNotes,
    });

    // 4. Generate UPN (FR-008)
    const upn = participantData.uniqueParticipantNumber || await this._generateUpn(participantData.district || 'HRE');

    // 5. Safe Contact & Communication Preferences (FR-014)
    const safeContact = JSON.stringify(participantData.safeContactRestrictions || {
      hasRestrictions: false,
      safeTimes: 'Anytime',
      restrictedMethods: [],
      notes: '',
    });

    const commPrefs = JSON.stringify(participantData.communicationPreferences || {
      preferredLanguage: 'English',
      preferredMedium: 'in_person',
    });

    const contactDetails = JSON.stringify(participantData.contactDetails || {});
    const demoMetadata = JSON.stringify(participantData.demographicMetadata || {
      dobCertainty: dobInfo.dobCertainty,
      dobNotes: dobInfo.notes,
    });

    const dobValue = dobInfo.dateOfBirth ? `'${dobInfo.dateOfBirth}'` : 'NULL';
    const ageValue = dobInfo.estimatedAge !== null ? dobInfo.estimatedAge : 'NULL';

    // 6. Insert Participant
    const query = `
      INSERT INTO participants (
        unique_participant_number, names, preferred_name, sex,
        date_of_birth, estimated_age, dob_certainty,
        contact_details, communication_preferences, safe_contact_restrictions,
        demographic_metadata, created_by
      ) VALUES (
        '${upn}', '${participantData.names.replace(/'/g, "''")}',
        ${participantData.preferredName ? `'${participantData.preferredName.replace(/'/g, "''")}'` : 'NULL'},
        '${participantData.sex}',
        ${dobValue}, ${ageValue}, '${dobInfo.dobCertainty}',
        '${contactDetails.replace(/'/g, "''")}'::jsonb,
        '${commPrefs.replace(/'/g, "''")}'::jsonb,
        '${safeContact.replace(/'/g, "''")}'::jsonb,
        '${demoMetadata.replace(/'/g, "''")}'::jsonb,
        '${user.id}'
      ) RETURNING *;
    `;

    const res = await this.db.query(query);
    const createdParticipant = (res.rows || res)[0];

    // 7. Audit log creation
    await this.auditLogger.log({
      userId: user.id,
      actionType: 'PARTICIPANT_REGISTERED',
      entityType: 'participants',
      entityId: createdParticipant.id,
      deviceSessionId,
      details: {
        uniqueParticipantNumber: upn,
        names: createdParticipant.names,
        dobCertainty: dobInfo.dobCertainty,
        duplicateOverrideUsed: allowDuplicateOverride,
      },
      createdBy: user.id,
    });

    return {
      success: true,
      participant: createdParticipant,
    };
  }

  /**
   * Register a Household with geographic hierarchy and living conditions (FR-011)
   */
  async registerHousehold({ user, householdData, deviceSessionId = null }) {
    const authz = await this.rbac.authorize({
      user,
      action: 'households:write',
      resource: { province: householdData.province, district: householdData.district },
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    const householdNumber = householdData.uniqueHouseholdNumber || await this._generateHouseholdNumber(householdData.district || 'HRE');
    const compPayload = JSON.stringify(householdData.householdComposition || {});

    const query = `
      INSERT INTO households (
        unique_household_number, primary_caregiver_id,
        community, ward, district, province,
        housing_summary, current_residence, usual_residence,
        household_composition, created_by
      ) VALUES (
        '${householdNumber}',
        ${householdData.primaryCaregiverId ? `'${householdData.primaryCaregiverId}'` : 'NULL'},
        '${householdData.community.replace(/'/g, "''")}',
        '${householdData.ward.replace(/'/g, "''")}',
        '${householdData.district.replace(/'/g, "''")}',
        '${householdData.province.replace(/'/g, "''")}',
        ${householdData.housingSummary ? `'${householdData.housingSummary.replace(/'/g, "''")}'` : 'NULL'},
        ${householdData.currentResidence ? `'${householdData.currentResidence.replace(/'/g, "''")}'` : 'NULL'},
        ${householdData.usualResidence ? `'${householdData.usualResidence.replace(/'/g, "''")}'` : 'NULL'},
        '${compPayload.replace(/'/g, "''")}'::jsonb,
        '${user.id}'
      ) RETURNING *;
    `;

    const res = await this.db.query(query);
    const createdHousehold = (res.rows || res)[0];

    await this.auditLogger.log({
      userId: user.id,
      actionType: 'HOUSEHOLD_REGISTERED',
      entityType: 'households',
      entityId: createdHousehold.id,
      deviceSessionId,
      details: {
        uniqueHouseholdNumber: householdNumber,
        district: householdData.district,
        primaryCaregiverId: householdData.primaryCaregiverId,
      },
      createdBy: user.id,
    });

    return createdHousehold;
  }

  /**
   * Link participant into a household membership (respecting BR-01)
   */
  async linkHouseholdMembership({ user, householdId, participantId, relationshipType, startDate = null, deviceSessionId = null }) {
    const authz = await this.rbac.authorize({
      user,
      action: 'households:write',
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    const start = startDate || new Date().toISOString().split('T')[0];

    const query = `
      INSERT INTO household_membership (
        household_id, participant_id, relationship_type, start_date, created_by
      ) VALUES (
        '${householdId}', '${participantId}', '${relationshipType}', '${start}', '${user.id}'
      ) RETURNING *;
    `;

    const res = await this.db.query(query);
    const membership = (res.rows || res)[0];

    await this.auditLogger.log({
      userId: user.id,
      actionType: 'HOUSEHOLD_MEMBERSHIP_LINKED',
      entityType: 'household_membership',
      entityId: membership.id,
      deviceSessionId,
      details: { householdId, participantId, relationshipType },
      createdBy: user.id,
    });

    return membership;
  }
}

module.exports = RegistrationService;
