function notificationMarkup(notification) {
  const action = notification.href && notification.actionLabel ? `<a class="lui-link" href="${escapeHtml(notification.href)}">${escapeHtml(notification.actionLabel)}</a>` : '';
  return `<div class="notification-item unread" data-notification-id="${escapeHtml(notification.id)}"><div><strong>${escapeHtml(notification.title)}</strong><p>${escapeHtml(notification.message)}</p>${action}<small>${escapeHtml(new Date(notification.createdAt).toLocaleString())}</small></div><div class="notification-actions"><form data-live-form action="/notifications/${escapeHtml(notification.id)}/read" method="post"><button class="lui-icon-button" type="submit" aria-label="Mark notification read"><i data-lucide="check"></i></button></form><form data-live-form action="/notifications/${escapeHtml(notification.id)}/delete" method="post"><button class="lui-icon-button notification-delete-button" type="submit" aria-label="Delete notification"><i data-lucide="trash-2"></i></button></form></div></div>`;
}
function dashboardMentionAlertMarkup(notification) {
  const actionLabel = notification.actionLabel || 'Open breakout group';
  return `<article class="dashboard-mention-alert" data-dashboard-mention-alert data-notification-id="${escapeHtml(notification.id)}" role="status"><div class="dashboard-mention-alert-copy"><strong>${escapeHtml(notification.title)}</strong><p>${escapeHtml(notification.message)}</p><a class="lui-button lui-button-secondary" href="${escapeHtml(notification.href)}">${escapeHtml(actionLabel)} <i data-lucide="arrow-up-right" aria-hidden="true"></i></a></div><form data-live-form action="/notifications/${escapeHtml(notification.id)}/read" method="post"><button class="lui-icon-button" type="submit" aria-label="Dismiss mention notification"><i data-lucide="x" aria-hidden="true"></i></button></form></article>`;
}
function showDashboardMention(notification) {
  const alerts = document.querySelector('[data-dashboard-mention-alerts]');
  if (!alerts || !notification.id || !notification.href || alerts.querySelector(`[data-notification-id="${CSS.escape(notification.id)}"]`)) return;
  alerts.insertAdjacentHTML('beforeend', dashboardMentionAlertMarkup(notification));
  alerts.hidden = false;
  bindLiveForms(alerts.lastElementChild);
  lucide.createIcons();
}
function pushCategoryEnabled(notification) {
  const settings = document.body?.dataset || {};
  if (settings.pushEnabled !== 'true') return false;
  if (notification.type === 'breakout-comment') return settings.pushBreakoutComments !== 'false';
  if (notification.type === 'breakout-task') return settings.pushBreakoutTasks !== 'false';
  if (notification.type === 'breakout-ping' || notification.type === 'mention') return settings.pushMentions !== 'false';
  if (notification.type === 'announcement') return settings.pushAnnouncements !== 'false';
  return false;
}
function bindSiteAdminUserManagement() {
  const search = document.querySelector('[data-user-management-search]');
  const list = document.querySelector('[data-user-management-list]');
  const count = document.querySelector('[data-user-management-count]');
  const empty = document.querySelector('[data-user-management-empty]');
  const loadMore = document.querySelector('[data-user-management-load-more]');
  if (!search || !list || !count || !empty || !loadMore) return;

  let loaded = list.querySelectorAll('[data-user-management-user]').length;
  let loadedQuery = '';
  let requestId = 0;
  let activeController;
  let searchTimer;

  const loadPage = async (append = false) => {
    const currentRequestId = ++requestId;
    activeController?.abort();
    activeController = new AbortController();
    const controller = activeController;
    const query = search.value.trim();
    const shouldAppend = append && query === loadedQuery;
    const offset = shouldAppend ? loaded : 0;
    const params = new URLSearchParams({ offset: String(offset), q: query });
    list.setAttribute('aria-busy', 'true');
    loadMore.disabled = true;

    try {
      const response = await fetch(`/site-admin/users/page?${params}`, {
        headers: { Accept: 'application/json' },
        signal: controller.signal
      });
      if (!response.ok) throw new Error(`Request failed with status ${response.status}`);
      const result = await response.json();
      if (typeof result.html !== 'string' || !Number.isInteger(result.total) || typeof result.hasMore !== 'boolean') {
        throw new Error('The server returned an invalid user page.');
      }

      const template = document.createElement('template');
      template.innerHTML = result.html;
      const pageUsers = template.content.querySelectorAll('[data-user-management-user]');
      if (pageUsers.length > 50) throw new Error('The server returned more than 50 users.');
      if (shouldAppend) list.append(template.content);
      else list.replaceChildren(template.content);
      loaded = offset + pageUsers.length;
      loadedQuery = query;
      count.textContent = `Showing ${loaded} of ${result.total} users`;
      empty.textContent = query ? 'No users match that search.' : 'No user accounts to manage.';
      empty.hidden = loaded > 0;
      loadMore.hidden = !result.hasMore;
      bindLiveForms(list);
      lucide.createIcons();
    } catch (error) {
      if (error.name === 'AbortError') return;
      console.error('[LockIn] Could not load site admin users.', error);
      showLiveError('Could not load users. Please try again.');
    } finally {
      if (currentRequestId === requestId) {
        list.setAttribute('aria-busy', 'false');
        loadMore.disabled = false;
      }
    }
  };

  search.addEventListener('input', () => {
    window.clearTimeout(searchTimer);
    activeController?.abort();
    searchTimer = window.setTimeout(() => loadPage(), 200);
  });
  loadMore.addEventListener('click', () => {
    window.clearTimeout(searchTimer);
    void loadPage(true);
  });
}
bindSiteAdminUserManagement();
async function showBrowserNotification(notification) {
  if (!pushCategoryEnabled(notification) || !('Notification' in window) || Notification.permission !== 'granted') return;
  const options = { body: notification.message, icon: '/media/logo.png', tag: notification.type };
  if (document.visibilityState === 'visible') new Notification(notification.title, options);
  else {
    const registration = await navigator.serviceWorker?.ready;
    if (registration?.active) registration.active.postMessage({ type: 'show-notification', ...options, title: notification.title, href: notification.href });
  }
}
async function testPushNotifications(button) {
  const status = document.querySelector('[data-push-status]');
  if (!('Notification' in window)) { if (status) status.textContent = 'This browser does not support notifications.'; return; }
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') { if (status) status.textContent = 'Notifications are blocked. Allow them in your browser settings, then try again.'; return; }
    new Notification('LockIn notifications are on', { body: 'This is a test alert. You are ready for breakout updates.', icon: '/media/logo.png', tag: 'lockin-test' });
    button.textContent = 'Test sent'; if (status) status.textContent = 'Test notification sent.';
    window.setTimeout(() => { button.innerHTML = '<i data-lucide="bell-ring"></i> Test'; lucide.createIcons(); }, 2200);
  } catch (error) {
    if (status) status.textContent = `Could not send a notification: ${error.message || 'check browser permissions'}.`;
  }
}
function bindPushNotifications() {
  document.querySelector('[data-push-test]')?.addEventListener('click', (event) => testPushNotifications(event.currentTarget));
  const tip = document.querySelector('[data-push-tip]');
  const course = courseRoot();
  const dismissalKey = `lockin-push-tip-dismissed-${course?.dataset.userId || 'visitor'}`;
  if (tip && localStorage.getItem(dismissalKey) === 'true') tip.remove();
  tip?.querySelector('[data-push-tip-dismiss]')?.addEventListener('click', () => { localStorage.setItem(dismissalKey, 'true'); tip.remove(); });
  if (!document.querySelector('[data-push-tip]')) return;
  if (tip && document.body.dataset.pushEnabled !== 'true' && window.Notification?.permission !== 'granted') {
    const key = `lockin-push-tip-${course?.dataset.courseId || 'course'}`;
    if (!sessionStorage.getItem(key)) { sessionStorage.setItem(key, 'true'); window.setTimeout(() => showLiveSuccess('Tip: Push Notifications can alert you about breakout activity. Choose what you hear in Settings.'), 700); }
  }
}
function bindNotificationGestures(scope = document) {
  scope.querySelectorAll('.notification-item').forEach((item) => {
    if (item.dataset.gestureBound === 'true') return;
    item.dataset.gestureBound = 'true'; let startX = 0; let startY = 0; let tracking = false;
    item.addEventListener('pointerdown', (event) => { if (event.pointerType === 'mouse' || event.target.closest('button, form, a')) return; startX = event.clientX; startY = event.clientY; tracking = true; item.setPointerCapture?.(event.pointerId); });
    item.addEventListener('pointermove', (event) => { if (!tracking) return; const dx = event.clientX - startX; const dy = event.clientY - startY; if (Math.abs(dy) > Math.abs(dx)) { tracking = false; return; } if (dx < 0) item.style.transform = `translateX(${Math.max(dx, -120)}px)`; });
    item.addEventListener('pointerup', (event) => { if (!tracking) return; tracking = false; const dx = event.clientX - startX; item.style.transform = ''; if (dx < -72) { const form = item.querySelector('form[action$="/delete"]'); if (form) { item.classList.add('notification-waterfall-out'); submitLiveForm(form, item); } } });
    item.addEventListener('pointercancel', () => { tracking = false; item.style.transform = ''; });
  });
}

function bindLiveForms(scope = document) {
  scope.querySelectorAll(popupMenuSelector).forEach(decoratePopupMenu);
  scope.querySelectorAll('[data-live-form]').forEach((form) => { if (form.dataset.liveBound === 'true') return; form.dataset.liveBound = 'true'; form.addEventListener('submit', (event) => { event.preventDefault(); const message = form.dataset.confirmMessage; if (message && !window.confirm(message)) return; submitLiveForm(form); }); }); bindLeaveGroupActions(scope);
  scope.querySelectorAll('[data-comment-edit-open]').forEach((button) => { if (button.dataset.editBound === 'true') return; button.dataset.editBound = 'true'; button.addEventListener('click', () => { const entry = button.closest('[data-comment-id]'); const menu = button.closest('.comment-menu'); const editor = entry?.querySelector('.comment-edit-form'); if (menu) closePopupMenu(menu); if (editor && entry?.querySelector('.comment-text')) { entry.querySelector('.comment-text').hidden = true; editor.hidden = false; editor.querySelector('input')?.focus(); } }); });
  scope.querySelectorAll('[data-comment-edit-cancel]').forEach((button) => { if (button.dataset.editBound === 'true') return; button.dataset.editBound = 'true'; button.addEventListener('click', () => { const entry = button.closest('[data-comment-id]'); const editor = button.closest('.comment-edit-form'); if (entry && editor) { editor.hidden = true; entry.querySelector('.comment-text').hidden = false; } }); });
  scope.querySelectorAll('[data-appeal-word]').forEach((button) => { if (button.dataset.appealBound === 'true') return; button.dataset.appealBound = 'true'; button.addEventListener('click', async () => { button.disabled = true; const response = await fetch('/appeals', { method: 'POST', body: new URLSearchParams({ phrase: button.dataset.phrase || '' }), headers: { Accept: 'application/json', 'X-Live-Request': 'true' } }); const payload = await response.json(); if (response.ok && !payload.error) { button.closest('[data-form-error]').textContent = payload.successMessage || 'Thanks. We will review that phrase.'; } else { button.disabled = false; } }); });
}

function showLeaveGroupModal(form) {
  document.querySelector('[data-leave-group-modal]')?.remove();
  const modal = document.createElement('div');
  modal.className = 'warning-modal-backdrop open';
  modal.dataset.leaveGroupModal = 'true';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'leave-group-modal-title');
  modal.innerHTML = `<article class="warning-modal"><i data-lucide="log-out"></i><p class="kicker">LEAVE GROUP</p><h2 id="leave-group-modal-title">Leave this group?</h2><p>You will lose access to this group and its courses. You can only return if someone invites you or you join again.</p><div class="form-actions"><button class="lui-button lui-button-secondary" type="button" data-leave-group-cancel>Cancel</button><button class="lui-button lui-button-danger" type="button" data-leave-group-confirm>Leave Group</button></div></article>`;
  const close = () => modal.remove();
  modal.querySelector('[data-leave-group-cancel]').addEventListener('click', close);
  modal.addEventListener('click', (event) => { if (event.target === modal) close(); });
  modal.querySelector('[data-leave-group-confirm]').addEventListener('click', () => { close(); submitLiveForm(form); });
  document.body.appendChild(modal);
  lucide.createIcons();
  modal.querySelector('[data-leave-group-cancel]').focus();
}

function bindLeaveGroupActions(scope = document) {
  scope.querySelectorAll('[data-leave-group-trigger]').forEach((button) => {
    if (button.dataset.leaveBound === 'true') return;
    button.dataset.leaveBound = 'true';
    button.addEventListener('click', () => { const details = button.closest('details'); if (details?.matches(popupDetailsSelector)) closePopupMenu(details); else details?.removeAttribute('open'); showLeaveGroupModal(button.closest('[data-leave-group-form]')); });
  });
}

function showLiveError(message) {
  document.querySelector('[data-live-error]')?.remove();
  const alert = document.createElement('div');
  alert.className = 'live-error';
  alert.dataset.liveError = 'true';
  alert.setAttribute('role', 'alert');
  alert.innerHTML = `<i data-lucide="triangle-alert"></i><span>${escapeHtml(message)}</span><button class="lui-icon-button" type="button" aria-label="Dismiss message"><i data-lucide="x"></i></button>`;
  alert.querySelector('button').addEventListener('click', () => alert.remove());
  document.body.appendChild(alert);
  lucide.createIcons();
  window.setTimeout(() => alert.remove(), 7000);
}
function showLiveSuccess(message) {
  document.querySelector('[data-live-success]')?.remove();
  const alert = document.createElement('div'); alert.className = 'live-success'; alert.dataset.liveSuccess = 'true'; alert.setAttribute('role', 'status');
  alert.innerHTML = `<i data-lucide="circle-check"></i><span>${escapeHtml(message)}</span><button class="lui-icon-button" type="button" aria-label="Dismiss message"><i data-lucide="x"></i></button>`;
  alert.querySelector('button').addEventListener('click', () => alert.remove()); document.body.appendChild(alert); lucide.createIcons(); window.setTimeout(() => alert.remove(), 7000);
}
async function purgeClientCache() {
  const registrations = await navigator.serviceWorker?.getRegistrations?.() || [];
  await Promise.all(registrations.map((registration) => registration.unregister()));
  if (window.caches) await Promise.all((await caches.keys()).map((cacheName) => caches.delete(cacheName)));
}
function showDebugModal(remote = false) {
  document.querySelector('[data-debug-modal]')?.remove();
  const modal = document.createElement('div');
  modal.className = 'debug-modal-backdrop open';
  modal.dataset.debugModal = 'true';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.innerHTML = `<article class="debug-modal"><button class="lui-icon-button modal-close" type="button" data-debug-close aria-label="Close debug menu"><i data-lucide="x"></i></button><p class="kicker">${remote ? 'REMOTE CACHE COMMAND' : 'DEBUG TOOLS'}</p><h2>${remote ? 'Cache purge requested' : 'Browser cache'}</h2>${remote ? '<p>A site admin requested a full cache purge for this browser. The page will unregister its service workers, delete every site cache, and reload.</p><button class="lui-button lui-button-danger" type="button" data-debug-nuke><i data-lucide="bomb"></i> Start purge</button>' : '<p>Use this when updated service workers or media files are not appearing. Nuking cache removes this site\'s service workers and every Cache Storage entry, then reloads the page.</p><p class="debug-warning"><i data-lucide="triangle-alert"></i> Offline media will be removed. The next load downloads fresh files and may be slower. This does not delete your account, tasks, groups, or server data.</p><button class="lui-button lui-button-danger" type="button" data-debug-nuke><i data-lucide="bomb"></i> NUKE CACHE</button>'}</article>`;
  modal.querySelector('[data-debug-close]').addEventListener('click', () => modal.remove());
  modal.addEventListener('click', (event) => { if (event.target === modal) modal.remove(); });
  modal.querySelector('[data-debug-nuke]').addEventListener('click', async (event) => {
    event.currentTarget.disabled = true;
    modal.classList.add('debug-launching');
    modal.querySelector('.debug-modal').insertAdjacentHTML('beforeend', '<div class="nuclear-animation" aria-label="Nuclear cache purge in progress" role="status"><span class="nuclear-cloud"></span><span class="nuclear-stem"></span></div><p class="debug-status">Deleting service workers and site caches...</p>');
    await new Promise((resolve) => window.setTimeout(resolve, 1900));
    try { await purgeClientCache(); } finally { window.location.reload(); }
  });
  document.body.appendChild(modal);
  lucide.createIcons();
}
function bindDebugTools() {
  document.querySelectorAll('[data-debug-open]').forEach((button) => button.addEventListener('click', () => { const details = button.closest('details'); if (details?.matches(popupDetailsSelector)) closePopupMenu(details); else details?.removeAttribute('open'); showDebugModal(); }));
}
function showWarningModal(notification) {
  document.querySelector('[data-warning-modal]')?.remove();
  const modal = document.createElement('div'); modal.className = 'warning-modal-backdrop open'; modal.dataset.warningModal = 'true'; modal.dataset.warningId = notification.id; modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true'); modal.innerHTML = `<div class="warning-modal"><i data-lucide="shield-alert"></i><p class="kicker">MODERATION NOTICE</p><h2>${escapeHtml(notification.title)}</h2><p>${escapeHtml(notification.message)}</p><button class="lui-button lui-button-primary" type="button" data-warning-close>I understand</button></div>`;
  modal.querySelector('[data-warning-close]').addEventListener('click', () => { modal.remove(); fetch(`/notifications/${encodeURIComponent(notification.id)}/read`, { method: 'POST', headers: { Accept: 'application/json', 'X-Live-Request': 'true' } }); });
  document.body.appendChild(modal); lucide.createIcons();
}
function showAnnouncementModal(notification) {
  document.querySelector('[data-announcement-modal]')?.remove();
  const size = ['small', 'normal', 'large'].includes(notification.fontSize) ? notification.fontSize : 'normal';
  const media = notification.mediaUrl && notification.mediaType === 'image' ? `<img class="announcement-media" src="${escapeHtml(notification.mediaUrl)}" alt="Announcement media">` : notification.mediaUrl && notification.mediaType === 'video' ? `<video class="announcement-media" controls preload="metadata" src="${escapeHtml(notification.mediaUrl)}"></video>` : '';
  const modal = document.createElement('div');
  modal.className = 'announcement-modal-backdrop open';
  modal.dataset.announcementModal = 'true';
  modal.dataset.announcementId = notification.id;
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.innerHTML = `<article class="announcement-modal announcement-size-${size}"><button class="lui-icon-button modal-close" type="button" data-announcement-close aria-label="Close announcement"><i data-lucide="x"></i></button><p class="kicker">SITE ANNOUNCEMENT</p><h2>${escapeHtml(notification.title)}</h2><div class="announcement-content">${notification.html || `<p>${escapeHtml(notification.message || '')}</p>`}</div>${media}<button class="lui-button lui-button-primary" type="button" data-announcement-close>I Gotchu</button></article>`;
  modal.querySelectorAll('[data-announcement-close]').forEach((button) => button.addEventListener('click', () => { const id = modal.dataset.announcementId; modal.remove(); if (id) fetch(`/notifications/${encodeURIComponent(id)}/read`, { method: 'POST', headers: { Accept: 'application/json', 'X-Live-Request': 'true' } }); }));
  document.body.appendChild(modal);
  lucide.createIcons();
}
function connectLiveNotifications() {
  if (typeof io !== 'function') return;
  liveState.notificationSocket?.disconnect(); liveState.notificationSocket = io();
  liveState.notificationSocket.on('connect', () => liveState.notificationSocket.emit('notifications:join'));
  liveState.notificationSocket.on('cache:nuke', () => showDebugModal(true));
  liveState.notificationSocket.on('notification:added', (notification) => {
    if (notification.type === 'warning') showWarningModal(notification);
    if (notification.type === 'announcement') showAnnouncementModal(notification);
    if (notification.type === 'mention') showDashboardMention(notification);
    const popover = document.querySelector('.notification-popover');
    if (popover && notification.id && !popover.querySelector(`[data-notification-id="${CSS.escape(notification.id)}"]`)) { popover.querySelector('.notification-empty')?.remove(); popover.insertAdjacentHTML('beforeend', notificationMarkup(notification)); bindLiveForms(popover.lastElementChild); bindNotificationGestures(popover.lastElementChild); lucide.createIcons(); }
    showLiveSuccess(notification.actionLabel ? `${notification.title} · ${notification.actionLabel}` : notification.title);
    showBrowserNotification(notification).catch(() => {});
    const summary = document.querySelector('.notification-menu>summary');
    if (summary) {
      const count = summary.querySelector('.notification-count');
      if (count) count.textContent = String(Number(count.textContent || 0) + 1);
      else summary.insertAdjacentHTML('beforeend', '<span class="notification-count">1</span>');
    }
  });
}

function dashboardFeedPostMarkup(item, course) {
  const orgId = escapeHtml(course.dataset.orgId);
  const courseId = escapeHtml(course.dataset.courseId);
  const itemId = escapeHtml(item.id);
  const type = item.type || 'Homework';
  const due = item.due || '';
  const isProject = type === 'Project';
  const isEvent = type === 'Event';
  const taskSlug = `${String(item.title || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || itemId}-${itemId.slice(-8)}`;
  const comments = (item.comments || []).filter((comment) => !comment.reported);
  const userId = document.querySelector('[data-dashboard-live]')?.dataset.userId;
  const confirmed = (item.verifiedBy || []).includes(userId);
  return `<article class="lui-card dashboard-feed-post" data-item-id="${itemId}" data-org-id="${orgId}" data-course-id="${courseId}" data-type="${escapeHtml(type)}" data-due="${escapeHtml(due)}" data-priority="${escapeHtml(item.priority || '')}">
    <header class="dashboard-post-header"><div class="dashboard-post-source"><strong>${escapeHtml(course.dataset.courseName)}</strong><span>${escapeHtml(course.dataset.orgName)} · ${escapeHtml(type)}</span></div><span class="dashboard-post-date"><i data-lucide="calendar-days" aria-hidden="true"></i>${escapeHtml(due || 'No date')}</span></header>
    <div class="dashboard-post-copy"><h3>${linkedTaskTextMarkup(item.title || 'Untitled class update', item.links)}</h3>${item.details ? `<p>${linkedTaskTextMarkup(item.details, item.links)}</p>` : ''}</div>
    <div class="dashboard-post-actions"><form data-live-form action="/org/${orgId}/items/${itemId}/verify" method="post"><button class="lui-button lui-button-quiet dashboard-confirm-action ${confirmed ? 'is-confirmed' : ''}" type="submit" aria-pressed="${confirmed}"><i data-lucide="badge-check"></i><span>${confirmed ? 'Confirmed' : 'Confirm'}</span><strong data-verify-count>${(item.verifiedBy || []).length}</strong></button></form>
    ${isEvent ? '' : `<form data-live-form action="/org/${orgId}/items/${itemId}/todo" method="post"><button class="lui-button lui-button-quiet" type="submit"><i data-lucide="list-plus"></i> Add to Todo</button></form>`}
    ${isProject ? `<a class="lui-button lui-button-quiet" href="/org/${orgId}/course/${courseId}/task/${escapeHtml(taskSlug)}/breakout-groups"><i data-lucide="users-round"></i> Breakout groups</a>` : ''}
    <a class="lui-button lui-button-quiet dashboard-open-course" href="/org/${orgId}/course/${courseId}#feed"><i data-lucide="arrow-up-right"></i> Class thread</a></div>
    <details class="dashboard-post-comments"><summary><i data-lucide="message-circle"></i> <span data-comment-count>${comments.length}</span> comments <i data-lucide="chevron-down"></i></summary><div class="dashboard-comment-list" data-comment-list>${comments.map(dashboardCommentMarkup).join('')}</div><form class="dashboard-comment-form" data-live-form action="/org/${orgId}/items/${itemId}/comments" method="post"><label class="sr-only" for="comment-${itemId}">Add a comment</label><input id="comment-${itemId}" name="comment" placeholder="Add to the class conversation..." required><button class="lui-icon-button" type="submit" aria-label="Post comment"><i data-lucide="send"></i></button></form></details>
  </article>`;
}

function dashboardCommentMarkup(comment) {
  return `<article class="dashboard-comment" data-comment-id="${escapeHtml(comment.id)}"><strong>${escapeHtml(comment.author || 'Classmate')}</strong><p>${escapeHtml(comment.text || '')}</p></article>`;
}

function updateDashboardConfirmation(card, verifiedBy, userId) {
  if (!Array.isArray(verifiedBy)) return;
  const count = card?.querySelector('[data-verify-count]');
  const button = card?.querySelector('.dashboard-confirm-action');
  if (count) count.textContent = String(verifiedBy.length);
  if (!button) return;
  const confirmed = verifiedBy.some((id) => String(id) === String(userId));
  button.classList.toggle('is-confirmed', confirmed);
  button.setAttribute('aria-pressed', String(confirmed));
  const label = button.querySelector('span');
  if (label) label.textContent = confirmed ? 'Confirmed' : 'Confirm';
  if (button.dataset.original !== undefined) button.dataset.original = button.innerHTML;
}

function sortDashboardFeed(root) {
  const list = root.querySelector('[data-dashboard-feed-list]');
  const today = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  const distance = (card) => {
    const due = card.dataset.due;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(due || '')) return Infinity;
    const timestamp = Date.parse(`${due}T00:00:00Z`);
    return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === due
      ? Math.abs(timestamp - today)
      : Infinity;
  };
  const priority = { urgent: 0, high: 1, medium: 2, normal: 3, low: 4 };
  const type = { 'upcoming test': 0, test: 0, project: 1, homework: 2, event: 3 };
  const rank = (map, value) => Object.hasOwn(map, value) ? map[value] : 99;
  [...list.querySelectorAll('.dashboard-feed-post')].sort((a, b) =>
    distance(a) - distance(b)
    || rank(priority, a.dataset.priority.toLowerCase()) - rank(priority, b.dataset.priority.toLowerCase())
    || rank(type, a.dataset.type.toLowerCase()) - rank(type, b.dataset.type.toLowerCase())
    || Number(b.querySelector('[data-verify-count]')?.textContent || 0) - Number(a.querySelector('[data-verify-count]')?.textContent || 0)
    || Number(b.querySelector('[data-comment-count]')?.textContent || 0) - Number(a.querySelector('[data-comment-count]')?.textContent || 0)
    || a.dataset.itemId.localeCompare(b.dataset.itemId)
  ).forEach((card) => list.append(card));
}

function bindDashboardFeedPagination(root) {
  const pagination = root.querySelector('[data-dashboard-feed-pagination]');
  const button = pagination?.querySelector('[data-dashboard-feed-more]');
  const list = root.querySelector('[data-dashboard-feed-list]');
  if (!pagination || !button || !list) return;

  let loading = false;
  const loadMore = async () => {
    if (loading || pagination.dataset.hasMore !== 'true') return;
    loading = true;
    button.disabled = true;
    try {
      const offset = Number(pagination.dataset.offset) || 0;
      const pageSize = Number(pagination.dataset.pageSize) || 10;
      const response = await fetch(`/dashboard/feed?offset=${offset}`, { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error(`Request failed with status ${response.status}`);
      const page = await response.json();
      if (!Array.isArray(page.items) || page.items.length > pageSize || !Number.isInteger(page.total) || typeof page.hasMore !== 'boolean') {
        throw new Error('The server returned an invalid feed page.');
      }
      page.items.forEach((item) => {
        const key = `[data-item-id="${CSS.escape(String(item.id))}"]`;
        if (list.querySelector(key)) return;
        const course = root.querySelector(`[data-dashboard-course][data-org-id="${CSS.escape(String(item.org.id))}"][data-course-id="${CSS.escape(String(item.course.id))}"]`);
        if (course) list.insertAdjacentHTML('beforeend', dashboardFeedPostMarkup(item, course));
      });
      pagination.dataset.offset = String(offset + page.items.length);
      pagination.dataset.hasMore = String(page.hasMore);
      root.querySelector('[data-dashboard-feed-count]').textContent = String(page.total);
      root.querySelector('[data-dashboard-feed-page-status]').textContent = `Loaded ${Math.min(Number(pagination.dataset.offset), page.total)} of ${page.total} class updates.`;
      sortDashboardFeed(root);
      lucide.createIcons();
      bindLiveForms(list);
    } catch (error) {
      console.error('[LockIn] Could not load more class feed posts.', error);
      showLiveError('Could not load more class posts. Please try again.');
    } finally {
      loading = false;
      button.disabled = false;
      button.hidden = pagination.dataset.hasMore !== 'true';
    }
  };

  button.addEventListener('click', loadMore);
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) loadMore(); }, { rootMargin: '0px 0px 120px' });
    observer.observe(button);
  }
}

function connectLiveDashboard() {
  const root = document.querySelector('[data-dashboard-live]');
  if (!root || typeof io !== 'function') return;
  bindDashboardFeedPagination(root);
  liveState.socket?.disconnect();
  liveState.socket = io();
  liveState.socket.on('connect', () => {
    if (root.querySelector('[data-live-todo-list]')) liveState.socket.emit('todo:join');
    root.querySelectorAll('[data-dashboard-course]').forEach((course) => {
      liveState.socket.emit('course:join', { orgId: course.dataset.orgId, courseId: course.dataset.courseId });
    });
    root.querySelectorAll('[data-dashboard-comment]').forEach((item) => {
      if (item.dataset.orgId) liveState.socket.emit('org:join', { orgId: item.dataset.orgId });
    });
  });
  liveState.socket.on('course:item-created', ({ item, orgId, courseId }) => {
    if (!item) return;
    const course = root.querySelector(`[data-dashboard-course][data-org-id="${CSS.escape(String(orgId || ''))}"][data-course-id="${CSS.escape(String(courseId || ''))}"]`);
    if (!course) return;
    const list = root.querySelector('[data-dashboard-feed-list]');
    if (!list || list.querySelector(`[data-item-id="${CSS.escape(String(item.id))}"]`)) return;
    list.querySelector('.dashboard-feed-empty')?.remove();
    list.insertAdjacentHTML('beforeend', dashboardFeedPostMarkup(item, course));
    bindLiveForms(list.lastElementChild);
    const count = root.querySelector('[data-dashboard-feed-count]');
    if (count) count.textContent = String(Number(count.textContent || 0) + 1);
    root.querySelector('[data-dashboard-feed-pagination]').dataset.hasMore = 'true';
    root.querySelector('[data-dashboard-feed-more]').hidden = false;
    sortDashboardFeed(root);
    const pagination = root.querySelector('[data-dashboard-feed-pagination]');
    const loadedCount = Number(pagination.dataset.offset) || 0;
    const cards = root.querySelectorAll('.dashboard-feed-post');
    if (cards.length > loadedCount) cards[cards.length - 1].remove();
    const status = root.querySelector('[data-dashboard-feed-status]');
    if (status) status.textContent = `New post in ${course.dataset.courseName}.`;
    lucide.createIcons();
  });
  liveState.socket.on('item:verification-changed', ({ itemId, verifiedBy }) => {
    const card = root.querySelector(`[data-item-id="${CSS.escape(String(itemId || ''))}"]`);
    if (!card || !Array.isArray(verifiedBy)) return;
    updateDashboardConfirmation(card, verifiedBy, root.dataset.userId);
    sortDashboardFeed(root);
  });
  liveState.socket.on('item:comment-added', ({ itemId, comment }) => appendUniqueComment(itemId, comment));
  liveState.socket.on('item:comment-updated', ({ itemId, comment }) => {
    const card = root.querySelector(`[data-item-id="${CSS.escape(String(itemId || ''))}"]`);
    const entry = card?.querySelector(`[data-comment-id="${CSS.escape(String(comment?.id || ''))}"]`);
    if (entry && comment) entry.outerHTML = dashboardCommentMarkup(comment);
  });
  liveState.socket.on('item:comment-deleted', ({ itemId, commentId }) => {
    const card = root.querySelector(`[data-item-id="${CSS.escape(String(itemId || ''))}"]`);
    const entry = card?.querySelector(`[data-comment-id="${CSS.escape(String(commentId || ''))}"]`);
    if (!entry) return;
    entry.remove();
    const count = card.querySelector('[data-comment-count]');
    if (count) count.textContent = String(card.querySelectorAll('[data-comment-id]').length);
  });
  liveState.socket.on('item:updated', ({ item }) => {
    if (!item) return;
    const card = root.querySelector(`[data-item-id="${CSS.escape(String(item.id || ''))}"]`);
    const course = card && root.querySelector(`[data-dashboard-course][data-org-id="${CSS.escape(card.dataset.orgId)}"][data-course-id="${CSS.escape(card.dataset.courseId)}"]`);
    if (!card || !course) return;
    const wasOpen = card.querySelector('.dashboard-post-comments')?.open;
    card.outerHTML = dashboardFeedPostMarkup(item, course);
    const updatedCard = root.querySelector(`[data-item-id="${CSS.escape(String(item.id))}"]`);
    if (wasOpen) updatedCard.querySelector('.dashboard-post-comments').open = true;
    bindLiveForms(updatedCard);
    sortDashboardFeed(root);
    lucide.createIcons();
  });
  liveState.socket.on('item:deleted', ({ itemId }) => {
    const card = root.querySelector(`[data-item-id="${CSS.escape(String(itemId || ''))}"]`);
    card?.remove();
    const count = root.querySelector('[data-dashboard-feed-count]');
    if (count) count.textContent = String(Math.max(0, Number(count.textContent || 0) - 1));
    const pagination = root.querySelector('[data-dashboard-feed-pagination]');
    if (card) pagination.dataset.offset = String(Math.max(0, Number(pagination.dataset.offset || 0) - 1));
    pagination.dataset.hasMore = String(Number(pagination.dataset.offset || 0) < Number(count?.textContent || 0));
    root.querySelector('[data-dashboard-feed-more]').hidden = pagination.dataset.hasMore !== 'true';
  });
  liveState.socket.on('todo:task-added', (payload) => updateDashboardTodo(payload?.task, payload));
  liveState.socket.on('todo:task-updated', (payload) => updateDashboardTodo(payload?.task, payload));
  liveState.socket.on('todo:task-deleted', (payload) => removeDashboardTodo(payload?.taskId, payload));
  liveState.socket.on('todo:reordered', ({ tasks }) => {
    const list = root.querySelector('[data-dashboard-todo-list]');
    if (!list || !Array.isArray(tasks)) return;
    const positions = new Map(tasks.map((task) => [String(task.id), Number(task.position) || 0]));
    [...list.querySelectorAll('.dashboard-todo-item')].sort((left, right) => (positions.get(left.dataset.taskId) ?? Number.MAX_SAFE_INTEGER) - (positions.get(right.dataset.taskId) ?? Number.MAX_SAFE_INTEGER)).forEach((item) => list.append(item));
  });
  liveState.socket.on('org:moderation-updated', ({ commentId, action }) => {
    if (!commentId || !['comment-removed', 'comment-reviewed'].includes(action)) return;
    const item = root.querySelector(`[data-dashboard-comment-id="${CSS.escape(commentId)}"]`);
    if (!item) return;
    item.remove();
    const list = root.querySelector('.dashboard-moderation-list');
    if (list && !list.querySelector('.dashboard-moderation-item')) {
      list.innerHTML = '<div class="empty-panel"><i data-lucide="badge-check"></i><h3>No moderation queue</h3><p>All visible comments are already reviewed.</p></div>';
      lucide.createIcons();
    }
  });
}

function createDashboardHeadlineCopy(message, className = '') {
  const copy = document.createElement('span');
  copy.className = `dashboard-headline-copy ${className}`.trim();
  copy.setAttribute('aria-hidden', 'true');

  let letterIndex = 0;
  const words = message.split(' ');
  words.forEach((word, wordIndex) => {
    const wordCopy = document.createElement('span');
    wordCopy.className = 'dashboard-headline-word';
    Array.from(word).forEach((character) => {
      const letter = document.createElement('span');
      letter.className = 'dashboard-headline-letter';
      letter.style.setProperty('--letter-delay', `${letterIndex * 18}ms`);
      letter.textContent = character;
      wordCopy.append(letter);
      letterIndex += 1;
    });
    copy.append(wordCopy);
    if (wordIndex < words.length - 1) copy.append(document.createTextNode(' '));
  });

  return copy;
}

function bindDashboardHeadline(dashboard) {
  const heading = dashboard.querySelector('[data-dashboard-headline]');
  if (!heading) return;

  const messages = JSON.parse(dashboard.dataset.dashboardHeadlines);
  let currentIndex = Number(dashboard.dataset.dashboardHeadlineIndex);
  heading.setAttribute('aria-label', messages[currentIndex]);
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  let currentCopy = createDashboardHeadlineCopy(messages[currentIndex]);
  heading.replaceChildren(currentCopy);

  liveState.dashboardHeroTimer = window.setInterval(() => {
    const nextIndex = (currentIndex + 1 + Math.floor(Math.random() * (messages.length - 1))) % messages.length;
    const nextMessage = messages[nextIndex];
    const nextCopy = createDashboardHeadlineCopy(nextMessage, 'is-entering');
    currentCopy.classList.add('is-leaving');
    heading.append(nextCopy);
    heading.setAttribute('aria-label', nextMessage);

    liveState.dashboardHeroFadeTimer = window.setTimeout(() => {
      currentCopy.remove();
      currentCopy = nextCopy;
      currentCopy.classList.remove('is-entering');
    }, 2400);
    currentIndex = nextIndex;
  }, 10_000);
}

function bindDashboardInteractions() {
  window.clearInterval(liveState.dashboardHeroTimer);
  window.clearTimeout(liveState.dashboardHeroFadeTimer);
  const dashboard = document.querySelector('[data-dashboard-live]');
  if (!dashboard) return;

  const timeElement = dashboard.querySelector('.page-heading .time');
  if (timeElement) timeElement.textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).toUpperCase();
  bindDashboardHeadline(dashboard);

  const groupSearch = dashboard.querySelector('[data-dashboard-group-search]');
  groupSearch?.addEventListener('input', () => {
    const query = groupSearch.value.trim().toLowerCase();
    dashboard.querySelectorAll('.dashboard-group-item').forEach((item) => {
      const text = item.querySelector('strong')?.textContent?.toLowerCase() || '';
      item.classList.toggle('hidden', Boolean(query) && !text.includes(query));
    });
  });
}
