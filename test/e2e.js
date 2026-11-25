// End-to-end engine test against local Dovecot IMAP + SMTP
const assert = require('assert');
const { ImapFlow } = require('imapflow');
const { AccountConnection, testAccount } = require('../src/lib/mail');
const { analyze, sanitizeEmailHtml } = require('../src/lib/security');
const { simpleParser } = require('mailparser');
const acct = { id: 'a1', email: 'admin@maypencs.net', displayName: 'Maypen Cybersecurity', saveSent: true, smtpSameAuth: true,
  imap: { host: '127.0.0.1', port: 1143, security: 'none' }, smtp: { host: '127.0.0.1', port: 2525, security: 'none' } };
const secrets = { imapPass: 'local-test-pass', smtpPass: 'local-test-pass' };
const crlf = s => Buffer.from(s.replace(/\r?\n/g, '\r\n'));
const phish = crlf(`Authentication-Results: mx.ionos.com; spf=fail smtp.mailfrom=paypa1-secure.com; dkim=none; dmarc=fail header.from=paypa1-secure.com
From: "PayPal Security <service@paypal.com>" <alerts@paypa1-secure.com>
Reply-To: refunds.desk@gmail.com
To: admin@maypencs.net
Subject: URGENT: Your account is suspended - verify your identity
Date: Mon, 23 Nov 2026 10:00:00 -0500
Message-ID: <phish1@paypa1-secure.com>
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="BB"

--BB
Content-Type: text/html; charset=utf-8

<html><body><p>Dear customer, verify within 24 hours.</p><a href="http://185.22.33.44/login">https://www.paypal.com/signin</a> <a href="https://bit.ly/x1">help</a><img src="https://track.evil.example/p.gif" width="1" height="1"><script>alert(1)</script><img src="x" onerror="alert(2)"></body></html>
--BB
Content-Type: application/octet-stream; name="Invoice.pdf.exe"
Content-Disposition: attachment; filename="Invoice.pdf.exe"
Content-Transfer-Encoding: base64

TVqQAAMAAAAEAAAA
--BB--
`);
const good = crlf(`Authentication-Results: mx.ionos.com; spf=pass smtp.mailfrom=github.com; dkim=pass header.d=github.com; dmarc=pass header.from=github.com
From: GitHub <noreply@github.com>
To: admin@maypencs.net
Subject: [MaypenCS/tracefind] New star
Date: Tue, 24 Nov 2026 09:00:00 -0500
Message-ID: <good1@github.com>
MIME-Version: 1.0
Content-Type: text/plain; charset=utf-8

Someone starred MaypenCS/tracefind. See https://github.com/MaypenCS/tracefind
`);
(async () => {
  const seed = new ImapFlow({ host: '127.0.0.1', port: 1143, secure: false, doSTARTTLS: false, auth: { user: acct.email, pass: secrets.imapPass }, logger: false });
  await seed.connect();
  for (const f of await seed.list()) { if (!['INBOX','Sent','Drafts','Junk','Trash'].includes(f.path)) { await seed.mailboxDelete(f.path).catch(()=>{}); continue; } await seed.mailboxOpen(f.path); await seed.messageDelete('1:*').catch(()=>{}); }
  await seed.append('INBOX', phish); await seed.append('INBOX', good);
  for (let i = 0; i < 60; i++) await seed.append('INBOX', crlf(`From: Bulk ${i} <bulk${i}@news.example>\nTo: admin@maypencs.net\nSubject: Newsletter #${i}\nDate: ${new Date(Date.UTC(2026,9,1,0,i)).toUTCString()}\nMessage-ID: <n${i}@news.example>\n\nHello number ${i}`), ['\\Seen']);
  await seed.logout();

  const t = await testAccount(acct, secrets);
  console.log('testAccount', JSON.stringify(t)); assert(t.imap.ok && t.smtp.ok);
  const bad = await testAccount(acct, { imapPass: 'nope', smtpPass: 'nope' });
  console.log('testAccount(bad)', bad.imap.ok, bad.smtp.ok, '|', bad.imap.detail, '|', bad.smtp.detail); assert(!bad.imap.ok && !bad.smtp.ok);

  const c = new AccountConnection(acct, secrets);
  const folders = await c.folders();
  console.log('folders', folders.map(f => `${f.path}:${f.specialUse}:${f.unseen}/${f.total}`).join(' '));
  const p0 = await c.list('INBOX', 0);
  console.log('page0', p0.total, p0.messages.length, 'hasMore', p0.hasMore, 'top:', p0.messages[0].subject, '| snippet:', p0.messages[0].snippet);
  assert.equal(p0.messages.length, 50); assert(p0.hasMore);
  const p1 = await c.list('INBOX', 1); console.log('page1', p1.messages.length, p1.hasMore); assert.equal(p1.messages.length, 12);
  const all=[...p0.messages,...p1.messages];
  const ph = all.find(m => m.subject.startsWith('URGENT'));
  assert(ph && ph.hasAttachments && !ph.seen); console.log('phish summary replyTo', ph.replyTo, 'from', ph.from);

  const { parsed } = await c.get('INBOX', ph.uid);
  const sec = analyze(parsed, ['maypencs.net']);
  console.log('PHISH verdict', sec.verdict, sec.score, sec.auth); sec.findings.forEach(f => console.log('  -', f.level, f.title));
  assert.equal(sec.verdict, 'danger');
  const html = sanitizeEmailHtml(parsed.html, parsed.attachments);
  assert(!/script|onerror/i.test(html), 'sanitizer must strip scripts'); console.log('sanitized ok:', html.slice(0, 140));
  const g = all.find(m => m.subject.includes('New star'));
  const gs = analyze((await c.get('INBOX', g.uid)).parsed, ['maypencs.net']);
  console.log('GOOD verdict', gs.verdict, gs.score, gs.findings.map(f=>f.title).join('; ')); assert.equal(gs.verdict, 'trusted');

  // flags / search / move / archive / delete
  await c.flags('INBOX', [g.uid], ['\\Flagged']);
  let r = await c.fetchByUids('INBOX', [g.uid, ph.uid]); assert(r.find(m => m.uid === g.uid).flagged); assert(r.find(m=>m.uid===ph.uid).seen);
  const s = await c.search('INBOX', 'tracefind'); console.log('search tracefind ->', s.map(m => m.subject)); assert.equal(s.length, 1);
  await c.junk('INBOX', [ph.uid]);
  const n5 = all.find(m => m.subject === 'Newsletter #5');
  await c.archive('INBOX', [n5.uid]);
  const n6 = all.find(m => m.subject === 'Newsletter #6');
  await c.remove('INBOX', [n6.uid]);
  const f2 = await c.folders(true);
  console.log('after moves', f2.map(f => `${f.path}:${f.total}`).join(' '));
  assert.equal(f2.find(f => f.path === 'Junk').total, 1); assert.equal(f2.find(f => f.path === 'Archive').total, 1); assert.equal(f2.find(f => f.path === 'Trash').total, 1);
  // snooze-style move with uidMap
  const n7 = all.find(m => m.subject === 'Newsletter #7');
  const dest = await c.ensureFolder('\\Snoozed', 'Snoozed');
  const mv = await c.withMailbox('INBOX', cl => cl.messageMove(String(n7.uid), dest, { uid: true }));
  console.log('snooze move uidMap', dest, mv.uidMap && [...mv.uidMap]); assert(mv.uidMap.get(n7.uid));

  // watcher + send to self
  c.startWatch();
  const got = new Promise(res => c.once('newmail', res));
  await new Promise(r => setTimeout(r, 1500));
  const sent = await c.send({ to: ['Maypen Admin <admin@maypencs.net>'], cc: ['client@example.org'], subject: 'Test from Maypen Mail ✓', html: '<p>Hello <b>world</b></p><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==">', text: 'Hello world',
    attachments: [{ name: 'notes.txt', path: __filename }], inReplyTo: '<good1@github.com>', references: ['<good1@github.com>'], replyTo: { folder: 'INBOX', uid: g.uid } });
  console.log('sent', sent);
  const ev = await Promise.race([got, new Promise((_, rej) => setTimeout(() => rej(new Error('no IDLE push within 15s')), 15000))]);
  console.log('IDLE newmail event', ev);
  const newMsgs = await c.fetchByUids('INBOX', [ev.from]);
  console.log('new message:', newMsgs[0].subject, newMsgs[0].hasAttachments, newMsgs[0].snippet);
  const full = (await c.get('INBOX', newMsgs[0].uid)).parsed;
  console.log('received: inReplyTo', full.inReplyTo, 'atts', full.attachments.map(a => `${a.filename}(${a.contentDisposition}${a.cid ? ',cid' : ''})`).join(', '), 'x-mailer', full.headers.get('x-mailer'));
  assert(full.attachments.some(a => a.cid)); assert(full.attachments.some(a => a.filename === 'notes.txt'));
  const replied = await c.fetchByUids('INBOX', [g.uid]); assert(replied[0].answered, 'original marked answered');
  const f3 = await c.folders(true); assert.equal(f3.find(f => f.path === 'Sent').total, 1); console.log('Sent folder has copy ✓');

  // drafts
  const d1 = await c.saveDraft({ to: ['x@y.com'], subject: 'draft v1', html: '<p>v1</p>', text: 'v1', attachments: [] });
  const d2 = await c.saveDraft({ to: ['x@y.com'], subject: 'draft v2', html: '<p>v2</p>', text: 'v2', attachments: [], previousDraft: { uid: d1.uid } });
  const dl = await c.list('Drafts', 0); console.log('drafts', d1, d2, dl.messages.map(m => m.subject + (m.draft ? '[D]' : ''))); assert.equal(dl.messages.length, 1);
  await c.deleteDraft(d2.uid); assert.equal((await c.list('Drafts', 0)).messages.length, 0);
  // folder ops
  await c.createFolder('Clients'); await c.renameFolder('Clients', 'Clients2'); await c.deleteFolder('Clients2');
  await c.markAllRead('INBOX'); assert.equal((await c.folders(true)).find(f => f.path === 'INBOX').unseen, 0);
  await c.stop();
  console.log('\nALL ENGINE TESTS PASSED');
  process.exit(0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
