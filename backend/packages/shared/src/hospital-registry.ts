const CODE = /^[a-z][a-z0-9-]{1,31}$/;

export function hospitalCodeFromName(name: string): string {
  const base = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 32)
    .replace(/-+$/g, '');
  const withPrefix = /^[a-z]/.test(base) ? base : `h-${base}`.slice(0, 32);
  return withPrefix.length >= 2 ? withPrefix : 'hospital';
}

export function isHospitalCode(value: string): boolean {
  return CODE.test(value);
}

export function normalizeEmail(value: string): string {
  const email = value.trim().toLowerCase();
  if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('A valid email address is required');
  }
  return email;
}

export function displayNameFromParts(
  firstName: string,
  lastName: string,
): string {
  return `${firstName.trim()} ${lastName.trim()}`.replace(/\s+/g, ' ').trim();
}
