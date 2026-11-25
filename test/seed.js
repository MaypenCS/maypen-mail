const { ImapFlow } = require('imapflow');
const crlf = s => Buffer.from(s.replace(/\r?\n/g, '\r\n'));
const now = Date.now();
const d = mins => new Date(now - mins * 60000).toUTCString();
const msgs = [
 [`Authentication-Results: mx.ionos.com; spf=pass; dkim=pass header.d=github.com; dmarc=pass
From: GitHub <noreply@github.com>
To: admin@maypencs.net
Subject: [MaypenCS/tracefind] Release v1.2.0 published
Date: ${d(12)}
Message-ID: <r1@github.com>
MIME-Version: 1.0
Content-Type: text/html; charset=utf-8

<div style="font-family:Segoe UI,Arial;max-width:560px;margin:auto"><h2 style="color:#24292f">tracefind v1.2.0</h2><p>A new release was published by <b>MaypenCS</b>.</p><ul><li>Faster username sweeps across 400+ sites</li><li>JSON + CSV export</li><li>New dark report theme</li></ul><p><a href="https://github.com/MaypenCS/tracefind/releases" style="background:#1f883d;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none">View release</a></p><img src="https://github.com/notifications/beacon/abc.gif" width="1" height="1"></div>`],
 [`Authentication-Results: mx.ionos.com; spf=fail smtp.mailfrom=ionos-billing.support; dkim=none; dmarc=fail
From: "IONOS Billing" <billing@ionos-billing.support>
Reply-To: payments.ionos@gmail.com
To: admin@maypencs.net
Subject: Action required: payment failed for maypencs.net
Date: ${d(35)}
Message-ID: <p1@ionos-billing.support>
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="X"

--X
Content-Type: text/html; charset=utf-8

<p>Dear customer,</p><p>Your payment for <b>maypencs.net</b> failed. Your domain and email will be suspended within 24 hours.</p><p><a href="http://45.133.1.20/ionos/pay">https://my.ionos.ca/billing</a></p>
--X
Content-Type: application/octet-stream; name="Invoice_88213.pdf.html"
Content-Disposition: attachment; filename="Invoice_88213.pdf.html"

<html>fake</html>
--X--`],
 [`Authentication-Results: mx.ionos.com; spf=pass; dkim=pass; dmarc=pass
From: Alex Rivera <alex.rivera@example.com>
To: admin@maypencs.net
Subject: Logo concepts for the new site
Date: ${d(80)}
Message-ID: <m1@gmail.com>
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="Y"

--Y
Content-Type: text/plain; charset=utf-8

Hey! Here are the logo concepts, let me know which direction you like.
Happy to tweak colours too.

--Y
Content-Type: image/png; name="logo-concepts.png"
Content-Disposition: attachment; filename="logo-concepts.png"
Content-Transfer-Encoding: base64

SUQzAwAAAAAA
--Y--`],
 [`Authentication-Results: mx.ionos.com; spf=pass; dkim=pass; dmarc=pass
From: Jordan Reyes <jordan@northbayclinic.ca>
To: admin@maypencs.net
Subject: Security assessment quote request
Date: ${d(60*20)}
Message-ID: <q1@northbayclinic.ca>
Content-Type: text/plain; charset=utf-8

Hi there,

We found Maypen Cybersecurity through your Facebook page. We're a 12-person clinic and want a phishing awareness session plus a network review. What would that cost?

Thanks,
Jordan`],
 [`Authentication-Results: mx.ionos.com; spf=pass; dkim=pass; dmarc=pass
From: Have I Been Pwned <noreply@haveibeenpwned.com>
To: admin@maypencs.net
Subject: Domain search verified for maypencs.net
Date: ${d(60*30)}
Message-ID: <h1@hibp.com>
Content-Type: text/plain

Your domain maypencs.net is now verified. No breaches found.`],
 [`From: "Microsoft 365" <no-reply@micros0ft-365.com>
To: admin@maypencs.net
Subject: Unusual sign-in activity detected
Date: ${d(60*50)}
Message-ID: <x1@micros0ft-365.com>
Content-Type: text/html

<p>We detected unusual sign-in activity. <a href="https://bit.ly/3xyz">Review activity</a></p>`],
 [`Authentication-Results: mx.ionos.com; spf=pass; dkim=pass; dmarc=pass
From: IONOS <info@ionos.ca>
To: admin@maypencs.net
Subject: Your website maypencs.net is live
Date: ${d(60*24*3)}
Message-ID: <i1@ionos.ca>
Content-Type: text/plain

Congratulations, your website is now published.`],
 [`Authentication-Results: mx.ionos.com; spf=pass; dkim=pass; dmarc=pass
From: Kali Linux <news@kali.org>
To: admin@maypencs.net
Subject: Kali 2026.4 release notes
Date: ${d(60*24*5)}
Message-ID: <k1@kali.org>
Content-Type: text/plain

New tools, kernel 6.x and improved Wi-Fi drivers.`],
];
(async () => {
  const c = new ImapFlow({ host: '127.0.0.1', port: 1143, secure: false, doSTARTTLS: false, auth: { user: 'admin@maypencs.net', pass: 'local-test-pass' }, logger: false });
  await c.connect();
  for (const f of await c.list()) { if (!['INBOX','Sent','Drafts','Junk','Trash'].includes(f.path)) { await c.mailboxDelete(f.path).catch(()=>{}); continue; } await c.mailboxOpen(f.path); await c.messageDelete('1:*').catch(()=>{}); }
  await c.mailboxCreate('Clients').catch(()=>{}); await c.mailboxCreate('Archive').catch(()=>{});
  msgs.reverse().forEach((x,i)=>x.push(i<3));
  for (const [m,seen] of msgs) await c.append('INBOX', crlf(m), seen ? ['\\Seen'] : []);
  await c.logout(); console.log('seeded');
})();
