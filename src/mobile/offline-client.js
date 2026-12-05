/**
 * Mobile Offline Client Engine for FI-CMIS
 * Compliant with FR-080, FR-081, FR-082, FR-083, FR-084, and NFR-010.
 * 
 * Simulates the React Native / Expo on-device encrypted storage engine (SQLCipher equivalent)
 * with AES-256-GCM encryption-at-rest, local outbox queue, conflict tracking,
 * and remote data wipe on administrative device revocation.
 */

const crypto = require('crypto');
const caseworkConfig = require('../config/casework-config');

class EncryptedStorage {
  constructor(encryptionKey = null) {
    // 256-bit AES encryption key
    if (encryptionKey) {
      if (Buffer.isBuffer(encryptionKey) && encryptionKey.length === 32) {
        this.key = encryptionKey;
      } else {
        this.key = crypto.createHash('sha256').update(String(encryptionKey)).digest();
      }
    } else {
      this.key = crypto.randomBytes(32);
    }
    this.tables = {
      participants: new Map(),
      cases: new Map(),
      caseNotes: new Map(),
      outbox: [],
      meta: new Map(),
    };
  }

  _encrypt(data) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const plaintext = JSON.stringify(data);
    let ciphertext = cipher.update(plaintext, 'utf8', 'hex');
    ciphertext += cipher.final('hex');
    const authTag = cipher.getAuthTag();

    return {
      ciphertext,
      iv: iv.toString('hex'),
      authTag: authTag.toString('hex'),
    };
  }

  _decrypt(encryptedObj) {
    if (!encryptedObj || !encryptedObj.ciphertext) return null;
    const iv = Buffer.from(encryptedObj.iv, 'hex');
    const authTag = Buffer.from(encryptedObj.authTag, 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAuthTag(authTag);

    let plaintext = decipher.update(encryptedObj.ciphertext, 'hex', 'utf8');
    plaintext += decipher.final('utf8');
    return JSON.parse(plaintext);
  }

  set(table, id, record) {
    const encrypted = this._encrypt(record);
    this.tables[table].set(id, encrypted);
  }

  get(table, id) {
    const encrypted = this.tables[table].get(id);
    if (!encrypted) return null;
    return this._decrypt(encrypted);
  }

  getAll(table) {
    const records = [];
    for (const [id, enc] of this.tables[table].entries()) {
      records.push(this._decrypt(enc));
    }
    return records;
  }

  delete(table, id) {
    this.tables[table].delete(id);
  }

  // Outbox operations
  pushOutbox(mutation) {
    const encrypted = this._encrypt(mutation);
    this.tables.outbox.push(encrypted);
  }

  getOutbox() {
    return this.tables.outbox.map(enc => this._decrypt(enc));
  }

  clearOutboxIds(successfulMutationIds) {
    const idSet = new Set(successfulMutationIds);
    const remaining = [];
    for (const enc of this.tables.outbox) {
      const item = this._decrypt(enc);
      if (!idSet.has(item.clientMutationId)) {
        remaining.push(enc);
      }
    }
    this.tables.outbox = remaining;
  }

  wipeAll() {
    this.tables.participants.clear();
    this.tables.cases.clear();
    this.tables.caseNotes.clear();
    this.tables.outbox = [];
    this.tables.meta.clear();
    // Overwrite encryption key
    this.key = crypto.randomBytes(32);
  }
}

class OfflineClient {
  /**
   * @param {Object} config
   * @param {string} config.deviceIdentifier
   * @param {Object} config.user Authenticated caseworker
   * @param {Buffer} [config.encryptionKey] 32-byte key for local storage encryption
   */
  constructor({ deviceIdentifier, user, encryptionKey = null }) {
    this.deviceIdentifier = deviceIdentifier;
    this.user = user;
    this.storage = new EncryptedStorage(encryptionKey);
    this.isOnline = true; // default online; can be set false for offline/airplane mode
    this.lastSyncAt = null;
    this.activeConflicts = [];
    this.syncErrors = [];
    this.isWiped = false;
  }

  /**
   * Simulate Airplane Mode or Network Disconnection
   * @param {boolean} online
   */
  setNetworkStatus(online) {
    this.isOnline = Boolean(online);
  }

  /**
   * 1. Offline Participant Registration (FR-080)
   */
  offlineRegisterParticipant(participantData) {
    if (this.isWiped) throw new Error('App data is wiped.');

    const participantId = participantData.id || crypto.randomUUID();
    const uniqueNumber = participantData.uniqueParticipantNumber || `FI-MOB-2026-${Math.floor(1000 + Math.random() * 9000)}`;

    const localRecord = {
      ...participantData,
      id: participantId,
      unique_participant_number: uniqueNumber,
      names: participantData.names,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      _syncStatus: 'queued_in_outbox',
    };

    // Store in local encrypted database
    this.storage.set('participants', participantId, localRecord);

    // Queue mutation in outbox
    const mutation = {
      clientMutationId: crypto.randomUUID(),
      type: 'REGISTER_PARTICIPANT',
      payload: localRecord,
      createdAt: new Date().toISOString(),
    };
    this.storage.pushOutbox(mutation);

    return localRecord;
  }

  /**
   * 2. Offline Case Note Creation (FR-080)
   */
  offlineCreateCaseNote(noteData) {
    if (this.isWiped) throw new Error('App data is wiped.');

    const noteId = noteData.id || crypto.randomUUID();
    const localRecord = {
      ...noteData,
      id: noteId,
      author_id: this.user.id,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      is_locked: false,
      _syncStatus: 'queued_in_outbox',
    };

    this.storage.set('caseNotes', noteId, localRecord);

    const mutation = {
      clientMutationId: crypto.randomUUID(),
      type: 'CREATE_CASE_NOTE',
      payload: localRecord,
      createdAt: new Date().toISOString(),
    };
    this.storage.pushOutbox(mutation);

    return localRecord;
  }

  /**
   * 3. Offline Case Note Edit with 48h Lock Window Check (Step 8 parity)
   */
  offlineEditCaseNote(noteId, updateData) {
    if (this.isWiped) throw new Error('App data is wiped.');

    const existingNote = this.storage.get('caseNotes', noteId);
    if (!existingNote) {
      throw new Error(`Note '${noteId}' not found in local encrypted database.`);
    }

    // Check lock window parity (FR-041)
    const createdAtTime = new Date(existingNote.created_at).getTime();
    const elapsedHours = (Date.now() - createdAtTime) / (1000 * 60 * 60);

    if (existingNote.is_locked || elapsedHours >= caseworkConfig.NOTE_LOCK_HOURS) {
      throw new Error(
        `Case note is locked (> ${caseworkConfig.NOTE_LOCK_HOURS} hours elapsed). ` +
        `Direct offline edits are prohibited; please use offlineAmendCaseNote().`
      );
    }

    const updatedNote = {
      ...existingNote,
      ...updateData,
      updated_at: new Date().toISOString(),
      _syncStatus: 'queued_in_outbox',
    };
    this.storage.set('caseNotes', noteId, updatedNote);

    const mutation = {
      clientMutationId: crypto.randomUUID(),
      type: 'UPDATE_CASE_NOTE',
      payload: {
        noteId,
        ...updateData,
      },
      baseServerUpdatedAt: existingNote.updated_at,
      createdAt: new Date().toISOString(),
    };
    this.storage.pushOutbox(mutation);

    return updatedNote;
  }

  /**
   * 4. Offline Case Note Amendment (for locked notes)
   */
  offlineAmendCaseNote(noteId, amendmentData) {
    if (this.isWiped) throw new Error('App data is wiped.');

    const mutation = {
      clientMutationId: crypto.randomUUID(),
      type: 'CREATE_NOTE_AMENDMENT',
      payload: {
        noteId,
        amendmentText: amendmentData.amendmentText,
        reasonForAmendment: amendmentData.reasonForAmendment,
      },
      createdAt: new Date().toISOString(),
    };
    this.storage.pushOutbox(mutation);
    return mutation;
  }

  /**
   * 5. Offline Consent Recording (UAT-01)
   */
  offlineRecordConsent(consentData) {
    if (this.isWiped) throw new Error('App data is wiped.');
    const consentId = consentData.id || crypto.randomUUID();
    const localRecord = {
      ...consentData,
      id: consentId,
      _syncStatus: 'queued_in_outbox',
      created_at: new Date().toISOString(),
    };
    this.storage.pushOutbox({
      clientMutationId: crypto.randomUUID(),
      type: 'RECORD_CONSENT',
      payload: localRecord,
      createdAt: new Date().toISOString(),
    });
    return consentId;
  }

  /**
   * 6. Offline Assessment Recording (UAT-01)
   */
  offlineRecordAssessment(assessData) {
    if (this.isWiped) throw new Error('App data is wiped.');
    const assessId = assessData.id || crypto.randomUUID();
    const localRecord = {
      ...assessData,
      id: assessId,
      _syncStatus: 'queued_in_outbox',
      created_at: new Date().toISOString(),
    };
    this.storage.pushOutbox({
      clientMutationId: crypto.randomUUID(),
      type: 'RECORD_ASSESSMENT',
      payload: localRecord,
      createdAt: new Date().toISOString(),
    });
    return assessId;
  }

  /**
   * 7. Sync Status Visibility (FR-082)
   */
  getSyncStatus() {
    const outbox = this.storage.getOutbox();
    return {
      isOnline: this.isOnline,
      isWiped: this.isWiped,
      unsyncedRecordsCount: outbox.length,
      outboxQueue: outbox.map(m => ({
        mutationId: m.clientMutationId,
        type: m.type,
        createdAt: m.createdAt,
        entityType: m.type.includes('PARTICIPANT') ? 'participants' : 'case_notes',
      })),
      lastSyncAt: this.lastSyncAt,
      activeConflictsCount: this.activeConflicts.length,
      activeConflicts: this.activeConflicts,
      syncErrors: this.syncErrors,
    };
  }

  /**
   * 6. Perform Synchronization (FR-080, FR-083, FR-084, FR-085)
   * 
   * @param {Object} syncService Instance of backend SyncService
   * @returns {Promise<Object>} Sync outcome
   */
  async sync(syncService) {
    if (this.isWiped) {
      throw new Error('Device is wiped and cannot synchronize.');
    }

    if (!this.isOnline) {
      throw new Error('Cannot synchronize while offline (Airplane mode active).');
    }

    // A. Check device status & Remote Wipe (FR-084)
    const status = await syncService.checkDeviceStatus({
      deviceIdentifier: this.deviceIdentifier,
    });

    if (status.isRevoked || status.wipeRequired) {
      this.wipeLocalData();
      await syncService.acknowledgeWipe({ deviceIdentifier: this.deviceIdentifier });
      throw new Error('REMOTE WIPE TRIGGERED: Device revoked by administration. Local encrypted casework data has been purged.');
    }

    const outbox = this.storage.getOutbox();
    let pushedCount = 0;
    const handledMutationIds = [];

    // B. Push local outbox mutations to server
    if (outbox.length > 0) {
      const pushRes = await syncService.pushSyncMutations({
        user: this.user,
        deviceIdentifier: this.deviceIdentifier,
        mutations: outbox,
      });

      if (pushRes.wipeRequired) {
        this.wipeLocalData();
        await syncService.acknowledgeWipe({ deviceIdentifier: this.deviceIdentifier });
        throw new Error('REMOTE WIPE TRIGGERED during push.');
      }

      pushedCount = pushRes.syncedCount || 0;

      // Handle any detected conflicts (FR-083)
      if (pushRes.conflicts && pushRes.conflicts.length > 0) {
        this.activeConflicts = [...this.activeConflicts, ...pushRes.conflicts];
      }

      // Collect IDs of mutations that did not have severe syntax errors
      for (const m of outbox) {
        const hasConflict = pushRes.conflicts.some(c => c.entityId === (m.payload.id || m.payload.noteId));
        if (!hasConflict) {
          handledMutationIds.push(m.clientMutationId);
        }
      }

      this.storage.clearOutboxIds(handledMutationIds);
    }

    // C. Pull incremental caseload download (FR-085, NFR-010)
    const pullRes = await syncService.pullIncrementalSync({
      user: this.user,
      deviceIdentifier: this.deviceIdentifier,
      lastSyncTimestamp: this.lastSyncAt,
    });

    if (pullRes.wipeRequired) {
      this.wipeLocalData();
      await syncService.acknowledgeWipe({ deviceIdentifier: this.deviceIdentifier });
      throw new Error('REMOTE WIPE TRIGGERED during pull.');
    }

    // Merge downward caseload into local encrypted storage
    const caseload = pullRes.caseload || {};
    if (caseload.cases) {
      for (const c of caseload.cases) {
        this.storage.set('cases', c.id, c);
      }
    }
    if (caseload.participants) {
      for (const p of caseload.participants) {
        this.storage.set('participants', p.id, p);
      }
    }
    if (caseload.notes) {
      for (const n of caseload.notes) {
        this.storage.set('caseNotes', n.id, n);
      }
    }

    this.lastSyncAt = pullRes.serverTimestamp;

    return {
      success: true,
      pushedCount,
      remainingOutboxCount: this.storage.getOutbox().length,
      activeConflictsCount: this.activeConflicts.length,
      pulledCasesCount: (caseload.cases || []).length,
      pulledNotesCount: (caseload.notes || []).length,
      lastSyncAt: this.lastSyncAt,
    };
  }

  /**
   * 7. Remote Wipe Local Data (FR-084)
   */
  wipeLocalData() {
    this.storage.wipeAll();
    this.activeConflicts = [];
    this.syncErrors = [];
    this.lastSyncAt = null;
    this.isWiped = true;
  }
}

module.exports = {
  OfflineClient,
  EncryptedStorage,
};
