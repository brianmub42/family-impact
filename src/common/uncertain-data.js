/**
 * Reusable Uncertain Data Component for FI-CMIS
 * Compliant with FR-012
 * 
 * Supports uncertain demographic and safeguarding data without forcing dummy values:
 * - 'known': Exact verified value provided
 * - 'estimated': Approximate value with estimation method
 * - 'unknown': Data unknown to caregiver/participant
 * - 'declined': Participant/caregiver declined to provide data
 * - 'not_applicable': Data not applicable to participant context
 */

const CERTAINTY_STATUSES = [
  'known',
  'estimated',
  'unknown',
  'declined',
  'not_applicable',
];

class UncertainField {
  /**
   * @param {Object} params
   * @param {string} params.status One of CERTAINTY_STATUSES
   * @param {*} [params.value] Actual data if known or estimated
   * @param {string} [params.notes] Rationale or estimation method
   */
  constructor({ status = 'known', value = null, notes = '' }) {
    if (!CERTAINTY_STATUSES.includes(status)) {
      throw new Error(`Invalid certainty status '${status}'. Must be one of: ${CERTAINTY_STATUSES.join(', ')}`);
    }

    this.status = status;
    this.value = (status === 'unknown' || status === 'declined' || status === 'not_applicable') ? null : value;
    this.notes = notes || '';
  }

  isProvided() {
    return this.status === 'known' || this.status === 'estimated';
  }

  toJSON() {
    return {
      status: this.status,
      value: this.value,
      notes: this.notes,
    };
  }

  toString() {
    switch (this.status) {
      case 'known':
        return String(this.value);
      case 'estimated':
        return `Estimated: ${this.value}${this.notes ? ` (${this.notes})` : ''}`;
      case 'unknown':
        return `Unknown${this.notes ? `: ${this.notes}` : ''}`;
      case 'declined':
        return `Declined to answer${this.notes ? `: ${this.notes}` : ''}`;
      case 'not_applicable':
        return 'Not Applicable';
      default:
        return String(this.value);
    }
  }
}

/**
 * Validate and sanitize uncertain demographic field
 * @param {Object|string|number} input 
 * @param {string} fieldName 
 * @returns {UncertainField}
 */
function parseUncertainField(input, fieldName = 'field') {
  if (input instanceof UncertainField) {
    return input;
  }

  if (input === null || input === undefined) {
    return new UncertainField({ status: 'unknown' });
  }

  // If structured object: { status, value, notes }
  if (typeof input === 'object' && input.status) {
    if ((input.status === 'known' || input.status === 'estimated') && (input.value === null || input.value === undefined)) {
      throw new Error(`Field '${fieldName}' marked as '${input.status}' requires a non-null value.`);
    }
    return new UncertainField(input);
  }

  // Primitive direct value (treated as known)
  return new UncertainField({
    status: 'known',
    value: input,
  });
}

/**
 * Normalizes Date of Birth and Estimated Age according to FR-012
 * @param {Object} params
 * @param {string} [params.dateOfBirth] YYYY-MM-DD
 * @param {number} [params.estimatedAge]
 * @param {string} [params.dobCertainty] 'known', 'estimated', 'unknown', 'declined'
 * @param {string} [params.notes]
 * @returns {{ dateOfBirth: string|null, estimatedAge: number|null, dobCertainty: string, notes: string }}
 */
function normalizeDobAndAge({ dateOfBirth = null, estimatedAge = null, dobCertainty = null, notes = '' }) {
  // If explicitly specified as unknown or declined
  if (dobCertainty === 'unknown' || dobCertainty === 'declined') {
    return {
      dateOfBirth: null,
      estimatedAge: null,
      dobCertainty,
      notes,
    };
  }

  if (dateOfBirth) {
    return {
      dateOfBirth,
      estimatedAge: estimatedAge || null,
      dobCertainty: dobCertainty || 'known',
      notes,
    };
  }

  if (estimatedAge !== null && estimatedAge !== undefined) {
    return {
      dateOfBirth: null,
      estimatedAge: Number(estimatedAge),
      dobCertainty: 'estimated',
      notes: notes || 'Age estimated during intake assessment',
    };
  }

  // Default to unknown if neither provided
  return {
    dateOfBirth: null,
    estimatedAge: null,
    dobCertainty: 'unknown',
    notes: notes || 'Age not provided during registration',
  };
}

module.exports = {
  CERTAINTY_STATUSES,
  UncertainField,
  parseUncertainField,
  normalizeDobAndAge,
};
