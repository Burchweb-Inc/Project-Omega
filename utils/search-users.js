function shapeUser(candidate) {
  return { id: candidate.id, name: candidate.name, username: candidate.username };
}

function searchUsers(users, query, visibleUserIds = null) {
  return users
    .filter((candidate) => {
      const username = String(candidate.username || '').toLowerCase();
      const name = String(candidate.name || '').toLowerCase();
      return (!visibleUserIds || visibleUserIds.has(candidate.id)) &&
        (username.includes(query) || name.includes(query));
    })
    .slice(0, 8)
    .map(shapeUser);
}

// Invite by username only needs to resolve one complete username, so an exact
// match never turns into a browse-the-directory response.
function findUserByUsername(users, username) {
  const term = String(username || '').trim().toLowerCase();
  if (!term) return null;
  const match = users.find((candidate) => String(candidate.username || '').toLowerCase() === term);
  return match ? shapeUser(match) : null;
}

// Modes: 'directory' searches every account, 'group' searches one group's members,
// and 'shared' autocompletes the groups you belong to while still resolving an exact
// username for someone you have not studied with yet. None of them can list an
// account that is neither shared nor typed in full, so the directory cannot be harvested.
function searchVisibleUsers(users, query, { visibleUserIds = null, mode = 'shared' } = {}) {
  const term = String(query || '').trim().toLowerCase();
  if (!term) return [];
  if (mode === 'directory') return searchUsers(users, term);
  const visible = visibleUserIds || new Set();
  // Only the explicit 'shared' mode may add an exact match from outside the scope,
  // so a mistyped mode narrows instead of widening.
  if (mode !== 'shared') return searchUsers(users, term, visible);
  const results = searchUsers(users, term, visible);
  const exact = findUserByUsername(users, term);
  if (exact && !results.some((candidate) => candidate.id === exact.id)) results.unshift(exact);
  return results.slice(0, 8);
}

module.exports = { searchVisibleUsers };
