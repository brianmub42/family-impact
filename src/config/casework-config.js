/**
 * Casework and Case Note Configuration
 * Compliant with FR-038, FR-041, FR-042
 */

module.exports = {
  // Configurable note locking window in hours (FR-041)
  NOTE_LOCK_HOURS: 48,

  // Maximum file size for note attachments (10MB) (FR-042)
  MAX_ATTACHMENT_SIZE_BYTES: 10 * 1024 * 1024,

  // Allowed MIME types for case note attachments
  ALLOWED_ATTACHMENT_MIME_TYPES: [
    'application/pdf',
    'image/jpeg',
    'image/png',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ],

  // Structured note required sections (FR-040)
  STRUCTURED_NOTE_SECTIONS: [
    'factual_observations',
    'participant_statements',
    'professional_assessment',
    'planned_action',
  ],
};
