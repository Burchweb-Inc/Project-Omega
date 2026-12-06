const express = require('express');
const { searchVisibleUsers } = require('../utils/search-users');
const sharedGroupUserIds = require('../utils/shared-group-users');

// Account directory policy: a group scope lists that group's members, a site admin
// may search every account, and everyone else autocompletes the groups they belong
// to plus an exact username. Partial queries can no longer harvest the account list.
module.exports = ({ requireUser, isSiteAdmin, users, orgModel }) => {
  const router = express.Router();

  const searchAccounts = (request, response) => {
    const scopeGroupId = String(request.query.groupId || '');
    const mode = scopeGroupId ? 'group' : (isSiteAdmin(request.user) ? 'directory' : 'shared');
    // Only a single string is a search; arrays and objects fail closed instead of
    // being stringified into a query.
    const query = typeof request.query.q === 'string' ? request.query.q.trim().toLowerCase() : '';
    response.set('Cache-Control', 'no-store');
    response.set('X-User-Search-Mode', mode);
    if (!query) return response.json([]);
    const visibleUserIds = mode === 'directory'
      ? null
      : sharedGroupUserIds(orgModel.memberOrgs(request.user.id), request.user, scopeGroupId);
    response.json(searchVisibleUsers(users, query, { visibleUserIds, mode }));
  };

  router.get('/api/users/search', requireUser, searchAccounts);
  return router;
};
