const assert = require('node:assert/strict');
const test = require('node:test');
const express = require('express');
const createUserRouter = require('../users/routes');

const accounts = [
  { id: 'me', name: 'Me Myself', username: 'me' },
  { id: 'classmate', name: 'Carol Singer', username: 'carol' },
  { id: 'project-mate', name: 'Alex Member', username: 'alex' },
  { id: 'stranger', name: 'Dana Scully', username: 'dana' }
];

// Only the groups the signed-in user belongs to, like orgModel.memberOrgs().
const myGroups = [
  { id: 'shared', members: [{ userId: 'me' }, { userId: 'classmate' }] },
  { id: 'project', members: [{ userId: 'me' }, { userId: 'project-mate' }] }
];

// Starts the real router for one signed-in user and returns a query helper.
async function startSearch(t, user) {
  const app = express();
  app.use(createUserRouter({
    requireUser: (request, response, next) => { request.user = user; next(); },
    isSiteAdmin: (candidate) => Boolean(candidate?.isSiteAdmin),
    users: accounts,
    orgModel: { memberOrgs: () => myGroups }
  }));
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(() => { server.closeAllConnections(); server.close(); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  return async (query) => {
    const response = await fetch(`${origin}/api/users/search?${query}`);
    return { response, accounts: await response.json() };
  };
}

const regularUser = { id: 'me', name: 'Me Myself', username: 'me' };
const siteAdmin = { ...regularUser, isSiteAdmin: true };

test('a regular user autocompletes people from groups they share', async (t) => {
  const search = await startSearch(t, regularUser);

  const { response, accounts: classmate } = await search('q=car');
  assert.deepEqual(classmate.map((account) => account.username), ['carol']);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('x-user-search-mode'), 'shared');

  assert.deepEqual((await search('q=ale')).accounts.map((account) => account.username), ['alex']);
  assert.deepEqual((await search('q=sing')).accounts.map((account) => account.username), ['carol'], 'names autocomplete too');
  assert.deepEqual((await search('q=carol')).accounts.map((account) => account.username), ['carol'], 'a shared match appears once');
});

test('a regular user cannot list accounts from groups they are not in', async (t) => {
  const search = await startSearch(t, regularUser);

  for (const query of ['q=dan', 'q=Scull', 'q=dana%20s', 'q=a']) {
    const { accounts: found } = await search(query);
    assert.equal(found.some((account) => account.username === 'dana'), false, `expected ${query} not to list dana`);
  }
  assert.deepEqual((await search('q=a')).accounts.map((account) => account.username), ['carol', 'alex']);
  assert.deepEqual((await search('q%5B0%5D=dana')).accounts, [], 'array-shaped queries fail closed');
  assert.deepEqual((await search('q=dana&q=carol')).accounts, [], 'repeated queries fail closed');
});

test('typing an exact username still finds someone you share no group with', async (t) => {
  const search = await startSearch(t, regularUser);

  assert.deepEqual((await search('q=dana')).accounts.map((account) => account.username), ['dana']);
});

test('the scoped group lists its members, and only for a member', async (t) => {
  const search = await startSearch(t, regularUser);

  const { response, accounts: scoped } = await search('q=car&groupId=shared');
  assert.deepEqual(scoped.map((account) => account.username), ['carol']);
  assert.equal(response.headers.get('x-user-search-mode'), 'group');

  const { accounts: otherGroup } = await search('q=ale&groupId=shared');
  assert.deepEqual(otherGroup, [], 'a member of another shared group is not in this scope');

  const { accounts: unknown } = await search('q=dana&groupId=not-a-group');
  assert.deepEqual(unknown, [], 'an unknown scope cannot resolve an exact username');
});

test('a site admin can search the directory from the same endpoint', async (t) => {
  const search = await startSearch(t, siteAdmin);

  const { accounts: partial } = await search('q=dan');
  assert.deepEqual(partial.map((account) => account.username), ['dana']);

  const { response, accounts: singleLetter } = await search('q=a');
  assert.deepEqual(singleLetter.map((account) => account.username), ['carol', 'alex', 'dana']);
  assert.equal(response.headers.get('x-user-search-mode'), 'directory');
});

test('an empty query returns before querying groups', async (t) => {
  const app = express();
  app.use(createUserRouter({
    requireUser: (request, response, next) => { request.user = regularUser; next(); },
    isSiteAdmin: () => false,
    users: accounts,
    orgModel: { memberOrgs: () => { throw new Error('memberOrgs should not run for an empty query'); } }
  }));
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(() => { server.closeAllConnections(); server.close(); });

  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/users/search?q=`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), []);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('the endpoint requires a signed-in user', async (t) => {
  const app = express();
  app.use(createUserRouter({
    requireUser: (request, response) => response.redirect('/login'),
    isSiteAdmin: () => true,
    users: accounts,
    orgModel: { memberOrgs: () => myGroups }
  }));
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(() => { server.closeAllConnections(); server.close(); });

  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/users/search?q=carol`, { redirect: 'manual' });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), '/login');
});
