/**
 * Synchronous Duplicate Detection Engine for FI-CMIS
 * Compliant with FR-009
 * 
 * Runs synchronously during participant intake to prevent duplicate records.
 * Compares:
 *  - Full Name (Token & Levenshtein similarity) [Weight: 35%]
 *  - Phone Number (Normalized E.164 match)     [Weight: 25%]
 *  - Date of Birth / Estimated Age Proximity    [Weight: 20%]
 *  - Sex Match                                  [Weight: 10%]
 *  - Location / District Match                  [Weight: 10%]
 */

function normalizeString(str) {
  if (!str) return '';
  return str.toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
}

function normalizePhone(phone) {
  if (!phone) return '';
  return String(phone).replace(/[^0-9]/g, '');
}

/**
 * Standard Levenshtein distance
 */
function levenshteinDistance(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));

  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (a[i - 1] === b[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1];
      } else {
        dp[i][j] = 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
      }
    }
  }
  return dp[m][n];
}

/**
 * String similarity ratio (0.0 to 1.0)
 */
function stringSimilarity(s1, s2) {
  const norm1 = normalizeString(s1);
  const norm2 = normalizeString(s2);
  if (!norm1 || !norm2) return 0.0;
  if (norm1 === norm2) return 1.0;

  const maxLen = Math.max(norm1.length, norm2.length);
  if (maxLen === 0) return 1.0;

  const dist = levenshteinDistance(norm1, norm2);
  return Math.max(0, (maxLen - dist) / maxLen);
}

class DuplicateDetector {
  constructor(db) {
    this.db = db;
    this.threshold = 65; // Percentage threshold to trigger duplicate warning
  }

  /**
   * Search for duplicate participants synchronously
   * 
   * @param {Object} candidate
   * @param {string} candidate.names
   * @param {string} candidate.sex
   * @param {string} [candidate.dateOfBirth]
   * @param {number} [candidate.estimatedAge]
   * @param {string} [candidate.phone]
   * @param {string} [candidate.district]
   * @param {string} [candidate.ward]
   * @param {string} [candidate.caregiverId]
   * @returns {Promise<{ isLikelyDuplicate: boolean, highestScore: number, matches: Array }>}
   */
  async checkDuplicate(candidate) {
    // 1. Fetch potential candidates from the database
    // Join with current household to get location context
    const query = `
      SELECT 
        p.id, p.unique_participant_number, p.names, p.preferred_name, p.sex,
        p.date_of_birth, p.estimated_age, p.contact_details,
        h.district, h.ward, h.province, h.primary_caregiver_id
      FROM participants p
      LEFT JOIN household_membership hm ON hm.participant_id = p.id AND hm.end_date IS NULL
      LEFT JOIN households h ON h.id = hm.household_id;
    `;

    const res = await this.db.query(query);
    const existing = res.rows || res;

    const matches = [];

    const candName = normalizeString(candidate.names);
    const candPhone = normalizePhone(candidate.phone);
    const candSex = (candidate.sex || '').toLowerCase();
    const candYear = candidate.dateOfBirth ? new Date(candidate.dateOfBirth).getFullYear() : null;
    const candAge = candidate.estimatedAge ? Number(candidate.estimatedAge) : null;
    const candDistrict = normalizeString(candidate.district);

    for (const rec of existing) {
      let score = 0;
      const reasons = [];

      // 1. Name Match (Weight: 35%)
      const recName = normalizeString(rec.names);
      const nameSim = stringSimilarity(candName, recName);
      score += nameSim * 35;
      if (nameSim >= 0.75) {
        reasons.push(`High name similarity (${Math.round(nameSim * 100)}%): "${candidate.names}" vs "${rec.names}"`);
      }

      // 2. Phone Match (Weight: 25%)
      let phoneMatch = 0;
      const recPhone = normalizePhone(rec.contact_details ? (rec.contact_details.phone || rec.contact_details.mobile) : null);
      if (candPhone && recPhone) {
        if (candPhone === recPhone) {
          phoneMatch = 1.0;
          score += 25;
          reasons.push(`Exact phone number match: ${candPhone}`);
        }
      }

      // 3. Date of Birth / Age Proximity (Weight: 20%)
      let ageSim = 0;
      const recYear = rec.date_of_birth ? new Date(rec.date_of_birth).getFullYear() : null;
      const recAge = rec.estimated_age ? Number(rec.estimated_age) : null;

      if (candYear && recYear) {
        const diff = Math.abs(candYear - recYear);
        if (diff === 0) {
          ageSim = 1.0;
          reasons.push(`Exact birth year match: ${candYear}`);
        } else if (diff === 1) {
          ageSim = 0.7;
          reasons.push(`Birth year within 1 year: ${candYear} vs ${recYear}`);
        } else if (diff === 2) {
          ageSim = 0.4;
        }
      } else if (candAge !== null && recAge !== null) {
        const diff = Math.abs(candAge - recAge);
        if (diff === 0) {
          ageSim = 0.9;
          reasons.push(`Exact estimated age match: ${candAge} years`);
        } else if (diff === 1) {
          ageSim = 0.6;
          reasons.push(`Estimated age within 1 year: ${candAge} vs ${recAge}`);
        }
      }
      score += ageSim * 20;

      // 4. Sex Match (Weight: 10%)
      const recSex = (rec.sex || '').toLowerCase();
      if (candSex && recSex && candSex === recSex) {
        score += 10;
        reasons.push(`Matching sex: ${candidate.sex}`);
      }

      // 5. Location / District Match (Weight: 10%)
      const recDistrict = normalizeString(rec.district);
      if (candDistrict && recDistrict && (candDistrict.includes(recDistrict) || recDistrict.includes(candDistrict))) {
        score += 10;
        reasons.push(`Matching district location: "${rec.district}"`);
      }

      // 6. Caregiver Match Bonus (+15% boost if shared caregiver)
      if (candidate.caregiverId && rec.primary_caregiver_id === candidate.caregiverId) {
        score += 15;
        reasons.push('Linked to the same primary caregiver');
      }

      const totalScore = Math.min(100, Math.round(score));

      if (totalScore >= this.threshold) {
        matches.push({
          participantId: rec.id,
          uniqueParticipantNumber: rec.unique_participant_number,
          names: rec.names,
          sex: rec.sex,
          confidenceScore: totalScore,
          reasons,
        });
      }
    }

    matches.sort((a, b) => b.confidenceScore - a.confidenceScore);

    return {
      isLikelyDuplicate: matches.length > 0,
      highestScore: matches.length > 0 ? matches[0].confidenceScore : 0,
      matches,
    };
  }
}

module.exports = DuplicateDetector;
