'use strict';
// Maypen Shield — per-message threat analysis + safe HTML rendering prep
const sanitizeHtml = require('sanitize-html');

const RISKY_EXT = new Set(['exe', 'scr', 'com', 'pif', 'bat', 'cmd', 'js', 'jse', 'vbs', 'vbe', 'wsf', 'wsh', 'ps1', 'psm1', 'hta',
  'msi', 'msp', 'jar', 'lnk', 'iso', 'img', 'vhd', 'vhdx', 'cpl', 'reg', 'dll', 'sys', 'appx', 'msix', 'appinstaller', 'scf',
  'url', 'library-ms', 'xll', 'one', 'chm', 'svg', 'html', 'htm', 'shtml', 'xhtml']);
const MACRO_EXT = new Set(['docm', 'xlsm', 'pptm', 'dotm', 'xltm', 'xlam', 'ppam', 'sldm']);
const ARCHIVE_EXT = new Set(['zip', 'rar', '7z', 'gz', 'tar', 'cab', 'ace', 'arj', 'xz', 'bz2']);
const SHORTENERS = new Set(['bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd', 'buff.ly', 'rebrand.ly', 'cutt.ly',
  'shorturl.at', 'rb.gy', 't.ly', 'tiny.cc', 'lnkd.in', 's.id', 'qrco.de']);
const BRANDS = ['paypal', 'microsoft', 'office365', 'outlook', 'apple', 'icloud', 'google', 'gmail', 'amazon', 'netflix', 'ionos',
  'facebook', 'instagram', 'linkedin', 'dropbox', 'docusign', 'adobe', 'rbc', 'td', 'tdbank', 'scotiabank', 'bmo', 'cibc',
  'interac', 'canadapost', 'cra-arc', 'fedex', 'dhl', 'ups', 'usps', 'chase', 'wellsfargo', 'coinbase', 'binance', 'github',
  'maypencs'];
const URGENCY = /\b(urgent|immediately|action required|verify your|account (?:is )?(?:suspended|locked|disabled)|password (?:expire|reset)|unusual (?:sign-?in|activity)|confirm your|final notice|wire transfer|gift ?cards?|invoice (?:attached|overdue)|payment (?:failed|declined)|within 24 hours|security alert|refund|you(?:'ve| have) won)\b/i;
const FREEMAIL = new Set(['gmail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'aol.com', 'icloud.com', 'proton.me',
  'protonmail.com', 'gmx.com', 'mail.com', 'yandex.com', 'zoho.com']);

function domainOf(a) {
  if (!a) return '';
  const i = a.lastIndexOf('@');
  return (i >= 0 ? a.slice(i + 1) : a).toLowerCase().replace(/[>\s]/g, '');
}

function baseDomain(d) {
  const parts = (d || '').split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const sld = parts[parts.length - 2];
  if (['co', 'com', 'org', 'net', 'gov', 'ac', 'edu'].includes(sld) && parts[parts.length - 1].length === 2) return parts.slice(-3).join('.');
  return parts.slice(-2).join('.');
}

function lev(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m || !n) return m || n;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

function normalizeHomoglyph(s) {
  return s.replace(/0/g, 'o').replace(/1/g, 'l').replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/3/g, 'e').replace(/5/g, 's').replace(/\$/g, 's');
}

function hostOf(u) {
  try { return new URL(u).hostname.toLowerCase(); } catch { return ''; }
}

function parseAuthResults(headers) {
  const out = { spf: 'none', dkim: 'none', dmarc: 'none', raw: [] };
  const vals = [];
  const h = headers.get('authentication-results');
  if (Array.isArray(h)) vals.push(...h); else if (h) vals.push(h);
  const arc = headers.get('arc-authentication-results');
  if (!vals.length && arc) vals.push(...(Array.isArray(arc) ? arc : [arc]));
  for (const v of vals) {
    const s = typeof v === 'string' ? v : (v && v.value) || JSON.stringify(v);
    out.raw.push(s);
    const grab = k => { const m = s.match(new RegExp('\\b' + k + '\\s*=\\s*([a-z]+)', 'i')); return m ? m[1].toLowerCase() : null; };
    for (const k of ['spf', 'dkim', 'dmarc']) {
      const r = grab(k);
      if (r && (out[k] === 'none' || r === 'pass')) out[k] = r;
    }
  }
  const rspf = headers.get('received-spf');
  if (out.spf === 'none' && rspf) {
    const s = String(Array.isArray(rspf) ? rspf[0] : rspf);
    const m = s.match(/^\s*([a-z]+)/i);
    if (m) out.spf = m[1].toLowerCase();
  }
  return out;
}

function receivedHops(headers) {
  let r = headers.get('received');
  if (!r) return [];
  if (!Array.isArray(r)) r = [r];
  return r.map(x => String(x).replace(/\s+/g, ' ').trim()).slice(0, 15);
}

function extractLinks(html) {
  const links = [];
  if (!html) return links;
  const re = /<a\b[^>]*?href\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) && links.length < 400) {
    const href = m[2].replace(/&amp;/g, '&').trim();
    const text = m[3].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
    links.push({ href, text });
  }
  return links;
}

function analyze(parsed, ownDomains = []) {
  const findings = [];
  let score = 0;
  const add = (level, title, detail) => {
    findings.push({ level, title, detail });
    score += level === 'high' ? 35 : level === 'warn' ? 15 : level === 'info' ? 3 : 0;
  };

  const from = (parsed.from && parsed.from.value && parsed.from.value[0]) || {};
  const fromAddr = (from.address || '').toLowerCase();
  const fromDomain = domainOf(fromAddr);
  const fromName = from.name || '';
  const auth = parseAuthResults(parsed.headers);

  // Authentication
  if (auth.dmarc === 'fail') add('high', 'DMARC failed', `The sender domain ${fromDomain} did not authenticate this message. It may be spoofed.`);
  else if (auth.dmarc === 'pass') add('ok', 'DMARC passed', `Message is aligned with ${fromDomain}'s published policy.`);
  if (auth.spf === 'fail' || auth.spf === 'softfail') add(auth.spf === 'fail' ? 'high' : 'warn', `SPF ${auth.spf}`, 'The sending server is not authorized to send for this domain.');
  else if (auth.spf === 'pass') add('ok', 'SPF passed', 'Sending server is authorized by the domain.');
  if (auth.dkim === 'fail') add('warn', 'DKIM signature failed', 'The cryptographic signature did not verify — the message may have been altered.');
  else if (auth.dkim === 'pass') add('ok', 'DKIM verified', 'Cryptographic signature is valid.');
  if (auth.spf === 'none' && auth.dkim === 'none' && auth.dmarc === 'none') add('info', 'No authentication results', 'Your mail server did not record SPF/DKIM/DMARC results for this message.');

  // Reply-To mismatch
  const rt = parsed.replyTo && parsed.replyTo.value && parsed.replyTo.value[0];
  if (rt && rt.address && baseDomain(domainOf(rt.address)) !== baseDomain(fromDomain)) {
    add(FREEMAIL.has(domainOf(rt.address)) ? 'high' : 'warn', 'Replies go somewhere else',
      `Sent from ${fromAddr} but replies will go to ${rt.address}. Common in impersonation and invoice fraud.`);
  }

  // Display-name spoofing
  const nameEmail = fromName.match(/[\w.+-]+@[\w-]+\.[\w.-]+/);
  if (nameEmail && nameEmail[0].toLowerCase() !== fromAddr) {
    add('high', 'Display name shows a different address', `Name claims "${nameEmail[0]}" but the real sender is ${fromAddr}.`);
  }
  const nameLower = fromName.toLowerCase();
  for (const b of BRANDS) {
    if (b.length > 3 && nameLower.includes(b) && !fromDomain.includes(b) && FREEMAIL.has(fromDomain)) {
      add('high', 'Brand name from a free mailbox', `"${fromName}" is sending from a free ${fromDomain} address.`);
      break;
    }
  }

  // Lookalike domains
  if (fromDomain.includes('xn--')) add('high', 'Internationalized (punycode) domain', `${fromDomain} uses lookalike characters.`);
  const fd = baseDomain(fromDomain).split('.')[0];
  const ownBases = ownDomains.map(d => baseDomain(d).split('.')[0]).filter(Boolean);
  const tokens = [fd, ...fd.split(/[-_]/)].filter(t => t.length >= 4);
  const targets = [...new Set([...BRANDS, ...ownBases])].filter(t => t.length >= 4);
  let look = null;
  for (const target of targets) {
    if (fd === target) { look = null; break; }
    for (const tk of tokens) {
      const d1 = lev(tk, target), d2 = lev(normalizeHomoglyph(tk), target);
      if ((d1 > 0 && d1 <= (target.length > 6 ? 2 : 1)) || (d2 === 0 && tk !== target) || (tk === target && tk !== fd)) { look = target; break; }
    }
    if (look) break;
  }
  if (look) add('high', 'Lookalike domain', `${fromDomain} imitates "${look}". Check the spelling carefully.`);

  // Links
  const links = extractLinks(parsed.html || '');
  let deceptive = 0, ipLinks = 0, shortLinks = 0, insecure = 0;
  const linkHosts = new Set();
  for (const l of links) {
    const h = hostOf(l.href);
    if (!h) continue;
    linkHosts.add(h);
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.startsWith('[')) ipLinks++;
    if (SHORTENERS.has(h)) shortLinks++;
    if (l.href.startsWith('http:')) insecure++;
    const shown = l.text.match(/^(?:https?:\/\/)?((?:[\w-]+\.)+[a-z]{2,})(?:[\/:?#]|$)/i);
    if (shown && baseDomain(shown[1].toLowerCase()) !== baseDomain(h)) deceptive++;
  }
  if (deceptive) add('high', `${deceptive} deceptive link${deceptive > 1 ? 's' : ''}`, 'Link text shows one website but actually goes to another.');
  if (ipLinks) add('high', 'Links to raw IP addresses', `${ipLinks} link(s) point to a numeric IP instead of a domain name.`);
  if (shortLinks) add('warn', 'Shortened links', `${shortLinks} link(s) use a URL shortener that hides the destination.`);
  if (insecure > 3) add('info', 'Unencrypted links', `${insecure} links use http:// instead of https://.`);

  // Attachments
  for (const a of parsed.attachments || []) {
    const fn = (a.filename || '').toLowerCase();
    const parts = fn.split('.');
    const ext = parts.length > 1 ? parts.pop() : '';
    if (RISKY_EXT.has(ext)) add('high', `Dangerous attachment: ${a.filename}`, `.${ext} files can run code or harvest credentials. Do not open unless you were expecting it.`);
    else if (MACRO_EXT.has(ext)) add('warn', `Macro-enabled document: ${a.filename}`, 'Office macros are a common malware vector. Keep macros disabled.');
    else if (ARCHIVE_EXT.has(ext)) add('info', `Compressed attachment: ${a.filename}`, 'Archives can hide executables. Scan before extracting.');
    if (parts.length > 1 && /^(pdf|doc|docx|xls|xlsx|jpg|png|txt)$/.test(parts[parts.length - 1]) && (RISKY_EXT.has(ext) || MACRO_EXT.has(ext))) {
      add('high', 'Double file extension', `${a.filename} disguises its real type.`);
    }
    if (/[‮‭]/.test(a.filename || '')) add('high', 'Reversed-text filename trick', `${a.filename} uses hidden Unicode to fake its extension.`);
  }

  // Language cues
  const subj = parsed.subject || '';
  const body = (parsed.text || '').slice(0, 5000);
  if (URGENCY.test(subj) || URGENCY.test(body)) add('info', 'Pressure language', 'Uses urgency or account-threat wording typical of phishing. Verify through a known channel.');

  // Tracking
  const html = parsed.html || '';
  const pixels = (html.match(/<img\b[^>]*(?:width\s*=\s*["']?[01]["']?[^>]*height\s*=\s*["']?[01]|height\s*=\s*["']?[01]["']?[^>]*width\s*=\s*["']?[01])[^>]*>/gi) || []).length;
  const remoteImgs = (html.match(/<img\b[^>]*src\s*=\s*["']?https?:/gi) || []).length + (html.match(/url\(\s*["']?https?:/gi) || []).length;

  score = Math.min(100, score);
  const hasHigh = findings.some(f => f.level === 'high');
  const verdict = hasHigh || score >= 45 ? 'danger' : score >= 15 ? 'caution' : 'trusted';

  return {
    verdict, score, findings,
    auth: { spf: auth.spf, dkim: auth.dkim, dmarc: auth.dmarc },
    authRaw: auth.raw,
    hops: receivedHops(parsed.headers),
    links: { total: links.length, hosts: [...linkHosts].slice(0, 30) },
    tracking: { pixels, remoteImages: remoteImgs },
    fromDomain,
  };
}

const ALLOWED_TAGS = sanitizeHtml.defaults.allowedTags.concat([
  'img', 'style', 'center', 'font', 'span', 'div', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'colgroup', 'col',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'u', 's', 'strike', 'sup', 'sub', 'small', 'big', 'hr', 'br', 'figure', 'figcaption',
  'picture', 'source', 'section', 'article', 'header', 'footer', 'main', 'nav', 'address', 'mark', 'del', 'ins',
]);

function sanitizeEmailHtml(html, attachments = []) {
  // Inline cid: images as data URIs (never hit the network)
  const cidMap = {};
  for (const a of attachments) {
    if (a.cid && a.content) cidMap[a.cid.replace(/[<>]/g, '')] = `data:${a.contentType};base64,${a.content.toString('base64')}`;
  }
  let out = sanitizeHtml(html || '', {
    allowedTags: ALLOWED_TAGS,
    allowVulnerableTags: true, // <style> needed for layout; scripts are impossible (sandbox + CSP)
    allowedAttributes: {
      '*': ['style', 'class', 'id', 'align', 'valign', 'width', 'height', 'bgcolor', 'color', 'dir', 'title', 'lang', 'border',
        'cellpadding', 'cellspacing', 'colspan', 'rowspan', 'background', 'face', 'size', 'role', 'nowrap'],
      a: ['href', 'name', 'target', 'title', 'style', 'class'],
      img: ['src', 'alt', 'width', 'height', 'style', 'class', 'border', 'align'],
      source: ['srcset', 'media', 'type'],
    },
    allowedSchemes: ['http', 'https', 'mailto', 'tel', 'cid', 'data'],
    allowedSchemesByTag: { img: ['http', 'https', 'cid', 'data'] },
    allowProtocolRelative: false,
    transformTags: {
      img: (tag, attribs) => {
        if (attribs.src && attribs.src.startsWith('cid:')) {
          const k = attribs.src.slice(4);
          if (cidMap[k]) attribs.src = cidMap[k];
        }
        return { tagName: 'img', attribs };
      },
    },
  });
  return out;
}

module.exports = { analyze, sanitizeEmailHtml, domainOf };
