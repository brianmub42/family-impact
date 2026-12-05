/**
 * Safeguarding Configuration & Incident Response Policy
 * Compliant with URD Section 8.1, FR-059, FR-061, FR-062, and BR-04/05/06
 */

module.exports = {
  /**
   * 4-Level Incident Severity Model (URD Section 8.1 & FR-059)
   * 
   * CRITICAL NOTICE:
   * "REQUIRES SAFEGUARDING LEADERSHIP SIGN-OFF BEFORE GO-LIVE"
   * The response time thresholds and notification pathways below are baseline policy placeholders
   * and must receive formal written approval from Family Impact Safeguarding Leadership prior to production rollout.
   */
  severityMatrix: {
    critical: {
      level: 'critical',
      displayName: 'Critical Safeguarding Alert',
      // REQUIRES SAFEGUARDING LEADERSHIP SIGN-OFF BEFORE GO-LIVE
      placeholderResponseHours: 2,
      mandatoryNotificationRole: 'safeguarding_focal_person',
      escalateToExecutive: true,
      requiresImmediateSafetyAction: true,
      requiresAcknowledgement: true,
      description: 'Acute immediate danger to life, imminent sexual abuse, critical physical harm, or severe abandonment.',
    },
    high: {
      level: 'high',
      displayName: 'High Risk Incident',
      // REQUIRES SAFEGUARDING LEADERSHIP SIGN-OFF BEFORE GO-LIVE
      placeholderResponseHours: 24,
      mandatoryNotificationRole: 'safeguarding_focal_person',
      escalateToExecutive: false,
      requiresImmediateSafetyAction: true,
      requiresAcknowledgement: true,
      description: 'Severe neglect, physical violence disclosure, credible threats, or exploitation risk requiring urgent investigation.',
    },
    moderate: {
      level: 'moderate',
      displayName: 'Moderate Safeguarding Concern',
      // REQUIRES SAFEGUARDING LEADERSHIP SIGN-OFF BEFORE GO-LIVE
      placeholderResponseHours: 48,
      mandatoryNotificationRole: 'case_supervisor',
      escalateToExecutive: false,
      requiresImmediateSafetyAction: false,
      requiresAcknowledgement: false,
      description: 'Chronic neglect, persistent emotional distress, domestic conflict, or escalating vulnerability.',
    },
    low_watch: {
      level: 'low_watch',
      displayName: 'Low / Watchlist Concern',
      // REQUIRES SAFEGUARDING LEADERSHIP SIGN-OFF BEFORE GO-LIVE
      placeholderResponseHours: 168, // 7 days
      mandatoryNotificationRole: 'case_worker',
      escalateToExecutive: false,
      requiresImmediateSafetyAction: false,
      requiresAcknowledgement: false,
      description: 'Vulnerability indicators, minor school truancy, or situational stress requiring caseworker monitoring.',
    },
  },

  /**
   * Enhanced Confidentiality Incident Types (FR-061)
   * Stricter than standard safeguarding: Accessible only to named roles (safeguarding_focal_person, system_administrator)
   */
  enhancedConfidentialityTypes: [
    'pseah',               // Protection from Sexual Exploitation, Abuse & Harassment
    'sensitive_allegation',// Acute sexual or severe domestic abuse disclosures
    'staff_related',       // Allegations involving NGO staff, volunteers, or partners
  ],

  /**
   * BR-06 Self-Closure Policy:
   * The user who logged an incident cannot close it themselves unless an explicit exception is configured.
   * Default: cannot self-close.
   */
  allowedSelfClosureCategories: [
    // Empty by default per BR-06. Only explicit admin-approved low-risk categories may be added here.
  ],

  /**
   * Emergency Contact Guidance Procedures (FR-062)
   * Static emergency procedures screen for Family Impact caseworkers.
   * Display-only; does not replace professional clinical and safeguarding judgement.
   */
  emergencyGuidance: {
    title: 'Family Impact Emergency Child Protection & Safeguarding Protocol',
    disclaimer: 'This reference guide provides emergency routing procedures. It does not replace professional judgement or immediate life-saving statutory intervention.',
    nationalEmergencyHotlines: [
      { name: 'ChildLine Zimbabwe Toll-Free', phone: '116', hours: '24/7' },
      { name: 'National Gender-Based Violence Helpline (Musasa)', phone: '08080074', hours: '24/7' },
      { name: 'Zimbabwe Republic Police (ZRP) National Complaints', phone: '+263-242-703631', hours: '24/7' },
    ],
    statutoryTriageProcedures: [
      '1. Physical or Medical Emergency: Immediately escort or refer child to nearest public clinic or hospital for forensic/trauma evaluation within 72 hours for PEP if applicable.',
      '2. Police Victim Friendly Unit (VFU): Report acute abuse disclosures to the local ZRP Victim Friendly Unit accompanied by a certified social worker.',
      '3. Department of Social Development (DSD): Formally notify District Social Services Officer under the Children’s Act [Chapter 5:06].',
      '4. Internal Escalation: Immediately log Critical alert in FI-CMIS and notify Family Impact Safeguarding Focal Person by phone within 2 hours.',
    ],
    fatherReunificationConstraintNotice: 'BR-04 MANDATORY RULE: Under no circumstances is father tracing, contact, or reunification mandatory. If safety risks or restraining directives exist, contact is strictly prohibited.',
  },
};
