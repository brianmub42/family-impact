/**
 * Mobile Offline Synchronization & Device Management Service for FI-CMIS
 * Compliant with FR-080, FR-081, FR-082, FR-083, FR-084, FR-085, and NFR-010.
 */

const crypto = require('crypto');
const caseworkConfig = require('../config/casework-config');

class SyncService {
  /**
   * @param {Object} db Database connection adapter
   * @param {Object} rbacEngine 5-Axis RBAC authorization engine
   * @param {Object} auditLogger Audit logging facility
   */
  constructor(db, rbacEngine, auditLogger) {
    this.db = db;
    this.rbac = rbacEngine;
    this.auditLogger = auditLogger;
  }

  escapeStr(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/'/g, "''");
  }

  /**
   * Register a new mobile device for a caseworker (FR-084)
   * 
   * @param {Object} params
   * @param {Object} params.user Enrolling user
   * @param {string} params.deviceIdentifier Unique hardware / client UUID
   * @param {string} [params.deviceName]
   * @param {string} [params.platform] 'android' | 'ios'
   * @param {string} [params.appVersion]
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>} Registered device record
   */
  async registerDevice({
    user,
    deviceIdentifier,
    deviceName = 'Caseworker Mobile',
    platform = 'android',
    appVersion = '1.0.0',
    deviceSessionId = null,
  }) {
    if (!deviceIdentifier) {
      throw new Error('Device identifier is required for registration.');
    }

    const checkRes = await this.db.query(`
      SELECT * FROM registered_devices
      WHERE device_identifier = '${this.escapeStr(deviceIdentifier)}';
    `);
    const existing = (checkRes.rows || checkRes)[0];

    if (existing) {
      // Re-activate if same user and not administratively revoked
      if (existing.is_revoked) {
        throw new Error(`Device '${deviceIdentifier}' has been revoked by administration and cannot be re-registered.`);
      }

      const updateRes = await this.db.query(`
        UPDATE registered_devices
        SET user_id = '${user.id}',
            device_name = '${this.escapeStr(deviceName)}',
            platform = '${this.escapeStr(platform)}',
            app_version = '${this.escapeStr(appVersion)}',
            updated_at = NOW()
        WHERE id = '${existing.id}'
        RETURNING *;
      `);
      return (updateRes.rows || updateRes)[0];
    }

    const insertRes = await this.db.query(`
      INSERT INTO registered_devices (
        user_id, device_identifier, device_name, platform, app_version, created_by
      ) VALUES (
        '${user.id}', '${this.escapeStr(deviceIdentifier)}', '${this.escapeStr(deviceName)}',
        '${this.escapeStr(platform)}', '${this.escapeStr(appVersion)}', '${user.id}'
      ) RETURNING *;
    `);
    const device = (insertRes.rows || insertRes)[0];

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'DEVICE_REGISTERED',
        entityType: 'registered_devices',
        entityId: device.id,
        deviceSessionId,
        details: {
          deviceIdentifier,
          platform,
          deviceName,
          appVersion,
        },
      });
    }

    return device;
  }

  /**
   * Check device registration and revocation status (FR-084)
   * 
   * @param {Object} params
   * @param {string} params.deviceIdentifier
   * @returns {Promise<Object>} Status object
   */
  async checkDeviceStatus({ deviceIdentifier }) {
    if (!deviceIdentifier) {
      throw new Error('Device identifier is required.');
    }

    const res = await this.db.query(`
      SELECT * FROM registered_devices
      WHERE device_identifier = '${this.escapeStr(deviceIdentifier)}';
    `);
    const device = (res.rows || res)[0];

    if (!device) {
      return {
        isRegistered: false,
        isRevoked: false,
        wipeRequired: false,
      };
    }

    return {
      isRegistered: true,
      deviceId: device.id,
      userId: device.user_id,
      isRevoked: Boolean(device.is_revoked),
      wipeRequired: Boolean(device.is_revoked && !device.wipe_acknowledged_at),
      lastSyncAt: device.last_sync_at,
    };
  }

  /**
   * Revoke a lost/stolen device (Administrator action) (FR-084)
   * 
   * @param {Object} params
   * @param {Object} params.adminUser Authorizing administrator
   * @param {string} params.deviceIdentifier Device to revoke
   * @param {string} params.reason Mandatory reason for revocation
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>} Revoked device record
   */
  async revokeDevice({ adminUser, deviceIdentifier, reason, deviceSessionId = null }) {
    const authz = await this.rbac.authorize({
      user: adminUser,
      action: 'users:manage',
      resource: { entity_type: 'registered_devices' },
      deviceSessionId,
    });
    if (!authz.allowed) {
      throw new Error(`Forbidden: Only System Administrators can revoke mobile devices. Reason: ${authz.reason}`);
    }

    if (!reason || !reason.trim()) {
      throw new Error('Revocation reason is mandatory for device revocation.');
    }

    const res = await this.db.query(`
      UPDATE registered_devices
      SET is_revoked = true,
          revoked_at = NOW(),
          revoked_by = '${adminUser.id}',
          revocation_reason = '${this.escapeStr(reason)}',
          updated_at = NOW()
      WHERE device_identifier = '${this.escapeStr(deviceIdentifier)}'
      RETURNING *;
    `);
    const revoked = (res.rows || res)[0];

    if (!revoked) {
      throw new Error(`Device '${deviceIdentifier}' not found.`);
    }

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: adminUser.id,
        actionType: 'DEVICE_REVOKED',
        entityType: 'registered_devices',
        entityId: revoked.id,
        deviceSessionId,
        details: {
          deviceIdentifier,
          reason,
        },
      });
    }

    return revoked;
  }

  /**
   * Acknowledge that the device completed remote wipe of local data (FR-084)
   */
  async acknowledgeWipe({ deviceIdentifier }) {
    const res = await this.db.query(`
      UPDATE registered_devices
      SET wipe_acknowledged_at = NOW(),
          updated_at = NOW()
      WHERE device_identifier = '${this.escapeStr(deviceIdentifier)}'
      RETURNING *;
    `);
    const device = (res.rows || res)[0];

    if (device && this.auditLogger) {
      await this.auditLogger.log({
        userId: device.user_id,
        actionType: 'DEVICE_WIPE_ACKNOWLEDGED',
        entityType: 'registered_devices',
        entityId: device.id,
        details: { deviceIdentifier },
      });
    }

    return device;
  }

  /**
   * Pull incremental caseload download strictly scoped to user's RBAC authorizations (FR-085, NFR-010)
   * 
   * @param {Object} params
   * @param {Object} params.user Querying caseworker
   * @param {string} params.deviceIdentifier
   * @param {string} [params.lastSyncTimestamp] ISO timestamp of last successful sync
   * @returns {Promise<Object>} Caseload data payload or wipe instruction
   */
  async pullIncrementalSync({ user, deviceIdentifier, lastSyncTimestamp = null }) {
    // 1. Verify device status
    const status = await this.checkDeviceStatus({ deviceIdentifier });
    if (status.isRevoked) {
      return {
        wipeRequired: true,
        revoked: true,
        caseload: { cases: [], participants: [], notes: [], assessments: [], tasks: [] },
      };
    }

    // 2. Query Authorised Caseload strictly scoped to user
    // A caseworker only ever syncs the cases they're authorised to see (assigned_worker_id = user.id)
    // Supervisors sync cases under their supervision
    let caseCondition = `(c.assigned_worker_id = '${user.id}' OR c.supervisor_id = '${user.id}')`;
    if (user.role === 'programme_manager') {
      caseCondition = `(c.programme_stream = '${user.programme_scope}' OR '${user.programme_scope}' = 'all')`;
    }

    let timestampFilter = '';
    if (lastSyncTimestamp) {
      timestampFilter = `AND c.updated_at > '${new Date(lastSyncTimestamp).toISOString()}'`;
    }

    const casesRes = await this.db.query(`
      SELECT c.*, p.names AS participant_name, p.unique_participant_number
      FROM cases c
      JOIN participants p ON c.participant_id = p.id
      WHERE ${caseCondition}
        ${timestampFilter}
      ORDER BY c.updated_at DESC;
    `);
    const authorisedCases = casesRes.rows || casesRes;
    const caseIds = authorisedCases.map(c => `'${c.id}'`);
    const participantIds = authorisedCases.map(c => `'${c.participant_id}'`);

    let participants = [];
    let notes = [];
    let assessments = [];
    let tasks = [];

    if (caseIds.length > 0) {
      // Linked Participants
      const partRes = await this.db.query(`
        SELECT * FROM participants
        WHERE id IN (${participantIds.join(',')})
        ${lastSyncTimestamp ? `AND updated_at > '${new Date(lastSyncTimestamp).toISOString()}'` : ''};
      `);
      participants = partRes.rows || partRes;

      // Case Notes for authorized cases
      const notesRes = await this.db.query(`
        SELECT * FROM case_notes
        WHERE case_id IN (${caseIds.join(',')})
        ${lastSyncTimestamp ? `AND updated_at > '${new Date(lastSyncTimestamp).toISOString()}'` : ''}
        ORDER BY note_date DESC;
      `);
      notes = notesRes.rows || notesRes;

      // Assessments for authorized cases
      const assessRes = await this.db.query(`
        SELECT * FROM case_assessments
        WHERE case_id IN (${caseIds.join(',')})
        ${lastSyncTimestamp ? `AND updated_at > '${new Date(lastSyncTimestamp).toISOString()}'` : ''}
        ORDER BY created_at DESC;
      `);
      assessments = assessRes.rows || assessRes;

      // Tasks for user
      const tasksRes = await this.db.query(`
        SELECT * FROM tasks_and_appointments
        WHERE assigned_to_user_id = '${user.id}'
        ${lastSyncTimestamp ? `AND updated_at > '${new Date(lastSyncTimestamp).toISOString()}'` : ''}
        ORDER BY due_date ASC;
      `);
      tasks = tasksRes.rows || tasksRes;
    }

    // Update last sync time
    await this.db.query(`
      UPDATE registered_devices
      SET last_sync_at = NOW(),
          updated_at = NOW()
      WHERE device_identifier = '${this.escapeStr(deviceIdentifier)}';
    `);

    return {
      wipeRequired: false,
      serverTimestamp: new Date().toISOString(),
      caseload: {
        cases: authorisedCases,
        participants,
        notes,
        assessments,
        tasks,
      },
    };
  }

  /**
   * Process offline mutations pushed from mobile device outbox (FR-080, FR-083)
   * 
   * @param {Object} params
   * @param {Object} params.user Submitting caseworker
   * @param {string} params.deviceIdentifier
   * @param {Array<Object>} params.mutations Array of queued outbox operations
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>} Sync outcome with conflicts and success counts
   */
  async pushSyncMutations({ user, deviceIdentifier, mutations = [], deviceSessionId = null }) {
    // 1. Verify device revocation status
    const status = await this.checkDeviceStatus({ deviceIdentifier });
    if (status.isRevoked) {
      return {
        wipeRequired: true,
        revoked: true,
        syncedCount: 0,
        conflicts: [],
        error: 'Device has been revoked by administration.',
      };
    }

    const deviceId = status.deviceId;
    let syncedCount = 0;
    const conflicts = [];

    for (const mutation of mutations) {
      const { type, payload, clientMutationId, baseServerUpdatedAt } = mutation;

      try {
        switch (type) {
          case 'REGISTER_PARTICIPANT': {
            // Participant registered offline (FR-080)
            const participantId = payload.id || crypto.randomUUID();
            const uniqueNumber = payload.uniqueParticipantNumber || `FI-HRE-2026-${Math.floor(1000 + Math.random() * 9000)}`;
            const dob = payload.dateOfBirth ? `'${payload.dateOfBirth}'` : 'NULL';
            const ageEst = payload.estimatedAge ? parseInt(payload.estimatedAge, 10) : 'NULL';

            const contactJson = JSON.stringify(
              typeof payload.contactDetails === 'string'
                ? { address: payload.contactDetails }
                : (payload.contactDetails || {})
            );
            const safeContactJson = JSON.stringify(
              typeof payload.safeContactRestrictions === 'string'
                ? { notes: payload.safeContactRestrictions, hasRestrictions: true }
                : (payload.safeContactRestrictions || { hasRestrictions: false })
            );
            const commPrefsJson = JSON.stringify(payload.communicationPreferences || {});

            const insertRes = await this.db.query(`
              INSERT INTO participants (
                id, unique_participant_number, names, preferred_name, sex,
                date_of_birth, estimated_age, contact_details, communication_preferences,
                safe_contact_restrictions, created_by
              ) VALUES (
                '${participantId}',
                '${this.escapeStr(uniqueNumber)}',
                '${this.escapeStr(payload.names)}',
                ${payload.preferredName ? `'${this.escapeStr(payload.preferredName)}'` : 'NULL'},
                '${this.escapeStr(payload.sex || 'female')}',
                ${dob},
                ${ageEst},
                '${this.escapeStr(contactJson)}'::jsonb,
                '${this.escapeStr(commPrefsJson)}'::jsonb,
                '${this.escapeStr(safeContactJson)}'::jsonb,
                '${user.id}'
              ) ON CONFLICT (id) DO NOTHING
              RETURNING *;
            `);
            const createdPart = (insertRes.rows || insertRes)[0];
            syncedCount++;
            break;
          }

          case 'CREATE_CASE_NOTE': {
            // Note authored offline (FR-080)
            const noteId = payload.id || crypto.randomUUID();
            const noteDate = payload.noteDate || new Date().toISOString().split('T')[0];
            const participantsPresent = JSON.stringify(payload.participantsPresent || []);

            await this.db.query(`
              INSERT INTO case_notes (
                id, case_id, note_type_id, note_date, location, participants_present,
                summary, factual_observations, participant_statements,
                professional_assessment, planned_action, risks_identified, next_steps,
                author_id, is_locked, created_by
              ) VALUES (
                '${noteId}',
                '${payload.caseId}',
                '${payload.noteTypeId}',
                '${noteDate}',
                '${this.escapeStr(payload.location)}',
                '${this.escapeStr(participantsPresent)}'::jsonb,
                '${this.escapeStr(payload.summary)}',
                '${this.escapeStr(payload.factualObservations || '')}',
                '${this.escapeStr(payload.participantStatements || '')}',
                '${this.escapeStr(payload.professionalAssessment || '')}',
                '${this.escapeStr(payload.plannedAction || '')}',
                ${payload.risksIdentified ? `'${this.escapeStr(payload.risksIdentified)}'` : 'NULL'},
                ${payload.nextSteps ? `'${this.escapeStr(payload.nextSteps)}'` : 'NULL'},
                '${user.id}',
                false,
                '${user.id}'
              ) ON CONFLICT (id) DO NOTHING;
            `);
            syncedCount++;
            break;
          }

          case 'UPDATE_CASE_NOTE': {
            // Edit made offline to an existing note: Check Conflict & Lock Window (FR-083, FR-041)
            const { noteId } = payload;
            const noteRes = await this.db.query(`
              SELECT * FROM case_notes WHERE id = '${noteId}';
            `);
            const serverNote = (noteRes.rows || noteRes)[0];

            if (!serverNote) {
              throw new Error(`Target case note '${noteId}' does not exist on server.`);
            }

            // 1. Detect Conflict: Has server note been updated since the client's baseline?
            const serverUpdatedTime = new Date(serverNote.updated_at).getTime();
            const baselineTime = baseServerUpdatedAt ? new Date(baseServerUpdatedAt).getTime() : 0;

            // If server was updated AFTER client's baseline snapshot -> CONFLICT!
            if (baselineTime > 0 && serverUpdatedTime > baselineTime) {
              // Log conflict to sync_conflicts table (FR-083) - NEVER silently overwrite!
              const conflictRes = await this.db.query(`
                INSERT INTO sync_conflicts (
                  device_id, user_id, entity_type, entity_id,
                  client_version, server_version, base_server_updated_at,
                  status, created_by
                ) VALUES (
                  '${deviceId}',
                  '${user.id}',
                  'case_notes',
                  '${noteId}',
                  '${this.escapeStr(JSON.stringify(payload))}'::jsonb,
                  '${this.escapeStr(JSON.stringify(serverNote))}'::jsonb,
                  '${new Date(baselineTime).toISOString()}',
                  'pending_resolution',
                  '${user.id}'
                ) RETURNING *;
              `);
              const conflictRecord = (conflictRes.rows || conflictRes)[0];

              conflicts.push({
                conflictId: conflictRecord.id,
                entityType: 'case_notes',
                entityId: noteId,
                clientVersion: payload,
                serverVersion: serverNote,
                message: 'Conflict detected: note was updated on server since last sync. Preserving both versions.',
              });

              if (this.auditLogger) {
                await this.auditLogger.log({
                  userId: user.id,
                  actionType: 'SYNC_CONFLICT_DETECTED',
                  entityType: 'sync_conflicts',
                  entityId: conflictRecord.id,
                  deviceSessionId,
                  details: {
                    noteId,
                    serverUpdatedAt: serverNote.updated_at,
                    baseServerUpdatedAt,
                  },
                });
              }

              // Do NOT overwrite server note!
              continue;
            }

            // 2. Lock Window Check (FR-041 Step 8 parity)
            const createdAtTime = new Date(serverNote.created_at).getTime();
            const elapsedHours = (Date.now() - createdAtTime) / (1000 * 60 * 60);

            if (serverNote.is_locked || elapsedHours >= caseworkConfig.NOTE_LOCK_HOURS) {
              // Direct body modification is blocked; must be an amendment
              conflicts.push({
                entityType: 'case_notes',
                entityId: noteId,
                isLockError: true,
                message: 'Note is locked (> 48h elapsed). Direct update rejected; amendment required.',
              });
              continue;
            }

            // No conflict and within lock window: apply update
            await this.db.query(`
              UPDATE case_notes
              SET summary = '${this.escapeStr(payload.summary || serverNote.summary)}',
                  factual_observations = '${this.escapeStr(payload.factualObservations || serverNote.factual_observations)}',
                  participant_statements = '${this.escapeStr(payload.participantStatements || serverNote.participant_statements)}',
                  professional_assessment = '${this.escapeStr(payload.professionalAssessment || serverNote.professional_assessment)}',
                  planned_action = '${this.escapeStr(payload.plannedAction || serverNote.planned_action)}',
                  updated_at = NOW()
              WHERE id = '${noteId}';
            `);
            syncedCount++;
            break;
          }

          case 'CREATE_NOTE_AMENDMENT': {
            // Amendment submitted offline
            await this.db.query(`
              INSERT INTO case_note_amendments (
                case_note_id, amendment_text, reason_for_amendment, author_id, created_by
              ) VALUES (
                '${payload.noteId}',
                '${this.escapeStr(payload.amendmentText)}',
                '${this.escapeStr(payload.reasonForAmendment)}',
                '${user.id}',
                '${user.id}'
              );
            `);
            syncedCount++;
            break;
          }

          case 'RECORD_CONSENT': {
            const consentId = payload.id || crypto.randomUUID();
            await this.db.query(`
              INSERT INTO consent_records (
                id, participant_id, consent_category, consent_type, consent_status,
                grant_date, method, scope, created_by
              ) VALUES (
                '${consentId}',
                '${payload.participantId}',
                '${payload.consentCategory || 'caregiver_consent'}',
                '${payload.consentType || 'programme_participation'}',
                '${payload.consentStatus || 'active'}',
                '${payload.grantDate || new Date().toISOString().split('T')[0]}',
                '${payload.method || 'written_signature'}',
                '${payload.scope || 'full_casework_support'}',
                '${user.id}'
              ) ON CONFLICT (id) DO NOTHING;
            `);
            syncedCount++;
            break;
          }

          case 'RECORD_ASSESSMENT': {
            const assessmentId = payload.id || crypto.randomUUID();
            const caseId = payload.caseId || crypto.randomUUID();
            
            // Ensure case exists for participant
            const cCheck = await this.db.query(`SELECT id FROM cases WHERE id = '${caseId}';`);
            if ((cCheck.rows || cCheck).length === 0) {
              await this.db.query(`
                INSERT INTO cases (
                  id, participant_id, case_number, programme_stream, status, risk_level,
                  assigned_worker_id, opening_date, created_by
                ) VALUES (
                  '${caseId}', '${payload.participantId}', 'CAS-MOB-${Math.floor(1000 + Math.random() * 9000)}',
                  'child_father_absence', 'Active support', '${payload.riskLevel || 'medium'}',
                  '${user.id}', CURRENT_DATE, '${user.id}'
                ) ON CONFLICT (id) DO NOTHING;
              `);
            }

            const tRes = await this.db.query(`SELECT id FROM assessment_templates LIMIT 1;`);
            const templateId = (tRes.rows || tRes)[0]?.id;
            if (templateId) {
              await this.db.query(`
                INSERT INTO case_assessments (
                  id, case_id, template_id, assessor_id, calculated_risk_level, final_risk_level,
                  strengths_summary, needs_summary, risks_summary, created_by
                ) VALUES (
                  '${assessmentId}',
                  '${caseId}',
                  '${templateId}',
                  '${user.id}',
                  '${payload.riskLevel || 'medium'}',
                  '${payload.riskLevel || 'medium'}',
                  '${this.escapeStr(payload.strengthsSummary || 'Resilient')}',
                  '${this.escapeStr(payload.needsSummary || 'Education')}',
                  '${this.escapeStr(payload.risksSummary || 'Parental absence')}',
                  '${user.id}'
                ) ON CONFLICT (id) DO NOTHING;
              `);
            }
            syncedCount++;
            break;
          }

          default:
            console.warn(`Unrecognized offline mutation type: ${type}`);
        }
      } catch (err) {
        console.error(`Error processing mutation ${clientMutationId}:`, err.message);
        conflicts.push({
          mutationId: clientMutationId,
          type,
          error: err.message,
        });
      }
    }

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'MOBILE_SYNC_COMPLETED',
        entityType: 'registered_devices',
        entityId: deviceId,
        deviceSessionId,
        details: {
          syncedCount,
          conflictsCount: conflicts.length,
          deviceIdentifier,
        },
      });
    }

    return {
      wipeRequired: false,
      syncedCount,
      conflicts,
      serverTimestamp: new Date().toISOString(),
    };
  }

  /**
   * Resolve a recorded synchronization conflict (FR-083)
   * 
   * @param {Object} params
   * @param {Object} params.user Resolving user
   * @param {string} params.conflictId UUID of conflict in sync_conflicts
   * @param {string} params.resolutionChoice 'keep_client' | 'keep_server' | 'manual_merge'
   * @param {Object} [params.mergedData] Data to apply if manual_merge or keep_client
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>} Updated conflict record
   */
  async resolveSyncConflict({
    user,
    conflictId,
    resolutionChoice,
    mergedData = null,
    deviceSessionId = null,
  }) {
    if (!['keep_client', 'keep_server', 'manual_merge'].includes(resolutionChoice)) {
      throw new Error(`Invalid resolution choice '${resolutionChoice}'. Must be keep_client, keep_server, or manual_merge.`);
    }

    const confRes = await this.db.query(`
      SELECT * FROM sync_conflicts WHERE id = '${conflictId}';
    `);
    const conflict = (confRes.rows || confRes)[0];
    if (!conflict) {
      throw new Error(`Conflict record '${conflictId}' not found.`);
    }

    if (conflict.status === 'resolved') {
      return conflict;
    }

    const clientVer = conflict.client_version;
    const serverVer = conflict.server_version;

    // Apply chosen resolution to target entity
    if (conflict.entity_type === 'case_notes') {
      let finalData = serverVer;

      if (resolutionChoice === 'keep_client') {
        finalData = clientVer;
      } else if (resolutionChoice === 'manual_merge') {
        finalData = { ...serverVer, ...(mergedData || {}) };
      }

      if (resolutionChoice !== 'keep_server') {
        await this.db.query(`
          UPDATE case_notes
          SET summary = '${this.escapeStr(finalData.summary)}',
              factual_observations = '${this.escapeStr(finalData.factualObservations || finalData.factual_observations || '')}',
              participant_statements = '${this.escapeStr(finalData.participantStatements || finalData.participant_statements || '')}',
              professional_assessment = '${this.escapeStr(finalData.professionalAssessment || finalData.professional_assessment || '')}',
              planned_action = '${this.escapeStr(finalData.plannedAction || finalData.planned_action || '')}',
              updated_at = NOW()
          WHERE id = '${conflict.entity_id}';
        `);
      }
    }

    const updateRes = await this.db.query(`
      UPDATE sync_conflicts
      SET status = 'resolved',
          resolution_choice = '${resolutionChoice}',
          resolved_data = '${this.escapeStr(JSON.stringify(mergedData || {}))}'::jsonb,
          resolved_by = '${user.id}',
          resolved_at = NOW(),
          updated_at = NOW()
      WHERE id = '${conflictId}'
      RETURNING *;
    `);
    const resolvedRecord = (updateRes.rows || updateRes)[0];

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'SYNC_CONFLICT_RESOLVED',
        entityType: 'sync_conflicts',
        entityId: conflictId,
        deviceSessionId,
        details: {
          resolutionChoice,
          entityType: conflict.entity_type,
          entityId: conflict.entity_id,
        },
      });
    }

    return resolvedRecord;
  }
}

module.exports = SyncService;
