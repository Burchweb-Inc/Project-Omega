'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createSessionStore } = require('../server/sessions');

test('issues random tokens and resolves them to the owning user', () => {
  const sessions = createSessionStore();
  const first = sessions.create('user-1');
  const second = sessions.create('user-1');

  assert.notEqual(first, second);
  assert.ok(first.length >= 40, 'session tokens should carry 256 bits of entropy');
  assert.equal(sessions.userIdForToken(first), 'user-1');
  assert.equal(sessions.userIdForToken('not-a-token'), null);
  assert.equal(sessions.userIdForToken(undefined), null);
});

test('expired tokens stop resolving', () => {
  const sessions = createSessionStore({ ttlMs: 60 * 1000 });
  // Read the clock before creating the session so the assertions cannot race the
  // TTL boundary when the test runner is busy.
  const started = Date.now();
  const token = sessions.create('user-1');

  assert.equal(sessions.userIdForToken(token, started + 1), 'user-1');
  assert.equal(sessions.userIdForToken(token, started + 10 * 60 * 1000), null);
  assert.equal(sessions.userIdForToken(token, started + 10 * 60 * 1000), null, 'an expired token keeps resolving to nothing');
});

test('revokes every session for a user except the one that is kept', () => {
  const sessions = createSessionStore();
  const kept = sessions.create('user-1');
  const revoked = sessions.create('user-1');
  const other = sessions.create('user-2');

  sessions.deleteForUser('user-1', { exceptToken: kept });

  assert.equal(sessions.userIdForToken(kept), 'user-1');
  assert.equal(sessions.userIdForToken(revoked), null);
  assert.equal(sessions.userIdForToken(other), 'user-2', 'other users keep their sessions');

  sessions.deleteForUser('user-1');
  assert.equal(sessions.userIdForToken(kept), null);
});

test('logout removes only that token', () => {
  const sessions = createSessionStore();
  const loggedOut = sessions.create('user-1');
  const stillSignedIn = sessions.create('user-1');

  sessions.delete(loggedOut);

  assert.equal(sessions.userIdForToken(loggedOut), null);
  assert.equal(sessions.userIdForToken(stillSignedIn), 'user-1');
});
