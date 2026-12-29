
const crypto = require('crypto');
const initialize = (db) => {
  db.prepare(`CREATE TABLE IF NOT EXISTS orgs (
    id TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    slug TEXT,
    name TEXT,
    description TEXT,
    created_by TEXT,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    auto_move_past_assignments INTEGER NOT NULL DEFAULT 1 CHECK (auto_move_past_assignments IN (0, 1)),
    theme TEXT,
    visibility TEXT,
    share_code TEXT,
    share_uses INTEGER,
    share_permission TEXT,
    allow_cross_group_task_copy INTEGER NOT NULL DEFAULT 0 CHECK (allow_cross_group_task_copy IN (0, 1)),
    suspended_at TEXT NOT NULL DEFAULT ''
  )`).run();
  ensureOrgColumn(db, 'is_active', 'INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))');
  ensureOrgColumn(db, 'slug', 'TEXT');
  ensureOrgColumn(db, 'name', 'TEXT');
  ensureOrgColumn(db, 'description', 'TEXT');
  ensureOrgColumn(db, 'created_by', 'TEXT');
  ensureOrgColumn(db, 'timezone', "TEXT NOT NULL DEFAULT 'UTC'");
  ensureOrgColumn(db, 'auto_move_past_assignments', 'INTEGER NOT NULL DEFAULT 1 CHECK (auto_move_past_assignments IN (0, 1))');
  ensureOrgColumn(db, 'theme', 'TEXT');
  ensureOrgColumn(db, 'visibility', 'TEXT');
  ensureOrgColumn(db, 'share_code', 'TEXT');
  ensureOrgColumn(db, 'share_uses', 'INTEGER');
  ensureOrgColumn(db, 'share_permission', 'TEXT');
  ensureOrgColumn(db, 'allow_cross_group_task_copy', 'INTEGER NOT NULL DEFAULT 0 CHECK (allow_cross_group_task_copy IN (0, 1))');
  ensureOrgColumn(db, 'suspended_at', "TEXT NOT NULL DEFAULT ''");
};

function ensureOrgColumn(db, name, definition) {
  const columns = db.prepare('PRAGMA table_info(orgs)').all();
  if (!columns.some((column) => column.name === name)) {
    db.exec(`ALTER TABLE orgs ADD COLUMN ${name} ${definition}`);
  }
}

const DIRECT_PROPERTIES = {
  slug: 'slug',
  name: 'name',
  description: 'description',
  createdBy: 'created_by',
  timezone: 'timezone',
  autoMovePastAssignments: 'auto_move_past_assignments',
  theme: 'theme',
  visibility: 'visibility',
  shareCode: 'share_code',
  shareUses: 'share_uses',
  sharePermission: 'share_permission',
  allowCrossGroupTaskCopy: 'allow_cross_group_task_copy',
  suspendedAt: 'suspended_at'
};

function serializeOrg(org) {
  const payload = { ...org };
  for (const property of Object.keys(DIRECT_PROPERTIES)) delete payload[property];
  return JSON.stringify(payload);
}

function orgDatabaseValues(org) {
  return Object.fromEntries(Object.entries(DIRECT_PROPERTIES).map(([property, column]) => {
    let value = org[property];
    if (property === 'timezone') value = isValidTimezone(value) ? value : 'UTC';
    if (property === 'autoMovePastAssignments') value = value === false ? 0 : 1;
    if (property === 'allowCrossGroupTaskCopy') value = value === true ? 1 : 0;
    if (property === 'suspendedAt') value ||= '';
    return [column, value ?? null];
  }));
}

function slug(value) { return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || id(); }
function secureSlug(value) { return `${slug(value).slice(0, 24)}-${crypto.randomBytes(24).toString('base64url')}`; }
function breakoutTaskSlug(item) { return `${slug(item.title)}-${item.id.slice(-8)}`; }
const TIMEZONE_CACHE_LIMIT = 200;
const timezoneValidity = new Map();

function isValidTimezone(timezone) {
  if (typeof timezone !== 'string' || !timezone) return false;
  if (timezoneValidity.has(timezone)) return timezoneValidity.get(timezone);
  let valid = true;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    valid = false;
  }
  if (timezoneValidity.size >= TIMEZONE_CACHE_LIMIT) timezoneValidity.clear();
  timezoneValidity.set(timezone, valid);
  return valid;
}

function isValidAssignmentPastTime(time) {
  if (typeof time !== 'string' || !/^\d{2}:\d{2}$/.test(time)) return false;
  const [hours, minutes] = time.split(':').map(Number);
  return hours <= 23 && minutes <= 59;
}

const dateTimeFormatters = new Map();

// Constructing an Intl.DateTimeFormat costs far more than formatting with it, and
// every past-assignment check used to build a new one for the same time zone.
function dateTimeFormatter(timezone) {
  const key = typeof timezone === 'string' && timezone ? timezone : 'UTC';
  let formatter = dateTimeFormatters.get(key);
  if (!formatter) {
    try {
      formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: key,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
      });
    } catch (error) {
      formatter = dateTimeFormatter('UTC');
    }
    if (dateTimeFormatters.size >= TIMEZONE_CACHE_LIMIT) dateTimeFormatters.clear();
    dateTimeFormatters.set(key, formatter);
  }
  return formatter;
}

function currentDateTimeInTimezone(timezone, now = new Date()) {
  const parts = dateTimeFormatter(timezone).formatToParts(now);
  const date = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    date: `${date.year}-${date.month}-${date.day}`,
    time: `${date.hour}:${date.minute}`
  };
}

function isPastAssignment(org, item, now = new Date()) {
  if (item.pastOverride === true) return true;
  if (org.autoMovePastAssignments === false) return item.past === true;
  const abDates = [item.dueA, item.dueB].filter((due) => /^\d{4}-\d{2}-\d{2}$/.test(due || ''));
  const due = abDates.length ? abDates.sort().at(-1) : item.due;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due || '')) return false;
  const dueDate = new Date(`${due}T00:00:00.000Z`);
  if (Number.isNaN(dueDate.getTime()) || dueDate.toISOString().slice(0, 10) !== due) return false;
  dueDate.setUTCDate(dueDate.getUTCDate() + 1);
  const pastDate = dueDate.toISOString().slice(0, 10);
  const pastTime = isValidAssignmentPastTime(org.assignmentPastTime) ? org.assignmentPastTime : '00:00';
  const current = currentDateTimeInTimezone(org.timezone, now);
  return current.date > pastDate || (current.date === pastDate && current.time >= pastTime);
}

function isPastAssignmentForCourseDay(org, course, item, day, now = new Date()) {
  const hasABDates = Object.hasOwn(item, 'dueA') || Object.hasOwn(item, 'dueB');
  if (!course.abDayEnabled || !hasABDates) return isPastAssignment(org, item, now);
  const { dueA, dueB, ...assignment } = item;
  return isPastAssignment(org, {
    ...assignment,
    due: item[`due${day === 'B' ? 'B' : 'A'}`] || 'No date'
  }, now);
}

function normalizeCourseItems(org, course) {
  course.items = (course.items || []).map((item, index) => {
    const past = isPastAssignment(org, item);
    return { ...item, position: Number.isFinite(Number(item.position)) ? Number(item.position) : index, past };
  });
}

function parseOrgPayload(row) {
  const org = { ...JSON.parse(row.payload) };
  for (const [property, column] of Object.entries(DIRECT_PROPERTIES)) {
    const value = row[column];
    if (value !== null && value !== undefined) {
      org[property] = property === 'autoMovePastAssignments' || property === 'allowCrossGroupTaskCopy'
        ? Boolean(value)
        : value;
    }
  }
  org.timezone = isValidTimezone(org.timezone) ? org.timezone : 'UTC';
  org.assignmentPastTime = isValidAssignmentPastTime(org.assignmentPastTime) ? org.assignmentPastTime : '00:00';
  org.autoMovePastAssignments = org.autoMovePastAssignments !== false;
  org.courses = (org.courses || []).map((course) => {
    normalizeCourseItems(org, course);
    return {
      ...course,
      abDayEnabled: course.abDayEnabled === true,
      items: course.items.map((item) => ({ ...item, comments: item.comments || [], verifiedBy: item.verifiedBy || [], downvotedBy: item.downvotedBy || [] })),
      board: course.board || [],
      resources: course.resources || []
    };
  });
  org.groups = (org.groups || []).map((group) => {
    const task = group.itemId ? org.courses.flatMap((course) => course.items).find((item) => item.id === group.itemId) : null;
    return {
      ...group,
      members: group.members || [],
      roles: group.roles || {},
      itemId: group.itemId || null,
      taskSlug: group.taskSlug || (task ? breakoutTaskSlug(task) : null),
      shareCode: group.shareCode || crypto.randomBytes(12).toString('base64url'),
      createdBy: group.createdBy || group.members?.[0] || null,
      tasks: group.tasks || [],
      resources: group.resources || [],
      polls: group.polls || [],
      comments: (group.comments || []).map((comment) => ({ ...comment, parentId: comment.parentId || null }))
    };
  });
  org.members = (org.members || []).map((member) => ({ ...member, role: member.role === 'writer' ? 'editor' : member.role || 'viewer' }));
  return {
    ...org,
    slug: org.slug || secureSlug(org.name),
    reports: org.reports || [],
    groups: org.groups || [],
    pendingInvites: org.pendingInvites || [],
    suspendedAt: org.suspendedAt || '',
    shareCode: org.shareCode || crypto.randomBytes(32).toString('base64url')
  };
}

function loadOrgsFromDatabase(db) {
  const rows = db.prepare('SELECT * FROM orgs WHERE is_active = 1 ORDER BY updated_at ASC').all();
  const orgs = rows.map((row) => parseOrgPayload(row));
  return orgs;
}

function saveOrg(db, org) {
  const values = {
    id: org.id,
    payload: serializeOrg(org),
    ...orgDatabaseValues(org)
  };
  const columns = ['id', 'payload', ...Object.values(DIRECT_PROPERTIES)];
  const parameters = columns.map((column) => `@${column}`).join(', ');
  const updates = [...Object.values(DIRECT_PROPERTIES), 'payload']
    .map((column) => `${column} = excluded.${column}`)
    .join(',\n      ');

  db.prepare(`INSERT INTO orgs (${columns.join(', ')}, updated_at, is_active)
    VALUES (${parameters}, CURRENT_TIMESTAMP, 1)
    ON CONFLICT(id) DO UPDATE SET
      ${updates},
      updated_at = CURRENT_TIMESTAMP,
      is_active = 1`).run(values);
}

function createOrg(db, { userId, name, description, timezone = 'UTC' }) {
  if (!userId || !name || description == null) {
    throw new TypeError('userId, name, and description are required to create an org');
  }
  if (!isValidTimezone(timezone)) throw new TypeError('timezone must be a valid IANA time zone');

  const org = {
    id: crypto.randomBytes(4).toString('hex'),
    slug: secureSlug(name),
    name,
    description,
    createdBy: userId,
    timezone,
    assignmentPastTime: '00:00',
    autoMovePastAssignments: true,
    theme: 'coral',
    visibility: 'private',
    shareCode: crypto.randomBytes(32).toString('base64url'),
    shareUses: 1,
    sharePermission: 'viewer',
    courses: [],
    groups: [],
    members: [{ userId, role: 'admin' }],
    pendingInvites: [],
    reports: []
  };
  saveOrg(db, org);
  return org;
}

function deleteOrg(db, orgId) {
  return db.prepare('UPDATE orgs SET is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND is_active = 1').run(orgId).changes > 0;
}

function loadOrgByIdOrSlug(db, { id: orgId, slug: orgSlug } = {}) {
  if (!orgId && !orgSlug) return null;
  const row = db.prepare('SELECT * FROM orgs WHERE is_active = 1 AND (id = ? OR slug = ?) LIMIT 1').get(orgId || null, orgSlug || null);
  return row ? parseOrgPayload(row) : null;
}

function loadOrgByShareCode(db, shareCode) {
  if (!shareCode) return null;
  const row = db.prepare(`SELECT * FROM orgs WHERE is_active = 1 AND EXISTS (
    SELECT 1 FROM json_each(orgs.payload, '$.groups') AS groups
    WHERE json_extract(groups.value, '$.shareCode') = ?
  ) LIMIT 1`).get(shareCode);
  return row ? parseOrgPayload(row) : null;
}

function loadOrgByOrgShareCode(db, shareCode) {
  if (!shareCode) return null;
  const row = db.prepare('SELECT * FROM orgs WHERE is_active = 1 AND share_code = ? LIMIT 1').get(shareCode);
  return row ? parseOrgPayload(row) : null;
}

// One definition of "is this user a member", shared by the orgs-for-a-user queries.
const MEMBER_MATCHES_SQL = `EXISTS (
  SELECT 1
  FROM json_each(orgs.payload, '$.members') AS members
  WHERE json_extract(members.value, '$.userId') = ?
)`;

function loadOrgsForUser(db, userId) {
  if (!userId) return [];

  const orgs = db.prepare(`
    SELECT orgs.*
    FROM orgs
    WHERE is_active = 1
      AND (orgs.visibility = 'public' OR ${MEMBER_MATCHES_SQL})
    ORDER BY orgs.updated_at ASC
  `).all(userId);

  return orgs.map(parseOrgPayload);
}

function loadOrgsForUserOrInvite(db, userId) {
  if (!userId) return [];
  return loadOrgsFromDatabase(db).filter((org) =>
    org.visibility === 'public' ||
    org.members.some((member) => member.userId === userId) ||
    org.pendingInvites.some((invite) => invite.userId === userId)
  );
}

// Orgs the user actually belongs to: no public orgs, no pending invitations.
// Filtering in SQL keeps autocomplete from parsing every org on each keystroke.
function loadOrgsForMember(db, userId) {
  if (!userId) return [];

  const rows = db.prepare(`
    SELECT orgs.*
    FROM orgs
    WHERE is_active = 1
      AND ${MEMBER_MATCHES_SQL}
    ORDER BY orgs.updated_at ASC
  `).all(userId);

  return rows.map(parseOrgPayload);
}

module.exports = (db) => ({
  init: () => initialize(db),
  all: () => loadOrgsFromDatabase(db),
  get: (orgId) => loadOrgByIdOrSlug(db, { id: orgId }),
  for: (search = {}) => loadOrgByIdOrSlug(db, search),
  byShareCode: (shareCode) => loadOrgByShareCode(db, shareCode),
  byOrgShareCode: (shareCode) => loadOrgByOrgShareCode(db, shareCode),
  orgsFor: (userId) => loadOrgsForUser(db, userId),
  forUserOrInvite: (userId) => loadOrgsForUserOrInvite(db, userId),
  memberOrgs: (userId) => loadOrgsForMember(db, userId),
  feedFor: (userId) => loadOrgsForUser(db, userId).flatMap((org) => org.courses.flatMap((course) => course.items.map((item) => ({ ...item, org, course })))),
  isValidTimezone,
  isValidAssignmentPastTime,
  isPastAssignment,
  isPastAssignmentForCourseDay,
  create: (data) => createOrg(db, data),
  save: (org) => saveOrg(db, org),
  delete: (orgId) => deleteOrg(db, orgId)
});
