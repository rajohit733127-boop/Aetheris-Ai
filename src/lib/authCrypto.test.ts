import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  isValidEmail,
  validatePasswordStrength,
  verifyPassword,
} from './authCrypto.ts';

test('hashPassword and verifyPassword validate matching passwords and reject wrong ones', () => {
  const hash = hashPassword('Aetheris2026!');
  assert.ok(hash.startsWith('scrypt$'));
  assert.equal(verifyPassword('Aetheris2026!', hash), true);
  assert.equal(verifyPassword('WrongPass2026!', hash), false);
  assert.equal(verifyPassword('Aetheris2026!', null), false);
  assert.equal(verifyPassword('Aetheris2026!', 'invalid-hash'), false);
});

test('hashPassword produces unique salted hashes for identical passwords', () => {
  const h1 = hashPassword('SamePass123');
  const h2 = hashPassword('SamePass123');
  assert.notEqual(h1, h2);
  assert.equal(verifyPassword('SamePass123', h1), true);
  assert.equal(verifyPassword('SamePass123', h2), true);
});

test('generateSessionToken creates prefixed opaque tokens with matching sha256 hash', () => {
  const { rawToken, tokenHash, expiresAt } = generateSessionToken();
  assert.ok(rawToken.startsWith('aeth_'));
  assert.equal(hashSessionToken(rawToken), tokenHash);
  assert.ok(expiresAt.getTime() > Date.now());
});

test('isValidEmail and validatePasswordStrength enforce safe bounds', () => {
  assert.equal(isValidEmail('user@example.com'), true);
  assert.equal(isValidEmail('bad-email'), false);
  assert.equal(isValidEmail('a@b'), false);

  assert.equal(validatePasswordStrength('short1').ok, false);
  assert.equal(validatePasswordStrength('onlyletters').ok, false);
  assert.equal(validatePasswordStrength('12345678').ok, false);
  assert.equal(validatePasswordStrength('StrongPass1').ok, true);
});
