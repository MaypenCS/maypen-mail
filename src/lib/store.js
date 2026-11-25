'use strict';
// Persistent JSON storage + encrypted secrets (Windows DPAPI via Electron safeStorage)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class Store {
  constructor(dir, safeStorage) {
    this.dir = dir;
    this.safe = safeStorage;
    fs.mkdirSync(dir, { recursive: true });
    this._timers = {};
    this._cache = {};
  }

  file(name) { return path.join(this.dir, name + '.json'); }

  read(name, def) {
    if (this._cache[name] !== undefined) return this._cache[name];
    try {
      this._cache[name] = JSON.parse(fs.readFileSync(this.file(name), 'utf8'));
    } catch {
      this._cache[name] = def;
    }
    return this._cache[name];
  }

  write(name, data, immediate = false) {
    this._cache[name] = data;
    const flush = () => {
      const tmp = this.file(name) + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
      fs.renameSync(tmp, this.file(name));
    };
    clearTimeout(this._timers[name]);
    if (immediate) return flush();
    this._timers[name] = setTimeout(() => { try { flush(); } catch (e) { console.error(e); } }, 400);
  }

  flushAll() {
    for (const name of Object.keys(this._timers)) {
      clearTimeout(this._timers[name]);
      try { this.write(name, this._cache[name], true); } catch {}
    }
  }

  encrypt(plain) {
    if (!plain) return '';
    if (this.safe && this.safe.isEncryptionAvailable()) {
      return 'dpapi:' + this.safe.encryptString(plain).toString('base64');
    }
    return 'b64:' + Buffer.from(plain, 'utf8').toString('base64');
  }

  decrypt(enc) {
    if (!enc) return '';
    if (enc.startsWith('dpapi:')) return this.safe.decryptString(Buffer.from(enc.slice(6), 'base64'));
    if (enc.startsWith('b64:')) return Buffer.from(enc.slice(4), 'base64').toString('utf8');
    return '';
  }

  // ---------- Accounts ----------
  accounts() { return this.read('accounts', []); }

  publicAccounts() {
    return this.accounts().map(a => {
      const { imapPass, smtpPass, ...rest } = a;
      return { ...rest, hasPassword: !!imapPass };
    });
  }

  account(id) { return this.accounts().find(a => a.id === id); }

  saveAccount(input) {
    const list = this.accounts().slice();
    const idx = list.findIndex(a => a.id === input.id);
    const prev = idx >= 0 ? list[idx] : {};
    const acct = {
      id: input.id || crypto.randomUUID(),
      name: input.name || input.email,
      displayName: input.displayName || '',
      email: input.email,
      color: input.color || prev.color || '#B6FF3B',
      signature: input.signature ?? prev.signature ?? '',
      saveSent: input.saveSent !== false,
      imap: { ...input.imap },
      smtp: { ...input.smtp },
      smtpSameAuth: input.smtpSameAuth !== false,
      imapPass: input.imapPassword ? this.encrypt(input.imapPassword) : prev.imapPass || '',
      smtpPass: input.smtpPassword ? this.encrypt(input.smtpPassword) : prev.smtpPass || '',
      createdAt: prev.createdAt || Date.now(),
    };
    if (idx >= 0) list[idx] = acct; else list.push(acct);
    this.write('accounts', list, true);
    return acct;
  }

  removeAccount(id) {
    this.write('accounts', this.accounts().filter(a => a.id !== id), true);
  }

  secrets(acct) {
    const imapPass = this.decrypt(acct.imapPass);
    const smtpPass = acct.smtpSameAuth ? imapPass : (this.decrypt(acct.smtpPass) || imapPass);
    return { imapPass, smtpPass };
  }

  // ---------- Settings ----------
  settings() {
    return Object.assign({
      undoSendSeconds: 8,
      notifications: true,
      notificationSound: true,
      loadRemoteImages: false,
      trustedSenders: [],
      minimizeToTray: true,
      startWithWindows: false,
      startMinimized: false,
      density: 'comfortable',
      darkEmails: false,
      readingPane: 'right',
      markReadDelay: 0,
      showSnippets: true,
      pollMinutes: 5,
      linkConfirm: true,
    }, this.read('settings', {}));
  }

  saveSettings(patch) {
    const s = { ...this.settings(), ...patch };
    this.write('settings', s);
    return s;
  }

  // ---------- Contacts (auto-collected) ----------
  addContacts(list) {
    if (!list || !list.length) return;
    const c = this.read('contacts', {});
    let changed = false;
    for (const p of list) {
      if (!p || !p.address) continue;
      const key = p.address.toLowerCase();
      const cur = c[key] || { address: p.address, name: '', count: 0 };
      if (p.name && !cur.name) cur.name = p.name;
      cur.count += p.weight || 1;
      cur.last = Date.now();
      c[key] = cur;
      changed = true;
    }
    if (changed) this.write('contacts', c);
  }

  searchContacts(q) {
    const c = Object.values(this.read('contacts', {}));
    q = (q || '').toLowerCase().trim();
    return c
      .filter(x => !q || x.address.toLowerCase().includes(q) || (x.name || '').toLowerCase().includes(q))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);
  }

  // ---------- Scheduled sends ----------
  scheduled() { return this.read('scheduled', []); }
  saveScheduled(list) { this.write('scheduled', list, true); }

  // ---------- Snoozed ----------
  snoozed() { return this.read('snoozed', []); }
  saveSnoozed(list) { this.write('snoozed', list, true); }

  // ---------- List cache for instant startup ----------
  cacheGet(key) { return (this.read('listcache', {}))[key]; }
  cacheSet(key, val) {
    const c = this.read('listcache', {});
    c[key] = val;
    this.write('listcache', c);
  }
}

module.exports = Store;
