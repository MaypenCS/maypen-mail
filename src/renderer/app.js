'use strict';
/* Maypen Mail — renderer */
const api = window.maypen;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const frag = html => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const EMAIL_RE = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/;
const MARK = '../../assets/mark.svg';

const S = {
  settings: {},
  accounts: [],
  folders: {},          // acctId -> folders[]
  collapsed: JSON.parse(localStorage.getItem('collapsed') || '{}'),
  view: { acct: 'unified', folder: 'INBOX' },
  list: [],
  page: 0,
  hasMore: false,
  loading: false,
  token: 0,
  filter: 'all',
  query: '',
  serverSearch: false,
  selected: null,
  checked: new Set(),
  lastClicked: null,
  message: null,
  verdicts: {},
  shieldOpen: false,
  compose: null,
  online: {},
};

/* ---------------- utilities ---------------- */
async function call(ch, ...args) {
  try { return await api.invoke(ch, ...args); }
  catch (e) { toast(cleanErr(e.message), 'err'); throw e; }
}
async function quiet(ch, ...args) { try { return await api.invoke(ch, ...args); } catch { return null; } }
function cleanErr(m) { return String(m || 'Error').replace(/^Error invoking remote method '[^']+': /, '').replace(/^Error: /, ''); }

const PALETTE = ['#B6FF3B', '#5ee4ff', '#b49cff', '#ffbe55', '#ff8fb1', '#4fe0b6', '#7aa8ff', '#f4f78a', '#ff9d6c'];
function colorFor(s) { let h = 0; for (const c of String(s || '').toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; }
function initials(name, addr) {
  const n = (name || addr || '?').replace(/["']/g, '').trim();
  const parts = n.split(/[\s._@-]+/).filter(Boolean);
  return ((parts[0] || '?')[0] + (parts[1] ? parts[1][0] : '')).toUpperCase();
}
function avatar(p, cls = '') { return `<div class="avatar ${cls}" style="background:${colorFor(p.address || p.name)}">${esc(initials(p.name, p.address))}</div>`; }
function fmtDate(ts) {
  const d = new Date(ts), now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const diff = (now - d) / 864e5;
  if (diff < 6) return d.toLocaleDateString([], { weekday: 'short' });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return d.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
}
function fmtFull(ts) { return new Date(ts).toLocaleString([], { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }
function groupOf(ts) {
  const d = new Date(ts), now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ts >= start) return 'Today';
  if (ts >= start - 864e5) return 'Yesterday';
  if (ts >= start - 6 * 864e5) return 'This week';
  if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()) return 'Earlier this month';
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString([], { month: 'long' });
  return String(d.getFullYear());
}
function fmtSize(n) { if (!n) return ''; if (n < 1024) return n + ' B'; if (n < 1048576) return (n / 1024).toFixed(0) + ' KB'; return (n / 1048576).toFixed(1) + ' MB'; }
function person(p) { return p ? (p.name || p.address || '') : ''; }
function addrStr(p) { return p.name ? `${p.name} <${p.address}>` : p.address; }
function domainOf(a) { a = String(a || ''); return a.slice(a.lastIndexOf('@') + 1).toLowerCase(); }
function ownEmails() { return S.accounts.map(a => a.email.toLowerCase()); }
function ownDomains() { return [...new Set(S.accounts.map(a => domainOf(a.email)))]; }
function acctById(id) { return S.accounts.find(a => a.id === id); }
function folderMeta(acctId, path) { return (S.folders[acctId] || []).find(f => f.path === path); }

function toast(text, kind = 'ok', opts = {}) {
  const t = frag(`<div class="toast ${kind}">${icon(kind === 'err' ? 'warn' : kind === 'info' ? 'info' : 'check')}<div class="t">${esc(text)}</div></div>`);
  if (opts.action) {
    const b = frag(`<button>${esc(opts.action)}</button>`);
    b.onclick = () => { opts.onAction && opts.onAction(); t.remove(); };
    t.appendChild(b);
  }
  $('#toasts').appendChild(t);
  const ms = opts.ms || (kind === 'err' ? 7000 : 3500);
  const timer = setTimeout(() => t.remove(), ms);
  t.dismiss = () => { clearTimeout(timer); t.remove(); };
  return t;
}

/* ---------------- menus & modals ---------------- */
function openMenu(x, y, items) {
  const m = $('#menu');
  m.innerHTML = '';
  for (const it of items) {
    if (it === '-') { m.appendChild(document.createElement('hr')); continue; }
    if (!it) continue;
    const b = frag(`<button class="${it.danger ? 'danger' : ''}">${it.icon ? icon(it.icon) : ''}<span>${esc(it.label)}</span></button>`);
    b.onclick = () => { closeMenu(); it.run(); };
    m.appendChild(b);
  }
  m.classList.remove('hidden');
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  m.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
}
function closeMenu() { $('#menu').classList.add('hidden'); }
document.addEventListener('mousedown', e => { if (!e.target.closest('#menu')) closeMenu(); });
function menuAt(el, items) { const r = el.getBoundingClientRect(); openMenu(r.left, r.bottom + 4, items); }

function modal({ title, body, foot, wide, onClose }) {
  const bd = frag(`<div class="backdrop"><div class="modal ${wide ? 'wide' : ''}"><div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn" data-close>${icon('close')}</button></div><div class="modal-body"></div>${foot !== false ? '<div class="modal-foot"></div>' : ''}</div></div>`);
  const mb = $('.modal-body', bd);
  if (typeof body === 'string') mb.innerHTML = body; else if (body) mb.appendChild(body);
  if (foot && typeof foot !== 'boolean') { const f = $('.modal-foot', bd); for (const b of foot) f.appendChild(b); }
  const close = () => { bd.remove(); onClose && onClose(); };
  bd.close = close;
  $('[data-close]', bd).onclick = close;
  bd.addEventListener('mousedown', e => { if (e.target === bd) close(); });
  $('#modal-layer').appendChild(bd);
  return bd;
}
function btn(label, cls = '', onClick) { const b = frag(`<button class="btn ${cls}">${label}</button>`); if (onClick) b.onclick = onClick; return b; }
function confirmBox(title, text, okLabel = 'OK', danger = false) {
  return new Promise(res => {
    let done = false;
    const m = modal({
      title, body: `<p style="margin:0;color:var(--text-2)">${text}</p>`,
      foot: [btn('Cancel', '', () => { done = true; m.close(); res(false); }), btn(esc(okLabel), danger ? 'danger' : 'primary', () => { done = true; m.close(); res(true); })],
      onClose: () => { if (!done) res(false); },
    });
  });
}
function promptBox(title, label, value = '') {
  return new Promise(res => {
    let done = false;
    const body = frag(`<div class="field"><label>${esc(label)}</label><input class="input" value="${esc(value)}"></div>`);
    const inp = $('input', body);
    const ok = () => { done = true; m.close(); res(inp.value.trim()); };
    inp.onkeydown = e => { if (e.key === 'Enter') ok(); };
    const m = modal({ title, body, foot: [btn('Cancel', '', () => { done = true; m.close(); res(null); }), btn('OK', 'primary', ok)], onClose: () => { if (!done) res(null); } });
    setTimeout(() => { inp.focus(); inp.select(); }, 30);
  });
}

/* ---------------- risk heuristics for list ---------------- */
const URGENT = /\b(urgent|verify|suspend|locked|password|unusual|confirm your|final notice|wire|gift ?card|payment (failed|declined)|security alert|action required)\b/i;
function quickRisk(m) {
  if (S.verdicts[m.key]) return S.verdicts[m.key];
  const fd = domainOf(m.from.address);
  if (/[\w.+-]+@[\w-]+\.[\w.-]+/.test(m.from.name || '') && !(m.from.name || '').toLowerCase().includes((m.from.address || '').toLowerCase())) return 'danger';
  if (fd.includes('xn--')) return 'danger';
  const rt = (m.replyTo || [])[0];
  if (rt && rt.address && domainOf(rt.address).split('.').slice(-2).join('.') !== fd.split('.').slice(-2).join('.')) return 'caution';
  if (URGENT.test(m.subject || '')) return 'caution';
  return null;
}

/* ---------------- sidebar ---------------- */
const SPECIAL_ORDER = ['\\Inbox', '\\Drafts', '\\Sent', '\\Archive', '\\Junk', '\\Trash'];
const SPECIAL_ICON = { '\\Inbox': 'inbox', '\\Sent': 'sent', '\\Drafts': 'drafts', '\\Trash': 'trash', '\\Junk': 'junk', '\\Archive': 'archive' };
const SPECIAL_NAME = { '\\Inbox': 'Inbox', '\\Sent': 'Sent', '\\Drafts': 'Drafts', '\\Trash': 'Deleted', '\\Junk': 'Junk', '\\Archive': 'Archive' };

function folderLabel(f) { return SPECIAL_NAME[f.specialUse] || f.name; }
function sortFolders(list) {
  const special = SPECIAL_ORDER.map(u => list.find(f => f.specialUse === u)).filter(Boolean);
  const rest = list.filter(f => !special.includes(f)).sort((a, b) => a.path.localeCompare(b.path, undefined, { sensitivity: 'base' }));
  return [...special, ...rest];
}

function renderNav() {
  const nav = $('#nav');
  nav.innerHTML = '';
  if (!S.accounts.length) {
    nav.appendChild(frag(`<div class="nav-empty">No accounts yet.<br><button class="btn primary" id="nav-add">${icon('plus')} Add account</button></div>`));
    $('#nav-add').onclick = () => openAccountEditor();
    return;
  }
  const totalUnread = S.accounts.reduce((n, a) => n + ((S.folders[a.id] || []).find(f => f.specialUse === '\\Inbox') || {}).unseen || 0, 0);
  if (S.accounts.length > 1) {
    const u = navItem({ ic: 'unified', label: 'All inboxes', count: totalUnread, active: S.view.acct === 'unified' });
    u.onclick = () => selectView('unified', 'INBOX');
    nav.appendChild(u);
  }
  for (const a of S.accounts) {
    const sec = frag(`<div class="nav-section"></div>`);
    const collapsed = !!S.collapsed[a.id];
    const st = S.online[a.id] === true ? 'on' : S.online[a.id] === false ? 'off' : '';
    const head = frag(`<button class="acct-head ${collapsed ? 'collapsed' : ''}" title="${esc(a.email)}">${icon('chevron', 'chev')}<span class="swatch" style="background:${esc(a.color)}"></span><span class="email">${esc(a.name || a.email)}</span><span class="state ${st}" title="${st === 'on' ? 'Connected (push)' : st === 'off' ? 'Offline — retrying' : 'Connecting'}"></span></button>`);
    head.onclick = () => { S.collapsed[a.id] = !S.collapsed[a.id]; localStorage.setItem('collapsed', JSON.stringify(S.collapsed)); renderNav(); };
    head.oncontextmenu = e => { e.preventDefault(); openMenu(e.clientX, e.clientY, [
      { label: 'Refresh folders', icon: 'inbox', run: () => loadFolders(a.id, true) },
      { label: 'New folder…', icon: 'plus', run: () => newFolder(a.id) },
      { label: 'Account settings', icon: 'user', run: () => openAccountEditor(a) },
    ]); };
    sec.appendChild(head);
    const wrap = frag(`<div class="acct-folders ${collapsed ? 'collapsed' : ''}"></div>`);
    const folders = S.folders[a.id];
    if (!folders) wrap.appendChild(frag(`<div class="nav-empty" style="padding:6px 12px">Loading folders…</div>`));
    else {
      for (const f of sortFolders(folders)) {
        if (f.noselect) continue;
        const depth = f.specialUse ? 0 : Math.max(0, f.path.split(f.delimiter || '/').length - 1);
        const showCount = f.specialUse === '\\Drafts' ? f.total : (['\\Sent', '\\Trash', '\\Archive'].includes(f.specialUse) ? 0 : f.unseen);
        const it = navItem({ ic: SPECIAL_ICON[f.specialUse] || (f.name === 'Snoozed' ? 'snooze' : 'folder'), label: folderLabel(f), count: showCount, active: S.view.acct === a.id && S.view.folder === f.path, depth });
        it.onclick = () => selectView(a.id, f.path);
        it.oncontextmenu = e => { e.preventDefault(); openMenu(e.clientX, e.clientY, folderMenu(a.id, f)); };
        it.addEventListener('dragover', e => { if (S.drag && S.drag.acct === a.id) { e.preventDefault(); it.classList.add('drop-target'); } });
        it.addEventListener('dragleave', () => it.classList.remove('drop-target'));
        it.addEventListener('drop', e => { e.preventDefault(); it.classList.remove('drop-target'); if (S.drag) moveKeys(S.drag.keys, f.path); });
        wrap.appendChild(it);
      }
    }
    sec.appendChild(wrap);
    nav.appendChild(sec);
  }
  updateBadge();
}
function navItem({ ic, label, count, active, depth = 0 }) {
  return frag(`<button class="nav-item ${active ? 'active' : ''}" style="padding-left:${10 + depth * 14}px">${icon(ic)}<span class="label">${esc(label)}</span>${count ? `<span class="count">${count > 999 ? '999+' : count}</span>` : ''}</button>`);
}
function folderMenu(acctId, f) {
  const items = [
    { label: 'Mark all as read', icon: 'check', run: async () => { await call('mail:markAllRead', acctId, f.path); f.unseen = 0; renderNav(); if (S.view.folder === f.path) { S.list.forEach(m => { m.seen = true; }); renderList(); } } },
    { label: 'New subfolder…', icon: 'plus', run: () => newFolder(acctId, f) },
  ];
  if (!f.specialUse) {
    items.push({ label: 'Rename…', icon: 'drafts', run: async () => {
      const n = await promptBox('Rename folder', 'New name', f.name);
      if (!n || n === f.name) return;
      const parent = f.path.includes(f.delimiter) ? f.path.slice(0, f.path.lastIndexOf(f.delimiter) + 1) : '';
      S.folders[acctId] = await call('mail:folderRename', acctId, f.path, parent + n);
      renderNav();
    } });
    items.push({ label: 'Delete folder', icon: 'trash', danger: true, run: async () => {
      if (!await confirmBox('Delete folder', `Delete <b>${esc(f.name)}</b> and everything in it? This can't be undone.`, 'Delete', true)) return;
      S.folders[acctId] = await call('mail:folderDelete', acctId, f.path);
      if (S.view.folder === f.path) selectView(acctId, 'INBOX'); else renderNav();
    } });
  }
  if (['\\Trash', '\\Junk'].includes(f.specialUse)) {
    items.push('-', { label: `Empty ${folderLabel(f)}`, icon: 'trash', danger: true, run: async () => {
      if (!await confirmBox(`Empty ${folderLabel(f)}`, `Permanently delete all ${f.total} message(s) in ${esc(folderLabel(f))}? This can't be undone.`, 'Empty', true)) return;
      await call('mail:folderEmpty', acctId, f.path);
      f.total = 0; f.unseen = 0;
      if (S.view.folder === f.path && S.view.acct === acctId) { S.list = []; renderList(); showReaderEmpty(); }
      renderNav();
    } });
  }
  return items;
}
async function newFolder(acctId, parent) {
  const n = await promptBox('New folder', parent ? `Inside "${parent.name}"` : 'Folder name');
  if (!n) return;
  const p = parent ? parent.path + (parent.delimiter || '/') + n : n;
  S.folders[acctId] = await call('mail:folderCreate', acctId, p);
  renderNav();
}

async function loadFolders(id, force) {
  try {
    S.folders[id] = await api.invoke('mail:folders', id, !!force);
  } catch (e) {
    S.folders[id] = S.folders[id] || [];
    toast(`${acctById(id)?.email || 'Account'}: ${cleanErr(e.message)}`, 'err');
  }
  renderNav();
  if (S.view.acct === id) updateListTitle();
}
function updateBadge() {
  const n = S.accounts.reduce((s, a) => s + (((S.folders[a.id] || []).find(f => f.specialUse === '\\Inbox') || {}).unseen || 0), 0);
  quiet('app:badge', n);
  document.title = n ? `(${n}) Maypen Mail` : 'Maypen Mail';
}
function bumpUnread(acctId, folder, delta) {
  const f = folderMeta(acctId, folder);
  if (f) { f.unseen = Math.max(0, (f.unseen || 0) + delta); renderNav(); }
}

/* ---------------- list ---------------- */
function viewTitle() {
  if (S.view.acct === 'unified') return 'All inboxes';
  const f = folderMeta(S.view.acct, S.view.folder);
  return f ? folderLabel(f) : (S.view.folder === 'INBOX' ? 'Inbox' : S.view.folder);
}
function updateListTitle() {
  $('#list-title').textContent = S.serverSearch ? `Results for "${S.query}"` : viewTitle();
  const unread = S.list.filter(m => !m.seen).length;
  $('#list-count').textContent = S.list.length ? (unread ? `${unread} unread` : `${S.list.length} loaded`) : '';
  const a = acctById(S.view.acct);
  $('#search-scope').textContent = S.view.acct === 'unified' ? 'All inboxes' : `${viewTitle()} · ${a ? a.email : ''}`;
}

function selectView(acct, folder) {
  S.view = { acct, folder };
  S.checked.clear();
  S.selected = null;
  S.query = '';
  S.serverSearch = false;
  $('#search').value = '';
  renderNav();
  showReaderEmpty();
  loadList({ reset: true });
}

async function loadList({ reset = false, more = false, silent = false } = {}) {
  const token = ++S.token;
  const v = { ...S.view };
  if (reset) { S.page = 0; S.hasMore = false; }
  if (more) S.page++;
  const list = $('#list');
  if (reset && !silent) {
    const cached = await quiet('mail:cached', v.acct, v.folder);
    if (token !== S.token) return;
    if (cached && cached.length) { S.list = cached; renderList(); }
    else { S.list = []; list.innerHTML = '<div class="skeleton"></div>'.repeat(8); }
  }
  S.loading = true;
  $('#btn-refresh').classList.add('spin');
  try {
    let r;
    if (v.acct === 'unified') r = await api.invoke('mail:unified', S.page);
    else r = await api.invoke('mail:list', v.acct, v.folder, S.page);
    if (token !== S.token) return;
    if (r.errors && r.errors.length) for (const e of r.errors) toast(`${acctById(e.accountId)?.email}: ${cleanErr(e.error)}`, 'err');
    if (more) {
      const keys = new Set(S.list.map(m => m.key));
      S.list = S.list.concat(r.messages.filter(m => !keys.has(m.key)));
    } else {
      S.list = r.messages;
    }
    S.hasMore = r.hasMore;
    renderList();
  } catch (e) {
    if (token !== S.token) return;
    if (!S.list.length) list.innerHTML = `<div class="list-empty"><img src="${MARK}" alt=""><h3>Couldn't load messages</h3><div>${esc(cleanErr(e.message))}</div><br><button class="btn" id="retry">Try again</button></div>`;
    else toast(cleanErr(e.message), 'err');
    const rb = $('#retry'); if (rb) rb.onclick = () => loadList({ reset: true });
  } finally {
    if (token === S.token) { S.loading = false; $('#btn-refresh').classList.remove('spin'); }
  }
}

function visibleList() {
  let l = S.list;
  const q = S.serverSearch ? '' : S.query.toLowerCase();
  if (q) l = l.filter(m => (m.subject + ' ' + m.from.name + ' ' + m.from.address + ' ' + m.snippet).toLowerCase().includes(q));
  switch (S.filter) {
    case 'unread': l = l.filter(m => !m.seen); break;
    case 'flagged': l = l.filter(m => m.flagged); break;
    case 'attachments': l = l.filter(m => m.hasAttachments); break;
    case 'threats': l = l.filter(m => quickRisk(m)); break;
  }
  return l;
}

function renderList() {
  updateListTitle();
  const list = $('#list');
  const st = list.scrollTop;
  const items = visibleList();
  list.innerHTML = '';
  if (!items.length) {
    const msg = S.filter !== 'all' || S.query ? 'Nothing matches this filter.' : 'This folder is empty.';
    list.appendChild(frag(`<div class="list-empty"><img src="${MARK}" alt=""><h3>All clear</h3><div>${msg}</div></div>`));
  }
  const isSent = ['\\Sent', '\\Drafts'].includes((folderMeta(S.view.acct, S.view.folder) || {}).specialUse);
  const multiAcct = S.view.acct === 'unified' && S.accounts.length > 1;
  let lastGroup = '';
  const df = document.createDocumentFragment();
  for (const m of items) {
    const g = groupOf(m.date);
    if (g !== lastGroup) { df.appendChild(frag(`<div class="date-group">${g}</div>`)); lastGroup = g; }
    const who = isSent ? { name: m.to[0] ? (m.to[0].name || m.to[0].address) : '(no recipient)', address: m.to[0]?.address } : m.from;
    const risk = quickRisk(m);
    const acct = acctById(m.accountId);
    const row = frag(`<div class="msg ${m.seen ? '' : 'unread'} ${S.selected === m.key ? 'selected' : ''} ${S.checked.has(m.key) ? 'checked' : ''}" data-key="${esc(m.key)}" draggable="true">
      ${S.checked.has(m.key) ? `<div class="avatar" style="background:var(--lime)">${icon('check')}</div>` : avatar(who)}
      <div class="msg-body">
        <div class="msg-top"><div class="msg-from">${multiAcct && acct ? `<span class="msg-acct" style="background:${esc(acct.color)}" title="${esc(acct.email)}"></span>` : ''}${isSent ? '<span class="muted">To: </span>' : ''}${esc(person(who) || '(unknown)')}</div><div class="msg-date">${fmtDate(m.date)}</div></div>
        <div class="msg-subject">${risk ? `<span class="msg-tag ${risk}" style="flex:none">${risk === 'danger' ? 'THREAT' : 'CAUTION'}</span>` : ''}<span>${esc(m.subject || '(no subject)')}</span>${m.hasAttachments ? icon('attach') : ''}${m.flagged ? icon('flag', 'flag') : ''}${m.answered ? icon('reply') : ''}</div>
        <div class="msg-snippet">${esc(m.snippet || '')}</div>
      </div>
      <div class="msg-actions">
        <button class="icon-btn" data-act="archive" title="Archive (E)">${icon('archive')}</button>
        <button class="icon-btn danger" data-act="delete" title="Delete (Del)">${icon('trash')}</button>
        <button class="icon-btn" data-act="read" title="${m.seen ? 'Mark unread' : 'Mark read'} (U)">${icon(m.seen ? 'dot' : 'check')}</button>
        <button class="icon-btn ${m.flagged ? 'active' : ''}" data-act="flag" title="Flag (S)">${icon('flag')}</button>
      </div></div>`);
    df.appendChild(row);
  }
  list.appendChild(df);
  if (S.hasMore && !S.serverSearch) {
    const b = btn(S.loading ? 'Loading…' : 'Load older messages', 'load-more', () => loadList({ more: true }));
    list.appendChild(b);
  }
  list.scrollTop = st;
  updateBulk();
}

function msgByKey(k) { return S.list.find(m => m.key === k); }

$('#list').addEventListener('click', e => {
  const row = e.target.closest('.msg');
  if (!row) return;
  const key = row.dataset.key;
  const act = e.target.closest('[data-act]');
  if (act) { e.stopPropagation(); rowAction(act.dataset.act, [key]); return; }
  if (e.target.closest('.avatar') || e.ctrlKey || e.metaKey) { toggleCheck(key); return; }
  if (e.shiftKey && S.lastClicked) {
    const vis = visibleList().map(m => m.key);
    const a = vis.indexOf(S.lastClicked), b = vis.indexOf(key);
    if (a >= 0 && b >= 0) { for (let i = Math.min(a, b); i <= Math.max(a, b); i++) S.checked.add(vis[i]); renderList(); return; }
  }
  S.lastClicked = key;
  if (S.checked.size) { S.checked.clear(); }
  openMessage(key);
});
$('#list').addEventListener('dblclick', e => {
  const row = e.target.closest('.msg');
  if (row && S.message && S.message.key === row.dataset.key) {
    const m = msgByKey(row.dataset.key);
    if (m && m.draft) return;
  }
});
$('#list').addEventListener('contextmenu', e => {
  const row = e.target.closest('.msg');
  if (!row) return;
  e.preventDefault();
  const key = row.dataset.key;
  const keys = S.checked.has(key) ? [...S.checked] : [key];
  const m = msgByKey(key);
  openMenu(e.clientX, e.clientY, [
    { label: 'Reply', icon: 'reply', run: async () => { await openMessage(key); replyTo('reply'); } },
    { label: 'Forward', icon: 'forward', run: async () => { await openMessage(key); replyTo('forward'); } },
    '-',
    { label: m.seen ? 'Mark as unread' : 'Mark as read', icon: 'dot', run: () => rowAction('read', keys) },
    { label: m.flagged ? 'Unflag' : 'Flag', icon: 'flag', run: () => rowAction('flag', keys) },
    { label: 'Snooze…', icon: 'snooze', run: () => snoozePicker(key) },
    { label: 'Move to…', icon: 'folder', run: () => movePicker(keys) },
    { label: 'Archive', icon: 'archive', run: () => rowAction('archive', keys) },
    { label: 'Report junk', icon: 'junk', run: () => rowAction('junk', keys) },
    '-',
    { label: 'Delete', icon: 'trash', danger: true, run: () => rowAction('delete', keys) },
  ]);
});
$('#list').addEventListener('dragstart', e => {
  const row = e.target.closest('.msg');
  if (!row) return;
  const key = row.dataset.key;
  const keys = S.checked.has(key) ? [...S.checked] : [key];
  const acct = key.split('|')[0];
  if (keys.some(k => k.split('|')[0] !== acct)) { e.preventDefault(); return; }
  S.drag = { keys, acct };
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', `${keys.length} message(s)`);
});
$('#list').addEventListener('dragend', () => { S.drag = null; });

function toggleCheck(key) {
  if (S.checked.has(key)) S.checked.delete(key); else S.checked.add(key);
  S.lastClicked = key;
  renderList();
}
function updateBulk() {
  const n = S.checked.size;
  $('#bulkbar').classList.toggle('hidden', !n);
  $('#bulk-count').textContent = `${n} selected`;
}
$('#bulkbar').addEventListener('click', e => {
  const b = e.target.closest('[data-bulk]');
  if (!b) return;
  const keys = [...S.checked];
  const a = b.dataset.bulk;
  if (a === 'clear') { S.checked.clear(); renderList(); return; }
  if (a === 'move') return movePicker(keys);
  if (a === 'read') return setFlagKeys(keys, 'seen', true);
  if (a === 'unread') return setFlagKeys(keys, 'seen', false);
  if (a === 'flag') return setFlagKeys(keys, 'flagged', !keys.every(k => msgByKey(k)?.flagged));
  rowAction(a, keys);
});

function groupKeys(keys) {
  const g = {};
  for (const k of keys) {
    const [acct, ...rest] = k.split('|');
    const uid = Number(rest.pop());
    const folder = rest.join('|');
    const id = acct + '\u0000' + folder;
    (g[id] = g[id] || { acct, folder, uids: [] }).uids.push(uid);
  }
  return Object.values(g);
}

async function setFlagKeys(keys, prop, val) {
  const flag = prop === 'seen' ? '\\Seen' : '\\Flagged';
  for (const k of keys) {
    const m = msgByKey(k);
    if (m && m[prop] !== val) {
      if (prop === 'seen') bumpUnread(m.accountId, m.folder, val ? -1 : 1);
      m[prop] = val;
    }
  }
  if (S.message && keys.includes(S.message.key)) { S.message.flags[prop] = val; renderReader(); }
  renderList();
  for (const g of groupKeys(keys)) {
    try { await api.invoke('mail:flags', g.acct, g.folder, g.uids, val ? [flag] : [], val ? [] : [flag]); }
    catch (e) { toast(cleanErr(e.message), 'err'); loadList({ silent: true }); }
  }
}

async function rowAction(act, keys) {
  if (act === 'read') { const m = msgByKey(keys[0]); return setFlagKeys(keys, 'seen', !m.seen); }
  if (act === 'flag') { const m = msgByKey(keys[0]); return setFlagKeys(keys, 'flagged', !m.flagged); }
  const label = { archive: 'Archived', delete: 'Deleted', junk: 'Moved to Junk' }[act];
  removeFromList(keys);
  for (const g of groupKeys(keys)) {
    try {
      await api.invoke('mail:' + act, g.acct, g.folder, g.uids);
    } catch (e) {
      toast(cleanErr(e.message), 'err');
      loadList({ silent: true });
      return;
    }
  }
  toast(`${label} ${keys.length > 1 ? keys.length + ' messages' : ''}`.trim());
  for (const g of groupKeys(keys)) loadFolders(g.acct);
}

async function moveKeys(keys, dest) {
  removeFromList(keys);
  for (const g of groupKeys(keys)) {
    try { await api.invoke('mail:move', g.acct, g.folder, g.uids, dest); }
    catch (e) { toast(cleanErr(e.message), 'err'); loadList({ silent: true }); return; }
    loadFolders(g.acct);
  }
  toast(`Moved to ${dest}`);
}

function removeFromList(keys) {
  const vis = visibleList();
  let nextKey = null;
  if (S.selected && keys.includes(S.selected)) {
    const idx = vis.findIndex(m => m.key === S.selected);
    const after = vis.slice(idx + 1).find(m => !keys.includes(m.key)) || vis.slice(0, idx).reverse().find(m => !keys.includes(m.key));
    nextKey = after ? after.key : null;
  }
  for (const k of keys) {
    const m = msgByKey(k);
    if (m && !m.seen) bumpUnread(m.accountId, m.folder, -1);
  }
  S.list = S.list.filter(m => !keys.includes(m.key));
  keys.forEach(k => S.checked.delete(k));
  if (S.selected && keys.includes(S.selected)) {
    S.selected = null;
    if (nextKey) openMessage(nextKey); else showReaderEmpty();
  }
  renderList();
}

function movePicker(keys) {
  const acct = keys[0].split('|')[0];
  if (keys.some(k => k.split('|')[0] !== acct)) return toast('Select messages from a single account to move them', 'err');
  const body = frag(`<div><input class="input" placeholder="Filter folders…" style="margin-bottom:10px"><div class="menu folder-pick" style="position:static;box-shadow:none;animation:none"></div></div>`);
  const listEl = $('.folder-pick', body);
  const draw = q => {
    listEl.innerHTML = '';
    for (const f of sortFolders(S.folders[acct] || [])) {
      if (f.noselect || (q && !folderLabel(f).toLowerCase().includes(q) && !f.path.toLowerCase().includes(q))) continue;
      const b = frag(`<button>${icon(SPECIAL_ICON[f.specialUse] || 'folder')}<span>${esc(f.specialUse ? folderLabel(f) : f.path)}</span></button>`);
      b.onclick = () => { m.close(); moveKeys(keys, f.path); };
      listEl.appendChild(b);
    }
  };
  draw('');
  $('input', body).oninput = e => draw(e.target.value.toLowerCase());
  const m = modal({ title: `Move ${keys.length} message${keys.length > 1 ? 's' : ''}`, body, foot: false });
  setTimeout(() => $('input', body).focus(), 30);
}

function snoozePicker(key) {
  const m0 = msgByKey(key);
  if (!m0) return;
  const now = new Date();
  const at = (d, h) => { const x = new Date(now); x.setDate(x.getDate() + d); x.setHours(h, 0, 0, 0); return x; };
  const nextMon = (() => { const x = new Date(now); x.setDate(x.getDate() + ((8 - x.getDay()) % 7 || 7)); x.setHours(8, 0, 0, 0); return x; })();
  const opts = [
    ['Later today', new Date(now.getTime() + 3 * 3600e3)],
    ['This evening', at(0, 18)],
    ['Tomorrow morning', at(1, 8)],
    ['This weekend', (() => { const x = new Date(now); x.setDate(x.getDate() + ((6 - x.getDay() + 7) % 7 || 7)); x.setHours(9, 0, 0, 0); return x; })()],
    ['Next week', nextMon],
    ['In a month', at(30, 8)],
  ].filter(([, d]) => d > now);
  const body = frag(`<div><div class="opt-grid"></div><div class="section-title">Pick a date &amp; time</div><div class="row"><input type="datetime-local" class="input"><button class="btn primary narrow">Snooze</button></div></div>`);
  const grid = $('.opt-grid', body);
  const go = async d => {
    md.close();
    removeFromList([key]);
    try {
      await api.invoke('mail:snooze', m0.accountId, m0.folder, m0.uid, d.getTime(), { ...m0 });
      toast(`Snoozed until ${fmtFull(d)}`);
      loadFolders(m0.accountId);
    } catch (e) { toast(cleanErr(e.message), 'err'); loadList({ silent: true }); }
  };
  for (const [l, d] of opts) { const b = frag(`<button class="opt">${esc(l)}<small>${fmtFull(d)}</small></button>`); b.onclick = () => go(d); grid.appendChild(b); }
  $('.btn', body).onclick = () => { const v = $('input', body).value; if (v) go(new Date(v)); };
  const md = modal({ title: 'Snooze until…', body, foot: false });
}

/* ---------------- reader ---------------- */
function showReaderEmpty() {
  S.message = null;
  const r = $('#reader');
  if (!S.accounts.length) return showWelcome();
  r.innerHTML = `<div class="reader-empty"><img class="big-mark" src="${MARK}" alt=""><h3>Select a message</h3><div>Every message is scanned by Maypen Shield for spoofing, lookalike domains, deceptive links and dangerous attachments.</div>
  <div class="kbd-hints"><kbd>C</kbd><span>Compose</span><kbd>R</kbd><span>Reply · <kbd>A</kbd> reply all · <kbd>F</kbd> forward</span><kbd>E</kbd><span>Archive · <kbd>Del</kbd> delete</span><kbd>J</kbd><span>Next · <kbd>K</kbd> previous</span><kbd>/</kbd><span>Search</span><kbd>?</kbd><span>All shortcuts</span></div></div>`;
}

function showWelcome() {
  $('#list').innerHTML = `<div class="list-empty"><img src="${MARK}" alt=""><h3>No accounts</h3><div>Add your business email to get started.</div></div>`;
  $('#reader').innerHTML = `<div class="welcome"><img src="${MARK}" alt=""><h1>Welcome to <em>Maypen Mail</em></h1><p>Fast, private, security-first email for Windows — by Maypen Cybersecurity.</p>
  <button class="btn primary" id="welcome-add" style="height:42px;padding:0 24px">${icon('plus')} Add your email account</button>
  <div class="feature-list">
    <div>${icon('shieldCheck')}<span>Threat scanning: SPF, DKIM, DMARC, spoofing &amp; lookalikes</span></div>
    <div>${icon('eye')}<span>Tracking pixels &amp; remote images blocked by default</span></div>
    <div>${icon('link')}<span>Deceptive link detection before you click</span></div>
    <div>${icon('key')}<span>Passwords encrypted with Windows DPAPI</span></div>
    <div>${icon('send')}<span>Undo send, scheduled send &amp; drafts</span></div>
    <div>${icon('snooze')}<span>Snooze, flags, folders, push notifications</span></div>
  </div></div>`;
  $('#welcome-add').onclick = () => openAccountEditor();
}

async function openMessage(key) {
  const m = msgByKey(key);
  if (!m) return;
  S.selected = key;
  $$('#list .msg.selected').forEach(x => x.classList.remove('selected'));
  const row = $(`#list .msg[data-key="${CSS.escape(key)}"]`);
  if (row) { row.classList.add('selected'); row.scrollIntoView({ block: 'nearest' }); }
  const fm = folderMeta(m.accountId, m.folder);
  if (fm && fm.specialUse === '\\Drafts') return openDraft(m);
  $('#reader').innerHTML = '<div class="reader-loading"><div class="spinner"></div></div>';
  try {
    const msg = await api.invoke('mail:get', m.accountId, m.folder, m.uid);
    if (S.selected !== key) return;
    msg.key = key;
    S.message = msg;
    S.verdicts[key] = msg.security.verdict === 'trusted' ? null : msg.security.verdict;
    S.shieldOpen = msg.security.verdict === 'danger';
    if (!m.seen) { m.seen = true; bumpUnread(m.accountId, m.folder, -1); }
    renderList();
    renderReader();
  } catch (e) {
    if (S.selected !== key) return;
    $('#reader').innerHTML = `<div class="reader-empty"><h3>Couldn't open message</h3><div>${esc(cleanErr(e.message))}</div></div>`;
  }
}

function verdictChip(sec) {
  const map = { trusted: ['shieldCheck', 'Verified safe'], caution: ['warn', 'Caution'], danger: ['warn', 'Threat detected'] };
  let [ic, label] = map[sec.verdict];
  if (sec.verdict === 'trusted' && sec.auth.dmarc !== 'pass' && sec.auth.dkim !== 'pass') label = 'No threats found';
  return `<button class="verdict ${sec.verdict}" id="verdict" title="Maypen Shield — click for details">${icon(ic)}${label}</button>`;
}

function renderReader() {
  const m = S.message;
  if (!m) return;
  const r = $('#reader');
  const sec = m.security;
  const acct = acctById(m.accountId);
  const recips = [['To', m.to], ['Cc', m.cc], ['Bcc', m.bcc]].filter(([, l]) => l && l.length)
    .map(([k, l]) => `<b>${k}:</b> ${l.map(p => esc(p.name ? `${p.name} <${p.address}>` : p.address)).join(', ')}`).join(' &nbsp; ');
  const high = sec.findings.filter(f => f.level === 'high');
  const allowRemote = m.remoteAllowed || m._loadImages;
  const meterColor = sec.verdict === 'danger' ? 'var(--danger)' : sec.verdict === 'caution' ? 'var(--warn)' : 'var(--lime)';
  const visibleAtts = m.attachments.filter(a => !(a.inline && m.html && m.html.includes('data:')));
  const risky = new Set(sec.findings.filter(f => /attachment|extension|filename/i.test(f.title) && f.level !== 'info').map(f => f.title));

  r.innerHTML = `
  <div class="reader-toolbar">
    <button class="tb-btn primary" data-a="reply" title="Reply (R)">${icon('reply')}Reply</button>
    <button class="tb-btn" data-a="replyAll" title="Reply all (A)">${icon('replyAll')}Reply all</button>
    <button class="tb-btn" data-a="forward" title="Forward (F)">${icon('forward')}Forward</button>
    <span class="sep"></span>
    <button class="icon-btn" data-a="archive" title="Archive (E)">${icon('archive')}</button>
    <button class="icon-btn danger" data-a="delete" title="Delete (Del)">${icon('trash')}</button>
    <button class="icon-btn" data-a="junk" title="Report junk">${icon('junk')}</button>
    <button class="icon-btn" data-a="move" title="Move to folder (V)">${icon('folder')}</button>
    <span class="sep"></span>
    <button class="icon-btn ${m.flags.flagged ? 'active' : ''}" data-a="flag" title="Flag (S)">${icon('flag')}</button>
    <button class="icon-btn" data-a="unread" title="Mark unread (U)">${icon('dot')}</button>
    <button class="icon-btn" data-a="snooze" title="Snooze (B)">${icon('snooze')}</button>
    <div class="spacer"></div>
    <button class="icon-btn ${S.settings.darkEmails ? 'active' : ''}" data-a="dark" title="Dark reading mode">${icon('moon')}</button>
    <button class="icon-btn" data-a="more" title="More">${icon('more')}</button>
  </div>
  <div class="reader-scroll">
    <div class="reader-subject"><h1>${esc(m.subject || '(no subject)')}</h1>${verdictChip(sec)}</div>
    <div class="sender-row">
      ${avatar(m.from)}
      <div class="sender-meta">
        <div><span class="sender-name">${esc(m.from.name || m.from.address)}</span>${m.from.name ? `<span class="sender-addr">&lt;${esc(m.from.address)}&gt;</span>` : ''}</div>
        <div class="recips">${recips}${m.replyTo.length && m.replyTo[0].address !== m.from.address ? ` &nbsp; <b>Reply-To:</b> ${esc(m.replyTo[0].address)}` : ''}</div>
      </div>
      <div class="sender-date">${fmtFull(m.date)}${acct && S.accounts.length > 1 ? `<div style="text-align:right;margin-top:2px"><span class="msg-acct" style="background:${esc(acct.color)}"></span>${esc(acct.email)}</div>` : ''}</div>
    </div>
    ${high.length ? `<div class="banner danger">${icon('warn')}<div><b>Maypen Shield warning:</b> ${esc(high[0].title)}. ${esc(high[0].detail)}${high.length > 1 ? ` (+${high.length - 1} more)` : ''}</div><div class="spacer"></div><button class="link-btn" data-a="shield">Details</button></div>` : ''}
    ${m.hasRemote && !allowRemote ? `<div class="banner">${icon('image')}<div>Remote images blocked to protect your privacy${sec.tracking.pixels ? ` · <b>${sec.tracking.pixels} tracking pixel${sec.tracking.pixels > 1 ? 's' : ''}</b> stopped` : ''}.</div><div class="spacer"></div><button class="link-btn" data-a="loadimg">Load images</button><button class="link-btn" data-a="trust">Always from sender</button></div>` : ''}
    <div class="shield-panel ${S.shieldOpen ? '' : 'hidden'}" id="shield">
      <div class="shield-head"><img src="${MARK}" alt=""><h4>Maypen Shield analysis</h4><span class="muted" style="font-size:12px">Risk</span><div class="meter"><i style="width:${Math.max(4, sec.score)}%;background:${meterColor}"></i></div><span class="shield-score" style="color:${meterColor}">${sec.score}</span></div>
      <div class="auth-grid">
        ${['spf', 'dkim', 'dmarc'].map(k => `<div class="auth-cell"><div class="k">${k.toUpperCase()}</div><div class="v ${esc(sec.auth[k])}">${esc(sec.auth[k])}</div></div>`).join('')}
      </div>
      <div class="findings">${sec.findings.map(f => `<div class="finding ${f.level}">${icon(f.level === 'ok' ? 'shieldCheck' : f.level === 'info' ? 'info' : 'warn')}<div><b>${esc(f.title)}</b><span>${esc(f.detail)}</span></div></div>`).join('') || '<div class="finding ok">' + icon('shieldCheck') + '<div><b>No issues found</b></div></div>'}</div>
      <div class="shield-extra"><span>Sender domain <b>${esc(sec.fromDomain)}</b></span><span>Links <b>${sec.links.total}</b> to <b>${sec.links.hosts.length}</b> site(s)</span><span>Remote images <b>${sec.tracking.remoteImages}</b></span><span>Tracking pixels <b>${sec.tracking.pixels}</b></span></div>
      ${sec.links.hosts.length ? `<details class="hops"><summary>Link destinations (${sec.links.hosts.length})</summary><ol>${sec.links.hosts.map(h => `<li>${esc(h)}</li>`).join('')}</ol></details>` : ''}
      ${sec.hops.length ? `<details class="hops"><summary>Delivery path (${sec.hops.length} hops)</summary><ol>${sec.hops.map(h => `<li>${esc(h)}</li>`).join('')}</ol></details>` : ''}
    </div>
    ${visibleAtts.length ? `<div class="atts">${visibleAtts.map(a => {
      const ext = (a.filename.split('.').pop() || '').slice(0, 4);
      const isRisky = [...risky].some(t => t.includes(a.filename));
      return `<div class="att ${isRisky ? 'risky' : ''}" data-key="${esc(a.key)}"><div class="att-ext" data-prev="${/^image\//.test(a.contentType) ? esc(a.key) : ''}">${esc(ext)}</div><div class="att-info"><div class="att-name" title="${esc(a.filename)}">${esc(a.filename)}</div><div class="att-size">${fmtSize(a.size)}${isRisky ? ' · <span style="color:var(--danger)">dangerous type</span>' : ''}</div></div><button class="icon-btn" data-att="open" title="Open">${icon('open')}</button><button class="icon-btn" data-att="save" title="Save">${icon('download')}</button></div>`;
    }).join('')}${visibleAtts.length > 1 ? `<button class="btn ghost" data-a="saveall">${icon('download')} Save all</button>` : ''}</div>` : ''}
    <div class="body-wrap ${m.html ? '' : 'plain'} ${m.html && S.settings.darkEmails ? 'dark-email' : ''}"><iframe id="body-frame" sandbox="allow-same-origin" referrerpolicy="no-referrer"></iframe></div>
    <div class="quick-reply">
      <button data-a="reply">${icon('reply')}Reply</button>
      <button data-a="replyAll">${icon('replyAll')}Reply all</button>
      <button data-a="forward">${icon('forward')}Forward</button>
    </div>
  </div>
  <div id="link-status" class="hidden" style="position:absolute;left:12px;bottom:10px;max-width:70%;padding:4px 10px;border-radius:6px;background:var(--surface);border:1px solid var(--border-2);font:12px var(--mono);color:var(--text-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none"></div>`;

  // attachment thumbnails
  $$('.att-ext[data-prev]', r).forEach(async el => {
    if (!el.dataset.prev) return;
    const src = await quiet('att:preview', el.dataset.prev);
    if (src) el.innerHTML = `<img src="${src}" alt="">`;
  });
  loadBody(m, allowRemote);
}

function buildSrcdoc(m, allowRemote) {
  const remote = allowRemote ? ' https: http:' : '';
  const csp = `default-src 'none'; img-src data:${remote}; style-src 'unsafe-inline'${remote ? ' https:' : ''}; font-src data:${remote ? ' https:' : ''}; media-src 'none'; script-src 'none'; form-action 'none'`;
  if (m.html) {
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="referrer" content="no-referrer">
<style>html,body{margin:0}body{padding:18px 22px;font:14px/1.5 "Segoe UI",system-ui,sans-serif;color:#1b2230;word-wrap:break-word;overflow-wrap:anywhere}img{max-width:100%}pre{white-space:pre-wrap}blockquote{margin:0 0 0 .8ex;border-left:2px solid #c8cfdc;padding-left:1ex}a{color:#0b5fc0}</style></head><body>${m.html}</body></html>`;
  }
  const text = esc(m.text || '').replace(/(https?:\/\/[^\s<>"')]+)/g, '<a href="$1">$1</a>').replace(/^(&gt;.*)$/gm, '<span class="q">$1</span>');
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">
<style>html,body{margin:0}body{padding:18px 22px;font:14px/1.6 "Segoe UI",system-ui,sans-serif;color:#dfe7f5;white-space:pre-wrap;word-wrap:break-word;overflow-wrap:anywhere}a{color:#B6FF3B}.q{color:#7d8fae}</style></head><body>${text}</body></html>`;
}

function loadBody(m, allowRemote) {
  const f = $('#body-frame');
  if (!f) return;
  f.srcdoc = buildSrcdoc(m, allowRemote);
  f.onload = () => {
    const doc = f.contentDocument;
    if (!doc) return;
    let raf = 0, last = 0;
    const fit = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const hgt = Math.max(120, Math.ceil(doc.body ? doc.body.getBoundingClientRect().height : 0) + 40, doc.documentElement.scrollHeight > last + 4 ? doc.documentElement.scrollHeight : 0);
        if (Math.abs(hgt - last) > 2) { last = hgt; f.style.height = hgt + 'px'; }
      });
    };
    fit();
    [150, 500, 1500].forEach(t => setTimeout(fit, t));
    window.addEventListener('resize', fit);
    doc.querySelectorAll('img').forEach(img => img.addEventListener('load', fit));
    const status = $('#link-status');
    doc.addEventListener('mouseover', e => {
      const a = e.target.closest && e.target.closest('a[href]');
      if (a && status) { status.textContent = a.getAttribute('href'); status.classList.remove('hidden'); }
    });
    doc.addEventListener('mouseout', e => { if (e.target.closest && e.target.closest('a[href]') && status) status.classList.add('hidden'); });
    doc.addEventListener('click', e => {
      const a = e.target.closest && e.target.closest('a[href]');
      if (!a) return;
      e.preventDefault();
      onLinkClick(a.getAttribute('href'), a.textContent || '');
    });
    doc.addEventListener('keydown', e => handleKey(e));
  };
}

function hostOf(u) { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } }
function baseDom(h) { return (h || '').split('.').slice(-2).join('.'); }
function onLinkClick(href, text) {
  href = (href || '').trim();
  if (!href || href.startsWith('#')) return;
  if (/^mailto:/i.test(href)) { quiet('shell:open', href); return; }
  if (!/^https?:/i.test(href)) { toast('Blocked a link with an unsupported scheme', 'err'); return; }
  const host = hostOf(href);
  const shown = (text.match(/^(?:https?:\/\/)?((?:[\w-]+\.)+[a-z]{2,})(?:[\/:?#]|$)/i) || [])[1];
  const deceptive = shown && baseDom(shown.toLowerCase()) !== baseDom(host);
  const ip = /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
  const sec = S.message && S.message.security;
  const dangerMsg = sec && sec.verdict === 'danger';
  if (!S.settings.linkConfirm && !deceptive && !ip && !dangerMsg) { quiet('shell:open', href); return; }
  const warn = deceptive ? `<div class="banner danger" style="margin:0 0 14px">${icon('warn')}<div>The link text shows <b>${esc(shown)}</b> but it really goes to <b>${esc(host)}</b>.</div></div>`
    : ip ? `<div class="banner danger" style="margin:0 0 14px">${icon('warn')}<div>This link goes to a raw IP address instead of a website name.</div></div>`
    : dangerMsg ? `<div class="banner danger" style="margin:0 0 14px">${icon('warn')}<div>Maypen Shield flagged this message as a likely threat.</div></div>` : '';
  const hostHtml = esc(href).replace(esc(host), `<b style="color:var(--lime)">${esc(host)}</b>`);
  const m = modal({
    title: 'Open link?',
    body: `${warn}<div class="label" style="margin-bottom:6px">Destination</div><div class="raw-headers" style="max-height:140px">${hostHtml}</div>`,
    foot: [
      btn(`${icon('code')} Copy link`, 'ghost', () => { navigator.clipboard.writeText(href); toast('Link copied'); m.close(); }),
      btn('Cancel', '', () => m.close()),
      btn(`${icon('open')} Open in browser`, deceptive || ip ? 'danger' : 'primary', () => { quiet('shell:open', href); m.close(); }),
    ],
  });
}

$('#reader').addEventListener('click', async e => {
  const a = e.target.closest('[data-a]');
  const att = e.target.closest('[data-att]');
  if (att) {
    const key = att.closest('.att').dataset.key;
    if (att.dataset.att === 'save') { const p = await call('att:save', key); if (p) toast('Saved to ' + p); }
    else {
      const risky = att.closest('.att').classList.contains('risky');
      if (risky && !await confirmBox('Open dangerous attachment?', 'Maypen Shield flagged this file type as able to run code or steal credentials. Only open it if you were expecting it from a sender you trust.', 'Open anyway', true)) return;
      await call('att:open', key);
    }
    return;
  }
  if (e.target.closest('#verdict') || (a && a.dataset.a === 'shield')) {
    S.shieldOpen = !S.shieldOpen;
    $('#shield').classList.toggle('hidden', !S.shieldOpen);
    return;
  }
  if (!a || !S.message) return;
  const m = S.message;
  switch (a.dataset.a) {
    case 'reply': case 'replyAll': case 'forward': return replyTo(a.dataset.a);
    case 'archive': case 'delete': case 'junk': return rowAction(a.dataset.a, [m.key]);
    case 'move': return movePicker([m.key]);
    case 'flag': return setFlagKeys([m.key], 'flagged', !m.flags.flagged);
    case 'unread': setFlagKeys([m.key], 'seen', false); return;
    case 'snooze': return snoozePicker(m.key);
    case 'loadimg': m._loadImages = true; return renderReader();
    case 'trust': S.settings = await call('settings:trustSender', m.from.address); m._loadImages = true; toast(`Images from ${m.from.address} will always load`); return renderReader();
    case 'dark': S.settings = await call('settings:set', { darkEmails: !S.settings.darkEmails }); return renderReader();
    case 'saveall': { const p = await call('att:saveAll', m.attachments.map(x => x.key)); if (p) toast('Saved to ' + p); return; }
    case 'more': return menuAt(a, [
      { label: 'View message headers', icon: 'code', run: () => modal({ title: 'Message headers', wide: true, body: `<div class="raw-headers" style="max-height:none">${esc(m.headers)}</div>`, foot: false }) },
      { label: 'Save as .eml', icon: 'download', run: async () => { const p = await call('mail:saveEml', m.accountId, m.folder, m.uid, m.subject); if (p) toast('Saved to ' + p); } },
      { label: 'Print…', icon: 'print', run: () => printMessage(m) },
      m.listUnsubscribe ? { label: 'Unsubscribe', icon: 'unsubscribe', run: () => unsubscribe(m) } : null,
      '-',
      { label: 'Copy sender address', icon: 'user', run: () => { navigator.clipboard.writeText(m.from.address); toast('Copied'); } },
      { label: 'Report junk', icon: 'junk', run: () => rowAction('junk', [m.key]) },
    ]);
  }
});

function unsubscribe(m) {
  const raw = m.listUnsubscribe || '';
  const url = (raw.match(/https?:\/\/[^\s>"',]+/) || [])[0];
  const mail = (raw.match(/mailto:[^\s>"',]+/) || [])[0];
  if (url) onLinkClick(url, '');
  else if (mail) quiet('shell:open', mail);
  else toast('No unsubscribe link found', 'err');
}

function printMessage(m) {
  const head = `<div style="font:13px Segoe UI,sans-serif;border-bottom:1px solid #ccc;padding-bottom:10px;margin-bottom:14px"><h2 style="margin:0 0 6px">${esc(m.subject)}</h2><div><b>From:</b> ${esc(addrStr(m.from))}</div><div><b>To:</b> ${esc(m.to.map(addrStr).join(', '))}</div>${m.cc.length ? `<div><b>Cc:</b> ${esc(m.cc.map(addrStr).join(', '))}</div>` : ''}<div><b>Date:</b> ${fmtFull(m.date)}</div></div>`;
  const body = m.html ? m.html.replace(/<img\b[^>]*src=["']?https?:[^>]*>/gi, '') : `<pre style="white-space:pre-wrap;font:13px Segoe UI,sans-serif">${esc(m.text)}</pre>`;
  call('mail:print', `<!doctype html><html><head><meta charset="utf-8"><title>${esc(m.subject)}</title></head><body style="font-family:Segoe UI,sans-serif">${head}${body}</body></html>`);
}

/* ---------------- compose ---------------- */
function signatureHtml(acct) {
  const s = (acct && acct.signature) || '';
  if (!s.trim()) return '';
  const inner = /<[a-z][\s\S]*>/i.test(s) ? s : esc(s).replace(/\n/g, '<br>');
  return `<div class="sig"><br>-- <br>${inner}</div>`;
}
function stripForQuote(html, allowRemote) {
  let h = html.replace(/<style[\s\S]*?<\/style>/gi, '');
  if (!allowRemote) h = h.replace(/<img\b[^>]*src\s*=\s*["']?https?:[^>]*>/gi, '');
  return h;
}

async function replyTo(mode) {
  const m = S.message;
  if (!m) return;
  const own = ownEmails();
  const acct = acctById(m.accountId);
  const subj = m.subject || '';
  const quoteBody = m.html ? stripForQuote(m.html, m.remoteAllowed || m._loadImages) : esc(m.text).replace(/\n/g, '<br>');
  const d = { accountId: m.accountId, to: [], cc: [], bcc: [], attachments: [], replyTo: { folder: m.folder, uid: m.uid } };
  if (mode === 'forward') {
    d.subject = /^fwd?:/i.test(subj) ? subj : 'Fwd: ' + subj;
    d.forward = true;
    d.html = `<p><br></p>${signatureHtml(acct)}<div class="quoted-head"><br>---------- Forwarded message ----------<br>From: ${esc(addrStr(m.from))}<br>Date: ${fmtFull(m.date)}<br>Subject: ${esc(subj)}<br>To: ${esc(m.to.map(addrStr).join(', '))}${m.cc.length ? '<br>Cc: ' + esc(m.cc.map(addrStr).join(', ')) : ''}<br><br></div><div class="fwd-body">${quoteBody}</div>`;
    const fwd = m.attachments.filter(a => !a.inline);
    if (fwd.length) d.attachments = await call('att:tempPaths', fwd.map(a => a.key));
  } else {
    d.subject = /^re:/i.test(subj) ? subj : 'Re: ' + subj;
    const primary = (m.replyTo && m.replyTo.length ? m.replyTo : [m.from]).filter(p => p.address);
    const isOwnSent = own.includes((m.from.address || '').toLowerCase());
    d.to = isOwnSent ? m.to.slice() : primary;
    if (mode === 'replyAll') {
      const seen = new Set([...own, ...d.to.map(p => p.address.toLowerCase())]);
      const more = [...m.to, ...m.cc].filter(p => p.address && !seen.has(p.address.toLowerCase()) && (seen.add(p.address.toLowerCase()), true));
      d.cc = more;
    }
    d.inReplyTo = m.messageId;
    d.references = [...(Array.isArray(m.references) ? m.references : [m.references]).filter(Boolean), m.messageId].filter(Boolean);
    d.html = `<p><br></p>${signatureHtml(acct)}<div class="quoted-head"><br>On ${fmtFull(m.date)}, ${esc(addrStr(m.from))} wrote:</div><blockquote>${quoteBody}</blockquote>`;
  }
  openCompose(d);
}

async function openDraft(m) {
  try {
    const msg = await api.invoke('mail:get', m.accountId, m.folder, m.uid, { markSeen: false });
    const atts = msg.attachments.filter(a => !a.inline);
    openCompose({
      accountId: m.accountId, to: msg.to, cc: msg.cc, bcc: msg.bcc, subject: msg.subject,
      html: msg.html ? msg.html.replace(/<style[\s\S]*?<\/style>/gi, '') : esc(msg.text).replace(/\n/g, '<br>'),
      attachments: atts.length ? await call('att:tempPaths', atts.map(a => a.key)) : [],
      draftUid: m.uid, inReplyTo: msg.inReplyTo, references: msg.references,
    });
  } catch (e) { toast(cleanErr(e.message), 'err'); }
}

function openCompose(init = {}) {
  if (!S.accounts.length) { openAccountEditor(); return; }
  if (S.compose) {
    const c = S.compose;
    if (c.dirty) saveDraft(c, true);
    closeCompose();
  }
  const defAcct = init.accountId || (S.view.acct !== 'unified' ? S.view.acct : S.accounts[0].id);
  const c = {
    accountId: defAcct, to: [], cc: [], bcc: [], subject: '', attachments: [], html: '', dirty: false,
    ...init,
  };
  c.to = (c.to || []).map(normRecip); c.cc = (c.cc || []).map(normRecip); c.bcc = (c.bcc || []).map(normRecip);
  S.compose = c;
  const showCc = c.cc.length || c.bcc.length;
  const el = frag(`<div class="compose">
    <div class="compose-head"><h3>${esc(c.subject || 'New message')}</h3><span class="status"></span>
      <button class="icon-btn" data-c="min" title="Minimize">${icon('dot')}</button>
      <button class="icon-btn" data-c="max" title="Expand">${icon('open')}</button>
      <button class="icon-btn" data-c="close" title="Close (saves draft)">${icon('close')}</button></div>
    <div class="compose-fields">
      <div class="cf-row"><label>From</label><select data-f="from">${S.accounts.map(a => `<option value="${esc(a.id)}" ${a.id === c.accountId ? 'selected' : ''}>${esc(a.displayName ? `${a.displayName} <${a.email}>` : a.email)}</option>`).join('')}</select></div>
      <div class="cf-row"><label>To</label><div class="recip" data-r="to"></div><div class="toggles"><button data-c="cc" class="${showCc ? 'hidden' : ''}">Cc/Bcc</button></div></div>
      <div class="cf-row ${showCc ? '' : 'hidden'}" data-row="cc"><label>Cc</label><div class="recip" data-r="cc"></div></div>
      <div class="cf-row ${showCc ? '' : 'hidden'}" data-row="bcc"><label>Bcc</label><div class="recip" data-r="bcc"></div></div>
      <div class="cf-row"><input class="subject" placeholder="Subject" value="${esc(c.subject)}"></div>
    </div>
    <div class="fmt-bar">
      <select data-cmd="fontName" title="Font"><option value="Segoe UI">Segoe UI</option><option value="Arial">Arial</option><option value="Georgia">Georgia</option><option value="Verdana">Verdana</option><option value="Consolas">Consolas</option><option value="Times New Roman">Times</option></select>
      <select data-cmd="fontSize" title="Size"><option value="2">Small</option><option value="3" selected>Normal</option><option value="4">Large</option><option value="6">Huge</option></select>
      <span class="sep"></span>
      <button class="icon-btn" data-cmd="bold" title="Bold (Ctrl+B)">${icon('bold')}</button>
      <button class="icon-btn" data-cmd="italic" title="Italic (Ctrl+I)">${icon('italic')}</button>
      <button class="icon-btn" data-cmd="underline" title="Underline (Ctrl+U)">${icon('underline')}</button>
      <button class="icon-btn" data-cmd="strikeThrough" title="Strikethrough">${icon('strike')}</button>
      <label class="icon-btn" title="Text color" style="position:relative"><span style="font-weight:700;border-bottom:3px solid var(--lime);line-height:1">A</span><input type="color" data-cmd="foreColor" value="#b6ff3b" style="position:absolute;opacity:0;inset:0;cursor:pointer"></label>
      <span class="sep"></span>
      <button class="icon-btn" data-cmd="insertUnorderedList" title="Bullets">${icon('ul')}</button>
      <button class="icon-btn" data-cmd="insertOrderedList" title="Numbering">${icon('ol')}</button>
      <button class="icon-btn" data-cmd="formatBlock" data-val="blockquote" title="Quote">${icon('quote')}</button>
      <button class="icon-btn" data-cmd="createLink" title="Insert link (Ctrl+K)">${icon('link')}</button>
      <button class="icon-btn" data-cmd="removeFormat" title="Clear formatting">${icon('clear')}</button>
      <span class="sep"></span>
      <button class="icon-btn" data-c="attach" title="Attach files">${icon('attach')}</button>
    </div>
    <div class="editor-wrap"><div class="editor" contenteditable="true" spellcheck="true" data-placeholder="Write your message…"></div></div>
    <div class="compose-atts"></div>
    <div class="compose-foot">
      <div class="send-group"><button class="btn primary" data-c="send" title="Send (Ctrl+Enter)">${icon('send')}Send</button><button class="btn primary" data-c="sendmenu" title="Send options">${icon('chevron')}</button></div>
      <div class="compose-warn hidden"></div>
      <div class="spacer"></div>
      <label class="check" style="font-size:12.5px;color:var(--muted)"><input type="checkbox" class="toggle" data-f="receipt"> Read receipt</label>
      <button class="icon-btn danger" data-c="discard" title="Discard draft">${icon('trash')}</button>
    </div>
  </div>`);
  $('#compose-layer').appendChild(el);
  c.el = el;
  const editor = $('.editor', el);
  editor.innerHTML = c.html || (`<p><br></p>` + signatureHtml(acctById(c.accountId)));
  for (const k of ['to', 'cc', 'bcc']) setupRecip(c, k, $(`[data-r="${k}"]`, el));
  renderAtts(c);
  const markDirty = () => { c.dirty = true; scheduleDraft(c); updateWarn(c); };
  editor.addEventListener('input', markDirty);
  $('.subject', el).addEventListener('input', e => { c.subject = e.target.value; $('.compose-head h3', el).textContent = c.subject || 'New message'; markDirty(); });
  $('[data-f="from"]', el).onchange = e => {
    const prev = acctById(c.accountId);
    c.accountId = e.target.value;
    const sig = $('.sig', editor);
    const nh = signatureHtml(acctById(c.accountId));
    if (sig) { if (nh) sig.outerHTML = nh; else sig.remove(); }
    else if (nh && prev) editor.insertAdjacentHTML('beforeend', nh);
    markDirty();
    for (const k of ['to', 'cc', 'bcc']) drawChips(c, k);
  };
  $('.fmt-bar', el).addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); });
  $('.fmt-bar', el).addEventListener('click', async e => {
    const b = e.target.closest('[data-cmd]');
    if (!b || b.tagName === 'SELECT' || b.type === 'color') return;
    editor.focus();
    if (b.dataset.cmd === 'createLink') {
      const sel = window.getSelection();
      const range = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
      const url = await promptBox('Insert link', 'URL', 'https://');
      if (!url || url === 'https://') return;
      editor.focus();
      if (range) { sel.removeAllRanges(); sel.addRange(range); }
      if (range && range.collapsed) document.execCommand('insertHTML', false, `<a href="${esc(url)}">${esc(url)}</a>`);
      else document.execCommand('createLink', false, url);
    } else document.execCommand(b.dataset.cmd, false, b.dataset.val || null);
    markDirty();
  });
  $$('.fmt-bar select, .fmt-bar input[type=color]', el).forEach(s => s.addEventListener('change', () => { editor.focus(); document.execCommand(s.dataset.cmd, false, s.value); markDirty(); }));
  editor.addEventListener('keydown', e => {
    if (e.ctrlKey && e.key.toLowerCase() === 'k') { e.preventDefault(); $('[data-cmd="createLink"]', el).click(); }
  });
  editor.addEventListener('paste', e => {
    const html = e.clipboardData.getData('text/html');
    if (html) {
      e.preventDefault();
      const clean = html.replace(/<(script|style|meta|link|iframe|object|embed)[\s\S]*?(<\/\1>|>)/gi, '').replace(/\son\w+\s*=\s*(["']).*?\1/gi, '');
      document.execCommand('insertHTML', false, clean);
    }
  });
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-c]');
    if (!b) return;
    switch (b.dataset.c) {
      case 'cc': $$('[data-row]', el).forEach(r => r.classList.remove('hidden')); b.classList.add('hidden'); break;
      case 'min': el.classList.toggle('min'); el.classList.remove('max'); break;
      case 'max': el.classList.toggle('max'); el.classList.remove('min'); break;
      case 'close': if (c.dirty) saveDraft(c, true); closeCompose(); break;
      case 'discard': discardCompose(c); break;
      case 'attach': pickFiles(c); break;
      case 'send': sendCompose(c); break;
      case 'sendmenu': sendMenu(c, b); break;
    }
  });
  $('.compose-head', el).addEventListener('dblclick', () => { el.classList.toggle('max'); el.classList.remove('min'); });
  // drag and drop attachments
  let dragDepth = 0;
  el.addEventListener('dragenter', e => { if (e.dataTransfer.types.includes('Files')) { dragDepth++; el.classList.add('drag'); } });
  el.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; el.classList.remove('drag'); } });
  el.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
  el.addEventListener('drop', async e => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault(); dragDepth = 0; el.classList.remove('drag');
    const paths = [...e.dataTransfer.files].map(f => api.pathForFile(f)).filter(Boolean);
    if (paths.length) { addAtts(c, await call('file:stat', paths)); }
  });
  el.addEventListener('keydown', e => {
    if (e.ctrlKey && e.key === 'Enter') { e.preventDefault(); sendCompose(c); }
    if (e.key === 'Escape') { e.stopPropagation(); el.classList.add('min'); }
  });
  updateWarn(c);
  setTimeout(() => {
    if (!c.to.length) $('[data-r="to"] input', el).focus();
    else { editor.focus(); const r = document.createRange(); r.setStart(editor, 0); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  }, 40);
}

function normRecip(x) { return typeof x === 'string' ? { name: '', address: x.trim() } : { name: x.name || '', address: (x.address || '').trim() }; }

function setupRecip(c, kind, box) {
  box.innerHTML = '<input type="text" autocomplete="off" spellcheck="false">';
  const inp = $('input', box);
  let ac = null, acItems = [], acIdx = 0;
  const closeAc = () => { if (ac) ac.remove(); ac = null; };
  const commit = (val) => {
    const parts = String(val || inp.value).split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
    for (const p of parts) {
      const m = p.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
      const r = m ? { name: m[1].trim(), address: m[2].trim() } : { name: '', address: p };
      if (!c[kind].some(x => x.address.toLowerCase() === r.address.toLowerCase())) c[kind].push(r);
    }
    inp.value = '';
    closeAc();
    drawChips(c, kind);
    c.dirty = true; updateWarn(c);
  };
  const showAc = debounce(async () => {
    const q = inp.value.trim();
    if (!q) return closeAc();
    acItems = (await quiet('contacts:search', q)) || [];
    if (!acItems.length) return closeAc();
    acIdx = 0;
    closeAc();
    ac = frag(`<div class="ac">${acItems.map((x, i) => `<div data-i="${i}" class="${i === 0 ? 'on' : ''}">${avatar(x)}<div><b>${esc(x.name || x.address)}</b><small>${esc(x.address)}</small></div></div>`).join('')}</div>`);
    ac.addEventListener('mousedown', e => { const d = e.target.closest('[data-i]'); if (d) { e.preventDefault(); const it = acItems[d.dataset.i]; commit(it.name ? `${it.name} <${it.address}>` : it.address); } });
    box.appendChild(ac);
  }, 120);
  inp.addEventListener('input', () => { if (/[,;]$/.test(inp.value)) commit(); else showAc(); });
  inp.addEventListener('keydown', e => {
    if (ac && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      acIdx = (acIdx + (e.key === 'ArrowDown' ? 1 : -1) + acItems.length) % acItems.length;
      $$('[data-i]', ac).forEach((d, i) => d.classList.toggle('on', i === acIdx));
      return;
    }
    if ((e.key === 'Enter' || e.key === 'Tab') && ac && acItems[acIdx]) { e.preventDefault(); const it = acItems[acIdx]; commit(it.name ? `${it.name} <${it.address}>` : it.address); return; }
    if ((e.key === 'Enter' || e.key === 'Tab') && inp.value.trim()) { if (e.key === 'Enter') e.preventDefault(); commit(); return; }
    if (e.key === 'Backspace' && !inp.value && c[kind].length) { c[kind].pop(); drawChips(c, kind); }
    if (e.key === 'Escape' && ac) { e.stopPropagation(); closeAc(); }
  });
  inp.addEventListener('blur', () => setTimeout(() => { if (inp.value.trim()) commit(); closeAc(); }, 150));
  inp.addEventListener('paste', e => { const t = e.clipboardData.getData('text'); if (/[,;\n]/.test(t)) { e.preventDefault(); commit(t); } });
  box.addEventListener('click', e => { if (e.target === box) inp.focus(); });
  drawChips(c, kind);
}

function drawChips(c, kind) {
  const box = $(`[data-r="${kind}"]`, c.el);
  if (!box) return;
  $$('.rchip', box).forEach(x => x.remove());
  const inp = $('input', box);
  const own = ownDomains();
  c[kind].forEach((r, i) => {
    const valid = EMAIL_RE.test(r.address);
    const ext = valid && !own.includes(domainOf(r.address));
    const chip = frag(`<span class="rchip ${valid ? '' : 'invalid'} ${ext ? 'external' : ''}" title="${esc(r.address)}${ext ? ' — external recipient' : ''}">${avatar(r).replace('class="avatar ', 'style="display:none" class="avatar ')}<span>${esc(r.name || r.address)}</span><button title="Remove">${icon('close')}</button></span>`);
    $('button', chip).onclick = () => { c[kind].splice(i, 1); drawChips(c, kind); c.dirty = true; updateWarn(c); };
    box.insertBefore(chip, inp);
  });
}

function updateWarn(c) {
  const w = $('.compose-warn', c.el);
  if (!w) return;
  const all = [...c.to, ...c.cc, ...c.bcc];
  const invalid = all.filter(r => !EMAIL_RE.test(r.address));
  const own = ownDomains();
  const extDomains = [...new Set(all.filter(r => EMAIL_RE.test(r.address) && !own.includes(domainOf(r.address))).map(r => domainOf(r.address)))];
  let msg = '';
  if (invalid.length) msg = `Invalid address: ${invalid[0].address}`;
  else if (extDomains.length > 2) msg = `Sending outside your organization to ${extDomains.length} domains`;
  w.innerHTML = msg ? icon('warn') + esc(msg) : '';
  w.classList.toggle('hidden', !msg);
}

function renderAtts(c) {
  const box = $('.compose-atts', c.el);
  box.innerHTML = '';
  c.attachments.forEach((a, i) => {
    const ch = frag(`<div class="catt">${icon('attach')}<span>${esc(a.name)}</span><small>${fmtSize(a.size)}</small><button class="icon-btn" style="width:24px;height:24px" title="Remove">${icon('close')}</button></div>`);
    $('button', ch).onclick = () => { c.attachments.splice(i, 1); renderAtts(c); c.dirty = true; };
    box.appendChild(ch);
  });
  const total = c.attachments.reduce((s, a) => s + (a.size || 0), 0);
  if (total > 20 * 1048576) toast(`Attachments total ${fmtSize(total)} — many servers reject messages over 20–25 MB`, 'info');
}
function addAtts(c, list) { for (const a of list) if (!c.attachments.some(x => x.path === a.path)) c.attachments.push(a); renderAtts(c); c.dirty = true; scheduleDraft(c); }
async function pickFiles(c) { const files = await call('file:pick'); if (files.length) addAtts(c, files); }

function collect(c) {
  const editor = $('.editor', c.el);
  const html = `<div style="font-family:'Segoe UI',Arial,sans-serif;font-size:14px;line-height:1.5">${editor.innerHTML}</div>`;
  return {
    to: c.to.map(addrStr), cc: c.cc.map(addrStr), bcc: c.bcc.map(addrStr),
    subject: c.subject, html, text: editor.innerText,
    attachments: c.attachments, inReplyTo: c.inReplyTo, references: c.references,
    replyTo: c.replyTo, forward: c.forward, draftUid: c.draftUid,
    requestReceipt: $('[data-f="receipt"]', c.el).checked,
  };
}

const scheduleDraft = debounce(c => { if (S.compose === c && c.dirty) saveDraft(c); }, 12000);
async function saveDraft(c, announce = false) {
  if (!c.to.length && !c.subject && !$('.editor', c.el).innerText.trim()) return;
  const status = $('.compose-head .status', c.el);
  if (status) status.textContent = 'Saving…';
  try {
    const d = collect(c);
    const r = await api.invoke('mail:saveDraft', c.accountId, { ...d, previousDraft: c.draftUid ? { uid: c.draftUid } : null });
    c.draftUid = r.uid;
    c.dirty = false;
    if (status) status.textContent = 'Draft saved ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (announce) toast('Draft saved');
    loadFolders(c.accountId);
  } catch (e) {
    if (status) status.textContent = 'Draft not saved';
    if (announce) toast('Could not save draft: ' + cleanErr(e.message), 'err');
  }
}

function closeCompose() {
  if (S.compose && S.compose.el) S.compose.el.remove();
  S.compose = null;
}
async function discardCompose(c) {
  if (c.dirty || c.draftUid) {
    if (!await confirmBox('Discard draft?', 'This message will be deleted.', 'Discard', true)) return;
  }
  if (c.draftUid) quiet('mail:deleteDraft', c.accountId, c.draftUid).then(() => loadFolders(c.accountId));
  closeCompose();
}

async function validateForSend(c) {
  const all = [...c.to, ...c.cc, ...c.bcc];
  if (!all.length) { toast('Add at least one recipient', 'err'); return false; }
  const bad = all.find(r => !EMAIL_RE.test(r.address));
  if (bad) { toast(`"${bad.address}" isn't a valid email address`, 'err'); return false; }
  const text = $('.editor', c.el).innerText;
  const fresh = text.split(/\n(?:On .+ wrote:|-{5,} Forwarded)/)[0];
  if (!c.attachments.length && /\b(attach(ed|ment|ments)?|enclosed|see the file)\b/i.test(fresh)) {
    if (!await confirmBox('Forgot an attachment?', 'Your message mentions an attachment, but nothing is attached.', 'Send anyway')) return false;
  }
  if (!c.subject.trim()) {
    if (!await confirmBox('No subject', 'Send this message without a subject?', 'Send anyway')) return false;
  }
  return true;
}

async function sendCompose(c) {
  if (!await validateForSend(c)) return;
  const d = collect(c);
  const acctId = c.accountId;
  const delay = Math.max(0, Number(S.settings.undoSendSeconds) || 0);
  const snapshot = { ...c, html: $('.editor', c.el).innerHTML, el: null };
  closeCompose();
  let cancelled = false;
  const doSend = async () => {
    if (cancelled) return;
    const t = toast('Sending…', 'info', { ms: 60000 });
    try {
      await api.invoke('mail:send', acctId, d);
      t.dismiss();
      toast('Message sent');
      if (d.replyTo) { const m = S.list.find(x => x.accountId === acctId && x.folder === d.replyTo.folder && x.uid === d.replyTo.uid); if (m) { m.answered = true; renderList(); } }
      loadFolders(acctId);
    } catch (e) {
      t.dismiss();
      toast('Send failed: ' + cleanErr(e.message), 'err', { ms: 10000 });
      openCompose({ ...snapshot, dirty: true });
    }
  };
  if (!delay) return doSend();
  const t = toast(`Sending in ${delay}s`, 'info', { ms: delay * 1000 + 200, action: 'Undo', onAction: () => { cancelled = true; openCompose({ ...snapshot, dirty: true }); toast('Send cancelled — back to draft', 'info'); } });
  let left = delay;
  const iv = setInterval(() => { left--; const tt = $('.t', t); if (tt) tt.textContent = `Sending in ${left}s`; if (left <= 0) clearInterval(iv); }, 1000);
  setTimeout(() => { clearInterval(iv); t.dismiss(); doSend(); }, delay * 1000);
}

function sendMenu(c, anchor) {
  const now = new Date();
  const tomorrow8 = new Date(now); tomorrow8.setDate(now.getDate() + 1); tomorrow8.setHours(8, 0, 0, 0);
  const mon8 = new Date(now); mon8.setDate(now.getDate() + ((8 - now.getDay()) % 7 || 7)); mon8.setHours(8, 0, 0, 0);
  const sched = async when => {
    if (!await validateForSend(c)) return;
    const d = collect(c);
    await call('mail:schedule', c.accountId, d, when.getTime());
    if (c.draftUid) quiet('mail:deleteDraft', c.accountId, c.draftUid);
    closeCompose();
    toast(`Scheduled for ${fmtFull(when)}`);
    refreshScheduledCount();
  };
  const r = anchor.getBoundingClientRect();
  openMenu(r.left, r.top - 180, [
    { label: `In 1 hour`, icon: 'snooze', run: () => sched(new Date(now.getTime() + 3600e3)) },
    { label: `Tomorrow 8:00 AM`, icon: 'snooze', run: () => sched(tomorrow8) },
    { label: `Monday 8:00 AM`, icon: 'snooze', run: () => sched(mon8) },
    { label: 'Pick date & time…', icon: 'snooze', run: () => {
      const body = frag(`<div><div class="field"><label>Send at</label><input type="datetime-local" class="input"></div><div class="hint">Maypen Mail must be running (it can stay in the system tray) for scheduled messages to go out.</div></div>`);
      const m = modal({ title: 'Schedule send', body, foot: [btn('Cancel', '', () => m.close()), btn('Schedule', 'primary', () => { const v = $('input', body).value; if (!v) return; const d = new Date(v); if (d <= new Date()) return toast('Pick a time in the future', 'err'); m.close(); sched(d); })] });
    } },
    '-',
    { label: 'Save draft now', icon: 'drafts', run: () => saveDraft(c, true) },
  ]);
}

async function refreshScheduledCount() {
  const l = (await quiet('scheduled:list')) || [];
  const b = $('#sched-count');
  b.textContent = l.length;
  b.classList.toggle('hidden', !l.length);
}

async function openScheduled() {
  const [sched, snz] = await Promise.all([call('scheduled:list'), call('snoozed:list')]);
  const body = frag(`<div><div class="section-title">Scheduled to send</div><div class="list-plain" id="sl"></div><div class="section-title">Snoozed</div><div class="list-plain" id="zl"></div></div>`);
  const sl = $('#sl', body), zl = $('#zl', body);
  if (!sched.length) sl.innerHTML = '<div class="hint">Nothing scheduled. Use the arrow next to Send to schedule a message.</div>';
  for (const s of sched.sort((a, b) => a.sendAt - b.sendAt)) {
    const it = frag(`<div class="item">${icon('send')}<div class="grow"><b>${esc(s.draft.subject || '(no subject)')}</b><span>To ${esc((s.draft.to || []).join(', '))} · ${fmtFull(s.sendAt)}${s.error ? ' · last error: ' + esc(s.error) : ''}</span></div></div>`);
    it.appendChild(btn('Edit', '', async () => { await call('scheduled:cancel', s.id); m.close(); openCompose({ accountId: s.accountId, ...s.draft, to: s.draft.to, html: s.draft.html.replace(/^<div[^>]*>|<\/div>$/g, ''), dirty: true }); refreshScheduledCount(); }));
    it.appendChild(btn('Cancel', 'danger', async () => { await call('scheduled:cancel', s.id); it.remove(); refreshScheduledCount(); }));
    sl.appendChild(it);
  }
  if (!snz.length) zl.innerHTML = '<div class="hint">No snoozed messages.</div>';
  for (const s of snz.sort((a, b) => a.until - b.until)) {
    zl.appendChild(frag(`<div class="item">${icon('snooze')}<div class="grow"><b>${esc(s.summary?.subject || '(no subject)')}</b><span>${esc(s.summary?.from?.name || s.summary?.from?.address || '')} · returns ${fmtFull(s.until)}</span></div></div>`));
  }
  const m = modal({ title: 'Scheduled & snoozed', body, foot: false });
}

/* ---------------- settings & accounts ---------------- */
const PRESETS = {
  ionos: { label: 'IONOS', imap: { host: 'imap.ionos.com', port: 993, security: 'ssl' }, smtp: { host: 'smtp.ionos.com', port: 465, security: 'ssl' }, note: 'Use your full email address as the username. If port 465 is blocked on your network, switch SMTP to 587 / STARTTLS.' },
  gmail: { label: 'Gmail', imap: { host: 'imap.gmail.com', port: 993, security: 'ssl' }, smtp: { host: 'smtp.gmail.com', port: 465, security: 'ssl' }, note: 'Gmail requires 2-Step Verification and an App Password (Google Account → Security → App passwords).' },
  outlook: { label: 'Microsoft 365', imap: { host: 'outlook.office365.com', port: 993, security: 'ssl' }, smtp: { host: 'smtp.office365.com', port: 587, security: 'starttls' }, note: 'Your admin must allow IMAP/SMTP AUTH. Personal Outlook.com accounts may require OAuth and might not accept passwords.' },
  yahoo: { label: 'Yahoo', imap: { host: 'imap.mail.yahoo.com', port: 993, security: 'ssl' }, smtp: { host: 'smtp.mail.yahoo.com', port: 465, security: 'ssl' }, note: 'Generate an app password in Yahoo Account Security.' },
  icloud: { label: 'iCloud', imap: { host: 'imap.mail.me.com', port: 993, security: 'ssl' }, smtp: { host: 'smtp.mail.me.com', port: 587, security: 'starttls' }, note: 'Use an app-specific password from appleid.apple.com.' },
  custom: { label: 'Other / custom', imap: { host: '', port: 993, security: 'ssl' }, smtp: { host: '', port: 465, security: 'ssl' }, note: 'Enter the IMAP and SMTP details from your email provider.' },
};
function guessPreset(email) {
  const d = domainOf(email);
  if (/^(gmail|googlemail)\.com$/.test(d)) return 'gmail';
  if (/^(outlook|hotmail|live|msn)\.(com|ca)$/.test(d)) return 'outlook';
  if (/^yahoo\./.test(d)) return 'yahoo';
  if (/^(icloud|me|mac)\.com$/.test(d)) return 'icloud';
  return null;
}

function openAccountEditor(existing, onDone) {
  const a = existing ? JSON.parse(JSON.stringify(existing)) : { imap: { ...PRESETS.ionos.imap }, smtp: { ...PRESETS.ionos.smtp }, smtpSameAuth: true, saveSent: true, color: PALETTE[S.accounts.length % PALETTE.length] };
  let preset = existing ? (Object.keys(PRESETS).find(k => PRESETS[k].imap.host === a.imap.host) || 'custom') : 'ionos';
  const secSel = (name, v) => `<select class="input" data-k="${name}"><option value="ssl" ${v === 'ssl' ? 'selected' : ''}>SSL/TLS</option><option value="starttls" ${v === 'starttls' ? 'selected' : ''}>STARTTLS</option><option value="none" ${v === 'none' ? 'selected' : ''}>None (insecure)</option></select>`;
  const body = frag(`<div>
    <div class="label" style="margin-bottom:8px">Provider</div>
    <div class="preset-grid">${Object.entries(PRESETS).map(([k, p]) => `<button class="preset ${k === preset ? 'active' : ''}" data-p="${k}">${p.label}</button>`).join('')}</div>
    <div class="banner" id="pnote" style="margin:0 0 16px">${icon('info')}<div></div></div>
    <div class="row"><div class="field"><label>Email address</label><input class="input" data-k="email" placeholder="admin@maypencs.net" value="${esc(a.email || '')}"></div>
    <div class="field"><label>Your name (shown to recipients)</label><input class="input" data-k="displayName" placeholder="Maypen Cybersecurity" value="${esc(a.displayName || '')}"></div></div>
    <div class="row"><div class="field"><label>Password</label><input class="input" type="password" data-k="imapPassword" placeholder="${existing && existing.hasPassword ? '•••••••• (unchanged)' : ''}"></div>
    <div class="field"><label>Account label</label><input class="input" data-k="name" placeholder="Business" value="${esc(a.name || '')}"></div></div>
    <div class="section-title">Incoming mail (IMAP)</div>
    <div class="row"><div class="field"><label>Server</label><input class="input" data-k="imap.host" value="${esc(a.imap.host)}"></div><div class="field narrow"><label>Port</label><input class="input" data-k="imap.port" value="${esc(a.imap.port)}"></div><div class="field narrow"><label>Security</label>${secSel('imap.security', a.imap.security)}</div></div>
    <div class="field"><label>Username <span class="muted">(usually your full email)</span></label><input class="input" data-k="imap.user" placeholder="same as email" value="${esc(a.imap.user || '')}"></div>
    <div class="section-title">Outgoing mail (SMTP)</div>
    <div class="row"><div class="field"><label>Server</label><input class="input" data-k="smtp.host" value="${esc(a.smtp.host)}"></div><div class="field narrow"><label>Port</label><input class="input" data-k="smtp.port" value="${esc(a.smtp.port)}"></div><div class="field narrow"><label>Security</label>${secSel('smtp.security', a.smtp.security)}</div></div>
    <label class="check"><input type="checkbox" class="toggle" data-k="smtpSameAuth" ${a.smtpSameAuth !== false ? 'checked' : ''}> Use the same username and password for sending</label>
    <div class="row ${a.smtpSameAuth !== false ? 'hidden' : ''}" id="smtpauth"><div class="field"><label>SMTP username</label><input class="input" data-k="smtp.user" value="${esc(a.smtp.user || '')}"></div><div class="field"><label>SMTP password</label><input class="input" type="password" data-k="smtpPassword"></div></div>
    <div class="section-title">Options</div>
    <label class="check"><input type="checkbox" class="toggle" data-k="saveSent" ${a.saveSent !== false ? 'checked' : ''}> Save a copy of sent messages to the Sent folder</label>
    <div class="field" style="margin-top:8px"><label>Signature</label><textarea class="input" data-k="signature" placeholder="Your Name&#10;Maypen Cybersecurity · maypencs.net&#10;@MaypenCS">${esc(a.signature || '')}</textarea><div class="hint">Plain text, or HTML for a formatted signature.</div></div>
    <div class="row"><div class="field"><label>Account color</label><input type="color" class="input" data-k="color" value="${esc(a.color || '#B6FF3B')}" style="padding:3px;height:36px"></div><div></div></div>
    <div id="test-out"></div>
  </div>`);
  const setNote = () => { $('#pnote div', body).textContent = PRESETS[preset].note; };
  setNote();
  const val = k => { const el = $(`[data-k="${k}"]`, body); return el.type === 'checkbox' ? el.checked : el.value.trim(); };
  const setVal = (k, v) => { const el = $(`[data-k="${k}"]`, body); if (el) el.value = v; };
  $$('.preset', body).forEach(b => b.onclick = () => {
    preset = b.dataset.p;
    $$('.preset', body).forEach(x => x.classList.toggle('active', x === b));
    const p = PRESETS[preset];
    if (preset === 'custom') { const d = domainOf(val('email')); setVal('imap.host', d ? 'imap.' + d : ''); setVal('smtp.host', d ? 'smtp.' + d : ''); }
    else { setVal('imap.host', p.imap.host); setVal('smtp.host', p.smtp.host); }
    setVal('imap.port', p.imap.port); setVal('imap.security', p.imap.security);
    setVal('smtp.port', p.smtp.port); setVal('smtp.security', p.smtp.security);
    setNote();
  });
  $('[data-k="email"]', body).addEventListener('change', () => {
    const g = guessPreset(val('email'));
    if (!existing && g && g !== preset) $(`.preset[data-p="${g}"]`, body).click();
    if (!val('name')) setVal('name', domainOf(val('email')).split('.')[0].replace(/^\w/, c => c.toUpperCase()));
  });
  $('[data-k="smtpSameAuth"]', body).onchange = e => $('#smtpauth', body).classList.toggle('hidden', e.target.checked);
  $('[data-k="imap.security"]', body).onchange = e => setVal('imap.port', e.target.value === 'ssl' ? 993 : 143);
  $('[data-k="smtp.security"]', body).onchange = e => setVal('smtp.port', e.target.value === 'ssl' ? 465 : 587);

  const gather = () => ({
    id: existing ? existing.id : undefined,
    email: val('email'), displayName: val('displayName'), name: val('name') || val('email'),
    imapPassword: val('imapPassword'), smtpPassword: val('smtpPassword'),
    imap: { host: val('imap.host'), port: Number(val('imap.port')), security: val('imap.security'), user: val('imap.user') || val('email') },
    smtp: { host: val('smtp.host'), port: Number(val('smtp.port')), security: val('smtp.security'), user: val('smtp.user') },
    smtpSameAuth: val('smtpSameAuth'), saveSent: val('saveSent'), signature: $('[data-k="signature"]', body).value, color: val('color'),
  });
  const validate = d => {
    if (!EMAIL_RE.test(d.email)) return 'Enter a valid email address';
    if (!d.imap.host || !d.smtp.host) return 'IMAP and SMTP servers are required';
    if (!existing && !d.imapPassword) return 'Enter your password';
    return null;
  };
  const runTest = async () => {
    const d = gather();
    const err = validate(d);
    if (err) { toast(err, 'err'); return null; }
    const out = $('#test-out', body);
    out.innerHTML = `<div class="test-result"><div>${'<div class="spinner" style="width:17px;height:17px;border-width:2px"></div>'}<span>Testing IMAP and SMTP connections…</span></div></div>`;
    try {
      const r = await api.invoke('accounts:test', d);
      out.innerHTML = `<div class="test-result">${['imap', 'smtp'].map(k => `<div class="${r[k].ok ? 'ok' : 'bad'}">${icon(r[k].ok ? 'check' : 'warn')}<div><b>${k.toUpperCase()}</b> — ${esc(r[k].detail)}</div></div>`).join('')}</div>`;
      return r;
    } catch (e) {
      out.innerHTML = `<div class="test-result"><div class="bad">${icon('warn')}<div>${esc(cleanErr(e.message))}</div></div></div>`;
      return null;
    }
  };
  const save = async () => {
    const d = gather();
    const err = validate(d);
    if (err) return toast(err, 'err');
    saveBtn.disabled = true;
    const r = await runTest();
    saveBtn.disabled = false;
    if (!r) return;
    if (!r.imap.ok || !r.smtp.ok) {
      if (!await confirmBox('Connection problem', 'One or both connections failed. Save this account anyway?', 'Save anyway')) return;
    }
    const acct = await call('accounts:save', d);
    m.close();
    S.accounts = await call('accounts:list');
    toast(existing ? 'Account updated' : `${acct.email} added`);
    await loadFolders(acct.id, true);
    if (!existing) selectView(S.accounts.length > 1 ? 'unified' : acct.id, 'INBOX');
    onDone && onDone();
  };
  const saveBtn = btn(existing ? 'Save' : 'Add account', 'primary', save);
  const m = modal({
    title: existing ? `Edit ${existing.email}` : 'Add email account', body,
    foot: [existing ? btn('Remove account', 'danger', async () => {
      if (!await confirmBox('Remove account', `Remove <b>${esc(existing.email)}</b> from Maypen Mail? Your mail stays on the server.`, 'Remove', true)) return;
      await call('accounts:remove', existing.id);
      m.close();
      S.accounts = await call('accounts:list');
      delete S.folders[existing.id];
      selectView(S.accounts.length > 1 ? 'unified' : (S.accounts[0] ? S.accounts[0].id : 'unified'), 'INBOX');
      onDone && onDone();
    }) : null, frag('<div class="spacer"></div>'), btn('Test connection', '', runTest), btn('Cancel', '', () => m.close()), saveBtn].filter(Boolean),
  });
  m.querySelector('.modal').style.width = 'min(640px, 94vw)';
  setTimeout(() => $('[data-k="email"]', body).focus(), 40);
}

async function openSettings(tab = 'general') {
  const info = await quiet('app:info') || {};
  const body = frag(`<div class="settings"><div class="settings-nav">
    <button class="nav-item" data-t="general">${icon('globe')}<span class="label">General</span></button>
    <button class="nav-item" data-t="accounts">${icon('user')}<span class="label">Accounts</span></button>
    <button class="nav-item" data-t="security">${icon('shield')}<span class="label">Security &amp; privacy</span></button>
    <button class="nav-item" data-t="shortcuts">${icon('code')}<span class="label">Shortcuts</span></button>
    <button class="nav-item" data-t="about">${icon('info')}<span class="label">About</span></button>
  </div><div class="settings-content"></div></div>`);
  const content = $('.settings-content', body);
  const tog = (k, label, hint = '') => `<label class="check"><input type="checkbox" class="toggle" data-s="${k}" ${S.settings[k] ? 'checked' : ''}><span>${label}${hint ? `<div class="hint">${hint}</div>` : ''}</span></label>`;
  const tabs = {
    general: () => `<div class="section-title">Reading</div>
      <div class="row"><div class="field"><label>List density</label><select class="input" data-s="density"><option value="comfortable" ${S.settings.density === 'comfortable' ? 'selected' : ''}>Comfortable</option><option value="compact" ${S.settings.density === 'compact' ? 'selected' : ''}>Compact</option></select></div><div></div></div>
      ${tog('showSnippets', 'Show message previews in the list')}
      ${tog('darkEmails', 'Dark reading mode for HTML emails', 'Inverts bright newsletters to match the dark theme.')}
      <div class="section-title">Sending</div>
      <div class="row"><div class="field"><label>Undo send window</label><select class="input" data-s="undoSendSeconds">${[0, 5, 8, 10, 20, 30].map(n => `<option value="${n}" ${Number(S.settings.undoSendSeconds) === n ? 'selected' : ''}>${n ? n + ' seconds' : 'Off'}</option>`).join('')}</select></div><div></div></div>
      <div class="section-title">Notifications &amp; startup</div>
      ${tog('notifications', 'Desktop notifications for new mail')}
      ${tog('notificationSound', 'Play notification sound')}
      ${tog('minimizeToTray', 'Keep running in the system tray when closed', 'Needed for push notifications, snooze and scheduled send.')}
      ${tog('startWithWindows', 'Start with Windows')}
      ${tog('startMinimized', 'Start minimized to tray')}
      <div class="row" style="margin-top:8px"><div class="field"><label>Background check interval</label><select class="input" data-s="pollMinutes">${[1, 2, 5, 10, 15, 30].map(n => `<option value="${n}" ${Number(S.settings.pollMinutes) === n ? 'selected' : ''}>Every ${n} min</option>`).join('')}</select><div class="hint">Inboxes also receive instant push via IMAP IDLE.</div></div><div></div></div>
      <div class="section-title">Default email app</div>
      <button class="btn" id="set-default">${icon('send')} Register for mailto: links</button>
      <div class="hint" style="margin-top:6px">Then choose Maypen Mail under Windows Settings → Apps → Default apps → Email.</div>`,
    accounts: () => `<div class="section-title">Email accounts</div><div id="acct-list"></div><button class="btn primary" id="acct-add" style="margin-top:8px">${icon('plus')} Add account</button>`,
    security: () => `<div class="section-title">Maypen Shield</div>
      <div class="banner" style="margin:0 0 12px">${icon('shieldCheck')}<div>Every message is checked for SPF/DKIM/DMARC results, display-name spoofing, Reply-To hijacking, lookalike and punycode domains, deceptive or IP-based links, URL shorteners, dangerous or double-extension attachments, macro documents and pressure language.</div></div>
      ${tog('linkConfirm', 'Confirm before opening links', 'Shows the real destination before your browser opens. Deceptive links always ask.')}
      <div class="section-title">Privacy</div>
      ${tog('loadRemoteImages', 'Load remote images automatically', 'Off blocks tracking pixels and read-receipts hidden in images. Recommended: off.')}
      <div class="field" style="margin-top:8px"><label>Senders allowed to load images</label><div id="trusted" class="list-plain"></div></div>
      <div class="section-title">Credential storage</div>
      <div class="hint">Passwords are encrypted with Windows Data Protection (DPAPI), tied to your Windows user account, and never leave this PC except to log in to your mail server over TLS.</div>
      <div style="margin-top:10px"><button class="btn" id="open-data">${icon('folder')} Open data folder</button></div>`,
    shortcuts: () => `<div class="section-title">Keyboard shortcuts</div><div class="kbd-hints" style="display:grid;grid-template-columns:120px 1fr;gap:8px 12px;font-size:13px">
      ${[['C', 'New message'], ['R', 'Reply'], ['A', 'Reply all'], ['F', 'Forward'], ['E', 'Archive'], ['Del / #', 'Delete'], ['!', 'Report junk'], ['S', 'Flag / unflag'], ['U', 'Toggle read / unread'], ['V', 'Move to folder'], ['B', 'Snooze'], ['J / ↓', 'Next message'], ['K / ↑', 'Previous message'], ['X', 'Select message'], ['Ctrl+A', 'Select all'], ['/', 'Search'], ['F5', 'Refresh'], ['Ctrl+Enter', 'Send (in compose)'], ['Ctrl+K', 'Insert link'], ['Esc', 'Close / clear']].map(([k, v]) => `<span><kbd>${k}</kbd></span><span>${v}</span>`).join('')}</div>`,
    about: () => `<div class="about"><img src="${MARK}" alt=""><h2>maypen <span style="color:var(--lime)">mail</span></h2><div class="sub">MAYPEN CYBERSECURITY</div><p class="muted" style="margin-top:16px">Version ${esc(info.version || '')}<br>maypencs.net · @MaypenCS</p><p class="hint">Data folder: ${esc(info.dataDir || '')}</p></div>`,
  };
  const show = t => {
    $$('.settings-nav .nav-item', body).forEach(b => b.classList.toggle('active', b.dataset.t === t));
    content.innerHTML = tabs[t]();
    $$('[data-s]', content).forEach(el => el.addEventListener('change', async () => {
      const v = el.type === 'checkbox' ? el.checked : (/^\d+$/.test(el.value) ? Number(el.value) : el.value);
      S.settings = await call('settings:set', { [el.dataset.s]: v });
      applySettings();
    }));
    if (t === 'accounts') {
      const list = $('#acct-list', content);
      for (const a of S.accounts) {
        const it = frag(`<div class="acct-card">${avatar({ name: a.name, address: a.email })}<div class="info"><b>${esc(a.name || a.email)}</b><span>${esc(a.email)} · ${esc(a.imap.host)}</span></div></div>`);
        it.appendChild(btn('Edit', '', () => openAccountEditor(a, () => show('accounts'))));
        list.appendChild(it);
      }
      if (!S.accounts.length) list.innerHTML = '<div class="hint">No accounts yet.</div>';
      $('#acct-add', content).onclick = () => openAccountEditor(null, () => show('accounts'));
    }
    if (t === 'security') {
      const tl = $('#trusted', content);
      const draw = () => {
        tl.innerHTML = '';
        if (!(S.settings.trustedSenders || []).length) tl.innerHTML = '<div class="hint">None yet — use "Always from sender" on a message.</div>';
        for (const s of S.settings.trustedSenders || []) {
          const it = frag(`<div class="item"><div class="grow">${esc(s)}</div></div>`);
          it.appendChild(btn('Remove', 'ghost', async () => { S.settings = await call('settings:set', { trustedSenders: S.settings.trustedSenders.filter(x => x !== s) }); draw(); }));
          tl.appendChild(it);
        }
      };
      draw();
      $('#open-data', content).onclick = () => quiet('app:openData');
    }
    if (t === 'general') $('#set-default', content).onclick = async () => { await call('app:setDefaultMail'); toast('Registered. Pick Maypen Mail in Windows default apps.'); };
  };
  $$('.settings-nav .nav-item', body).forEach(b => b.onclick = () => show(b.dataset.t));
  const m = modal({ title: 'Settings', body, wide: true, foot: false });
  $('.modal-body', m).style.padding = '0';
  $('.modal-body', m).style.display = 'flex';
  show(tab);
}

function applySettings() {
  document.body.classList.toggle('density-compact', S.settings.density === 'compact');
  document.body.classList.toggle('no-snippets', !S.settings.showSnippets);
}

/* ---------------- search ---------------- */
const runSearch = debounce(async () => {
  const q = $('#search').value.trim();
  S.query = q;
  if (!q) { S.serverSearch = false; loadList({ reset: true }); return; }
  renderList(); // instant local filter
  if (q.length < 2) return;
  const token = ++S.token;
  $('#btn-refresh').classList.add('spin');
  try {
    const res = await api.invoke('mail:search', S.view.acct, S.view.folder, q);
    if (token !== S.token || S.query !== q) return;
    S.serverSearch = true;
    S.list = res;
    S.hasMore = false;
    renderList();
  } catch (e) { toast('Search failed: ' + cleanErr(e.message), 'err'); }
  finally { $('#btn-refresh').classList.remove('spin'); }
}, 450);
$('#search').addEventListener('input', runSearch);
$('#search').addEventListener('keydown', e => { if (e.key === 'Escape') { $('#search').value = ''; runSearch(); $('#list').focus(); } });

/* ---------------- keyboard ---------------- */
function navMessage(dir) {
  const vis = visibleList();
  if (!vis.length) return;
  let idx = vis.findIndex(m => m.key === S.selected);
  idx = idx < 0 ? 0 : Math.max(0, Math.min(vis.length - 1, idx + dir));
  openMessage(vis[idx].key);
}
function handleKey(e) {
  const t = e.target;
  const typing = t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));
  if (e.key === 'F5') { e.preventDefault(); refreshAll(); return; }
  if (e.key === 'Escape') {
    if (!$('#menu').classList.contains('hidden')) return closeMenu();
    const bd = $$('#modal-layer .backdrop').pop();
    if (bd) return bd.close();
    if (S.checked.size) { S.checked.clear(); renderList(); }
    return;
  }
  if (typing || $('#modal-layer').children.length) return;
  if (e.ctrlKey && e.key.toLowerCase() === 'a') { e.preventDefault(); visibleList().forEach(m => S.checked.add(m.key)); renderList(); return; }
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  const m = S.message;
  const sel = S.checked.size ? [...S.checked] : (S.selected ? [S.selected] : []);
  const k = e.key;
  const map = {
    c: () => openCompose(), '/': () => $('#search').focus(), '?': () => openSettings('shortcuts'),
    j: () => navMessage(1), ArrowDown: () => navMessage(1), k: () => navMessage(-1), ArrowUp: () => navMessage(-1),
    r: () => m && replyTo('reply'), a: () => m && replyTo('replyAll'), f: () => m && replyTo('forward'),
    e: () => sel.length && rowAction('archive', sel), Delete: () => sel.length && rowAction('delete', sel), '#': () => sel.length && rowAction('delete', sel),
    '!': () => sel.length && rowAction('junk', sel),
    s: () => sel.length && setFlagKeys(sel, 'flagged', !msgByKey(sel[0])?.flagged),
    u: () => sel.length && setFlagKeys(sel, 'seen', !msgByKey(sel[0])?.seen),
    v: () => sel.length && movePicker(sel), b: () => S.selected && snoozePicker(S.selected),
    x: () => S.selected && toggleCheck(S.selected),
  };
  const fn = map[k] || map[k.toLowerCase()];
  if (fn) { e.preventDefault(); fn(); }
}
document.addEventListener('keydown', handleKey);

/* ---------------- misc wiring ---------------- */
$('#btn-compose').onclick = () => openCompose();
$('#btn-settings').onclick = () => openSettings();
$('#btn-scheduled').onclick = () => openScheduled();
$('#btn-refresh').onclick = () => refreshAll();
$('#btn-list-more').onclick = e => {
  if (S.view.acct === 'unified') return menuAt(e.currentTarget, [{ label: 'Mark all inboxes read', icon: 'check', run: async () => { for (const a of S.accounts) await call('mail:markAllRead', a.id, 'INBOX'); S.list.forEach(m => { m.seen = true; }); renderList(); S.accounts.forEach(a => loadFolders(a.id)); } }]);
  const f = folderMeta(S.view.acct, S.view.folder);
  if (f) menuAt(e.currentTarget, folderMenu(S.view.acct, f));
};
$('#filters').addEventListener('click', e => {
  const c = e.target.closest('.chip');
  if (!c) return;
  S.filter = c.dataset.filter;
  $$('#filters .chip').forEach(x => x.classList.toggle('active', x === c));
  renderList();
});

// resizable list pane
(() => {
  const saved = Number(localStorage.getItem('listW'));
  if (saved) document.documentElement.style.setProperty('--list-w', saved + 'px');
  const rz = $('#resizer');
  rz.addEventListener('mousedown', e => {
    e.preventDefault();
    rz.classList.add('drag');
    const start = e.clientX, w0 = $('#listpane').offsetWidth;
    const mv = ev => { const w = Math.max(300, Math.min(innerWidth - 640, w0 + ev.clientX - start)); document.documentElement.style.setProperty('--list-w', w + 'px'); localStorage.setItem('listW', w); };
    const up = () => { rz.classList.remove('drag'); removeEventListener('mousemove', mv); removeEventListener('mouseup', up); };
    addEventListener('mousemove', mv); addEventListener('mouseup', up);
  });
})();

async function refreshAll(silent = false) {
  S.accounts.forEach(a => loadFolders(a.id, true));
  if (!S.serverSearch) await loadList({ reset: !silent, silent });
}

function updateNetDot() {
  const vals = S.accounts.map(a => S.online[a.id]);
  const d = $('#net-status');
  d.className = 'net-dot ' + (vals.length && vals.every(v => v === true) ? 'on' : vals.some(v => v === false) ? 'off' : '');
  d.title = vals.length ? S.accounts.map(a => `${a.email}: ${S.online[a.id] === true ? 'connected (push)' : S.online[a.id] === false ? 'offline, retrying' : 'connecting'}`).join('\n') : 'No accounts';
}

/* ---------------- live events ---------------- */
api.on('mail:new', ({ accountId, messages }) => {
  bumpUnread(accountId, 'INBOX', messages.length);
  const inView = S.view.acct === 'unified' || (S.view.acct === accountId && /^inbox$/i.test(S.view.folder));
  if (inView && !S.serverSearch) {
    const keys = new Set(S.list.map(m => m.key));
    const fresh = messages.filter(m => !keys.has(m.key));
    if (fresh.length) { S.list = [...fresh, ...S.list].sort((a, b) => b.date - a.date); renderList(); }
  }
  loadFolders(accountId);
});
api.on('mail:changed', debounce(({ accountId, folder }) => {
  if ((S.view.acct === accountId || S.view.acct === 'unified') && (folder === S.view.folder || S.view.acct === 'unified') && !S.serverSearch) loadList({ silent: true });
}, 1500));
api.on('mail:refresh', () => refreshAll(true));
api.on('mail:poll', () => { if (!S.loading && !S.serverSearch && !S.page) refreshAll(true); });
api.on('acct:status', ({ id, online }) => { S.online[id] = online; renderNav(); updateNetDot(); });
api.on('open:message', async m => {
  if (!(S.view.acct === 'unified' || (S.view.acct === m.accountId && S.view.folder === m.folder))) {
    S.view = { acct: m.accountId, folder: m.folder };
    renderNav();
    await loadList({ reset: true });
  }
  if (!msgByKey(m.key)) { S.list.unshift(m); renderList(); }
  openMessage(m.key);
});
api.on('compose:new', () => openCompose());
api.on('compose:mailto', d => { if (d) openCompose({ to: d.to, cc: d.cc, bcc: d.bcc, subject: d.subject, html: d.body ? esc(d.body).replace(/\n/g, '<br>') + '<br>' + signatureHtml(acctById(S.view.acct !== 'unified' ? S.view.acct : S.accounts[0]?.id)) : '' }); });
api.on('toast', t => toast(t.text, t.kind));
api.on('scheduled:changed', refreshScheduledCount);

/* ---------------- boot ---------------- */
(async function boot() {
  S.settings = (await quiet('settings:get')) || {};
  applySettings();
  S.accounts = (await quiet('accounts:list')) || [];
  for (const a of S.accounts) if (a.online != null) S.online[a.id] = a.online;
  renderNav();
  updateNetDot();
  refreshScheduledCount();
  if (!S.accounts.length) { showWelcome(); return; }
  S.view = { acct: S.accounts.length > 1 ? 'unified' : S.accounts[0].id, folder: 'INBOX' };
  showReaderEmpty();
  loadList({ reset: true });
  await Promise.all(S.accounts.map(a => loadFolders(a.id)));
})();
