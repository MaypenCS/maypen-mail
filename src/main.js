'use strict';
const { app, BrowserWindow, ipcMain, safeStorage, shell, dialog, Notification, Tray, Menu, nativeImage, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const Store = require('./lib/store');
const { AccountConnection, testAccount } = require('./lib/mail');
const { analyze, sanitizeEmailHtml, domainOf } = require('./lib/security');

const APP_ID = 'net.maypencs.mail';
const ASSETS = path.join(__dirname, '..', 'assets');

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
app.setAppUserModelId(APP_ID);
nativeTheme.themeSource = 'dark';

let win = null;
let tray = null;
let store = null;
let quitting = false;
const conns = new Map();          // accountId -> AccountConnection
const attCache = new Map();       // key -> { filename, contentType, content }
const online = new Map();
let pendingMailto = null;

// ---------- helpers ----------
function send(ch, payload) { if (win && !win.isDestroyed()) win.webContents.send(ch, payload); }

function conn(id) {
  if (conns.has(id)) return conns.get(id);
  const acct = store.account(id);
  if (!acct) throw new Error('Unknown account');
  const c = new AccountConnection(acct, store.secrets(acct));
  conns.set(id, c);
  return c;
}

async function resetConn(id) {
  const c = conns.get(id);
  conns.delete(id);
  if (c) await c.stop();
}

function startWatchers() {
  for (const a of store.accounts()) {
    const c = conn(a.id);
    if (c._watchStarted) continue;
    c._watchStarted = true;
    c.on('online', v => { online.set(a.id, v); send('acct:status', { id: a.id, online: v }); });
    c.on('changed', p => send('mail:changed', { accountId: a.id, folder: p.folder }));
    c.on('newmail', async ({ from, to }) => {
      try {
        const uids = [];
        for (let u = from; u <= to && uids.length < 25; u++) uids.push(u);
        const msgs = (await c.fetchByUids('INBOX', uids)).filter(m => !m.seen);
        store.addContacts(msgs.map(m => m.from));
        send('mail:new', { accountId: a.id, messages: msgs });
        notifyNew(a, msgs);
        updateBadge();
      } catch {}
    });
    c.startWatch();
  }
}

function notifyNew(acct, msgs) {
  const s = store.settings();
  if (!s.notifications || !msgs.length || !Notification.isSupported()) return;
  const icon = nativeImage.createFromPath(path.join(ASSETS, 'icon.png'));
  const shown = msgs.slice(0, 3);
  for (const m of shown) {
    const n = new Notification({
      title: m.from.name || m.from.address,
      subtitle: acct.email,
      body: `${m.subject || '(no subject)'}\n${m.snippet || ''}`.slice(0, 240),
      icon, silent: !s.notificationSound,
    });
    n.on('click', () => { showWindow(); send('open:message', m); });
    n.show();
  }
  if (msgs.length > shown.length) {
    const n = new Notification({ title: 'Maypen Mail', body: `+${msgs.length - shown.length} more new messages in ${acct.email}`, icon, silent: true });
    n.on('click', showWindow);
    n.show();
  }
  if (win && !win.isFocused()) win.flashFrame(true);
}

let badgeCount = 0;
async function updateBadge(count) {
  if (typeof count === 'number') badgeCount = count;
  if (!win) return;
  try {
    if (process.platform === 'win32') {
      win.setOverlayIcon(badgeCount > 0 ? nativeImage.createFromPath(path.join(ASSETS, 'badge.png')) : null,
        badgeCount > 0 ? `${badgeCount} unread` : '');
    } else {
      app.setBadgeCount(badgeCount);
    }
    if (tray) tray.setToolTip(badgeCount ? `Maypen Mail — ${badgeCount} unread` : 'Maypen Mail');
  } catch {}
}

function showWindow() {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function parseMailto(url) {
  try {
    const u = new URL(url);
    const to = decodeURIComponent(u.pathname || '');
    const p = u.searchParams;
    return { to: to ? to.split(',') : [], cc: (p.get('cc') || '').split(',').filter(Boolean), bcc: (p.get('bcc') || '').split(',').filter(Boolean), subject: p.get('subject') || '', body: p.get('body') || '' };
  } catch { return null; }
}

function handleArgv(argv) {
  const m = argv.find(a => /^mailto:/i.test(a));
  if (m) {
    const data = parseMailto(m);
    if (win && win.webContents && !win.webContents.isLoading()) send('compose:mailto', data); else pendingMailto = data;
  }
}

// ---------- window ----------
function createWindow() {
  const bounds = store.read('window', { width: 1440, height: 900 });
  win = new BrowserWindow({
    ...bounds,
    minWidth: 980,
    minHeight: 620,
    show: false,
    backgroundColor: '#070d1a',
    title: 'Maypen Mail',
    icon: path.join(ASSETS, 'icon.ico'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#070d1a', symbolColor: '#B6FF3B', height: 40 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
      webviewTag: false,
    },
  });
  if (bounds.maximized) win.maximize();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  const hidden = process.argv.includes('--hidden') || store.settings().startMinimized;
  win.once('ready-to-show', () => { if (!hidden) win.show(); });
  win.webContents.on('did-finish-load', () => {
    if (pendingMailto) { send('compose:mailto', pendingMailto); pendingMailto = null; }
  });

  // Never navigate the app window or open popups
  win.webContents.setWindowOpenHandler(({ url }) => { safeOpen(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'notifications' || perm === 'clipboard-sanitized-write'));

  const saveBounds = () => {
    if (!win || win.isDestroyed()) return;
    const max = win.isMaximized();
    const b = max ? store.read('window', {}) : win.getBounds();
    store.write('window', { ...b, maximized: max });
  };
  win.on('resize', saveBounds);
  win.on('move', saveBounds);
  win.on('focus', () => win.flashFrame(false));
  win.on('close', e => {
    if (!quitting && store.settings().minimizeToTray) {
      e.preventDefault();
      win.hide();
    }
  });
  win.on('closed', () => { win = null; });
}

function createTray() {
  const img = nativeImage.createFromPath(path.join(ASSETS, 'tray.png')).resize({ width: 16, height: 16 });
  tray = new Tray(img);
  tray.setToolTip('Maypen Mail');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Maypen Mail', click: showWindow },
    { label: 'New message', click: () => { showWindow(); send('compose:new'); } },
    { label: 'Check mail now', click: () => send('mail:refresh') },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', showWindow);
}

function safeOpen(url) {
  try {
    const u = new URL(url);
    if (['http:', 'https:', 'mailto:'].includes(u.protocol)) {
      if (u.protocol === 'mailto:') { send('compose:mailto', parseMailto(url)); return true; }
      shell.openExternal(u.toString());
      return true;
    }
  } catch {}
  return false;
}

// ---------- background timers: scheduled send + snooze ----------
async function tick() {
  const now = Date.now();
  // scheduled
  const sched = store.scheduled();
  const due = sched.filter(s => s.sendAt <= now && !s.sending);
  for (const s of due) {
    s.sending = true;
    try {
      await conn(s.accountId).send(s.draft);
      store.saveScheduled(store.scheduled().filter(x => x.id !== s.id));
      send('toast', { kind: 'ok', text: `Scheduled message sent: ${s.draft.subject || '(no subject)'}` });
    } catch (e) {
      s.sending = false;
      s.error = e.message;
      store.saveScheduled(store.scheduled().map(x => (x.id === s.id ? { ...s, sendAt: now + 5 * 60000 } : x)));
      send('toast', { kind: 'err', text: `Scheduled send failed (retrying in 5 min): ${e.message}` });
    }
    send('scheduled:changed');
  }
  // snooze
  const sn = store.snoozed();
  const wake = sn.filter(s => s.until <= now);
  if (wake.length) {
    for (const s of wake) {
      try {
        const c = conn(s.accountId);
        const res = await c.withMailbox(s.folder, async cl => cl.messageMove(String(s.uid), s.returnTo, { uid: true }));
        const newUid = res && res.uidMap ? res.uidMap.get(s.uid) : null;
        if (newUid) await c.flags(s.returnTo, [newUid], [], ['\\Seen']);
        const acct = store.account(s.accountId);
        if (acct) notifyNew(acct, [{ ...s.summary, folder: s.returnTo, uid: newUid || s.uid, key: `${s.accountId}|${s.returnTo}|${newUid}` }]);
      } catch {}
    }
    store.saveSnoozed(store.snoozed().filter(s => !wake.find(w => w.id === s.id)));
    send('mail:refresh');
  }
}

// ---------- IPC ----------
function h(ch, fn) {
  ipcMain.handle(ch, async (_e, ...args) => {
    try { return { ok: true, data: await fn(...args) }; }
    catch (e) { return { ok: false, error: e.responseText || e.response || e.message || String(e) }; }
  });
}

function registerIpc() {
  h('app:info', () => ({ version: app.getVersion(), platform: process.platform, user: os.userInfo().username, dataDir: app.getPath('userData') }));

  // accounts
  h('accounts:list', () => store.publicAccounts().map(a => ({ ...a, online: online.get(a.id) ?? null })));
  h('accounts:save', async input => {
    const acct = store.saveAccount(input);
    await resetConn(acct.id);
    startWatchers();
    return store.publicAccounts().find(a => a.id === acct.id);
  });
  h('accounts:remove', async id => { await resetConn(id); store.removeAccount(id); return true; });
  h('accounts:test', async input => {
    const prev = input.id ? store.account(input.id) : null;
    const imapPass = input.imapPassword || (prev ? store.secrets(prev).imapPass : '');
    const smtpPass = input.smtpSameAuth !== false ? imapPass : (input.smtpPassword || (prev ? store.secrets(prev).smtpPass : '') || imapPass);
    return testAccount({ ...input, id: 'test' }, { imapPass, smtpPass });
  });
  h('accounts:reorder', ids => {
    const list = store.accounts();
    store.write('accounts', ids.map(id => list.find(a => a.id === id)).filter(Boolean), true);
    return true;
  });

  // folders
  h('mail:folders', async (id, force) => conn(id).folders(!!force));
  h('mail:folderCreate', async (id, p) => conn(id).createFolder(p));
  h('mail:folderRename', async (id, a, b) => conn(id).renameFolder(a, b));
  h('mail:folderDelete', async (id, p) => conn(id).deleteFolder(p));
  h('mail:folderEmpty', async (id, p) => conn(id).emptyFolder(p));
  h('mail:markAllRead', async (id, p) => conn(id).markAllRead(p));

  // lists
  h('mail:list', async (id, folder, page) => {
    const r = await conn(id).list(folder, page || 0);
    if (!page) store.cacheSet(`${id}|${folder}`, r.messages.slice(0, 50));
    if (/inbox/i.test(folder)) store.addContacts(r.messages.filter(m => m.answered).map(m => m.from));
    return r;
  });
  h('mail:cached', (id, folder) => store.cacheGet(id === 'unified' ? 'unified' : `${id}|${folder}`) || null);
  h('mail:unified', async (page) => {
    const accts = store.accounts();
    const res = await Promise.allSettled(accts.map(a => conn(a.id).list('INBOX', page || 0)));
    const messages = [];
    let hasMore = false;
    const errors = [];
    res.forEach((r, i) => {
      if (r.status === 'fulfilled') { messages.push(...r.value.messages); hasMore = hasMore || r.value.hasMore; }
      else errors.push({ accountId: accts[i].id, error: r.reason && r.reason.message });
    });
    messages.sort((a, b) => b.date - a.date);
    if (!page) store.cacheSet('unified', messages.slice(0, 80));
    return { messages, hasMore, errors };
  });
  h('mail:search', async (id, folder, q) => {
    if (id === 'unified') {
      const res = await Promise.allSettled(store.accounts().map(a => conn(a.id).search('INBOX', q)));
      return res.flatMap(r => (r.status === 'fulfilled' ? r.value : [])).sort((a, b) => b.date - a.date);
    }
    return conn(id).search(folder, q);
  });

  // message
  h('mail:get', async (id, folder, uid, opts = {}) => {
    const c = conn(id);
    const { parsed, flags } = await c.get(folder, uid, opts.markSeen !== false);
    const ownDomains = store.accounts().map(a => domainOf(a.email));
    const security = analyze(parsed, ownDomains);
    const attachments = (parsed.attachments || []).map((a, i) => {
      const key = `${id}|${folder}|${uid}|${i}`;
      attCache.set(key, { filename: a.filename || `attachment-${i + 1}`, contentType: a.contentType, content: a.content });
      if (attCache.size > 300) attCache.delete(attCache.keys().next().value);
      return { key, filename: a.filename || `attachment-${i + 1}`, contentType: a.contentType, size: a.size || (a.content ? a.content.length : 0), cid: a.cid || null, inline: a.contentDisposition === 'inline' && !!a.cid, related: !!a.related };
    });
    const html = parsed.html ? sanitizeEmailHtml(parsed.html, parsed.attachments) : null;
    const hasRemote = !!html && (/<img\b[^>]*src\s*=\s*["']?https?:/i.test(html) || /url\(\s*["']?https?:/i.test(html) || /background\s*=\s*["']?https?:/i.test(html));
    const headerLines = (parsed.headerLines || []).map(l => l.line).join('\n');
    const list = v => (v && v.value ? v.value.map(x => ({ name: x.name, address: x.address })) : []);
    const fromAddr = list(parsed.from)[0] || { name: '', address: '' };
    const s = store.settings();
    return {
      accountId: id, folder, uid,
      subject: parsed.subject || '',
      from: fromAddr,
      to: list(parsed.to), cc: list(parsed.cc), bcc: list(parsed.bcc), replyTo: list(parsed.replyTo),
      date: parsed.date ? parsed.date.getTime() : Date.now(),
      messageId: parsed.messageId || '',
      references: parsed.references || [],
      inReplyTo: parsed.inReplyTo || '',
      html, text: parsed.text || '',
      attachments,
      security,
      hasRemote,
      remoteAllowed: s.loadRemoteImages || (s.trustedSenders || []).includes((fromAddr.address || '').toLowerCase()),
      headers: headerLines,
      flags: { seen: true, flagged: flags && flags.has('\\Flagged'), answered: flags && flags.has('\\Answered'), draft: flags && flags.has('\\Draft') },
      listUnsubscribe: parsed.headers.get('list-unsubscribe') ? String(parsed.headers.get('list-unsubscribe').url || parsed.headers.get('list-unsubscribe').mail || JSON.stringify(parsed.headers.get('list-unsubscribe'))) : null,
    };
  });
  h('mail:flags', async (id, folder, uids, add, remove) => conn(id).flags(folder, uids, add || [], remove || []));
  h('mail:move', async (id, folder, uids, dest) => conn(id).move(folder, uids, dest));
  h('mail:delete', async (id, folder, uids) => conn(id).remove(folder, uids));
  h('mail:archive', async (id, folder, uids) => conn(id).archive(folder, uids));
  h('mail:junk', async (id, folder, uids) => conn(id).junk(folder, uids));
  h('mail:saveEml', async (id, folder, uid, subject) => {
    const raw = await conn(id).raw(folder, uid);
    const safe = (subject || 'message').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80);
    const r = await dialog.showSaveDialog(win, { defaultPath: `${safe}.eml`, filters: [{ name: 'Email message', extensions: ['eml'] }] });
    if (r.canceled) return false;
    fs.writeFileSync(r.filePath, raw);
    return r.filePath;
  });
  h('mail:print', async (html) => {
    const pw = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true } });
    await pw.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    await new Promise(res => pw.webContents.print({ silent: false, printBackground: true }, () => res()));
    pw.destroy();
    return true;
  });
  h('mail:snooze', async (id, folder, uid, until, summary) => {
    const c = conn(id);
    const dest = await c.ensureFolder('\\Snoozed', 'Snoozed');
    const res = await c.withMailbox(folder, async cl => cl.messageMove(String(uid), dest, { uid: true }));
    const newUid = res && res.uidMap ? res.uidMap.get(Number(uid)) : null;
    if (!newUid) throw new Error('Server did not report the moved message ID (UIDPLUS missing); snooze unavailable');
    const list = store.snoozed();
    list.push({ id: `${Date.now()}-${Math.random()}`, accountId: id, folder: dest, uid: newUid, returnTo: folder, until, summary });
    store.saveSnoozed(list);
    return true;
  });

  // compose / send
  h('mail:send', async (id, draft) => {
    const r = await conn(id).send(draft);
    store.addContacts([...(draft.to || []), ...(draft.cc || []), ...(draft.bcc || [])].map(x => ({ address: typeof x === 'string' ? x : x.address, name: x.name, weight: 3 })));
    if (draft.draftUid) { try { await conn(id).deleteDraft(draft.draftUid); } catch {} }
    return r;
  });
  h('mail:saveDraft', async (id, draft) => conn(id).saveDraft(draft));
  h('mail:deleteDraft', async (id, uid) => conn(id).deleteDraft(uid));
  h('mail:schedule', (id, draft, sendAt) => {
    const list = store.scheduled();
    list.push({ id: `${Date.now()}`, accountId: id, draft, sendAt, createdAt: Date.now() });
    store.saveScheduled(list);
    return true;
  });
  h('scheduled:list', () => store.scheduled());
  h('scheduled:cancel', sid => { store.saveScheduled(store.scheduled().filter(s => s.id !== sid)); return true; });
  h('snoozed:list', () => store.snoozed());

  // attachments
  h('att:save', async key => {
    const a = attCache.get(key);
    if (!a) throw new Error('Attachment no longer cached — reopen the message');
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), a.filename) });
    if (r.canceled) return false;
    fs.writeFileSync(r.filePath, a.content);
    return r.filePath;
  });
  h('att:saveAll', async keys => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], defaultPath: app.getPath('downloads') });
    if (r.canceled) return false;
    for (const k of keys) {
      const a = attCache.get(k);
      if (a) fs.writeFileSync(path.join(r.filePaths[0], a.filename.replace(/[\\/:*?"<>|]+/g, '_')), a.content);
    }
    return r.filePaths[0];
  });
  h('att:open', async key => {
    const a = attCache.get(key);
    if (!a) throw new Error('Attachment no longer cached — reopen the message');
    const dir = path.join(app.getPath('temp'), 'maypen-mail');
    fs.mkdirSync(dir, { recursive: true });
    const p = path.join(dir, a.filename.replace(/[\\/:*?"<>|]+/g, '_'));
    fs.writeFileSync(p, a.content);
    const err = await shell.openPath(p);
    if (err) throw new Error(err);
    return p;
  });
  h('att:tempPaths', keys => {
    const dir = path.join(app.getPath('temp'), 'maypen-mail', 'fwd-' + Date.now());
    fs.mkdirSync(dir, { recursive: true });
    return keys.map(k => attCache.get(k)).filter(Boolean).map(a => {
      const p = path.join(dir, a.filename.replace(/[\\/:*?"<>|]+/g, '_'));
      fs.writeFileSync(p, a.content);
      return { path: p, name: a.filename, size: a.content.length, type: a.contentType };
    });
  });
  h('att:preview', key => {
    const a = attCache.get(key);
    if (!a) return null;
    if (/^image\/(png|jpe?g|gif|webp|bmp)$/i.test(a.contentType) && a.content.length < 15e6) return `data:${a.contentType};base64,${a.content.toString('base64')}`;
    return null;
  });
  h('file:pick', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] });
    if (r.canceled) return [];
    return r.filePaths.map(p => ({ path: p, name: path.basename(p), size: fs.statSync(p).size }));
  });
  h('file:stat', paths => paths.map(p => ({ path: p, name: path.basename(p), size: fs.statSync(p).size })));

  // contacts
  h('contacts:search', q => store.searchContacts(q));

  // settings
  h('settings:get', () => store.settings());
  h('settings:set', patch => {
    const s = store.saveSettings(patch);
    if ('startWithWindows' in patch) app.setLoginItemSettings({ openAtLogin: !!patch.startWithWindows, args: ['--hidden'] });
    return s;
  });
  h('settings:trustSender', address => {
    const s = store.settings();
    const list = new Set(s.trustedSenders || []);
    list.add(String(address).toLowerCase());
    return store.saveSettings({ trustedSenders: [...list] });
  });
  h('app:setDefaultMail', () => app.setAsDefaultProtocolClient('mailto'));
  h('app:badge', n => updateBadge(n));
  h('shell:open', url => safeOpen(url));
  h('app:openData', () => shell.openPath(app.getPath('userData')));
}

// ---------- lifecycle ----------
app.on('second-instance', (_e, argv) => { showWindow(); handleArgv(argv); });
app.on('open-url', (e, url) => { e.preventDefault(); handleArgv([url]); });

app.whenReady().then(() => {
  store = new Store(path.join(app.getPath('userData'), 'data'), safeStorage);
  registerIpc();
  Menu.setApplicationMenu(null);
  if (process.platform === 'win32' && app.isPackaged) {
    // Make sure the Start Menu shortcut carries our AppUserModelID so toast notifications show
    const lnk = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Maypen Mail.lnk');
    try { if (fs.existsSync(lnk)) shell.writeShortcutLink(lnk, 'update', { appUserModelId: APP_ID }); } catch {}
  }
  createWindow();
  createTray();
  handleArgv(process.argv);
  startWatchers();
  setInterval(() => tick().catch(() => {}), 30000);
  setTimeout(() => tick().catch(() => {}), 5000);
  const poll = () => { send('mail:poll'); setTimeout(poll, Math.max(1, store.settings().pollMinutes || 5) * 60000); };
  setTimeout(poll, 60000);
});

app.on('before-quit', () => { quitting = true; if (store) store.flushAll(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin' && quitting) app.quit(); });
app.on('will-quit', async () => { for (const c of conns.values()) c.stop(); });
