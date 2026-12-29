// In-memory session store. A session token is a bearer credential, so it is
// random, expiring, and revocable per user.

const crypto = require('node:crypto');

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function createSessionStore({ ttlMs = SESSION_TTL_MS, randomToken = () => crypto.randomBytes(32).toString('base64url') } = {}) {
  const sessions = new Map();

  function sweep(now = Date.now()) {
    for (const [token, session] of sessions) if (session.expiresAt <= now) sessions.delete(token);
  }

  return {
    create(userId) {
      const now = Date.now();
      sweep(now);
      const token = randomToken();
      sessions.set(token, { userId, expiresAt: now + ttlMs });
      return token;
    },
    userIdForToken(token, now = Date.now()) {
      const session = token ? sessions.get(token) : null;
      if (!session) return null;
      if (session.expiresAt <= now) { sessions.delete(token); return null; }
      return session.userId;
    },
    delete(token) { sessions.delete(token); },
    deleteForUser(userId, { exceptToken = null } = {}) {
      for (const [token, session] of sessions) {
        if (session.userId === userId && token !== exceptToken) sessions.delete(token);
      }
    }
  };
}

module.exports = { createSessionStore };
