/**
 * Referral & Service Coordination Service for FI-CMIS
 * Compliant with FR-044, FR-045, FR-046, FR-047, FR-048
 */

class ReferralService {
  constructor(db, rbacEngine, consentGate, auditLogger) {
    this.db = db;
    this.rbac = rbacEngine;
    this.consentGate = consentGate;
    this.auditLogger = auditLogger;
  }

  /**
   * List active referral partners from the directory (FR-044)
   */
  async listPartners(filters = {}) {
    let sql = 'SELECT * FROM referral_partners WHERE is_active = true';
    if (filters.partnerType) {
      sql += ` AND partner_type = '${this.escapeStr(filters.partnerType)}'`;
    }
    sql += ' ORDER BY name ASC;';
    const res = await this.db.query(sql);
    return res.rows || res;
  }

  /**
   * Create an outbound referral strictly governed by consent sharing limits (FR-045)
   * 
   * @param {Object} params
   * @param {Object} params.user Current caseworker
   * @param {string} params.caseId UUID of case
   * @param {string} params.participantId UUID of participant
   * @param {string} params.partnerId UUID of referral partner
   * @param {string} params.consentRecordId UUID of active consent record
   * @param {Object} params.referralData Metadata (reason, urgency, serviceRequested, followUpDate)
   * @param {Object} [params.proposedPayload] Data categories proposed for transmission
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async createReferral({
    user,
    caseId,
    participantId,
    partnerId,
    consentRecordId,
    referralData,
    proposedPayload = {},
    deviceSessionId = null,
  }) {
    // 1. RBAC Check
    const authz = await this.rbac.authorize({
      user,
      action: 'cases:write_narrative',
      resource: { id: caseId, entity_type: 'cases' },
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    // 2. Validate partner exists and is active
    const partnerRes = await this.db.query(`SELECT * FROM referral_partners WHERE id = '${partnerId}' AND is_active = true;`);
    const partner = (partnerRes.rows || partnerRes)[0];
    if (!partner) {
      throw new Error(`Referral partner '${partnerId}' is not active or not found.`);
    }

    // 3. Verify active consent record (FR-045)
    if (!consentRecordId) {
      throw new Error('A referral must link to an active consent record (FR-045).');
    }
    const consentRes = await this.db.query(`
      SELECT * FROM consent_records
      WHERE id = '${consentRecordId}'
        AND participant_id = '${participantId}'
        AND consent_status = 'active'
        AND (expiry_date IS NULL OR expiry_date >= CURRENT_DATE);
    `);
    const consentRecord = (consentRes.rows || consentRes)[0];
    if (!consentRecord) {
      throw new Error('Referral blocked: Linked consent record does not exist, is expired, or is not active for this participant.');
    }

    // 4. Retrieve structured information-sharing authorizations (FR-019, FR-045)
    const authRecordRes = await this.db.query(`
      SELECT * FROM consent_sharing_authorizations
      WHERE consent_record_id = '${consentRecord.id}';
    `);
    const sharingAuth = (authRecordRes.rows || authRecordRes)[0];

    let allowedCategories = ['contact_details']; // default safe fallback if no matrix row
    let prohibitedCategories = ['safeguarding_reports', 'abuse_allegations'];

    if (sharingAuth) {
      allowedCategories = Array.isArray(sharingAuth.allowed_data_categories)
        ? sharingAuth.allowed_data_categories
        : JSON.parse(sharingAuth.allowed_data_categories || '[]');
      prohibitedCategories = Array.isArray(sharingAuth.prohibited_data_categories)
        ? sharingAuth.prohibited_data_categories
        : JSON.parse(sharingAuth.prohibited_data_categories || '[]');

      // Verify partner organization restriction if specified in consent
      const allowedPartnerTypes = Array.isArray(sharingAuth.allowed_partner_types)
        ? sharingAuth.allowed_partner_types
        : JSON.parse(sharingAuth.allowed_partner_types || '[]');
      if (allowedPartnerTypes.length > 0 && !allowedPartnerTypes.includes(partner.partner_type)) {
        throw new Error(`Consent restriction: Participant has not consented to information sharing with partner type '${partner.partner_type}'.`);
      }
    }

    // 5. Enforce Minimum Necessary Information (Safeguarding Rule)
    // Filter proposedPayload strictly against allowedCategories and prohibitedCategories
    const transmittedPayload = {};
    const strippedCategories = [];

    for (const [category, data] of Object.entries(proposedPayload)) {
      const isAllowed = allowedCategories.includes(category);
      const isProhibited = prohibitedCategories.includes(category);

      if (isAllowed && !isProhibited) {
        transmittedPayload[category] = data;
      } else {
        strippedCategories.push(category);
      }
    }

    // 6. Generate unique referral number
    const countRes = await this.db.query(`SELECT COUNT(*) AS total FROM referrals;`);
    const totalCount = parseInt((countRes.rows || countRes)[0].total, 10) + 1;
    const refNum = `REF-HRE-2026-${String(totalCount).padStart(4, '0')}`;

    const followUpDate = this.formatDate(referralData.followUpDate || new Date(Date.now() + 7 * 86400000));
    const urgency = referralData.urgency || 'medium';
    const responsibleWorkerId = referralData.responsibleWorkerId || user.id;

    // 7. Insert referral record
    const res = await this.db.query(`
      INSERT INTO referrals (
        referral_number,
        case_id,
        participant_id,
        partner_id,
        consent_record_id,
        reason,
        urgency,
        service_requested,
        status,
        responsible_worker_id,
        follow_up_date,
        consented_sharing_scope,
        transmitted_data_payload,
        created_by
      ) VALUES (
        '${refNum}',
        '${caseId}',
        '${participantId}',
        '${partnerId}',
        '${consentRecordId}',
        '${this.escapeStr(referralData.reason)}',
        '${urgency}',
        '${this.escapeStr(referralData.serviceRequested)}',
        '${referralData.status || 'drafted'}',
        '${responsibleWorkerId}',
        '${followUpDate}',
        '${JSON.stringify(allowedCategories).replace(/'/g, "''")}'::jsonb,
        '${JSON.stringify(transmittedPayload).replace(/'/g, "''")}'::jsonb,
        '${user.id}'
      ) RETURNING *;
    `);
    const createdReferral = (res.rows || res)[0];

    // 8. Insert initial status history
    await this.db.query(`
      INSERT INTO referral_status_history (
        referral_id,
        from_status,
        to_status,
        transition_notes,
        actor_id,
        created_by
      ) VALUES (
        '${createdReferral.id}',
        NULL,
        '${createdReferral.status}',
        'Initial referral drafted',
        '${user.id}',
        '${user.id}'
      );
    `);

    // 9. Audit Logging
    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'REFERRAL_CREATED',
        entityType: 'referrals',
        entityId: createdReferral.id,
        deviceSessionId,
        details: {
          referralNumber: refNum,
          caseId,
          partnerId,
          partnerName: partner.name,
          urgency,
          consentedCategories: allowedCategories,
          strippedCategories,
        },
      });
    }

    return {
      ...createdReferral,
      partner_name: partner.name,
      stripped_categories: strippedCategories,
    };
  }

  /**
   * Update referral lifecycle status across canonical 8 statuses (FR-046)
   */
  async updateReferralStatus({ user, referralId, newStatus, transitionNotes = null, deviceSessionId = null }) {
    const validStatuses = [
      'drafted',
      'sent',
      'accepted',
      'appointment_made',
      'service_received',
      'declined',
      'unsuccessful',
      'closed',
    ];

    if (!validStatuses.includes(newStatus)) {
      throw new Error(`Invalid referral status '${newStatus}'. Must be one of: ${validStatuses.join(', ')}.`);
    }

    const refRes = await this.db.query(`SELECT * FROM referrals WHERE id = '${referralId}';`);
    const currentRef = (refRes.rows || refRes)[0];
    if (!currentRef) {
      throw new Error(`Referral '${referralId}' not found.`);
    }

    let extraUpdates = '';
    if (newStatus === 'sent' && !currentRef.sent_at) {
      extraUpdates += `, sent_at = now()`;
    }
    if (newStatus === 'closed' && !currentRef.closed_at) {
      extraUpdates += `, closed_at = now()`;
    }

    const updateRes = await this.db.query(`
      UPDATE referrals
      SET status = '${newStatus}',
          updated_at = now()
          ${extraUpdates}
      WHERE id = '${currentRef.id}'
      RETURNING *;
    `);
    const updated = (updateRes.rows || updateRes)[0];

    // Record transition history
    await this.db.query(`
      INSERT INTO referral_status_history (
        referral_id,
        from_status,
        to_status,
        transition_notes,
        actor_id,
        created_by
      ) VALUES (
        '${currentRef.id}',
        '${currentRef.status}',
        '${newStatus}',
        ${transitionNotes ? `'${this.escapeStr(transitionNotes)}'` : 'NULL'},
        '${user.id}',
        '${user.id}'
      );
    `);

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'REFERRAL_STATUS_UPDATED',
        entityType: 'referrals',
        entityId: updated.id,
        deviceSessionId,
        details: {
          fromStatus: currentRef.status,
          toStatus: newStatus,
          notes: transitionNotes,
        },
      });
    }

    return updated;
  }

  /**
   * Record one-way partner feedback without exposing any other case data (FR-047)
   */
  async recordPartnerFeedback({ user, referralId, feedbackData, deviceSessionId = null }) {
    const {
      partnerContactName,
      partnerContactRole = 'Intake Worker',
      outcomeStatus,
      serviceDate = null,
      feedbackNotes,
      nextSteps = null,
    } = feedbackData;

    if (!partnerContactName || !outcomeStatus || !feedbackNotes) {
      throw new Error('Partner feedback requires partnerContactName, outcomeStatus, and feedbackNotes.');
    }

    const validOutcomeStatuses = [
      'accepted',
      'service_delivered',
      'appointment_missed',
      'declined',
      'ineligible',
      'ongoing',
    ];
    if (!validOutcomeStatuses.includes(outcomeStatus)) {
      throw new Error(`Invalid feedback outcome status '${outcomeStatus}'. Must be one of: ${validOutcomeStatuses.join(', ')}.`);
    }

    const refRes = await this.db.query(`SELECT * FROM referrals WHERE id = '${referralId}';`);
    const referral = (refRes.rows || refRes)[0];
    if (!referral) {
      throw new Error(`Referral '${referralId}' not found.`);
    }

    const res = await this.db.query(`
      INSERT INTO referral_partner_feedback (
        referral_id,
        feedback_date,
        partner_contact_name,
        partner_contact_role,
        outcome_status,
        service_date,
        feedback_notes,
        next_steps,
        created_by
      ) VALUES (
        '${referral.id}',
        CURRENT_DATE,
        '${this.escapeStr(partnerContactName)}',
        '${this.escapeStr(partnerContactRole)}',
        '${outcomeStatus}',
        ${serviceDate ? `'${this.formatDate(serviceDate)}'` : 'NULL'},
        '${this.escapeStr(feedbackNotes)}',
        ${nextSteps ? `'${this.escapeStr(nextSteps)}'` : 'NULL'},
        '${user ? user.id : referral.responsible_worker_id}'
      ) RETURNING *;
    `);
    const feedback = (res.rows || res)[0];

    // Automatically transition status if appropriate
    let targetStatus = referral.status;
    if (outcomeStatus === 'service_delivered' && referral.status !== 'service_received') {
      targetStatus = 'service_received';
    } else if (outcomeStatus === 'declined' && referral.status !== 'declined') {
      targetStatus = 'declined';
    } else if (outcomeStatus === 'accepted' && ['drafted', 'sent'].includes(referral.status)) {
      targetStatus = 'accepted';
    }

    if (targetStatus !== referral.status) {
      await this.updateReferralStatus({
        user: user || { id: referral.responsible_worker_id },
        referralId: referral.id,
        newStatus: targetStatus,
        transitionNotes: `Status updated automatically from partner feedback (${outcomeStatus})`,
        deviceSessionId,
      });
    }

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user ? user.id : referral.responsible_worker_id,
        actionType: 'REFERRAL_FEEDBACK_RECORDED',
        entityType: 'referral_partner_feedback',
        entityId: feedback.id,
        deviceSessionId,
        details: {
          referralId: referral.id,
          outcomeStatus,
          partnerContactName,
        },
      });
    }

    return feedback;
  }

  /**
   * Generate sanitized, shareable referral form (FR-048)
   * Strictly includes only the approved minimum-necessary information.
   */
  async generateReferralDocument(referralId) {
    const res = await this.db.query(`
      SELECT r.*,
             rp.name AS partner_name,
             rp.partner_type,
             rp.contact_person AS partner_contact_person,
             rp.contact_phone AS partner_contact_phone,
             rp.physical_address AS partner_address,
             u.name AS worker_name,
             u.email AS worker_email,
             p.unique_participant_number
      FROM referrals r
      JOIN referral_partners rp ON r.partner_id = rp.id
      JOIN users u ON r.responsible_worker_id = u.id
      JOIN participants p ON r.participant_id = p.id
      WHERE r.id = '${referralId}';
    `);
    const ref = (res.rows || res)[0];
    if (!ref) {
      throw new Error(`Referral '${referralId}' not found.`);
    }

    const payload = typeof ref.transmitted_data_payload === 'string'
      ? JSON.parse(ref.transmitted_data_payload)
      : ref.transmitted_data_payload;

    const document = {
      documentTitle: 'FAMILY IMPACT INTER-AGENCY REFERRAL FORM',
      confidentialityNotice: 'RESTRICTED SAFEGUARDING DOCUMENT: Transmitted under statutory informed client consent. Further dissemination or re-disclosure is strictly prohibited by law.',
      referralNumber: ref.referral_number,
      referralDate: ref.created_at,
      urgency: ref.urgency.toUpperCase(),
      followUpDate: ref.follow_up_date,
      referringAgency: {
        organization: 'Family Impact Zimbabwe — Child Protection & Family Empowerment',
        assignedCaseworker: ref.worker_name,
        contactEmail: ref.worker_email,
      },
      receivingPartner: {
        organization: ref.partner_name,
        contactPerson: ref.partner_contact_person,
        contactPhone: ref.partner_contact_phone,
        address: ref.partner_address,
      },
      referralScope: {
        serviceRequested: ref.service_requested,
        referralReason: ref.reason,
      },
      // Minimum necessary consented participant information ONLY
      consentedInformation: payload,
    };

    return document;
  }

  /**
   * Get referral by ID with full details, status history, and feedback
   */
  async getReferral(referralId) {
    const res = await this.db.query(`
      SELECT r.*,
             rp.name AS partner_name,
             rp.partner_type,
             u.name AS worker_name,
             p.names AS participant_names,
             p.unique_participant_number
      FROM referrals r
      JOIN referral_partners rp ON r.partner_id = rp.id
      JOIN users u ON r.responsible_worker_id = u.id
      JOIN participants p ON r.participant_id = p.id
      WHERE r.id = '${referralId}';
    `);
    const referral = (res.rows || res)[0];
    if (!referral) return null;

    const histRes = await this.db.query(`
      SELECT sh.*, u.name AS actor_name
      FROM referral_status_history sh
      LEFT JOIN users u ON sh.actor_id = u.id
      WHERE sh.referral_id = '${referral.id}'
      ORDER BY sh.transition_date ASC;
    `);
    const history = histRes.rows || histRes;

    const fbRes = await this.db.query(`
      SELECT * FROM referral_partner_feedback
      WHERE referral_id = '${referral.id}'
      ORDER BY feedback_date DESC, created_at DESC;
    `);
    const feedback = fbRes.rows || fbRes;

    return {
      ...referral,
      status_history: history,
      feedback,
    };
  }

  formatDate(val) {
    if (!val) return new Date().toISOString().split('T')[0];
    if (val instanceof Date) {
      const year = val.getFullYear();
      const month = String(val.getMonth() + 1).padStart(2, '0');
      const day = String(val.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    }
    if (typeof val === 'string') {
      if (val.includes('T')) return val.split('T')[0];
      return val;
    }
    return String(val);
  }

  escapeStr(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/'/g, "''");
  }
}

module.exports = ReferralService;
