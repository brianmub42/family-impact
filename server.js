/**
 * FI-CMIS Interactive Web Portal & API Server
 * Full Multi-Role Portal (Caseworker, Supervisor, Safeguarding Focal Person, System Admin)
 * Compliant with Step 16 (Corporate Trust Preset, Role-Scoped Navigation & Admin Configuration)
 */

const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { PGlite } = require('@electric-sql/pglite');
const { hashPassword, verifyPassword } = require('./src/auth/password-util');
const { generateSync, verifySync } = require('otplib');

// Modular Modern UI Views
const { renderLoginView } = require('./src/ui/views/login');
const { renderCaseworkerView } = require('./src/ui/views/caseworker');
const { renderSupervisorView } = require('./src/ui/views/supervisor');
const { renderSafeguardingView } = require('./src/ui/views/safeguarding');
const { renderAdminView } = require('./src/ui/views/admin');

const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

let dbClient;
const ADMIN_MFA_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

// -----------------------------------------------------------------------------
// Database Initialization & Seed Data
// -----------------------------------------------------------------------------
async function initDatabase() {
  console.log('Initializing persistent FI-CMIS database...');
  const pglite = new PGlite(path.join(DATA_DIR, 'fi_cmis.db'));
  dbClient = {
    client: pglite,
    query: async (sql, params) => pglite.query(sql, params),
    exec: async (sql) => pglite.exec(sql),
  };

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
    '20260923000013_tasks_appointments_and_reminders.js',
    '20260923000014_group_programmes_and_attendance.js',
    '20260923000015_safeguarding_and_incident_management.js',
    '20260923000016_supervision_review_closure_and_reopening.js',
    '20260923000017_mobile_sync_and_device_management.js',
    '20260923000018_admin_configuration_and_data_quality.js',
  ];

  const knexMock = {
    schema: { hasTable: async () => false, createTable: async () => {}, alterTable: async () => {} },
    raw: async (sql, bindings) => {
      if (bindings && bindings.length > 0) {
        let idx = 0;
        const formattedSql = sql.replace(/\?/g, () => {
          const val = bindings[idx++];
          if (val === null || val === undefined) return 'NULL';
          if (typeof val === 'number') return val;
          return `'${String(val).replace(/'/g, "''")}'`;
        });
        return await pglite.exec(formattedSql);
      }
      return await pglite.exec(sql);
    },
  };

  for (const file of migrationFiles) {
    try {
      const migration = require(path.join(__dirname, 'migrations', file));
      if (migration.up) await migration.up(knexMock);
    } catch (e) {
      // Ignore existing schema objects
    }
  }

  await seedData();
}

async function seedData() {
  const adminPassHash = await hashPassword('AdminPassword2026!');
  const supPassHash = await hashPassword('SupervisorPass2026!');
  const cwPassHash = await hashPassword('CaseworkerPass2026!');
  const focalPassHash = await hashPassword('FocalPersonPass2026!');

  // 1. Seed Users
  await dbClient.query(`
    INSERT INTO users (id, name, email, password_hash, role, team, programme_scope, geography_scope, status, mfa_enabled, mfa_secret, failed_login_attempts)
    VALUES 
      ('11111111-1111-1111-1111-111111111111', 'System Administrator', 'admin@familyimpact.org.zw', '${adminPassHash}', 'system_administrator', 'Executive IT', 'all', 'National', 'active', true, '${ADMIN_MFA_SECRET}', 0),
      ('22222222-2222-2222-2222-222222222222', 'Grace Mutasa (Supervisor)', 'supervisor@familyimpact.org.zw', '${supPassHash}', 'case_supervisor', 'Harare Central', 'all', 'Harare', 'active', false, NULL, 0),
      ('33333333-3333-3333-3333-333333333333', 'Tinashe Moyo (Caseworker)', 'caseworker@familyimpact.org.zw', '${cwPassHash}', 'case_worker', 'Harare Central', 'child_father_absence', 'Harare Central', 'active', false, NULL, 0),
      ('44444444-4444-4444-4444-444444444444', 'Dr. Chipo Ndlovu (Focal Person)', 'focalperson@familyimpact.org.zw', '${focalPassHash}', 'safeguarding_focal_person', 'Safeguarding Directorate', 'all', 'National', 'active', true, '${ADMIN_MFA_SECRET}', 0)
    ON CONFLICT (email) DO UPDATE 
    SET password_hash = EXCLUDED.password_hash,
        mfa_secret = EXCLUDED.mfa_secret,
        status = 'active';
  `);

  // 2. Seed Lookups
  await dbClient.query(`
    INSERT INTO admin_lookups (category, code, label, is_active)
    VALUES 
      ('closure_reasons', 'goals_achieved', 'Care Plan Goals Achieved', true),
      ('closure_reasons', 'relocated', 'Relocated Outside Catchment Area', true),
      ('closure_reasons', 'transferred', 'Transferred to Statutory Department', true),
      ('closure_reasons', 'disengaged', 'Participant Disengaged / Loss of Contact', true),
      ('programme_streams', 'child_father_absence', 'Child & Father Absence Support', true),
      ('programme_streams', 'family_strengthening', 'Family Strengthening & Resilience', true),
      ('programme_streams', 'emergency_safeguarding', 'Emergency Child Safeguarding', true)
    ON CONFLICT (category, code) DO NOTHING;
  `);

  // 3. Seed Registered Devices
  await dbClient.query(`
    INSERT INTO registered_devices (id, device_identifier, user_id, device_name, is_revoked)
    VALUES 
      ('ea111111-1111-1111-1111-111111111111', 'DEV-TAB-01-HRE', '33333333-3333-3333-3333-333333333333', 'Field Tablet - Samsung Galaxy Tab A7 (Tinashe)', false),
      ('ea222222-2222-2222-2222-222222222222', 'DEV-TAB-02-HRE', '33333333-3333-3333-3333-333333333333', 'Field Tablet - Lenovo M10 (Spare)', false)
    ON CONFLICT (device_identifier) DO NOTHING;
  `);

  // 4. Seed Participants & Cases
  await dbClient.exec(`
    INSERT INTO participants (id, unique_participant_number, names, preferred_name, sex, date_of_birth, contact_details)
    VALUES
      ('ba111111-1111-1111-1111-111111111111', 'FI-HRE-2026-001', 'Rudo Moyo', 'Rudo', 'female', '2013-05-18', '{"phone": "+263771234567", "location": "Stand 45, Highfield, Harare"}'::jsonb),
      ('ba222222-2222-2222-2222-222222222222', 'FI-HRE-2026-002', 'Farai Ndlovu', 'Farai', 'male', '2011-03-14', '{"phone": "+263772345678", "location": "Section 3, Epworth, Harare"}'::jsonb),
      ('ba333333-3333-3333-3333-333333333333', 'FI-HRE-2026-003', 'Tafadzwa Chidzero', 'Tafa', 'male', '2014-07-22', '{"phone": "+263773456789", "location": "Stand 104, Mabvuku, Harare"}'::jsonb),
      ('ba444444-4444-4444-4444-444444444444', 'FI-HRE-2026-004', 'Nomsa Dube', 'Nomsa', 'female', '2012-09-15', '{"phone": "+263774567890", "location": "Block 12, Mbare, Harare"}'::jsonb)
    ON CONFLICT (unique_participant_number) DO NOTHING;

    INSERT INTO cases (id, case_number, participant_id, assigned_worker_id, supervisor_id, programme_stream, status, risk_level, opening_date, review_due_date)
    VALUES
      ('ca111111-1111-1111-1111-111111111111', 'CAS-HRE-2026-001', 'ba111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', '22222222-2222-2222-2222-222222222222', 'child_father_absence', 'Active support', 'high', CURRENT_DATE - 45, CURRENT_DATE + 15),
      ('ca222222-2222-2222-2222-222222222222', 'CAS-HRE-2026-002', 'ba222222-2222-2222-2222-222222222222', '33333333-3333-3333-3333-333333333333', '22222222-2222-2222-2222-222222222222', 'single_mother', 'Active support', 'medium', CURRENT_DATE - 30, CURRENT_DATE + 30),
      ('ca333333-3333-3333-3333-333333333333', 'CAS-HRE-2026-003', 'ba333333-3333-3333-3333-333333333333', '33333333-3333-3333-3333-333333333333', '22222222-2222-2222-2222-222222222222', 'child_father_absence', 'Active support', 'critical', CURRENT_DATE - 5, CURRENT_DATE + 7),
      ('ca444444-4444-4444-4444-444444444444', 'CAS-HRE-2026-004', 'ba444444-4444-4444-4444-444444444444', '33333333-3333-3333-3333-333333333333', '22222222-2222-2222-2222-222222222222', 'single_mother', 'Pending closure', 'low', CURRENT_DATE - 120, CURRENT_DATE - 5)
    ON CONFLICT (case_number) DO NOTHING;
  `);

  // 5. Seed Structured Notes (only if empty to avoid duplicates on restart)
  const noteCountRes = await dbClient.query(`SELECT count(*) as cnt FROM case_notes;`);
  const existingNotes = Number((noteCountRes.rows || noteCountRes)[0].cnt || 0);
  if (existingNotes === 0) {
    await dbClient.exec(`
      INSERT INTO case_notes (case_id, note_type_id, author_id, note_date, location, summary, factual_observations, participant_statements, professional_assessment, planned_action, is_locked)
      VALUES
        ('ca111111-1111-1111-1111-111111111111', 'c1000001-0000-0000-0000-000000000005', '33333333-3333-3333-3333-333333333333', CURRENT_DATE - 2, 'Highfield Clinic', 'Initial Trauma Counselling Intake', 
         'Child was reserved and quiet, seated close to mother. Maintained sporadic eye contact.',
         'Rudo stated: "I want to feel safe when walking home from school. I get nervous around loud arguments."',
         'Mild signs of anxiety and trauma related to past abandonment. Receptive to structured psychosocial support.',
         'Schedule 4 bi-weekly counselling sessions with Harare Trauma Centre. Check in with class teacher next week.', false),
        ('ca222222-2222-2222-2222-222222222222', 'c1000001-0000-0000-0000-000000000001', '33333333-3333-3333-3333-333333333333', CURRENT_DATE - 10, 'Epworth Household', 'Household Living Conditions & Food Security Visit',
         'Family of 4 living in two-room dwelling. Clean water source available 100m away. Adequate dry rations in pantry.',
         'Caregiver reported stable casual employment at local market: "We are managing to cover daily meals this month."',
         'Household resilience is noticeably improving. Living conditions are stable with low immediate child protection risks.',
         'Enroll caregiver in upcoming community savings group (ISAL). Conduct next home review in 30 days.', true);
    `);
  }

  // 6. Seed Tasks & Safeguarding Incidents
  const taskCountRes = await dbClient.query(`SELECT count(*) as cnt FROM tasks_and_appointments;`);
  if (Number((taskCountRes.rows || taskCountRes)[0].cnt || 0) === 0) {
    await dbClient.exec(`
      INSERT INTO tasks_and_appointments (case_id, participant_id, assigned_to_user_id, title, description, due_date, priority, status, record_type)
      VALUES
        ('ca333333-3333-3333-3333-333333333333', 'ba333333-3333-3333-3333-333333333333', '33333333-3333-3333-3333-333333333333', 'Emergency Safe Placement Welfare Check', 'Conduct in-person welfare visit at approved foster accommodation', CURRENT_DATE + 1, 'critical', 'pending', 'task'),
        ('ca111111-1111-1111-1111-111111111111', 'ba111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', 'Verify Clinic Referral Intake', 'Call trauma clinic to confirm attendance of first therapy session', CURRENT_DATE + 3, 'high', 'pending', 'task');
    `);
  }

  await dbClient.exec(`
    INSERT INTO safeguarding_records (id, incident_number, case_id, participant_id, incident_type, severity_level, incident_date, incident_summary, incident_details, assigned_responsible_person_id, supervisor_or_focal_person_id, next_action_date, status)
    VALUES
      ('fa111111-1111-1111-1111-111111111111', 'SAFE-HRE-2026-0001', 'ca333333-3333-3333-3333-333333333333', 'ba333333-3333-3333-3333-333333333333', 'physical_abuse', 'critical', CURRENT_DATE - 3, 
       'Severe battery reported by school authorities', 'Physical marks observed on arms and back. Child was in acute distress and placed in emergency kinship care.', '33333333-3333-3333-3333-333333333333', '44444444-4444-4444-4444-444444444444', CURRENT_DATE + 1, 'open')
    ON CONFLICT (incident_number) DO NOTHING;
  `);

  console.log('Database initialized with complete casework demo records.');
}

// -----------------------------------------------------------------------------
// In-Memory Sessions
// -----------------------------------------------------------------------------
const activeSessions = new Map();

function createSession(user) {
  const token = crypto.randomBytes(32).toString('hex');
  const session = {
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      team: user.team,
    },
    createdAt: Date.now(),
    expiresAt: Date.now() + 12 * 60 * 60 * 1000,
  };
  activeSessions.set(token, session);
  return session;
}

function getSession(req) {
  const cookieHeader = req.headers.cookie || '';
  const match = cookieHeader.match(/fi_session=([a-f0-9]+)/);
  if (!match) return null;
  const token = match[1];
  const session = activeSessions.get(token);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    activeSessions.delete(token);
    return null;
  }
  return session;
}

// -----------------------------------------------------------------------------
// Static Asset Server (/css/*, /js/*)
// -----------------------------------------------------------------------------
const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function tryServeStatic(pathname, res) {
  if (!pathname.startsWith('/css/') && !pathname.startsWith('/js/')) return false;
  const safePath = path.normalize(pathname).replace(/^(\.\.[\/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, safePath);
  if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath)) return false;

  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(fullPath).pipe(res);
  return true;
}

// -----------------------------------------------------------------------------
// Portal Data Loaders
// -----------------------------------------------------------------------------
async function renderCaseworkerPortal(session, tab = 'cases') {
  const casesRes = await dbClient.query(`
    SELECT c.*, p.names as participant_name, p.unique_participant_number, p.date_of_birth, p.sex
    FROM cases c
    JOIN participants p ON c.participant_id = p.id
    WHERE c.assigned_worker_id = '${session.user.id}'
    ORDER BY c.risk_level = 'critical' DESC, c.opening_date DESC;
  `);
  const cases = casesRes.rows || casesRes;

  const notesRes = await dbClient.query(`
    SELECT cn.*, c.case_number, p.names as participant_name, nt.name as note_type_name
    FROM case_notes cn
    JOIN cases c ON cn.case_id = c.id
    JOIN participants p ON c.participant_id = p.id
    JOIN case_note_types nt ON cn.note_type_id = nt.id
    ORDER BY cn.note_date DESC, cn.created_at DESC LIMIT 12;
  `);
  const notes = notesRes.rows || notesRes;

  const tasksRes = await dbClient.query(`
    SELECT t.*, c.case_number, p.names as participant_name
    FROM tasks_and_appointments t
    JOIN cases c ON t.case_id = c.id
    JOIN participants p ON t.participant_id = p.id
    WHERE t.assigned_to_user_id = '${session.user.id}'
    ORDER BY (t.status = 'completed') ASC, t.priority = 'critical' DESC, t.due_date ASC;
  `);
  const tasks = tasksRes.rows || tasksRes;

  const noteTypesRes = await dbClient.query(`SELECT * FROM case_note_types WHERE is_active = true ORDER BY name ASC;`);
  const noteTypes = noteTypesRes.rows || noteTypesRes;

  return renderCaseworkerView({ session, tab, cases, notes, tasks, noteTypes });
}

async function renderSupervisorPortal(session, tab = 'workload') {
  const workersRes = await dbClient.query(`
    SELECT u.id, u.name, u.email, count(c.id) as case_count
    FROM users u
    LEFT JOIN cases c ON u.id = c.assigned_worker_id AND c.status != 'Closed'
    WHERE u.role = 'case_worker'
    GROUP BY u.id, u.name, u.email;
  `);
  const workers = workersRes.rows || workersRes;

  const allCasesRes = await dbClient.query(`
    SELECT c.*, p.names as participant_name
    FROM cases c
    JOIN participants p ON c.participant_id = p.id
    ORDER BY (c.status = 'Pending closure') DESC, c.risk_level = 'critical' DESC, c.opening_date DESC;
  `);
  const allCases = allCasesRes.rows || allCasesRes;

  const alertsRes = await dbClient.query(`SELECT count(*) as cnt FROM safeguarding_records WHERE status = 'open';`);
  const openAlertsCount = Number((alertsRes.rows || alertsRes)[0].cnt || 0);

  return renderSupervisorView({ session, tab, workers, allCases, openAlertsCount });
}

async function renderSafeguardingPortal(session, tab = 'incidents') {
  const incidentsRes = await dbClient.query(`
    SELECT s.*, p.names as participant_name, c.case_number
    FROM safeguarding_records s
    JOIN participants p ON s.participant_id = p.id
    LEFT JOIN cases c ON s.case_id = c.id
    ORDER BY s.incident_date DESC;
  `);
  const incidents = incidentsRes.rows || incidentsRes;

  return renderSafeguardingView({ session, tab, incidents });
}

async function renderAdminDashboard(session, tab = 'config') {
  const userCountRes = await dbClient.query(`SELECT count(*) as count FROM users;`);
  const lookupCountRes = await dbClient.query(`SELECT count(*) as count FROM admin_lookups;`);
  const auditCountRes = await dbClient.query(`SELECT count(*) as count FROM audit_events;`);

  const lookupsRes = await dbClient.query(`SELECT * FROM admin_lookups ORDER BY category, code ASC LIMIT 25;`);
  const lookups = lookupsRes.rows || lookupsRes;

  const usersRes = await dbClient.query(`SELECT id, name, email, role, team, status, mfa_enabled FROM users ORDER BY created_at ASC;`);
  const users = usersRes.rows || usersRes;

  const devicesRes = await dbClient.query(`
    SELECT d.*, u.name as owner_name
    FROM registered_devices d
    LEFT JOIN users u ON d.user_id = u.id
    ORDER BY d.device_identifier ASC;
  `);
  const devices = devicesRes.rows || devicesRes;

  // Live Data Quality Scan (FR-089)
  const dqIssues = [];
  const missingReviewRes = await dbClient.query(`
    SELECT c.case_number, p.names as participant_name
    FROM cases c
    JOIN participants p ON c.participant_id = p.id
    WHERE c.status IN ('Assessment', 'Active support') AND c.review_due_date IS NULL;
  `);
  for (const r of (missingReviewRes.rows || missingReviewRes)) {
    dqIssues.push({
      severity: 'high',
      caseNumber: r.case_number,
      participantName: r.participant_name,
      description: `Active case ${r.case_number} is missing a mandatory review due date.`,
      actionRequired: 'Assign a scheduled review due date on the case record.',
    });
  }

  const overdueReviewRes = await dbClient.query(`
    SELECT c.case_number, c.review_due_date, p.names as participant_name
    FROM cases c
    JOIN participants p ON c.participant_id = p.id
    WHERE c.status != 'Closed' AND c.review_due_date < CURRENT_DATE;
  `);
  for (const r of (overdueReviewRes.rows || overdueReviewRes)) {
    dqIssues.push({
      severity: 'medium',
      caseNumber: r.case_number,
      participantName: r.participant_name,
      description: `Review due date has passed for open case ${r.case_number}.`,
      actionRequired: 'Coordinate with assigned supervisor to complete case review or closure.',
    });
  }

  return renderAdminView({
    session,
    tab,
    stats: {
      userCount: Number((userCountRes.rows || userCountRes)[0].count || 0),
      lookupCount: Number((lookupCountRes.rows || lookupCountRes)[0].count || 0),
      auditCount: Number((auditCountRes.rows || auditCountRes)[0].count || 0),
    },
    lookups,
    users,
    devices,
    dqIssues,
  });
}

function renderLoginHtml(error = '', prefilledEmail = '') {
  let currentTotp = '';
  try {
    currentTotp = generateSync({ secret: ADMIN_MFA_SECRET });
  } catch (e) {
    currentTotp = '';
  }
  return renderLoginView({ error, prefilledEmail, currentTotp, mfaSecret: ADMIN_MFA_SECRET });
}

// -----------------------------------------------------------------------------
// Request Routing & Dispatcher
// -----------------------------------------------------------------------------
function parseBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', chunk => body += chunk.toString());
    req.on('end', () => {
      try {
        const params = new URLSearchParams(body);
        const obj = {};
        for (const [k, v] of params.entries()) obj[k] = v;
        resolve(obj);
      } catch (e) {
        resolve({});
      }
    });
  });
}

function getHomePathForRole(role) {
  switch (role) {
    case 'case_worker': return '/casework';
    case 'case_supervisor': return '/supervision';
    case 'safeguarding_focal_person': return '/safeguarding';
    case 'system_administrator': return '/admin';
    default: return '/casework';
  }
}

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;

  // 0. Healthcheck & Static Assets
  if (pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ status: 'ok', service: 'fi-cmis', timestamp: new Date().toISOString() }));
  }
  if (tryServeStatic(pathname, res)) return;

  const session = getSession(req);

  // 1. Role Switcher / Quick Login
  if (pathname === '/switch-role' || pathname === '/quick-login') {
    const roleParam = parsedUrl.searchParams.get('role') || 'admin';
    let email = 'admin@familyimpact.org.zw';
    if (roleParam === 'supervisor') email = 'supervisor@familyimpact.org.zw';
    if (roleParam === 'caseworker') email = 'caseworker@familyimpact.org.zw';
    if (roleParam === 'focalperson') email = 'focalperson@familyimpact.org.zw';

    const userRes = await dbClient.query(`SELECT * FROM users WHERE email = '${email}';`);
    const user = (userRes.rows || userRes)[0];
    if (user) {
      const newSession = createSession(user);
      const targetHome = getHomePathForRole(user.role);
      res.writeHead(302, {
        'Set-Cookie': `fi_session=${newSession.token}; Path=/; HttpOnly; SameSite=Lax`,
        'Location': `${targetHome}?toast=${encodeURIComponent('Switched to ' + user.name)}&toastType=info`,
      });
      return res.end();
    }
  }

  // 2. Sign Out
  if (pathname === '/logout') {
    if (session) activeSessions.delete(session.token);
    res.writeHead(302, {
      'Set-Cookie': 'fi_session=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
      'Location': '/login?toast=Signed+out+safely&toastType=info',
    });
    return res.end();
  }

  // 3. Login POST
  if (pathname === '/login' && req.method === 'POST') {
    const body = await parseBody(req);
    const { email, password, totpToken } = body;

    const userRes = await dbClient.query(`SELECT * FROM users WHERE LOWER(email) = LOWER('${(email || '').replace(/'/g, "''")}');`);
    const user = (userRes.rows || userRes)[0];

    if (!user) {
      res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(renderLoginHtml('Invalid email or password.', email));
    }

    const match = await verifyPassword(password, user.password_hash);
    if (!match) {
      res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(renderLoginHtml('Invalid email or password.', email));
    }

    if (user.mfa_enabled && user.mfa_secret) {
      const isValidMfa = verifySync({ token: String(totpToken || '').trim(), secret: user.mfa_secret });
      if (!isValidMfa) {
        res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(renderLoginHtml('Invalid or expired TOTP code.', email));
      }
    }

    const newSession = createSession(user);
    const targetHome = getHomePathForRole(user.role);
    res.writeHead(302, {
      'Set-Cookie': `fi_session=${newSession.token}; Path=/; HttpOnly; SameSite=Lax`,
      'Location': `${targetHome}?toast=${encodeURIComponent('Welcome back, ' + user.name)}&toastType=success`,
    });
    return res.end();
  }

  // 4. Casework Actions
  if (pathname === '/casework/add-note' && req.method === 'POST') {
    if (!session || session.user.role !== 'case_worker') {
      res.writeHead(403);
      return res.end('Forbidden');
    }
    const body = await parseBody(req);
    await dbClient.query(`
      INSERT INTO case_notes (case_id, note_type_id, author_id, note_date, location, summary, factual_observations, participant_statements, professional_assessment, planned_action, is_locked)
      VALUES (
        '${body.caseId}',
        '${body.noteTypeId}',
        '${session.user.id}',
        CURRENT_DATE,
        '${(body.location || 'Highfield').replace(/'/g, "''")}',
        '${(body.summary || 'Casework Session').replace(/'/g, "''")}',
        '${(body.factualObservations || '').replace(/'/g, "''")}',
        '${(body.participantStatements || '').replace(/'/g, "''")}',
        '${(body.professionalAssessment || '').replace(/'/g, "''")}',
        '${(body.plannedAction || '').replace(/'/g, "''")}',
        false
      );
    `);
    res.writeHead(302, { 'Location': '/casework?tab=notes&toast=Structured+case+note+saved&toastType=success' });
    return res.end();
  }

  if (pathname === '/casework/complete-task' && req.method === 'POST') {
    const body = await parseBody(req);
    await dbClient.query(`UPDATE tasks_and_appointments SET status = 'completed', updated_at = now() WHERE id = '${body.taskId}';`);
    res.writeHead(302, { 'Location': '/casework?tab=worklist&toast=Task+marked+as+completed&toastType=success' });
    return res.end();
  }

  // 5. Supervisor Actions
  if (pathname === '/supervision/approve-closure' && req.method === 'POST') {
    const body = await parseBody(req);
    await dbClient.query(`
      UPDATE cases 
      SET status = 'Closed', closure_date = CURRENT_DATE, closure_reason = 'goals_achieved', updated_at = now() 
      WHERE id = '${body.caseId}';
    `);
    res.writeHead(302, { 'Location': '/supervision?tab=approvals&toast=Case+closure+approved+and+locked&toastType=success' });
    return res.end();
  }

  // 6. Safeguarding Actions
  if (pathname === '/safeguarding/acknowledge' && req.method === 'POST') {
    const body = await parseBody(req);
    await dbClient.query(`UPDATE safeguarding_records SET status = 'acknowledged', acknowledged_at = now() WHERE id = '${body.id}';`);
    res.writeHead(302, { 'Location': '/safeguarding?tab=incidents&toast=Safeguarding+alert+acknowledged&toastType=success' });
    return res.end();
  }

  // 7. Admin Actions: Lookups & Device Wipe
  if (pathname === '/admin/add-lookup' && req.method === 'POST') {
    const body = await parseBody(req);
    await dbClient.query(`
      INSERT INTO admin_lookups (category, code, label, is_active)
      VALUES ('${(body.category || '').replace(/'/g, "''")}', '${(body.code || '').replace(/'/g, "''")}', '${(body.label || '').replace(/'/g, "''")}', true)
      ON CONFLICT (category, code) DO UPDATE SET label = EXCLUDED.label, is_active = true;
    `);
    res.writeHead(302, { 'Location': '/admin?tab=config&toast=Reference+lookup+added&toastType=success' });
    return res.end();
  }

  if (pathname === '/admin/toggle-lookup' && req.method === 'POST') {
    const body = await parseBody(req);
    await dbClient.query(`UPDATE admin_lookups SET is_active = NOT is_active WHERE id = '${body.id}';`);
    res.writeHead(302, { 'Location': '/admin?tab=config&toast=Lookup+status+updated&toastType=info' });
    return res.end();
  }

  if (pathname === '/admin/toggle-device' && req.method === 'POST') {
    const body = await parseBody(req);
    await dbClient.query(`UPDATE registered_devices SET is_revoked = NOT is_revoked, revoked_at = CASE WHEN NOT is_revoked THEN now() ELSE NULL END WHERE id = '${body.id}';`);
    res.writeHead(302, { 'Location': '/admin?tab=devices&toast=Device+security+state+updated&toastType=warning' });
    return res.end();
  }

  // 8. Views
  if (pathname === '/casework' || pathname === '/cases' || pathname === '/worklist' || pathname === '/notes') {
    if (!session) { res.writeHead(302, { 'Location': '/login' }); return res.end(); }
    const defaultTab = pathname === '/notes' ? 'notes' : (pathname === '/worklist' ? 'worklist' : 'cases');
    const tab = parsedUrl.searchParams.get('tab') || defaultTab;
    const html = await renderCaseworkerPortal(session, tab);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(html);
  }

  if (pathname === '/supervision') {
    if (!session) { res.writeHead(302, { 'Location': '/login' }); return res.end(); }
    const tab = parsedUrl.searchParams.get('tab') || 'workload';
    const html = await renderSupervisorPortal(session, tab);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(html);
  }

  if (pathname === '/safeguarding') {
    if (!session) { res.writeHead(302, { 'Location': '/login' }); return res.end(); }
    const tab = parsedUrl.searchParams.get('tab') || 'incidents';
    const html = await renderSafeguardingPortal(session, tab);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(html);
  }

  if (pathname === '/admin' || pathname === '/dashboard') {
    if (!session) { res.writeHead(302, { 'Location': '/login' }); return res.end(); }
    if (session.user.role === 'case_worker') { res.writeHead(302, { 'Location': '/casework' }); return res.end(); }
    if (session.user.role === 'case_supervisor') { res.writeHead(302, { 'Location': '/supervision' }); return res.end(); }
    if (session.user.role === 'safeguarding_focal_person') { res.writeHead(302, { 'Location': '/safeguarding' }); return res.end(); }

    const tab = parsedUrl.searchParams.get('tab') || 'config';
    const html = await renderAdminDashboard(session, tab);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(html);
  }

  // Root & Login
  if (pathname === '/' || pathname === '/login') {
    if (session) {
      const home = getHomePathForRole(session.user.role);
      res.writeHead(302, { 'Location': home });
      return res.end();
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(renderLoginHtml());
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not Found');
});

// -----------------------------------------------------------------------------
// Server Start
// -----------------------------------------------------------------------------
const HOST = process.env.HOST || '0.0.0.0';

async function start() {
  await initDatabase();
  server.listen(PORT, HOST, () => {
    console.log(`\n======================================================`);
    console.log(`🚀 FI-CMIS Multi-Role Portal live at: http://localhost:${PORT} (bound to ${HOST})`);
    console.log(`======================================================`);
    console.log(`Quick Switch Available in Top Header:`);
    console.log(`• Admin:         admin@familyimpact.org.zw       -> /admin`);
    console.log(`• Supervisor:    supervisor@familyimpact.org.zw  -> /supervision`);
    console.log(`• Caseworker:    caseworker@familyimpact.org.zw  -> /casework`);
    console.log(`• Safeguarding:  focalperson@familyimpact.org.zw -> /safeguarding`);
    console.log(`======================================================\n`);
  });
}

start().catch(err => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
