/**
 * Migration 13: Tasks, Appointments, Worklists, Reminders & Reschedules
 * 
 * Implements:
 *  - tasks_and_appointments (FR-049: linked to participant, case, referral, or safeguarding action)
 *  - appointment_reschedules (FR-053: record cancellation reason and history of original appointment)
 *  - task_reminders (FR-052: multi-channel reminders with sanitized privacy previews)
 *  - RLS enabled on all new tables with baseline stub policies.
 * 
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  // 1. Tasks and Appointments Table (FR-049)
  await knex.raw(`
    CREATE TABLE tasks_and_appointments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      record_type VARCHAR(30) NOT NULL,
      title VARCHAR(255) NOT NULL,
      description TEXT,
      case_id UUID REFERENCES cases(id) ON DELETE CASCADE,
      participant_id UUID REFERENCES participants(id) ON DELETE CASCADE,
      referral_id UUID REFERENCES referrals(id) ON DELETE SET NULL,
      safeguarding_action_id UUID,
      assigned_to_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      due_date DATE NOT NULL,
      due_time TIME,
      priority VARCHAR(20) NOT NULL DEFAULT 'medium',
      status VARCHAR(30) NOT NULL DEFAULT 'pending',
      appointment_location VARCHAR(255),
      is_alert BOOLEAN NOT NULL DEFAULT false,
      source_module VARCHAR(50) NOT NULL DEFAULT 'manual',
      source_record_id UUID,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_task_record_type CHECK (
        record_type IN ('task', 'appointment')
      ),
      CONSTRAINT chk_task_priority CHECK (
        priority IN ('low', 'medium', 'high', 'critical')
      ),
      CONSTRAINT chk_task_status CHECK (
        status IN ('pending', 'in_progress', 'completed', 'missed', 'cancelled', 'rescheduled')
      ),
      CONSTRAINT chk_task_source_module CHECK (
        source_module IN ('manual', 'case_plan', 'referral', 'case_opening', 'safeguarding')
      )
    );
  `);

  await knex.raw(`CREATE INDEX idx_tasks_assigned_to ON tasks_and_appointments(assigned_to_user_id);`);
  await knex.raw(`CREATE INDEX idx_tasks_due_date ON tasks_and_appointments(due_date);`);
  await knex.raw(`CREATE INDEX idx_tasks_status ON tasks_and_appointments(status);`);
  await knex.raw(`CREATE INDEX idx_tasks_case_id ON tasks_and_appointments(case_id);`);
  await knex.raw(`CREATE INDEX idx_tasks_participant_id ON tasks_and_appointments(participant_id);`);

  // 2. Appointment Reschedules Table (FR-053)
  await knex.raw(`
    CREATE TABLE appointment_reschedules (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      original_appointment_id UUID NOT NULL REFERENCES tasks_and_appointments(id) ON DELETE CASCADE,
      new_appointment_id UUID NOT NULL REFERENCES tasks_and_appointments(id) ON DELETE CASCADE,
      cancellation_reason TEXT NOT NULL,
      rescheduled_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      rescheduled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  await knex.raw(`CREATE INDEX idx_reschedules_orig ON appointment_reschedules(original_appointment_id);`);
  await knex.raw(`CREATE INDEX idx_reschedules_new ON appointment_reschedules(new_appointment_id);`);

  // 3. Task Reminders Table (FR-052)
  await knex.raw(`
    CREATE TABLE task_reminders (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      task_id UUID NOT NULL REFERENCES tasks_and_appointments(id) ON DELETE CASCADE,
      channel VARCHAR(20) NOT NULL,
      remind_at TIMESTAMPTZ NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'scheduled',
      sanitized_preview_text VARCHAR(255) NOT NULL,
      sent_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_reminder_channel CHECK (
        channel IN ('in_app', 'email', 'sms')
      ),
      CONSTRAINT chk_reminder_status CHECK (
        status IN ('scheduled', 'sent', 'cancelled')
      )
    );
  `);

  await knex.raw(`CREATE INDEX idx_reminders_task_id ON task_reminders(task_id);`);
  await knex.raw(`CREATE INDEX idx_reminders_remind_at ON task_reminders(remind_at);`);
  await knex.raw(`CREATE INDEX idx_reminders_status ON task_reminders(status);`);

  // 4. Enable Row-Level Security & Stub Policies
  const newTables = [
    'tasks_and_appointments',
    'appointment_reschedules',
    'task_reminders',
  ];

  for (const table of newTables) {
    await knex.raw(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`);
    await knex.raw(`
      CREATE POLICY ${table}_rls_stub_policy ON ${table}
      FOR ALL
      USING (true)
      WITH CHECK (true);
    `);
  }
};

exports.down = async function (knex) {
  await knex.raw(`DROP TABLE IF EXISTS task_reminders CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS appointment_reschedules CASCADE;`);
  await knex.raw(`DROP TABLE IF EXISTS tasks_and_appointments CASCADE;`);
};
