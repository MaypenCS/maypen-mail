'use strict';
// IMAP / SMTP engine for Maypen Mail
const { ImapFlow } = require('imapflow');
const nodemailer = require('nodemailer');
const MailComposer = require('nodemailer/lib/mail-composer');
const { simpleParser } = require('mailparser');
const { EventEmitter } = require('events');

const SPECIAL_GUESS = [
  ['\\Inbox', /^inbox$/i],
  ['\\Sent', /^(sent|sent items|sent mail|sent messages|gesendet|gesendete objekte|envoy[ée]s|enviados)$/i],
  ['\\Drafts', /^(drafts?|entw[üu]rfe|brouillons|borradores)$/i],
  ['\\Trash', /^(trash|deleted|deleted items|deleted messages|bin|papierkorb|corbeille|papelera)$/i],
  ['\\Junk', /^(junk|spam|junk e-?mail|bulk mail|spamverdacht)$/i],
  ['\\Archive', /^(archive|archives|archiv|all mail)$/i],
];

function guessSpecial(f) {
  if (f.specialUse) return f.specialUse;
  if (f.path.toUpperCase() === 'INBOX') return '\\Inbox';
  for (const [use, re] of SPECIAL_GUESS) if (re.test(f.name)) return use;
  return null;
}

function addr(list) {
  return (list || []).map(a => ({ name: a.name || '', address: a.address || '' }));
}

function hasAttachments(node) {
  if (!node) return false;
  if (node.disposition === 'attachment') return true;
  if (node.disposition === 'inline' && node.type && !node.type.startsWith('text/')
      && node.dispositionParameters && node.dispositionParameters.filename) return true;
  return (node.childNodes || []).some(hasAttachments);
}

function cleanSnippet(s) {
  return (s || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/^>.*$/gm, '')
    .replace(/[​-‍﻿͏­]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

function summarize(acctId, folder, m, snippet) {
  const env = m.envelope || {};
  const flags = m.flags || new Set();
  return {
    key: `${acctId}|${folder}|${m.uid}`,
    accountId: acctId,
    folder,
    uid: m.uid,
    subject: env.subject || '',
    from: addr(env.from)[0] || { name: '', address: '' },
    to: addr(env.to),
    cc: addr(env.cc),
    replyTo: addr(env.replyTo),
    date: new Date(env.date || m.internalDate || Date.now()).getTime() || Date.now(),
    messageId: env.messageId || '',
    inReplyTo: env.inReplyTo || '',
    seen: flags.has('\\Seen'),
    flagged: flags.has('\\Flagged'),
    answered: flags.has('\\Answered'),
    draft: flags.has('\\Draft'),
    hasAttachments: hasAttachments(m.bodyStructure),
    size: m.size || 0,
    snippet: snippet || '',
  };
}

async function quickSnippet(buf) {
  if (!buf) return '';
  try {
    const p = await simpleParser(buf, { skipHtmlToText: true, skipImageLinks: true, skipTextLinks: true, skipTextToHtml: true });
    return cleanSnippet(p.text || p.html || '');
  } catch {
    return '';
  }
}

// Pick the right TLS mode for a port, fixing common mismatches (e.g. SSL/TLS on 587)
function effectiveSecurity(port, security) {
  port = Number(port);
  if (security === 'none') return 'none';
  if (port === 465 || port === 993) return 'ssl';
  if (port === 587 || port === 25 || port === 2525 || port === 143) return 'starttls';
  return security || 'ssl';
}
const TLS_MISMATCH = /WRONG_VERSION_NUMBER|wrong version number|packet length too long|unknown protocol|Greeting never received|ssl3_get_record|tls_record/i;

class AccountConnection extends EventEmitter {
  constructor(acct, secrets) {
    super();
    this.acct = acct;
    this.secrets = secrets;
    this._client = null;
    this._connecting = null;
    this._watcher = null;
    this._watchStop = false;
    this._folders = null;
    this.lastError = null;
  }

  imapOptions() {
    const i = this.acct.imap;
    const sec = effectiveSecurity(i.port || 993, i.security);
    return {
      host: i.host,
      port: Number(i.port) || 993,
      secure: sec === 'ssl',
      doSTARTTLS: sec === 'starttls' ? true : (sec === 'none' ? false : undefined),
      auth: { user: i.user || this.acct.email, pass: this.secrets.imapPass },
      logger: false,
      emitLogs: false,
      tls: { rejectUnauthorized: !i.allowInvalidCert },
      clientInfo: { name: 'Maypen Mail', vendor: 'Maypen Cybersecurity' },
      socketTimeout: 5 * 60 * 1000,
    };
  }

  async client() {
    if (this._client && this._client.usable) return this._client;
    if (this._connecting) return this._connecting;
    this._connecting = (async () => {
      const c = new ImapFlow(this.imapOptions());
      c.on('error', e => { this.lastError = e.message; });
      c.on('close', () => { if (this._client === c) this._client = null; });
      await c.connect();
      this._client = c;
      this.lastError = null;
      return c;
    })();
    try { return await this._connecting; } finally { this._connecting = null; }
  }

  async withMailbox(path, fn, opts = {}) {
    let attempt = 0;
    for (;;) {
      const c = await this.client();
      let lock;
      try {
        lock = await c.getMailboxLock(path, opts);
      } catch (e) {
        if (attempt++ < 1 && !c.usable) continue; // reconnect once
        throw e;
      }
      try { return await fn(c, c.mailbox); } finally { lock.release(); }
    }
  }

  async folders(force = false) {
    if (this._folders && !force) return this._folders;
    const c = await this.client();
    const list = await c.list({ statusQuery: { unseen: true, messages: true } });
    this._folders = list.map(f => ({
      path: f.path,
      name: f.name,
      parent: f.parentPath || '',
      delimiter: f.delimiter,
      specialUse: guessSpecial(f),
      unseen: f.status ? f.status.unseen || 0 : 0,
      total: f.status ? f.status.messages || 0 : 0,
      noselect: f.flags && f.flags.has('\\Noselect'),
      subscribed: f.subscribed,
    }));
    return this._folders;
  }

  async special(use) {
    const fs = await this.folders();
    const f = fs.find(x => x.specialUse === use);
    return f ? f.path : null;
  }

  async ensureFolder(use, name) {
    let p = await this.special(use);
    if (p) return p;
    const c = await this.client();
    try { await c.mailboxCreate(name); } catch {}
    await this.folders(true);
    return (await this.special(use)) || name;
  }

  async list(folder, page = 0, pageSize = 50) {
    const raw = await this.withMailbox(folder, async (c, mb) => {
      const total = mb.exists;
      if (!total) return { total: 0, items: [] };
      const end = total - page * pageSize;
      if (end < 1) return { total, items: [] };
      const start = Math.max(1, end - pageSize + 1);
      const items = [];
      for await (const m of c.fetch(`${start}:${end}`, {
        uid: true, flags: true, envelope: true, bodyStructure: true, internalDate: true, size: true,
        source: { start: 0, maxLength: 8192 },
      })) items.push(m);
      return { total, items };
    }, { readOnly: true });
    const messages = [];
    for (const m of raw.items) messages.push(summarize(this.acct.id, folder, m, await quickSnippet(m.source)));
    messages.sort((a, b) => b.date - a.date);
    return { total: raw.total, messages, hasMore: raw.total > (page + 1) * pageSize };
  }

  async fetchByUids(folder, uids) {
    if (!uids.length) return [];
    const raw = await this.withMailbox(folder, async c => {
      const items = [];
      for await (const m of c.fetch(uids.join(','), {
        uid: true, flags: true, envelope: true, bodyStructure: true, internalDate: true, size: true,
        source: { start: 0, maxLength: 8192 },
      }, { uid: true })) items.push(m);
      return items;
    }, { readOnly: true });
    const out = [];
    for (const m of raw) out.push(summarize(this.acct.id, folder, m, await quickSnippet(m.source)));
    return out.sort((a, b) => b.date - a.date);
  }

  async search(folder, q, limit = 150) {
    const uids = await this.withMailbox(folder, async c => {
      const res = await c.search({ or: [{ subject: q }, { from: q }, { to: q }, { body: q }] }, { uid: true });
      return (res || []).sort((a, b) => b - a).slice(0, limit);
    }, { readOnly: true });
    return this.fetchByUids(folder, uids);
  }

  async get(folder, uid, markSeen = true) {
    const m = await this.withMailbox(folder, async c => {
      const msg = await c.fetchOne(String(uid), { source: true, flags: true, envelope: true, uid: true }, { uid: true });
      if (msg && markSeen && !(msg.flags && msg.flags.has('\\Seen'))) {
        try { await c.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true }); } catch {}
      }
      return msg;
    });
    if (!m) throw new Error('Message not found (it may have been moved or deleted)');
    const parsed = await simpleParser(m.source);
    return { parsed, source: m.source, flags: m.flags, envelope: m.envelope };
  }

  async raw(folder, uid) {
    return this.withMailbox(folder, async c => {
      const msg = await c.fetchOne(String(uid), { source: true }, { uid: true });
      return msg ? msg.source : null;
    }, { readOnly: true });
  }

  async flags(folder, uids, add = [], remove = []) {
    return this.withMailbox(folder, async c => {
      const r = uids.join(',');
      if (add.length) await c.messageFlagsAdd(r, add, { uid: true });
      if (remove.length) await c.messageFlagsRemove(r, remove, { uid: true });
      return true;
    });
  }

  async markAllRead(folder) {
    return this.withMailbox(folder, async c => {
      await c.messageFlagsAdd({ seen: false }, ['\\Seen']);
      return true;
    });
  }

  async move(folder, uids, dest) {
    if (folder === dest) return true;
    return this.withMailbox(folder, async c => {
      await c.messageMove(uids.join(','), dest, { uid: true });
      return true;
    });
  }

  async remove(folder, uids) {
    const trash = await this.special('\\Trash');
    if (trash && trash !== folder) return this.move(folder, uids, trash);
    return this.withMailbox(folder, async c => {
      await c.messageDelete(uids.join(','), { uid: true });
      return true;
    });
  }

  async archive(folder, uids) {
    const arch = await this.ensureFolder('\\Archive', 'Archive');
    return this.move(folder, uids, arch);
  }

  async junk(folder, uids) {
    const j = await this.ensureFolder('\\Junk', 'Junk');
    return this.move(folder, uids, j);
  }

  async append(folder, raw, flags = []) {
    const c = await this.client();
    return c.append(folder, raw, flags);
  }

  async createFolder(p) { const c = await this.client(); await c.mailboxCreate(p); return this.folders(true); }
  async renameFolder(a, b) { const c = await this.client(); await c.mailboxRename(a, b); return this.folders(true); }
  async deleteFolder(p) { const c = await this.client(); await c.mailboxDelete(p); return this.folders(true); }

  async emptyFolder(folder) {
    return this.withMailbox(folder, async c => {
      await c.messageDelete('1:*');
      return true;
    });
  }

  // ---- SMTP ----
  transport(forceMode) {
    const s = this.acct.smtp;
    const sameAuth = this.acct.smtpSameAuth !== false;
    const sec = forceMode || effectiveSecurity(s.port || 465, s.security);
    return nodemailer.createTransport({
      host: s.host,
      port: Number(s.port) || 465,
      secure: sec === 'ssl',
      requireTLS: sec === 'starttls',
      ignoreTLS: sec === 'none',
      auth: { user: (sameAuth ? (this.acct.imap.user || this.acct.email) : (s.user || this.acct.email)), pass: this.secrets.smtpPass },
      tls: { rejectUnauthorized: !s.allowInvalidCert },
      name: 'maypen-mail.local',
      connectionTimeout: 30000,
    });
  }

  // Run an SMTP action; if the TLS mode is wrong for the server, retry once with the other mode
  async smtpDo(fn) {
    const first = effectiveSecurity(this.acct.smtp.port || 465, this.acct.smtp.security);
    let t = this.transport();
    try { return await fn(t); }
    catch (e) {
      if (first === 'none' || !TLS_MISMATCH.test(String(e && (e.message || e)))) throw e;
      t.close();
      t = this.transport(first === 'ssl' ? 'starttls' : 'ssl');
      return await fn(t);
    } finally { t.close(); }
  }

  buildMail(d) {
    const from = this.acct.displayName ? { name: this.acct.displayName, address: this.acct.email } : this.acct.email;
    const mail = {
      from,
      to: d.to, cc: d.cc, bcc: d.bcc,
      subject: d.subject || '',
      html: d.html,
      text: d.text,
      attachments: (d.attachments || []).map(a => ({ filename: a.name, path: a.path, contentType: a.type || undefined })),
      inReplyTo: d.inReplyTo || undefined,
      references: d.references || undefined,
      priority: d.priority || 'normal',
      headers: { 'X-Mailer': 'Maypen Mail (maypencs.net)' },
    };
    // Pasted / inline images: data: URIs -> embedded CID attachments
    if (mail.html) {
      let n = 0;
      mail.html = mail.html.replace(/(<img\b[^>]*?\bsrc\s*=\s*["'])(data:image\/[a-z+.-]+;base64,[^"']+)(["'])/gi, (_m, a, data, b) => {
        const cid = `inline${++n}.${Date.now()}@maypen`;
        const ext = (data.match(/^data:image\/([a-z]+)/i) || [])[1] || 'png';
        mail.attachments.push({ filename: `image${n}.${ext === 'jpeg' ? 'jpg' : ext}`, path: data, cid, contentDisposition: 'inline' });
        return `${a}cid:${cid}${b}`;
      });
    }
    if (d.requestReceipt) mail.headers['Disposition-Notification-To'] = this.acct.email;
    if (d.messageId) mail.messageId = d.messageId;
    return mail;
  }

  async compile(mail) {
    const composer = new MailComposer(mail);
    const node = composer.compile();
    const raw = await node.build();
    return { raw, envelope: node.getEnvelope(), messageId: node.messageId() };
  }

  async send(d) {
    const mail = this.buildMail(d);
    const { raw, envelope, messageId } = await this.compile(mail);
    await this.smtpDo(t => t.sendMail({ envelope, raw }));
    let savedToSent = false;
    if (this.acct.saveSent !== false) {
      try {
        const sent = await this.ensureFolder('\\Sent', 'Sent');
        await this.append(sent, raw, ['\\Seen']);
        savedToSent = true;
      } catch (e) { /* non-fatal */ }
    }
    if (d.replyTo && d.replyTo.folder && d.replyTo.uid) {
      try { await this.flags(d.replyTo.folder, [d.replyTo.uid], [d.forward ? '$Forwarded' : '\\Answered']); } catch {}
    }
    return { messageId, savedToSent };
  }

  async saveDraft(d) {
    const drafts = await this.ensureFolder('\\Drafts', 'Drafts');
    const mail = this.buildMail(d);
    mail.attachments = mail.attachments.filter(a => a.path);
    const { raw } = await this.compile(mail);
    const res = await this.append(drafts, raw, ['\\Draft', '\\Seen']);
    if (d.previousDraft && d.previousDraft.uid) {
      try {
        await this.withMailbox(drafts, async c => { await c.messageDelete(String(d.previousDraft.uid), { uid: true }); });
      } catch {}
    }
    return { folder: drafts, uid: res && res.uid ? res.uid : null };
  }

  async deleteDraft(uid) {
    const drafts = await this.special('\\Drafts');
    if (!drafts || !uid) return false;
    await this.withMailbox(drafts, async c => { await c.messageDelete(String(uid), { uid: true }); });
    return true;
  }

  // ---- Live watch on INBOX (IDLE) ----
  startWatch() {
    this._watchStop = false;
    const loop = async (delay = 0) => {
      if (this._watchStop) return;
      await new Promise(r => setTimeout(r, delay));
      if (this._watchStop) return;
      let w;
      try {
        w = new ImapFlow(this.imapOptions());
        this._watcher = w;
        w.on('error', () => {});
        await w.connect();
        const mb = await w.mailboxOpen('INBOX', { readOnly: true });
        let lastUidNext = mb.uidNext;
        w.on('exists', async () => {
          try {
            const st = await w.status('INBOX', { uidNext: true, unseen: true });
            if (st.uidNext > lastUidNext) {
              const from = lastUidNext;
              lastUidNext = st.uidNext;
              this.emit('newmail', { from, to: st.uidNext - 1, unseen: st.unseen });
            }
          } catch {}
        });
        w.on('flags', () => this.emit('changed', { folder: 'INBOX' }));
        w.on('expunge', () => this.emit('changed', { folder: 'INBOX' }));
        this.emit('online', true);
        await new Promise(res => w.once('close', res));
      } catch (e) {
        this.lastError = e.message;
      }
      this.emit('online', false);
      if (!this._watchStop) loop(Math.min(60000, (delay || 2500) * 2));
    };
    loop();
  }

  async stop() {
    this._watchStop = true;
    try { if (this._watcher) await this._watcher.logout(); } catch {}
    try { if (this._client) await this._client.logout(); } catch {}
    this._watcher = null;
    this._client = null;
  }
}

async function testAccount(acct, secrets) {
  const conn = new AccountConnection(acct, secrets);
  const out = { imap: null, smtp: null };
  try {
    const c = await conn.client();
    const caps = [...(c.capabilities ? c.capabilities.keys() : [])];
    out.imap = { ok: true, detail: `Connected · ${caps.includes('IDLE') ? 'push (IDLE) supported' : 'polling mode'}` };
  } catch (e) {
    out.imap = { ok: false, detail: e.responseText || e.message };
  }
  try {
    await conn.smtpDo(t => t.verify());
    out.smtp = { ok: true, detail: 'Authenticated and ready to send' };
  } catch (e) {
    out.smtp = { ok: false, detail: e.response || e.message };
  }
  await conn.stop();
  return out;
}

module.exports = { AccountConnection, testAccount, cleanSnippet };
