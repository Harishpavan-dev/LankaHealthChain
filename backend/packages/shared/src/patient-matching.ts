/** Deterministic, explainable identity matching for duplicate-prevention.
 *
 * This is deliberately a *safe matching workflow*, not an automatic merge:
 * staff see candidates and must explicitly acknowledge a registration that
 * resembles an existing patient. Phone numbers are never treated as a
 * permanent unique identifier.
 */

export type PatientMatchInput = {
  givenName?: string | null;
  familyName?: string | null;
  displayName?: string | null;
  dateOfBirth?: string | Date | null;
  phoneE164?: string | null;
};

export type PatientMatchCandidate = PatientMatchInput & {
  id: string;
};

export type PatientMatchResult = {
  candidate: PatientMatchCandidate;
  score: number;
  reasons: string[];
  potentialDuplicate: boolean;
};

export const DUPLICATE_THRESHOLD = 50;

export function normalizeName(value: string | null | undefined): string {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function isoDate(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

function fullName(patient: PatientMatchInput): string {
  if (patient.givenName || patient.familyName) {
    return normalizeName(`${patient.givenName ?? ''} ${patient.familyName ?? ''}`);
  }
  return normalizeName(patient.displayName);
}

function tokenOverlap(a: string, b: string): number {
  const left = new Set(a.split(' ').filter(Boolean));
  const right = new Set(b.split(' ').filter(Boolean));
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / Math.max(left.size, right.size);
}

export function scorePatientMatch(
  input: PatientMatchInput,
  candidate: PatientMatchCandidate,
): PatientMatchResult {
  let score = 0;
  const reasons: string[] = [];

  const inputPhone = input.phoneE164?.trim() || null;
  const candidatePhone = candidate.phoneE164?.trim() || null;
  if (inputPhone && candidatePhone && inputPhone === candidatePhone) {
    score += 50;
    reasons.push('Exact normalized phone number');
  }

  const inputName = fullName(input);
  const candidateName = fullName(candidate);
  if (inputName && candidateName) {
    if (inputName === candidateName) {
      score += 25;
      reasons.push('Exact name match');
    } else {
      const overlap = tokenOverlap(inputName, candidateName);
      if (overlap >= 0.5) {
        score += Math.round(overlap * 20);
        reasons.push('Similar name');
      }
    }
  }

  const inputDob = isoDate(input.dateOfBirth);
  const candidateDob = isoDate(candidate.dateOfBirth);
  if (inputDob && candidateDob && inputDob === candidateDob) {
    score += 25;
    reasons.push('Exact date of birth match');
  }

  return {
    candidate,
    score,
    reasons,
    potentialDuplicate: score >= DUPLICATE_THRESHOLD,
  };
}

export function findPotentialDuplicates(
  input: PatientMatchInput,
  candidates: PatientMatchCandidate[],
  threshold = DUPLICATE_THRESHOLD,
): PatientMatchResult[] {
  return candidates
    .map((candidate) => scorePatientMatch(input, candidate))
    .filter((result) => result.score >= threshold)
    .sort((a, b) => b.score - a.score || a.candidate.id.localeCompare(b.candidate.id));
}
