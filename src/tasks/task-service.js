/**
 * Task, Appointment, Worklist & Reminder Service for FI-CMIS
 * Compliant with FR-049, FR-050, FR-051, FR-052, FR-053
 */

class TaskService {
  constructor(db, rbacEngine, auditLogger) {
    this.db = db;
    this.rbac = rbacEngine;
    this.auditLogger = auditLogger;
  }

  /**
   * Sanitizes reminder notification text to ensure zero leakage of safeguarding details (FR-052).
   * Strictly prevents participant names, case numbers, sensitive allegations, or health issues.
   * 
   * @param {Object} task
   * @param {string} channel 'in_app' | 'email' | 'sms'
   * @returns {string}
   */
  generateSanitizedReminderPreview(task, channel = 'in_app') {
    const isAppointment = task.record_type === 'appointment' || task.recordType === 'appointment';
    const dueDateStr = task.due_date ? this.formatDate(task.due_date) : (task.dueDate ? this.formatDate(task.dueDate) : 'today');
    const priority = (task.priority || 'medium').toUpperCase();

    if (isAppointment) {
      if (channel === 'sms') {
        return `FI-CMIS: You have an appointment scheduled for ${dueDateStr}. Log in to view details.`;
      }
      return `Casework Appointment Scheduled: Due ${dueDateStr}. Log in to FI-CMIS to view details.`;
    }

    if (channel === 'sms') {
      return `FI-CMIS: You have a ${priority} priority task due ${dueDateStr}. Please review your worklist.`;
    }

    return `You have a casework task due: ${priority} priority scheduled for ${dueDateStr}. Please review in FI-CMIS.`;
  }

  /**
   * Create a task or appointment linked to participant, case, referral, or safeguarding action (FR-049).
   * 
   * @param {Object} params
   * @param {Object} params.user
   * @param {Object} params.data
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async createTaskOrAppointment({ user, data, deviceSessionId = null }) {
    if (!data.title || !data.title.trim()) {
      throw new Error('Task/appointment requires a title.');
    }
    if (!data.assignedToUserId) {
      throw new Error('Task/appointment must be assigned to a user.');
    }
    if (!data.dueDate) {
      throw new Error('Task/appointment requires a due date.');
    }

    const recordType = data.recordType || 'task';
    if (!['task', 'appointment'].includes(recordType)) {
      throw new Error(`Invalid record type: ${recordType}`);
    }

    const priority = data.priority || 'medium';
    const status = data.status || 'pending';
    const isAlert = data.isAlert === true;
    const sourceModule = data.sourceModule || 'manual';
    const dueDate = this.formatDate(data.dueDate);
    const dueTime = data.dueTime ? `'${data.dueTime}'` : 'NULL';

    const caseIdVal = data.caseId ? `'${data.caseId}'` : 'NULL';
    const participantIdVal = data.participantId ? `'${data.participantId}'` : 'NULL';
    const referralIdVal = data.referralId ? `'${data.referralId}'` : 'NULL';
    const safeguardingActionIdVal = data.safeguardingActionId ? `'${data.safeguardingActionId}'` : 'NULL';
    const sourceRecordIdVal = data.sourceRecordId ? `'${data.sourceRecordId}'` : 'NULL';
    const locationVal = data.appointmentLocation ? `'${this.escapeStr(data.appointmentLocation)}'` : 'NULL';
    const descriptionVal = data.description ? `'${this.escapeStr(data.description)}'` : 'NULL';

    const res = await this.db.query(`
      INSERT INTO tasks_and_appointments (
        record_type,
        title,
        description,
        case_id,
        participant_id,
        referral_id,
        safeguarding_action_id,
        assigned_to_user_id,
        due_date,
        due_time,
        priority,
        status,
        appointment_location,
        is_alert,
        source_module,
        source_record_id,
        created_by
      ) VALUES (
        '${recordType}',
        '${this.escapeStr(data.title)}',
        ${descriptionVal},
        ${caseIdVal},
        ${participantIdVal},
        ${referralIdVal},
        ${safeguardingActionIdVal},
        '${data.assignedToUserId}',
        '${dueDate}',
        ${dueTime},
        '${priority}',
        '${status}',
        ${locationVal},
        ${isAlert},
        '${sourceModule}',
        ${sourceRecordIdVal},
        '${user.id}'
      ) RETURNING *;
    `);

    const created = (res.rows || res)[0];

    // Create configured reminders (FR-052)
    const reminders = data.reminders || [{ channel: 'in_app' }, { channel: 'sms' }];
    for (const rem of reminders) {
      const channel = rem.channel || 'in_app';
      const sanitizedPreview = this.generateSanitizedReminderPreview(created, channel);
      const remindAt = rem.remindAt ? new Date(rem.remindAt).toISOString() : new Date().toISOString();

      await this.db.query(`
        INSERT INTO task_reminders (
          task_id,
          channel,
          remind_at,
          sanitized_preview_text,
          created_by
        ) VALUES (
          '${created.id}',
          '${channel}',
          '${remindAt}',
          '${this.escapeStr(sanitizedPreview)}',
          '${user.id}'
        );
      `);
    }

    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: recordType === 'appointment' ? 'APPOINTMENT_CREATED' : 'TASK_CREATED',
        entityType: 'tasks_and_appointments',
        entityId: created.id,
        deviceSessionId,
        details: {
          title: created.title,
          recordType,
          assignedToUserId: created.assigned_to_user_id,
          dueDate: created.due_date,
          caseId: created.case_id,
        },
      });
    }

    return created;
  }

  /**
   * Reschedule a missed or cancelled appointment (FR-053).
   * 
   * @param {Object} params
   * @param {Object} params.user
   * @param {string} params.appointmentId
   * @param {string} params.cancellationReason
   * @param {string} params.newDate
   * @param {string} [params.newTime]
   * @param {string} [params.deviceSessionId]
   * @returns {Promise<Object>}
   */
  async rescheduleMissedAppointment({
    user,
    appointmentId,
    cancellationReason,
    newDate,
    newTime = null,
    deviceSessionId = null,
  }) {
    if (!cancellationReason || !cancellationReason.trim()) {
      throw new Error('Rescheduling an appointment requires a cancellation/reschedule reason (FR-053).');
    }
    if (!newDate) {
      throw new Error('Rescheduling requires a new appointment date.');
    }

    // 1. Fetch original appointment
    const resOrig = await this.db.query(`
      SELECT * FROM tasks_and_appointments WHERE id = '${appointmentId}';
    `);
    const orig = (resOrig.rows || resOrig)[0];
    if (!orig) {
      throw new Error(`Appointment ${appointmentId} not found.`);
    }

    // 2. Mark original appointment as 'rescheduled'
    await this.db.query(`
      UPDATE tasks_and_appointments
      SET status = 'rescheduled', updated_at = now()
      WHERE id = '${appointmentId}';
    `);

    // 3. Create new appointment linked to original details
    const newDueDate = this.formatDate(newDate);
    const newDueTime = newTime ? `'${newTime}'` : (orig.due_time ? `'${orig.due_time}'` : 'NULL');

    const resNew = await this.db.query(`
      INSERT INTO tasks_and_appointments (
        record_type,
        title,
        description,
        case_id,
        participant_id,
        referral_id,
        safeguarding_action_id,
        assigned_to_user_id,
        due_date,
        due_time,
        priority,
        status,
        appointment_location,
        is_alert,
        source_module,
        source_record_id,
        created_by
      ) VALUES (
        'appointment',
        '${this.escapeStr(orig.title)} (Rescheduled)',
        '${this.escapeStr(orig.description || '')}',
        ${orig.case_id ? `'${orig.case_id}'` : 'NULL'},
        ${orig.participant_id ? `'${orig.participant_id}'` : 'NULL'},
        ${orig.referral_id ? `'${orig.referral_id}'` : 'NULL'},
        ${orig.safeguarding_action_id ? `'${orig.safeguarding_action_id}'` : 'NULL'},
        '${orig.assigned_to_user_id}',
        '${newDueDate}',
        ${newDueTime},
        '${orig.priority}',
        'pending',
        ${orig.appointment_location ? `'${this.escapeStr(orig.appointment_location)}'` : 'NULL'},
        ${orig.is_alert},
        '${orig.source_module}',
        '${orig.id}',
        '${user.id}'
      ) RETURNING *;
    `);

    const newAppt = (resNew.rows || resNew)[0];

    // 4. Record reschedule link
    await this.db.query(`
      INSERT INTO appointment_reschedules (
        original_appointment_id,
        new_appointment_id,
        cancellation_reason,
        rescheduled_by,
        created_by
      ) VALUES (
        '${orig.id}',
        '${newAppt.id}',
        '${this.escapeStr(cancellationReason)}',
        '${user.id}',
        '${user.id}'
      );
    `);

    // 5. Audit log
    if (this.auditLogger) {
      await this.auditLogger.log({
        userId: user.id,
        actionType: 'APPOINTMENT_RESCHEDULED',
        entityType: 'tasks_and_appointments',
        entityId: newAppt.id,
        deviceSessionId,
        details: {
          originalAppointmentId: orig.id,
          newAppointmentId: newAppt.id,
          cancellationReason,
          newDate: newDueDate,
        },
      });
    }

    return {
      originalAppointment: { ...orig, status: 'rescheduled' },
      newAppointment: newAppt,
      cancellationReason,
    };
  }

  /**
   * Fetch personal worklist for a user (FR-050).
   * Categories:
   *  - newAssignments: tasks assigned within last 48 hours or pending
   *  - dueToday: tasks/appointments due on asOfDate
   *  - overdue: tasks/appointments due before asOfDate (not completed/cancelled/rescheduled)
   *  - upcomingReviews: cases with review_due_date upcoming or overdue case plans from Step 7 view
   *  - referralFollowUps: referrals with follow_up_date <= asOfDate and active
   *  - alerts: items flagged with is_alert = true
   * 
   * @param {Object} params
   * @param {Object} params.user
   * @param {string|Date} [params.asOfDate]
   * @returns {Promise<Object>}
   */
  async getPersonalWorklist({ user, asOfDate = new Date() }) {
    const todayStr = this.formatDate(asOfDate);

    // 1. Fetch user tasks & appointments
    const tasksRes = await this.db.query(`
      SELECT t.*,
             c.case_number,
             p.names AS participant_name
      FROM tasks_and_appointments t
      LEFT JOIN cases c ON t.case_id = c.id
      LEFT JOIN participants p ON t.participant_id = p.id
      WHERE t.assigned_to_user_id = '${user.id}'
      ORDER BY t.due_date ASC, t.priority DESC;
    `);

    const allTasks = tasksRes.rows || tasksRes;

    const overdue = allTasks.filter(t => {
      const isPast = this.formatDate(t.due_date) < todayStr;
      return isPast && !['completed', 'cancelled', 'rescheduled'].includes(t.status);
    });

    const dueToday = allTasks.filter(t => {
      const isToday = this.formatDate(t.due_date) === todayStr;
      return isToday && !['completed', 'cancelled', 'rescheduled'].includes(t.status);
    });

    const newAssignments = allTasks.filter(t => {
      return t.status === 'pending' && this.formatDate(t.due_date) >= todayStr;
    });

    const alerts = allTasks.filter(t => t.is_alert && !['completed', 'cancelled'].includes(t.status));

    // 2. Wire in Overdue Plans from Step 7 (view_overdue_case_plans)
    const overduePlansRes = await this.db.query(`
      SELECT * FROM view_overdue_case_plans
      WHERE responsible_worker_id = '${user.id}';
    `);
    const overduePlans = overduePlansRes.rows || overduePlansRes;

    // 3. Wire in Cases whose initial review_due_date is overdue or due within 7 days
    const casesDueRes = await this.db.query(`
      SELECT id, case_number, programme_stream, status, review_due_date,
             (review_due_date < '${todayStr}') AS is_overdue
      FROM cases
      WHERE assigned_worker_id = '${user.id}'
        AND review_due_date IS NOT NULL
        AND review_due_date <= ('${todayStr}'::date + INTERVAL '7 days')
        AND status NOT IN ('Closed', 'Archived')
      ORDER BY review_due_date ASC;
    `);
    const caseReviews = casesDueRes.rows || casesDueRes;

    // 4. Wire in Referral Follow-ups from Step 9
    const referralsDueRes = await this.db.query(`
      SELECT r.id, r.referral_number, r.service_requested, r.status, r.follow_up_date,
             p.name AS partner_name
      FROM referrals r
      JOIN referral_partners p ON r.partner_id = p.id
      WHERE r.responsible_worker_id = '${user.id}'
        AND r.status NOT IN ('closed', 'declined', 'unsuccessful')
        AND r.follow_up_date <= '${todayStr}'
      ORDER BY r.follow_up_date ASC;
    `);
    const referralFollowUps = referralsDueRes.rows || referralsDueRes;

    return {
      userId: user.id,
      asOfDate: todayStr,
      summary: {
        totalOverdue: overdue.length,
        totalDueToday: dueToday.length,
        totalNewAssignments: newAssignments.length,
        totalAlerts: alerts.length,
        totalOverduePlans: overduePlans.length,
        totalCaseReviewsDue: caseReviews.length,
        totalReferralFollowUps: referralFollowUps.length,
      },
      overdue,
      dueToday,
      newAssignments,
      alerts,
      upcomingReviews: {
        overdueCasePlans: overduePlans,
        caseReviews,
      },
      referralFollowUps,
    };
  }

  /**
   * Fetch supervisor team worklist (FR-051).
   * Aggregates worklists across all supervisees and surfaces workload exceptions.
   * 
   * @param {Object} params
   * @param {Object} params.supervisorUser
   * @param {string|Date} [params.asOfDate]
   * @param {number} [params.overdueExceptionThreshold=3]
   * @returns {Promise<Object>}
   */
  async getSupervisorTeamWorklist({ supervisorUser, asOfDate = new Date(), overdueExceptionThreshold = 3 }) {
    const todayStr = this.formatDate(asOfDate);

    // 1. Identify team members supervised by this supervisor:
    // Match either by cases assigned to supervisor, or users in same team with caseworker role
    const teamRes = await this.db.query(`
      SELECT DISTINCT u.id, u.name, u.email, u.role, u.team
      FROM users u
      WHERE u.id != '${supervisorUser.id}'
        AND (
          u.team = '${supervisorUser.team}'
          OR u.id IN (
            SELECT DISTINCT assigned_worker_id FROM cases WHERE supervisor_id = '${supervisorUser.id}'
          )
        )
      ORDER BY u.name ASC;
    `);

    const teamMembers = teamRes.rows || teamRes;

    const teamMemberWorklists = [];
    const workloadExceptions = [];
    let aggregatedOverdueCount = 0;
    let aggregatedDueTodayCount = 0;
    let aggregatedAlertsCount = 0;

    for (const member of teamMembers) {
      const memberList = await this.getPersonalWorklist({ user: member, asOfDate });
      const overdueCount = memberList.summary.totalOverdue;
      const overduePlanCount = memberList.summary.totalOverduePlans;
      const totalOverdueItems = overdueCount + overduePlanCount;

      aggregatedOverdueCount += memberList.summary.totalOverdue;
      aggregatedDueTodayCount += memberList.summary.totalDueToday;
      aggregatedAlertsCount += memberList.summary.totalAlerts;

      teamMemberWorklists.push({
        worker: member,
        worklist: memberList,
      });

      // Check workload exception (e.g. unusually high overdue count)
      if (totalOverdueItems >= overdueExceptionThreshold) {
        workloadExceptions.push({
          workerId: member.id,
          workerName: member.name,
          workerEmail: member.email,
          overdueTasksCount: overdueCount,
          overduePlansCount: overduePlanCount,
          totalOverdueItems,
          severity: totalOverdueItems >= overdueExceptionThreshold * 2 ? 'critical' : 'warning',
          reason: `Caseworker has ${totalOverdueItems} overdue action items (threshold: ${overdueExceptionThreshold}).`,
        });
      }
    }

    return {
      supervisorId: supervisorUser.id,
      supervisorName: supervisorUser.name,
      team: supervisorUser.team,
      asOfDate: todayStr,
      overdueExceptionThreshold,
      summary: {
        totalTeamMembers: teamMembers.length,
        aggregatedOverdueCount,
        aggregatedDueTodayCount,
        aggregatedAlertsCount,
        workloadExceptionCount: workloadExceptions.length,
      },
      workloadExceptions,
      teamMembers: teamMemberWorklists,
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

module.exports = TaskService;
