/**
 * Step 9 Verification Test Suite: Referrals & Service Coordination
 * 
 * Verifies:
 *  1. Execution of all 12 migrations.
 *  2. Referral partner directory retrieval (FR-044).
 *  3. Enforcement of active consent gate for referral creation (FR-045).
 *  4. Strict minimum-necessary information enforcement: unconsented categories
 *     (e.g. assessment summaries) are stripped when consent only covers contact details (FR-045 - User Scenario).
 *  5. Generated referral document contains ONLY consented fields (FR-048 - User Scenario).
 *  6. Referral lifecycle status transitions across 8 canonical statuses (FR-046).
 *  7. Isolated one-way partner feedback intake (FR-047).
 *  8. Full audit trail recorded in audit_events.
 */

const path = require('path');
const { hashPassword } = require('../src/auth/password-util');
const AuditLogger = require('../src/auth/audit-logger');
const SessionService = require('../src/auth/session-service');
const RbacEngine = require('../src/auth/rbac');
const ConsentGate = require('../src/consent/consent-gate');
const ReferralService = require('../src/referrals/referral-service');

async function getClient() {
  require('dotenv').config();

  if (process.env.DATABASE_URL) {
    try {
      const { Client } = require('pg');
      const client = new Client({
        connectionString: process.env.DATABASE_URL,
        ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
      });
      await client.connect();
      return {
        type: 'pg',
        client,
        query: (sql, params) => client.query(sql, params),
        close: () => client.end(),
      };
    } catch (err) {
      console.warn('Could not connect to DATABASE_URL, using clean PGlite:', err.message);
    }
  }

  const { PGlite } = require('@electric-sql/pglite');
  const pglite = new PGlite();
  return {
    type: 'pglite',
    client: pglite,
    query: async (sql, params) => pglite.query(sql, params),
    close: async () => {},
  };
}

async function runAllMigrations(db) {
  console.log('\n--- Running All Step 1 to Step 12 Migrations ---');
  const migrationFiles = [
    '20260923000001_create_extensions_and_enums.js',
    '20260923000002_create_core_tables.js',
    '20260923000003_enforce_business_rules.js',
    '20260923000004_data_classification_and_rls.js',
    '20260923000005_auth_and_rbac.js',
    '20260923000006_registration_and_uncertain_data.js',
    '20260923000007_consent_and_assent.js',
    '20260923000008_intake_eligibility_and_case_opening.js',
    '20260923000009_assessment_engine.js',
    '20260923000010_case_planning_and_goals.js',
    '20260923000011_case_notes_and_interventions.js',
    '20260923000012_referrals_and_service_coordination.js',
  ];

  const knexMock = {
    raw: async (sql, bindings) => {
      if (bindings && bindings.length > 0) {
        let idx = 0;
        const formattedSql = sql.replace(/\?/g, () => {
          const val = bindings[idx++];
          if (val === null || val === undefined) return 'NULL';
          if (typeof val === 'number') return val;
          return `'${String(val).replace(/'/g, "''")}'`;
        });
        if (db.type === 'pglite' && db.client.exec) {
          return await db.client.exec(formattedSql);
        }
        return await db.query(formattedSql);
      }
      if (db.type === 'pglite' && db.client.exec) {
        return await db.client.exec(sql);
      }
      return await db.query(sql);
    },
  };

  for (const file of migrationFiles) {
    const migration = require(path.join(__dirname, '..', 'migrations', file));
    await migration.up(knexMock);
    console.log(`  ✓ Applied migration: ${file}`);
  }
}

async function runStep9Tests() {
  const db = await getClient();
  await runAllMigrations(db);

  const auditLogger = new AuditLogger(db);
  const sessionService = new SessionService(db, auditLogger);
  const rbac = new RbacEngine(db, sessionService, auditLogger);
  const consentGate = new ConsentGate(db, auditLogger);
  const referralService = new ReferralService(db, rbac, consentGate, auditLogger);

  console.log('\n--- Beginning Step 9 Verification ---');
  let passed = 0;
  let failed = 0;

  function assert(condition, message) {
    if (condition) {
      console.log(`  [PASS] ${message}`);
      passed++;
    } else {
      console.error(`  [FAIL] ${message}`);
      failed++;
    }
  }

  // 1. Seed Caseworker, Participant, Case, and Consent with Restricted Sharing Matrix
  console.log('\n-> 1. Seeding caseworker, participant, case, and restricted consent record...');
  const pwHash = await hashPassword('Password#2026!Secure');

  const cwRes = await db.query(`
    INSERT INTO users (name, email, role, team, programme_scope, geography_scope, status, password_hash)
    VALUES ('Blessing Worker', 'blessing9@familyimpact.org', 'case_worker', 'Harare East', 'all', 'Harare', 'active', '${pwHash}')
    RETURNING *;
  `);
  const caseworker = (cwRes.rows || cwRes)[0];

  const partRes = await db.query(`
    INSERT INTO participants (unique_participant_number, names, sex, date_of_birth, dob_certainty, created_by)
    VALUES ('FI-HRE-2026-9001', 'Rutendo SingleMother', 'Female', '1998-04-12', 'known', '${caseworker.id}')
    RETURNING *;
  `);
  const participant = (partRes.rows || partRes)[0];

  const caseRes = await db.query(`
    INSERT INTO cases (
      case_number, participant_id, status, risk_level, programme_stream,
      assigned_worker_id, opening_date, review_due_date, created_by
    ) VALUES (
      'CAS-HRE-2026-9001', '${participant.id}', 'Active support', 'medium', 'single_mother',
      '${caseworker.id}', CURRENT_DATE - 10, CURRENT_DATE + 20, '${caseworker.id}'
    )
    RETURNING *;
  `);
  const caseRecord = (caseRes.rows || caseRes)[0];

  // Create Consent Record with STRICTLY RESTRICTED SHARING: 'contact_details' ONLY
  const consentRecordRes = await db.query(`
    INSERT INTO consent_records (
      participant_id, consent_category, consent_type, consent_status,
      grant_date, expiry_date, method, scope, created_by
    ) VALUES (
      '${participant.id}', 'adult_participant', 'referral_service_coordination', 'active',
      CURRENT_DATE, CURRENT_DATE + 365, 'written_signature', 'restricted_referral_only', '${caseworker.id}'
    )
    RETURNING *;
  `);
  const consentRecord = (consentRecordRes.rows || consentRecordRes)[0];

  // Insert sharing matrix restricted to contact_details only
  await db.query(`
    INSERT INTO consent_sharing_authorizations (
      consent_record_id,
      allowed_partner_types,
      allowed_partner_names,
      allowed_data_categories,
      prohibited_data_categories,
      created_by
    ) VALUES (
      '${consentRecord.id}',
      '["legal_aid", "health_clinic"]'::jsonb,
      '[]'::jsonb,
      '["contact_details"]'::jsonb,
      '["assessment_summary", "case_notes", "safeguarding_reports"]'::jsonb,
      '${caseworker.id}'
    );
  `);

  // 2. Query Referral Partner Directory (FR-044)
  console.log('\n-> 2. Verifying referral partner directory (FR-044)...');
  const partners = await referralService.listPartners();
  assert(partners.length >= 4, `Found ${partners.length} configured partner organizations (expected >= 4).`);
  const legalAidPartner = partners.find(p => p.partner_type === 'legal_aid');
  assert(legalAidPartner !== undefined, 'Found legal aid partner organization: Legal Aid & Women Rights Trust.');
  assert(
    legalAidPartner.services_offered.includes('child_maintenance'),
    'Partner services include child maintenance support.'
  );

  // 3. Consent Gate Rejection Test
  console.log('\n-> 3. Testing consent gate enforcement on referrals (FR-045)...');
  let missingConsentBlocked = false;
  try {
    await referralService.createReferral({
      user: caseworker,
      caseId: caseRecord.id,
      participantId: participant.id,
      partnerId: legalAidPartner.id,
      consentRecordId: '00000000-0000-0000-0000-000000000000', // Non-existent consent
      referralData: {
        reason: 'Seeking legal child maintenance support',
        serviceRequested: 'Child maintenance representation',
      },
    });
  } catch (err) {
    missingConsentBlocked = true;
    assert(err.message.includes('Linked consent record does not exist') || err.message.includes('not active'), 'Rejected referral referencing non-existent consent.');
  }
  assert(missingConsentBlocked, 'FR-045 Enforced: Referrals strictly require active valid consent.');

  // 4. Minimum Necessary Enforcement Test (User Required Scenario)
  console.log('\n-> 4. Testing Minimum Necessary Information filtering (User Required Test)...');
  // Attempt to pass both permitted contact details AND unconsented assessment summary
  const proposedPayload = {
    contact_details: {
      client_name: 'Rutendo SingleMother',
      phone_number: '+263-772-554433',
      residence_area: 'Stand 12, Highfield, Harare',
      safe_calling_time: 'Morning 09:00 - 12:00',
    },
    assessment_summary: {
      assessed_risk_level: 'critical',
      psychosocial_score: 85,
      clinical_notes: 'High trauma vulnerability and emotional distress due to abandonment.',
    },
    case_notes: {
      home_visit_observations: 'Home had limited furniture. Client reported severe distress.',
    },
  };

  const referral = await referralService.createReferral({
    user: caseworker,
    caseId: caseRecord.id,
    participantId: participant.id,
    partnerId: legalAidPartner.id,
    consentRecordId: consentRecord.id,
    referralData: {
      reason: 'Assistance with filing for child maintenance and birth certificate registration.',
      serviceRequested: 'Legal maintenance representation and documentation aid',
      urgency: 'high',
      followUpDate: '2026-10-05',
    },
    proposedPayload,
  });

  assert(referral && referral.id, 'Referral created successfully.');
  assert(referral.referral_number.startsWith('REF-HRE-2026-'), `Generated referral number: ${referral.referral_number}.`);
  assert(referral.status === 'drafted', 'Initial referral status is "drafted".');

  // Verify that unconsented categories were stripped
  assert(
    referral.stripped_categories.includes('assessment_summary'),
    'Unconsented assessment_summary was stripped from referral payload.'
  );
  assert(
    referral.stripped_categories.includes('case_notes'),
    'Unconsented case_notes was stripped from referral payload.'
  );

  const storedPayload = typeof referral.transmitted_data_payload === 'string'
    ? JSON.parse(referral.transmitted_data_payload)
    : referral.transmitted_data_payload;

  assert(storedPayload.contact_details !== undefined, 'Consented contact_details is present in transmitted payload.');
  assert(storedPayload.assessment_summary === undefined, 'assessment_summary is ABSENT from transmitted payload.');
  assert(storedPayload.case_notes === undefined, 'case_notes is ABSENT from transmitted payload.');

  // 5. Generate Referral Document & Confirm Only Permitted Fields Exist (User Required Test)
  console.log('\n-> 5. Verifying generated referral document strictly contains only permitted fields (FR-048)...');
  const referralDoc = await referralService.generateReferralDocument(referral.id);

  assert(referralDoc.referralNumber === referral.referral_number, 'Generated document matches referral number.');
  assert(referralDoc.receivingPartner.organization === legalAidPartner.name, 'Document addresses correct receiving partner.');
  assert(referralDoc.consentedInformation.contact_details !== undefined, 'Document includes permitted contact details.');
  assert(
    referralDoc.consentedInformation.contact_details.phone_number === '+263-772-554433',
    'Document includes permitted client phone number.'
  );

  // Crucial test check: confirm no unconsented assessment or clinical summary leaked into document
  assert(
    referralDoc.consentedInformation.assessment_summary === undefined,
    'SAFEGUARDING CONFIRMED: assessment_summary is strictly excluded from generated referral document.'
  );
  assert(
    referralDoc.consentedInformation.case_notes === undefined,
    'SAFEGUARDING CONFIRMED: case_notes are strictly excluded from generated referral document.'
  );
  assert(
    JSON.stringify(referralDoc).includes('High trauma vulnerability') === false,
    'LEAK CHECK CONFIRMED: Sensitive clinical assessment narrative is completely absent from referral document.'
  );

  // 6. Referral Lifecycle Tracking across Canonical Statuses (FR-046)
  console.log('\n-> 6. Testing referral status lifecycle transitions (FR-046)...');
  // Transition: drafted -> sent
  const sentRef = await referralService.updateReferralStatus({
    user: caseworker,
    referralId: referral.id,
    newStatus: 'sent',
    transitionNotes: 'Referral packet transmitted via secure email to Advocate Moyo.',
  });
  assert(sentRef.status === 'sent', 'Referral transitioned to "sent".');
  assert(sentRef.sent_at !== null, 'sent_at timestamp populated.');

  // Transition: sent -> accepted
  const acceptedRef = await referralService.updateReferralStatus({
    user: caseworker,
    referralId: referral.id,
    newStatus: 'accepted',
    transitionNotes: 'Legal Aid confirmed intake eligibility and assigned intake lawyer.',
  });
  assert(acceptedRef.status === 'accepted', 'Referral transitioned to "accepted".');

  // Transition: accepted -> appointment_made
  const apptRef = await referralService.updateReferralStatus({
    user: caseworker,
    referralId: referral.id,
    newStatus: 'appointment_made',
    transitionNotes: 'Initial legal consultation scheduled for October 8th, 10:00 AM.',
  });
  assert(apptRef.status === 'appointment_made', 'Referral transitioned to "appointment_made".');

  // 7. Isolated Partner Feedback Ingestion (FR-047)
  console.log('\n-> 7. Testing isolated one-way partner feedback intake (FR-047)...');
  const feedback = await referralService.recordPartnerFeedback({
    user: caseworker,
    referralId: referral.id,
    feedbackData: {
      partnerContactName: 'Advocate Moyo',
      partnerContactRole: 'Legal Aid Counsel',
      outcomeStatus: 'service_delivered',
      serviceDate: '2026-10-08',
      feedbackNotes: 'Consultation conducted. Child maintenance application successfully prepared and filed at Harare Magistrates Court (Case #MNT-2026-441).',
      nextSteps: 'Court hearing set for November 12th. Client requested copy of marriage certificate.',
    },
  });

  assert(feedback && feedback.id, 'Partner feedback recorded successfully.');
  assert(feedback.outcome_status === 'service_delivered', 'Feedback outcome recorded as service_delivered.');

  // Verify referral was automatically transitioned to service_received
  const updatedRef = await referralService.getReferral(referral.id);
  assert(updatedRef.status === 'service_received', 'Referral status automatically progressed to "service_received".');
  assert(updatedRef.status_history.length >= 4, `Status history contains ${updatedRef.status_history.length} logged transitions.`);
  assert(updatedRef.feedback.length === 1, 'Partner feedback attached to referral.');
  assert(
    updatedRef.feedback[0].feedback_notes.includes('Harare Magistrates Court'),
    'Partner feedback notes retrievable on referral.'
  );

  // 8. Audit Trail Verification
  console.log('\n-> 8. Verifying immutable audit trail in audit_events...');
  const auditRes = await db.query(`
    SELECT action_type, entity_type, entity_id, details
    FROM audit_events
    WHERE action_type IN ('REFERRAL_CREATED', 'REFERRAL_STATUS_UPDATED', 'REFERRAL_FEEDBACK_RECORDED')
    ORDER BY created_at ASC;
  `);
  const events = auditRes.rows || auditRes;
  assert(events.length >= 3, `Recorded ${events.length} referral audit events (expected >= 3).`);

  const createdEv = events.find(e => e.action_type === 'REFERRAL_CREATED');
  assert(createdEv !== undefined, 'REFERRAL_CREATED logged in audit_events.');
  assert(
    createdEv.details.strippedCategories.includes('assessment_summary'),
    'Audit event recorded that unconsented assessment summary was stripped.'
  );

  const statusEv = events.find(e => e.action_type === 'REFERRAL_STATUS_UPDATED');
  assert(statusEv !== undefined, 'REFERRAL_STATUS_UPDATED logged in audit_events.');

  const feedbackEv = events.find(e => e.action_type === 'REFERRAL_FEEDBACK_RECORDED');
  assert(feedbackEv !== undefined, 'REFERRAL_FEEDBACK_RECORDED logged in audit_events.');

  console.log(`\n========================================`);
  console.log(`Step 9 Verification Complete: ${passed} passed, ${failed} failed.`);
  console.log(`========================================\n`);

  await db.close();
  if (failed > 0) {
    process.exit(1);
  }
}

runStep9Tests().catch((err) => {
  console.error('Fatal error during Step 9 verification:', err);
  process.exit(1);
});
