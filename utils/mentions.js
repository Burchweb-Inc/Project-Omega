'use strict';

const mentionPattern = /(^|[^a-z0-9_@])@([a-z0-9_]{3,24})(?=$|[^a-z0-9_])/gi;

function extractMentionedUsernames(text) {
  const usernames = new Set();
  for (const match of String(text || '').matchAll(mentionPattern)) usernames.add(match[2].toLowerCase());
  return [...usernames];
}

function renderMentionText(text, allowedUsernames = []) {
  const allowed = new Set(allowedUsernames.map((username) => String(username).toLowerCase()));
  const value = String(text || '');
  let output = '';
  let cursor = 0;
  for (const match of value.matchAll(mentionPattern)) {
    output += escapeHtml(value.slice(cursor, match.index));
    output += escapeHtml(match[1]);
    output += allowed.has(match[2].toLowerCase())
      ? `<strong class="comment-mention">@${escapeHtml(match[2])}</strong>`
      : escapeHtml(`@${match[2]}`);
    cursor = match.index + match[0].length;
  }
  return output + escapeHtml(value.slice(cursor));
}

function escapeHtml(value) {
  return String(value).replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;'
  }[character]));
}

module.exports = { extractMentionedUsernames, renderMentionText };
