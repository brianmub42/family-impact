/**
 * Relationship Linking Service for FI-CMIS
 * Compliant with FR-010 & URD Section 3.2
 * 
 * Links mothers, children, fathers, siblings, caregivers and extended family members.
 * Enforces RBAC permissions: Field Facilitators are strictly BLOCKED from creating relationship links.
 */

const ALLOWED_RELATIONSHIP_TYPES = [
  'mother',
  'father',
  'child',
  'sibling',
  'caregiver',
  'grandmother',
  'grandfather',
  'aunt',
  'uncle',
  'legal_guardian',
  'other',
];

class RelationshipService {
  constructor(db, rbacEngine, auditLogger) {
    this.db = db;
    this.rbac = rbacEngine;
    this.auditLogger = auditLogger;
  }

  /**
   * Link two participants in a defined family or safeguarding relationship
   * 
   * @param {Object} params
   * @param {Object} params.user Authenticated caseworker
   * @param {string} params.participantIdA UUID of participant A
   * @param {string} params.participantIdB UUID of participant B
   * @param {string} params.relationshipType e.g. 'mother', 'child', 'sibling'
   * @param {boolean} [params.livingTogether=false]
   * @param {boolean} [params.legalCaregivingResponsibility=false]
   * @param {string} [params.contactFrequency='daily']
   * @param {string} [params.relationshipQuality='good']
   * @param {string} [params.safeContactRestriction] Any restraining directives
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async linkRelationship({
    user,
    participantIdA,
    participantIdB,
    relationshipType,
    livingTogether = false,
    legalCaregivingResponsibility = false,
    contactFrequency = 'daily',
    relationshipQuality = 'stable',
    safeContactRestriction = null,
    deviceSessionId = null,
  }) {
    // 1. RBAC Authorization: Field Facilitator must be blocked per Section 3.2
    const authz = await this.rbac.authorize({
      user,
      action: 'participants:write',
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    // 2. Validate participants
    if (!participantIdA || !participantIdB) {
      throw new Error('Both participantIdA and participantIdB are required.');
    }
    if (participantIdA === participantIdB) {
      throw new Error('Cannot link a participant to themselves.');
    }

    const normType = relationshipType.toLowerCase().trim();
    if (!ALLOWED_RELATIONSHIP_TYPES.includes(normType)) {
      throw new Error(`Invalid relationship type '${relationshipType}'. Supported types: ${ALLOWED_RELATIONSHIP_TYPES.join(', ')}`);
    }

    // 3. Insert Relationship Record
    const query = `
      INSERT INTO relationships (
        participant_id_a, participant_id_b, relationship_type,
        living_together, legal_caregiving_responsibility,
        contact_frequency, relationship_quality,
        safe_contact_restriction, created_by
      ) VALUES (
        '${participantIdA}', '${participantIdB}', '${normType}',
        ${livingTogether}, ${legalCaregivingResponsibility},
        '${contactFrequency.replace(/'/g, "''")}',
        '${relationshipQuality.replace(/'/g, "''")}',
        ${safeContactRestriction ? `'${safeContactRestriction.replace(/'/g, "''")}'` : 'NULL'},
        '${user.id}'
      ) RETURNING *;
    `;

    const res = await this.db.query(query);
    const relationship = (res.rows || res)[0];

    // 4. Audit Log Entry
    await this.auditLogger.log({
      userId: user.id,
      actionType: 'RELATIONSHIP_LINKED',
      entityType: 'relationships',
      entityId: relationship.id,
      deviceSessionId,
      details: {
        participantIdA,
        participantIdB,
        relationshipType: normType,
        hasSafeContactRestriction: !!safeContactRestriction,
      },
      createdBy: user.id,
    });

    return relationship;
  }

  /**
   * Fetch all relationships for a participant
   */
  async getRelationshipsForParticipant(participantId) {
    const query = `
      SELECT r.*, 
        pa.names as names_a, pa.unique_participant_number as upn_a,
        pb.names as names_b, pb.unique_participant_number as upn_b
      FROM relationships r
      JOIN participants pa ON pa.id = r.participant_id_a
      JOIN participants pb ON pb.id = r.participant_id_b
      WHERE r.participant_id_a = '${participantId}' OR r.participant_id_b = '${participantId}';
    `;
    const res = await this.db.query(query);
    return res.rows || res;
  }
}

module.exports = RelationshipService;
