import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhoneE164 } from '../../backend/packages/shared/src/phone.ts';
import { normalizeName, scorePatientMatch } from '../../backend/packages/shared/src/patient-matching.ts';
import { createInvitationToken, hashInvitationToken } from '../../backend/packages/shared/src/invitation.ts';
import { validatePassword } from '../../backend/packages/shared/src/password-policy.ts';

test('Sri Lankan national, international and dial-prefix phone entries normalize to the same contact', () => {
  for (const input of ['077 123 4567', '+94 (77) 123-4567', '0094771234567', '94771234567']) {
    assert.equal(normalizePhoneE164(input, '94'), '+94771234567');
  }
  assert.equal(normalizePhoneE164('020 7946 0958', '44'), '+442079460958');
  assert.throws(() => normalizePhoneE164('+00 123 456'));
});

test('Unicode names remain distinct and shared phones are only a duplicate-review signal', () => {
  assert.equal(normalizeName('  José   Silva '), 'jose silva');
  assert.notEqual(normalizeName('නිමල් පෙරේරා'), normalizeName('සමන් පෙරේරා'));
  assert.notEqual(normalizeName('அருண்'), '');
  const input = { givenName: 'නිමල්', familyName: 'පෙරේරා', dateOfBirth: '1990-06-01', phoneE164: '+94771234567' };
  const relative = { ...input, id: 'different-patient', givenName: 'සමන්', dateOfBirth: '1980-01-01' };
  const shared = scorePatientMatch(input, relative);
  assert.equal(shared.potentialDuplicate, true);
  assert.ok(shared.score < scorePatientMatch(input, { ...input, id: 'existing-patient' }).score);
});

test('invitation capability uses independent 256-bit tokens and stores only a token digest', () => {
  const first = createInvitationToken();
  const second = createInvitationToken();
  assert.equal(Buffer.from(first.token, 'base64url').length, 32);
  assert.equal(first.tokenHash, hashInvitationToken(first.token));
  assert.notEqual(first.tokenHash, first.token);
  assert.notEqual(first.tokenHash, second.tokenHash);
  assert.equal(validatePassword('short').valid, false);
  assert.equal(validatePassword('Example-strong-passphrase').valid, true);
});
