// Shared shape helpers for personal tasks and course items.
// They used to be copy-pasted in app.js and users/model.js, which let the
// load path and the render path drift apart.

function startOfToday() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return today;
}

function dueImportance(due, today = startOfToday()) {
  if (!due || due === 'No date') return 'Unscheduled';
  const dueDate = new Date(`${due}T00:00:00`);
  const days = Math.round((dueDate - today) / 86400000);
  if (days < 0) return 'Overdue';
  if (days === 0) return 'Today';
  if (days <= 3) return 'Soon';
  return 'Later';
}

function normalizeLink(link) {
  const url = String(typeof link === 'string' ? link : link?.url || '');
  let domain = url;
  try { domain = new URL(url).hostname; } catch (error) {}
  const fallbackImage = domain && domain !== url ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128` : '';
  return typeof link === 'string'
    ? { url, title: domain, description: '', image: fallbackImage, domain }
    : { url, title: link.title || domain, description: link.description || '', image: link.image || fallbackImage, domain: link.domain || domain };
}

function normalizeLinks(links) {
  return (Array.isArray(links) ? links : []).filter((link) => link?.url).map(normalizeLink);
}

function normalizeTask(task, index = 0) {
  return {
    ...task,
    details: task.details || '',
    links: normalizeLinks(task.links),
    position: Number.isFinite(Number(task.position)) ? Number(task.position) : index,
    linked: task.sourceId ? task.linked !== false : false,
    importance: dueImportance(task.due)
  };
}

// Refreshes only the fields that change with the clock or with a link change.
// Rebuilding every task on every page render used to allocate a new object and
// re-normalize links for each task, which the load and write paths already did.
function refreshTaskState(tasks) {
  if (!Array.isArray(tasks) || !tasks.length) return;
  const today = startOfToday();
  for (const task of tasks) {
    if (task.details == null) task.details = '';
    task.linked = task.sourceId ? task.linked !== false : false;
    task.importance = dueImportance(task.due, today);
  }
}

module.exports = { dueImportance, normalizeLink, normalizeTask, refreshTaskState };
