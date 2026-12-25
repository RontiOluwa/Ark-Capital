import assert from 'node:assert/strict';
import test from 'node:test';
import { invitationAcceptance, invitationEmail } from './invitation.input.ts';

test('invitation addresses are normalized and reject header injection or address lists', () => {
  assert.equal(invitationEmail(' Contact+Demo@Prudent.Example '), 'contact+demo@prudent.example');
  for (const value of ['broken', 'a@x.example,b@x.example', 'p@x.example\r\nBcc: a@x.example', null]) {
    assert.throws(() => invitationEmail(value), { name: 'BadRequestException' });
  }
});

test('activation requires an opaque token and a password within the configured byte limits', () => {
  const token = 'x'.repeat(43);
  assert.deepEqual(invitationAcceptance({ token, password: 'example-password' }), { token, password: 'example-password' });
  assert.throws(() => invitationAcceptance({ token, password: 'short' }), { name: 'BadRequestException' });
  assert.throws(() => invitationAcceptance({ token, password: 'é'.repeat(37) }), { name: 'BadRequestException' });
  assert.throws(() => invitationAcceptance({ token: 'bad token', password: 'example-password' }), { name: 'BadRequestException' });
});
