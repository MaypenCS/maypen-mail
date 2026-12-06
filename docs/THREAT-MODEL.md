# Maypen Mail — threat model

Scope: Maypen Mail v1.0.1 (Windows desktop, Electron), as written in this repository. The Android build isn't covered. This describes what the code does today, not plans.

## 1. What Maypen Mail is

A desktop IMAP/SMTP email client. It connects straight from the user's PC to their own mail provider. There is no Maypen server in the path, no account system, no telemetry and no update service.

```
 ┌───────────────────────── User's Windows PC ─────────────────────────┐
 │                                                                     │
 │  Renderer (app UI)            Main process (Node.js)                │
 │  sandbox, contextIsolation    IMAP (ImapFlow) / SMTP (Nodemailer)   │
 │  CSP: connect-src 'none'  ◄─IPC─►  Maypen Shield analysis           │
 │     │                              JSON store + DPAPI secrets       │
 │     ▼                                   │                           │
 │  Email body iframe                      │                           │
 │  sandbox (no scripts), own CSP          │                           │
 └─────────────────────────────────────────┼───────────────────────────┘
                                           │ TLS (SSL/TLS or STARTTLS)
                                           ▼
                                Mail provider (IONOS, Gmail, M365 …)
```

## 2. Trust boundaries

| # | Boundary | Trusted side | Untrusted side |
|---|---|---|---|
| B1 | Network | The PC | Everything on the wire between the PC and the mail provider |
| B2 | Mail provider | Provider's servers (trusted to deliver mail and record SPF/DKIM/DMARC results) | Anyone who can send an email to the user |
| B3 | Email content → app | Main process and app UI code | Message HTML, text, headers, links and attachments (attacker-controlled) |
| B4 | Renderer → main | Main process | Renderer (holds parsed message data; must be assumed compromisable) |
| B5 | Windows user account | The logged-in Windows user | Other local users, offline disk access |

## 3. What it protects against

| Threat | Protection in the code | Where |
|---|---|---|
| Passive eavesdropping / tampering on the network (B1) | IMAP and SMTP over TLS when the account's connection security is SSL/TLS or STARTTLS (every provider preset uses one of them; the form also offers "None (insecure)", see section 4). SMTP `requireTLS` is set for STARTTLS. **Certificate verification is on by default but can be turned off per server:** the code sets `tls: { rejectUnauthorized: !allowInvalidCert }` for IMAP and for SMTP. `allowInvalidCert` is a hidden field on the account's `imap` / `smtp` settings. The account form never shows or sets it, but `store.saveAccount()` stores those settings as given, so it is set if someone edits `accounts.json` or if any renderer code calls `accounts:save` with it (W7). When it is `true`, the app accepts any certificate for that server (expired, self-signed or an attacker's), with no warning in the UI, so anyone who can intercept the connection could read the password and mail | `src/lib/mail.js` lines 121 and 324, `src/lib/store.js` `saveAccount()` |
| Script execution from email HTML (B3) | HTML is passed through `sanitize-html` (no `<script>`, no event handlers), rendered in an `<iframe sandbox="allow-same-origin">` without `allow-scripts`, with its own CSP `script-src 'none'; form-action 'none'` | `src/lib/security.js`, `src/renderer/app.js` |
| Tracking pixels / remote content (B3) | Remote images blocked by default by the body CSP (`img-src data:`); `cid:` inline images converted to `data:` URIs so they never hit the network. Per-message "load images" and a trusted-sender list are user choices | same |
| App window hijack (B3) | Navigation of the app window blocked; new windows denied and only `http(s)`/`mailto` opened externally; app CSP `connect-src 'none'`; Node integration off; renderer `sandbox: true`; permission requests limited to notifications and clipboard writes | `src/main.js`, `src/renderer/index.html` |
| Phishing and spoofing (B2/B3) | **Maypen Shield** heuristics on every opened message: SPF/DKIM/DMARC results from `Authentication-Results`, Reply-To mismatch, display-name address spoofing, brand names from free mailboxes, punycode and lookalike domains (edit distance and homoglyphs against a brand list and the user's own domains), deceptive link text, raw-IP links, URL shorteners, risky/macro/archive attachments, double extensions, right-to-left filename tricks, urgency wording | `src/lib/security.js` |
| Deceptive links (B3) | Link clicks show the real destination first (setting on by default); deceptive, IP-based or "threat" message links always ask | `src/renderer/app.js` |
| Dangerous attachments (B3) | Risky types are flagged in the reader and need an extra "Open anyway" confirmation | `src/renderer/app.js` |
| Stolen password file (B5) | IMAP/SMTP passwords stored encrypted with Windows DPAPI via Electron `safeStorage`, tied to the Windows user account. Passwords are never sent to the renderer (`publicAccounts()` strips them) | `src/lib/store.js` |

## 4. What it can't protect against

- **A compromised PC or Windows account.** Malware running as the user can decrypt DPAPI secrets, read the local cache and drive the app. DPAPI protects against copying the file elsewhere, not against code running as that user.
- **A compromised or malicious mail provider.** The provider sees all mail and can forge `Authentication-Results`. Shield trusts those headers.
- **Phishing that passes every heuristic.** Shield is pattern-based. A clean verdict ("Verified safe") means no listed warning signs were found, not that the message is safe. New brands, well-made lookalikes, compromised legitimate accounts and plain-text social engineering can get through.
- **What happens after the user opens an attachment or link.** Once a file is opened or a link launched in the browser, Maypen Mail has no control.
- **End-to-end encryption.** There is no S/MIME or PGP. Messages are protected in transit to the provider only, and stored unencrypted on the provider's servers.
- **Weak or reused mail passwords, missing MFA.** The app uses the password the user enters (app passwords where the provider requires them).
- **A user choosing "None" for connection security.** The account form offers a no-encryption option; with it, the password and mail travel in clear text.
- **An account with `allowInvalidCert` set.** For that server, certificate checks are off, so TLS no longer protects against an attacker who can intercept the connection (see section 3 and W7). The app shows no sign that the flag is set.

## 5. Where credentials are stored

| Item | Location | Protection |
|---|---|---|
| IMAP and SMTP passwords | `%APPDATA%\Maypen Mail\data\accounts.json`, fields `imapPass` / `smtpPass` | `dpapi:` + base64 of `safeStorage.encryptString()` output (Windows DPAPI, current user) |
| **Fallback** | same | If `safeStorage.isEncryptionAvailable()` returns false, the password is stored as `b64:` + **plain base64**, which is not encryption (see W3) |
| Account settings (email, hosts, ports, signature) | `accounts.json` | Not encrypted |

In memory, decrypted passwords are held by each live IMAP/SMTP connection object in the main process.

## 6. Weaknesses found in this review

Numbered for reference; W1, W2 and W7 matter most. None are fixed in this PR; this is documentation only.

- **W1. Opened or saved attachments don't get Mark-of-the-Web.** `att:open`, `att:save` and `att:saveAll` write files with `fs.writeFileSync` and no `Zone.Identifier` stream. Windows SmartScreen and Office Protected View use that mark to treat downloaded files as untrusted, so an `.exe`, `.lnk`, `.hta` or macro document opened from Maypen Mail gets fewer Windows warnings than the same file downloaded in a browser or opened from Outlook. Files inside a saved `.zip` inherit nothing either. The in-app "Open anyway" prompt is the only barrier. *Suggested fix:* write `<file>:Zone.Identifier` with `[ZoneTransfer]\r\nZoneId=3` after every attachment write (and to temp files), and consider blocking direct open of the highest-risk types (`exe`, `scr`, `hta`, `lnk`, `js`, `vbs`, `ps1`, `msi`).
- **W2. The renderer can call every IPC handler.** `preload.js` exposes a generic `invoke(channel, ...args)` with no channel allow-list, and the handlers don't check the caller. Today the renderer only runs the app's own code and message HTML can't run scripts, so this needs a separate bug (for example an injection in the app UI) to matter. If that happened, handlers such as `mail:send` (attachments by local path), `file:stat`, `accounts:remove` and `mail:folderDelete` would be reachable. *Suggested fix:* allow-list channels in the preload and validate arguments (especially file paths) in the main process.
- **W3. Base64 fallback for passwords.** If DPAPI isn't available, passwords are saved as base64. On Windows this should be rare, but the app should refuse to save the password (or warn) rather than silently store a reversible value.
- **W4. Opened attachments stay in `%TEMP%\maypen-mail`.** Files written by `att:open` and forward (`att:tempPaths`) are never cleaned up. *Suggested fix:* delete the folder on startup/quit.
- **W5. Local caches are plain text.** Message list cache (sender, subject, snippet), auto-collected contacts and **scheduled messages (full drafts)** are plain JSON in `%APPDATA%\Maypen Mail\data`. This is normal for desktop mail clients, but it should be documented (done in `PRIVACY.md`) or encrypted with DPAPI too.
- **W6. "Verified safe" wording.** The trusted verdict label can read as a guarantee. Something like "No warning signs found" would match what the check actually does.
- **W7. `accounts:save` accepts any `imap` / `smtp` fields, including `allowInvalidCert`.** `saveAccount()` copies the objects it is given (`imap: { ...input.imap }`, `smtp: { ...input.smtp }`), and `src/lib/mail.js` turns certificate verification off when `allowInvalidCert` is true. The UI never sets the flag, but a hand-edited `accounts.json` or any renderer call to `accounts:save` (reachable through W2) can switch certificate checks off for an account without any visible sign. *Suggested fix:* allow-list the account fields in `saveAccount()` (`host`, `port`, `security`, `user`) and drop `allowInvalidCert`, or keep it only behind an explicit, visible per-account warning.

## 7. Assumptions

- Windows 10/11 with a password-protected user account.
- Users install the build from the official GitHub release. The installer isn't code-signed yet (README says so), so users can't verify the publisher through Windows.
- Electron and the npm dependencies (`imapflow`, `nodemailer`, `mailparser`, `sanitize-html`) are kept up to date. There is no auto-update, so users must install new versions themselves.
