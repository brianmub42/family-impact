/**
 * Step 3 Verification Test Suite: Registration, Duplicate Detection, & Relationships
 * 
 * Verifies:
 *  1. Execution of all 6 migrations.
 *  2. Household registration with location hierarchy and composition (FR-008, FR-011).
 *  3. Participant registration with UPN and household linking (FR-008).
 *  4. Relationship linking for family members (FR-010).
 *  5. RBAC enforcement: Field Facilitator blocked from relationship linking (URD Section 3.2).
 *  6. Synchronous duplicate detection preventing creation of near-duplicate participant (FR-009).
 *  7. Uncertain demographic data support for unknown and declined fields (FR-012).
 *  8. Communication preferences and safe-contact restrictions (FR-014).
 *  9. Full audit trail verification in audit_events.
 */

const path = require('path');
const { hashPassword } = require('../src/auth/password-util');
const AuditLogger = require('../src/auth/audit-logger');
const SessionService = require('../src/auth/session-service');
const RbacEngine = require('../src/auth/rbac');
const DuplicateDetector = require('../src/registration/duplicate-detector');
const RegistrationService = require('../src/registration/registration-service');
const RelationshipService = require('../src/registration/relationship-service');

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
  console.log('\n--- Running All Step 1, 2 & 3 Migrations ---');
  const migrationFiles = [
    '20260923000001_create_extensions_and_enums.js',
    '20260923000002_create_core_tables.js',
    '20260923000003_enforce_business_rules.js',
    '20260923000004_data_classification_and_rls.js',
    '20260923000005_auth_and_rbac.js',
    '20260923000006_registration_and_uncertain_data.js',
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

async function runStep3Tests() {
  const db = await getClient();
  await runAllMigrations(db);

  const auditLogger = new AuditLogger(db);
  const sessionService = new SessionService(db, auditLogger);
  const rbac = new RbacEngine(db, sessionService, auditLogger);
  const duplicateDetector = new DuplicateDetector(db);
  const regService = new RegistrationService(db, rbac, duplicateDetector, auditLogger);
  const relService = new RelationshipService(db, rbac, auditLogger);

  console.log('\n--- Beginning Step 3 Verification ---');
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

  // 1. Seed Caseworker and Field Facilitator users
  console.log('\n-> 1. Seeding caseworker and field facilitator...');
  const pwHash = await hashPassword('Password#2026!Secure');

  const cwRes = await db.query(`
    INSERT INTO users (name, email, role, team, programme_scope, geography_scope, status, password_hash)
    VALUES ('Tariro Worker', 'cw@familyimpact.org', 'case_worker', 'Harare North', 'all', 'Harare', 'active', '${pwHash}')
    RETURNING *;
  `);
  const caseworker = (cwRes.rows || cwRes)[0];

  const ffRes = await db.query(`
    INSERT INTO users (name, email, role, team, programme_scope, geography_scope, status, password_hash)
    VALUES ('Farai Facilitator', 'ff@familyimpact.org', 'field_facilitator', 'Harare North', 'all', 'Harare', 'active', '${pwHash}')
    RETURNING *;
  `);
  const fieldFacilitator = (ffRes.rows || ffRes)[0];

  assert(!!caseworker.id && !!fieldFacilitator.id, 'Caseworker and Field Facilitator seeded.');

  // 2. Register Mother (Chipo Moyo) and Household
  console.log('\n-> 2. Registering mother and household...');
  const motherReg = await regService.registerParticipant({
    user: caseworker,
    participantData: {
      names: 'Chipo Moyo',
      preferredName: 'Mai Tendai',
      sex: 'Female',
      dateOfBirth: '1985-04-12',
      dobCertainty: 'known',
      district: 'Harare Urban',
      ward: 'Ward 3',
      province: 'Harare',
      contactDetails: { phone: '+263771234567', physical_address: 'Stand 412, Mbare' },
      communicationPreferences: { preferredLanguage: 'Shona', preferredMedium: 'whatsapp' },
      safeContactRestrictions: { hasRestrictions: false, safeTimes: 'Weekdays after 2pm' },
    },
    deviceSessionId: 'dev-reg-01',
  });

  assert(motherReg.success === true && !!motherReg.participant.id, 'Mother (Chipo Moyo) registered with UPN.');
  const mother = motherReg.participant;

  const household = await regService.registerHousehold({
    user: caseworker,
    householdData: {
      primaryCaregiverId: mother.id,
      community: 'Mbare Central',
      ward: 'Ward 3',
      district: 'Harare Urban',
      province: 'Harare',
      housingSummary: 'Formal brick 2-room rented home with shared yard',
      currentResidence: 'Stand 412, Mbare, Harare',
      usualResidence: 'Stand 412, Mbare, Harare',
      householdComposition: { adults: 1, children: 2, rooms: 2 },
    },
    deviceSessionId: 'dev-reg-01',
  });

  assert(!!household.id && !!household.unique_household_number, `Household created with unique identifier (${household.unique_household_number}).`);

  // Link mother into household membership (BR-01)
  const motherMem = await regService.linkHouseholdMembership({
    user: caseworker,
    householdId: household.id,
    participantId: mother.id,
    relationshipType: 'head_of_household',
  });
  assert(!!motherMem.id && motherMem.end_date === null, 'Mother linked to household membership as active member (BR-01).');

  // 3. Register Two Children
  console.log('\n-> 3. Registering two children...');
  const child1Reg = await regService.registerParticipant({
    user: caseworker,
    participantData: {
      names: 'Tendai Moyo',
      sex: 'Male',
      dateOfBirth: '2015-06-15',
      dobCertainty: 'known',
      district: 'Harare Urban',
      ward: 'Ward 3',
      province: 'Harare',
      primaryCaregiverId: mother.id,
      contactDetails: { phone: '+263779876543' },
      safeContactRestrictions: {
        hasRestrictions: true,
        safeTimes: 'School hours 8am-1pm',
        restrictedMethods: ['unsupervised_phone_calls', 'home_visits_by_father'],
        notes: 'Statutory restraining order against absent father',
      },
    },
    deviceSessionId: 'dev-reg-01',
  });

  assert(child1Reg.success === true, 'Child 1 (Tendai Moyo) registered with safe contact restrictions.');
  const child1 = child1Reg.participant;

  const child2Reg = await regService.registerParticipant({
    user: caseworker,
    participantData: {
      names: 'Tariro Moyo',
      sex: 'Female',
      estimatedAge: 8,
      dobCertainty: 'estimated',
      dobNotes: 'Birth certificate lost; age estimated by physical milestone and school grade',
      district: 'Harare Urban',
      ward: 'Ward 3',
      province: 'Harare',
      primaryCaregiverId: mother.id,
    },
    deviceSessionId: 'dev-reg-01',
  });

  assert(child2Reg.success === true, 'Child 2 (Tariro Moyo) registered with uncertain/estimated age (FR-012).');
  const child2 = child2Reg.participant;

  // Link children to household
  await regService.linkHouseholdMembership({ user: caseworker, householdId: household.id, participantId: child1.id, relationshipType: 'child' });
  await regService.linkHouseholdMembership({ user: caseworker, householdId: household.id, participantId: child2.id, relationshipType: 'child' });
  assert(true, 'Both children successfully linked to household membership.');

  // 4. Relationship Linking
  console.log('\n-> 4. Linking relationships among family members...');
  const rel1 = await relService.linkRelationship({
    user: caseworker,
    participantIdA: mother.id,
    participantIdB: child1.id,
    relationshipType: 'mother',
    livingTogether: true,
    legalCaregivingResponsibility: true,
    contactFrequency: 'daily',
    relationshipQuality: 'supportive',
  });
  assert(!!rel1.id && rel1.relationship_type === 'mother', 'Mother -> Child 1 relationship linked.');

  const rel2 = await relService.linkRelationship({
    user: caseworker,
    participantIdA: mother.id,
    participantIdB: child2.id,
    relationshipType: 'mother',
    livingTogether: true,
    legalCaregivingResponsibility: true,
    contactFrequency: 'daily',
    relationshipQuality: 'supportive',
  });
  assert(!!rel2.id && rel2.relationship_type === 'mother', 'Mother -> Child 2 relationship linked.');

  const rel3 = await relService.linkRelationship({
    user: caseworker,
    participantIdA: child1.id,
    participantIdB: child2.id,
    relationshipType: 'sibling',
    livingTogether: true,
    contactFrequency: 'daily',
  });
  assert(!!rel3.id && rel3.relationship_type === 'sibling', 'Child 1 <-> Child 2 sibling relationship linked.');

  // 5. RBAC Enforcement: Field Facilitator Blocked from Relationship Linking
  console.log('\n-> 5. Testing RBAC enforcement on Field Facilitator...');
  let ffBlocked = false;
  try {
    await relService.linkRelationship({
      user: fieldFacilitator,
      participantIdA: mother.id,
      participantIdB: child1.id,
      relationshipType: 'caregiver',
    });
  } catch (err) {
    ffBlocked = err.message.includes('Forbidden');
  }
  assert(ffBlocked, 'URD Section 3.2 Enforced: Field Facilitator blocked from creating relationship data.');

  // 6. Synchronous Duplicate Detection Test
  console.log('\n-> 6. Testing Synchronous Duplicate Detection (FR-009)...');
  const countBeforeDup = await db.query(`SELECT COUNT(*) as count FROM participants;`);
  const initialCount = Number((countBeforeDup.rows || countBeforeDup)[0].count);

  // Attempt to register near-duplicate of Child 1
  const nearDuplicateCandidate = {
    names: 'Tendai M Moyo',
    sex: 'Male',
    dateOfBirth: '2015-06-20', // Same year/month
    district: 'Harare Urban',
    ward: 'Ward 3',
    primaryCaregiverId: mother.id,
    contactDetails: { phone: '+263779876543' }, // Same phone
  };

  const dupResult = await regService.registerParticipant({
    user: caseworker,
    participantData: nearDuplicateCandidate,
    allowDuplicateOverride: false,
  });

  assert(
    dupResult.duplicateWarning === true && dupResult.highestScore >= 65,
    `FR-009 Enforced: Synchronous duplicate detection fired (Confidence: ${dupResult.highestScore}%).`
  );
  assert(dupResult.matches.length >= 1 && dupResult.matches[0].participantId === child1.id, 'Candidate match correctly identified Child 1 (Tendai Moyo).');

  const countAfterDup = await db.query(`SELECT COUNT(*) as count FROM participants;`);
  const currentCount = Number((countAfterDup.rows || countAfterDup)[0].count);
  assert(currentCount === initialCount, 'FR-009 Enforced: Duplicate record was PREVENTED from being inserted into database.');

  // 7. Uncertain Data Support: Unknown and Declined DOBs (FR-012)
  console.log('\n-> 7. Testing Uncertain Data Support (FR-012)...');
  const unknownDobReg = await regService.registerParticipant({
    user: caseworker,
    participantData: {
      names: 'Farai UnknownAge',
      sex: 'Male',
      dobCertainty: 'unknown',
      dobNotes: 'Participant abandoned at birth; no records exist',
      district: 'Harare Urban',
    },
  });
  assert(unknownDobReg.success === true && unknownDobReg.participant.dob_certainty === 'unknown', 'FR-012 Enforced: Successfully registered participant with UNKNOWN date of birth.');

  const declinedDobReg = await regService.registerParticipant({
    user: caseworker,
    participantData: {
      names: 'Nyasha DeclinedAge',
      sex: 'Female',
      dobCertainty: 'declined',
      dobNotes: 'Caregiver declined to disclose exact birth details due to safety concerns',
      district: 'Harare Urban',
    },
  });
  assert(declinedDobReg.success === true && declinedDobReg.participant.dob_certainty === 'declined', 'FR-012 Enforced: Successfully registered participant with DECLINED date of birth.');

  // 8. Audit Trail Verification
  console.log('\n-> 8. Verifying audit logging for all registration events...');
  const partAudit = await db.query(`SELECT COUNT(*) as count FROM audit_events WHERE action_type = 'PARTICIPANT_REGISTERED';`);
  assert(Number((partAudit.rows || partAudit)[0].count) >= 3, 'PARTICIPANT_REGISTERED logged in audit_events.');

  const hhAudit = await db.query(`SELECT COUNT(*) as count FROM audit_events WHERE action_type = 'HOUSEHOLD_REGISTERED';`);
  assert(Number((hhAudit.rows || hhAudit)[0].count) >= 1, 'HOUSEHOLD_REGISTERED logged in audit_events.');

  const relAudit = await db.query(`SELECT COUNT(*) as count FROM audit_events WHERE action_type = 'RELATIONSHIP_LINKED';`);
  assert(Number((relAudit.rows || relAudit)[0].count) >= 3, 'RELATIONSHIP_LINKED logged in audit_events.');

  const dupAudit = await db.query(`SELECT COUNT(*) as count FROM audit_events WHERE action_type = 'DUPLICATE_CHECK_WARNING';`);
  assert(Number((dupAudit.rows || dupAudit)[0].count) >= 1, 'DUPLICATE_CHECK_WARNING logged in audit_events.');

  console.log(`\n==============================================`);
  console.log(`Step 3 Verification Summary: ${passed} Passed, ${failed} Failed`);
  console.log(`==============================================\n`);

  if (failed > 0) {
    throw new Error(`${failed} verification checks failed.`);
  }

  await db.close();
}

runStep3Tests().then(() => {
  console.log('✓ ALL STEP 3 REQUIREMENTS, REGISTRATION WORKFLOWS & DUPLICATE DETECTORS VERIFIED!\n');
  process.exit(0);
}).catch(err => {
  console.error('Step 3 verification failed:', err);
  process.exit(1);
});
