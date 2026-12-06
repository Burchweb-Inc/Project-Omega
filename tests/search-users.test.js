const assert = require('node:assert/strict');
const test = require('node:test');
const { searchVisibleUsers } = require('../utils/search-users');

const users = [
  { id: 'me', name: 'Me Myself', username: 'me' },
  { id: 'shared-peer', name: 'Sam Former', username: 'sam' },
  { id: 'outsider', name: 'Taylor New', username: 'taylor' }
];

const sharedWithMe = new Set(['me', 'shared-peer']);

test('autocompletes shared groups and still resolves one exact outsider username', () => {
  assert.deepEqual(searchVisibleUsers(users, 'sam', { visibleUserIds: sharedWithMe }).map((user) => user.username), ['sam']);
  assert.deepEqual(searchVisibleUsers(users, 'Taylor', { visibleUserIds: sharedWithMe }).map((user) => user.username), ['taylor']);
  // An exact match that is already in the shared list appears once.
  assert.deepEqual(searchVisibleUsers(users, 'sam', { visibleUserIds: new Set(['shared-peer']) }).map((user) => user.username), ['sam']);
});

test('a group scope never falls back to an exact match from outside the group', () => {
  assert.deepEqual(searchVisibleUsers(users, 'taylor', { visibleUserIds: sharedWithMe, mode: 'group' }), []);
  assert.deepEqual(searchVisibleUsers(users, 'sam', { visibleUserIds: sharedWithMe, mode: 'group' }).map((user) => user.username), ['sam']);
  assert.deepEqual(searchVisibleUsers(users, 'taylor', { visibleUserIds: sharedWithMe, mode: 'unknown' }), [], 'an unknown mode narrows like a scope');
});

test('directory mode searches every account', () => {
  assert.deepEqual(searchVisibleUsers(users, 'a', { mode: 'directory' }).map((user) => user.username), ['sam', 'taylor']);
  assert.deepEqual(searchVisibleUsers(users, 'a', { mode: 'directory' }).length, 2);
});

test('trims and folds the query, and refuses an empty query or empty scope', () => {
  assert.deepEqual(searchVisibleUsers(users, '  TAYLOR  ', { visibleUserIds: new Set() }).map((user) => user.username), ['taylor']);
  assert.deepEqual(searchVisibleUsers(users, ''), []);
  assert.deepEqual(searchVisibleUsers(users, '   ', { mode: 'directory' }), []);
  assert.deepEqual(searchVisibleUsers(users, 'taylor', { visibleUserIds: new Set(), mode: 'group' }), []);
});

test('keeps shared results plus an exact match within eight accounts', () => {
  const many = Array.from({ length: 8 }, (_, index) => ({
    id: `user-${index}`,
    name: `User ${index}`,
    username: `user${index}`
  }));
  const exactOutsider = { id: 'exact', name: 'Exact Person', username: 'user' };

  const results = searchVisibleUsers([...many, exactOutsider], 'user', {
    visibleUserIds: new Set(many.map((user) => user.id))
  });

  assert.equal(results.length, 8);
  assert.equal(results[0].id, 'exact', 'an exact username should lead the results');
});
