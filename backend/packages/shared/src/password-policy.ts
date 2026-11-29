/** Shared password policy for Keycloak invitation activation.
 *
 * Passwords are sent only to Keycloak's Admin API and are never persisted in
 * PostgreSQL, logs, audit metadata or API responses.
 */

export type PasswordPolicyResult = { valid: boolean; errors: string[] };

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

export function validatePassword(password: unknown): PasswordPolicyResult {
  const errors: string[] = [];
  if (typeof password !== 'string') {
    return { valid: false, errors: ['Password must be text'] };
  }
  if (password.length < PASSWORD_MIN_LENGTH) errors.push(`Use at least ${PASSWORD_MIN_LENGTH} characters`);
  if (password.length > PASSWORD_MAX_LENGTH) errors.push(`Use no more than ${PASSWORD_MAX_LENGTH} characters`);
  if (/[\u0000-\u001f\u007f]/.test(password)) errors.push('Control characters are not allowed');

  const classes = [
    /[a-z]/.test(password),
    /[A-Z]/.test(password),
    /\d/.test(password),
    /[^A-Za-z0-9]/.test(password),
  ].filter(Boolean).length;
  if (classes < 3) errors.push('Use at least three of: lowercase, uppercase, number, symbol');

  return { valid: errors.length === 0, errors };
}
