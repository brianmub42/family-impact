/**
 * Consent & Assent Service for FI-CMIS
 * Compliant with FR-015, FR-016, FR-018, FR-019
 */

class ConsentService {
  constructor(db, rbacEngine, auditLogger) {
    this.db = db;
    this.rbac = rbacEngine;
    this.auditLogger = auditLogger;
  }

  /**
   * Record a new consent or child assent record
   * 
   * @param {Object} params
   * @param {Object} params.user Current caseworker
   * @param {string} params.participantId UUID of subject participant
   * @param {string} params.consentCategory 'adult_participant' | 'caregiver_consent' | 'child_assent'
   * @param {string} [params.caregiverId] UUID of consenting caregiver
   * @param {string} [params.linkedConsentId] UUID of parent consent record
   * @param {string} [params.consentType='programme_participation']
   * @param {string} [params.method='written_signature']
   * @param {string} [params.language='English']
   * @param {string} [params.scope='full_programme']
   * @param {string} [params.grantDate] YYYY-MM-DD
   * @param {string} [params.expiryDate] YYYY-MM-DD
   * @param {string} [params.witnessName]
   * @param {string} [params.witnessContact]
   * @param {Array<Object>} [params.evidenceAttachments] Scans/photos/receipts
   * @param {Object} [params.sharingAuthorizations] Structured referral partner sharing scopes
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async recordConsent({
    user,
    participantId,
    consentCategory,
    caregiverId = null,
    linkedConsentId = null,
    consentType = 'programme_participation',
    method = 'written_signature',
    language = 'English',
    scope = 'full_programme',
    grantDate = null,
    expiryDate = null,
    witnessName = null,
    witnessContact = null,
    evidenceAttachments = [],
    sharingAuthorizations = null,
    deviceSessionId = null,
  }) {
    // 1. RBAC Check
    const authz = await this.rbac.authorize({
      user,
      action: 'participants:write',
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    if (!participantId || !consentCategory) {
      throw new Error('participantId and consentCategory are required.');
    }

    const grant = grantDate || new Date().toISOString().split('T')[0];
    const expiry = expiryDate ? `'${expiryDate}'` : 'NULL';

    // 2. Insert Consent Record
    const query = `
      INSERT INTO consent_records (
        participant_id, consent_category, caregiver_id, linked_consent_id,
        consent_type, consent_status, grant_date, expiry_date,
        method, language, scope, witness_name, witness_contact, created_by
      ) VALUES (
        '${participantId}', '${consentCategory}',
        ${caregiverId ? `'${caregiverId}'` : 'NULL'},
        ${linkedConsentId ? `'${linkedConsentId}'` : 'NULL'},
        '${consentType}', 'active', '${grant}', ${expiry},
        '${method}', '${language}', '${scope}',
        ${witnessName ? `'${witnessName.replace(/'/g, "''")}'` : 'NULL'},
        ${witnessContact ? `'${witnessContact.replace(/'/g, "''")}'` : 'NULL'},
        '${user.id}'
      ) RETURNING *;
    `;

    const res = await this.db.query(query);
    const consent = (res.rows || res)[0];

    // 3. Attach Evidence Files (FR-018)
    const attachedEvidence = [];
    for (const file of evidenceAttachments) {
      const attachRes = await this.db.query(`
        INSERT INTO consent_evidence_attachments (
          consent_record_id, evidence_type, file_name, file_type,
          file_size_bytes, file_hash, storage_path, created_by
        ) VALUES (
          '${consent.id}', '${file.evidenceType || 'signed_form_scan'}',
          '${file.fileName.replace(/'/g, "''")}', '${file.fileType || 'application/pdf'}',
          ${file.fileSizeBytes || 0}, ${file.fileHash ? `'${file.fileHash}'` : 'NULL'},
          '${file.storagePath.replace(/'/g, "''")}', '${user.id}'
        ) RETURNING *;
      `);
      attachedEvidence.push((attachRes.rows || attachRes)[0]);
    }

    // 4. Record Structured Information-Sharing Authorizations (FR-019)
    let sharingRecord = null;
    if (sharingAuthorizations) {
      const partnerTypes = JSON.stringify(sharingAuthorizations.allowedPartnerTypes || []);
      const partnerNames = JSON.stringify(sharingAuthorizations.allowedPartnerNames || []);
      const dataCategories = JSON.stringify(sharingAuthorizations.allowedDataCategories || []);
      const prohibitedCategories = JSON.stringify(sharingAuthorizations.prohibitedDataCategories || []);

      const shareRes = await this.db.query(`
        INSERT INTO consent_sharing_authorizations (
          consent_record_id, allowed_partner_types, allowed_partner_names,
          allowed_data_categories, prohibited_data_categories, created_by
        ) VALUES (
          '${consent.id}',
          '${partnerTypes.replace(/'/g, "''")}'::jsonb,
          '${partnerNames.replace(/'/g, "''")}'::jsonb,
          '${dataCategories.replace(/'/g, "''")}'::jsonb,
          '${prohibitedCategories.replace(/'/g, "''")}'::jsonb,
          '${user.id}'
        ) RETURNING *;
      `);
      sharingRecord = (shareRes.rows || shareRes)[0];
    }

    // 5. Audit Logging
    const actionType = consentCategory === 'child_assent' ? 'CHILD_ASSENT_RECORDED' : 'CONSENT_RECORDED';
    await this.auditLogger.log({
      userId: user.id,
      actionType,
      entityType: 'consent_records',
      entityId: consent.id,
      deviceSessionId,
      details: {
        participantId,
        consentCategory,
        caregiverId,
        linkedConsentId,
        method,
        evidenceCount: attachedEvidence.length,
        hasSharingScope: !!sharingRecord,
      },
      createdBy: user.id,
    });

    return {
      consent,
      evidence: attachedEvidence,
      sharing: sharingRecord,
    };
  }

  /**
   * Withdraw consent with reason - PRESERVES HISTORICAL RECORD
   */
  async withdrawConsent({ user, consentId, reason, deviceSessionId = null }) {
    if (!reason || !reason.trim()) {
      throw new Error('A detailed withdrawal reason is required.');
    }

    const authz = await this.rbac.authorize({
      user,
      action: 'participants:write',
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: ${authz.reason}`);
    }

    const res = await this.db.query(`
      UPDATE consent_records
      SET 
        consent_status = 'withdrawn',
        withdrawn_at = NOW(),
        withdrawal_reason = '${reason.replace(/'/g, "''")}',
        withdrawn_by = '${user.id}',
        updated_at = NOW()
      WHERE id = '${consentId}'
      RETURNING *;
    `);

    const updated = (res.rows || res)[0];
    if (!updated) {
      throw new Error(`Consent record '${consentId}' not found.`);
    }

    await this.auditLogger.log({
      userId: user.id,
      actionType: 'CONSENT_WITHDRAWN',
      entityType: 'consent_records',
      entityId: consentId,
      deviceSessionId,
      details: {
        participantId: updated.participant_id,
        consentCategory: updated.consent_category,
        reason,
        historicalRetentionConfirmed: true,
      },
      createdBy: user.id,
    });

    return updated;
  }

  /**
   * Retrieve full consent history for a participant
   */
  async getConsentHistory(participantId) {
    const res = await this.db.query(`
      SELECT 
        c.*,
        COALESCE(json_agg(DISTINCT e.*) FILTER (WHERE e.id IS NOT NULL), '[]') as evidence,
        COALESCE(json_agg(DISTINCT s.*) FILTER (WHERE s.id IS NOT NULL), '[]') as sharing_authorizations
      FROM consent_records c
      LEFT JOIN consent_evidence_attachments e ON e.consent_record_id = c.id
      LEFT JOIN consent_sharing_authorizations s ON s.consent_record_id = c.id
      WHERE c.participant_id = '${participantId}'
      GROUP BY c.id
      ORDER BY c.created_at DESC;
    `);

    return res.rows || res;
  }
}

module.exports = ConsentService;
