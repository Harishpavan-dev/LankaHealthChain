/** E.164 phone normalization used by patient registration and search.
 *
 * Phone numbers are contact/search attributes, never patient primary keys.
 * The default country code is configurable so the same API can serve any
 * national deployment without hard-coded hospital or country assumptions.
 */

export class PhoneNormalizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PhoneNormalizationError';
  }
}

function countryCode(value: string): string {
  const code = String(value ?? '').replace(/\D/g, '');
  if (!/^[1-9]\d{0,2}$/.test(code)) {
    throw new PhoneNormalizationError('Default country code must contain 1-3 digits');
  }
  return code;
}

/** Normalize a human-entered phone number to E.164 (`+` followed by 8-15 digits). */
export function normalizePhoneE164(input: string, defaultCountryCode = '94'): string {
  if (typeof input !== 'string') throw new PhoneNormalizationError('Phone number must be text');
  const trimmed = input.trim();
  if (!trimmed) throw new PhoneNormalizationError('Phone number is required');

  const compact = trimmed.replace(/[\s().\-/]/g, '');
  if (!/^\+?\d+$/.test(compact)) {
    throw new PhoneNormalizationError('Phone number may only contain digits, spaces, +, -, dots, slashes or parentheses');
  }

  const cc = countryCode(defaultCountryCode);
  let digits = compact.startsWith('+') ? compact.slice(1) : compact;

  if (!compact.startsWith('+') && digits.startsWith('00')) digits = digits.slice(2);

  if (!compact.startsWith('+') && !compact.startsWith('00')) {
    // Accept an already-international number entered without the leading plus.
    const alreadyInternational = digits.startsWith(cc) && digits.length >= cc.length + 8 && digits.length <= 15;
    if (!alreadyInternational) {
      if (digits.startsWith('0')) digits = digits.slice(1);
      digits = cc + digits;
    }
  }

  if (!/^[1-9]\d{7,14}$/.test(digits)) {
    throw new PhoneNormalizationError('Phone number must be 8-15 digits in international format');
  }
  return `+${digits}`;
}

export function tryNormalizePhoneE164(input: string | null | undefined, defaultCountryCode = '94'): string | null {
  if (input === null || input === undefined || String(input).trim() === '') return null;
  try {
    return normalizePhoneE164(String(input), defaultCountryCode);
  } catch {
    return null;
  }
}

export function maskPhoneE164(value: string | null | undefined): string | null {
  if (!value) return null;
  const digits = value.replace(/\D/g, '');
  if (digits.length < 6) return '••••';
  return `+${digits.slice(0, 3)}••••${digits.slice(-2)}`;
}
