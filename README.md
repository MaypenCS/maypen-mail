<p align="center"><img src="assets/icon.png" width="96" alt="Maypen Mail"></p>
<h1 align="center">maypen <span>mail</span></h1>
<p align="center"><b>Secure email for Windows 11 that spots phishing before you click.</b><br>
by <a href="https://maypencs.net">Maypen Cybersecurity</a> · <a href="https://x.com/MaypenCS">@MaypenCS</a></p>

<p align="center"><a href="https://github.com/MaypenCS/maypen-mail/releases/latest"><b>⬇ Download the latest installer</b></a></p>

![Maypen Shield flagging a phishing email](docs/shield.png)

## Why
Email is still the easiest way into a business. Maypen Mail is a full desktop email client with a security analyst built in: **Maypen Shield** inspects every message and tells you, in plain language, why it's safe or why it isn't.

## Maypen Shield checks
- **Sender authentication**: SPF, DKIM and DMARC results from your mail server
- **Spoofing**: display names hiding a different address, Reply-To sent somewhere else, brand names from free mailboxes
- **Lookalike domains**: `paypa1.com`, `micros0ft.com`, punycode tricks, and fakes of *your own* domain
- **Links**: text that shows one site but goes to another, raw IP links, URL shorteners. The real destination is shown before your browser opens
- **Attachments**: executables, script and HTML files, double extensions (`Invoice.pdf.exe`), reversed-text tricks, macro documents
- **Pressure language** typical of phishing, plus a 0–100 risk score and the full delivery path

## Email features
- Any IMAP/SMTP provider, with presets for IONOS, Gmail, Microsoft 365, Yahoo and iCloud
- Multiple accounts and a unified inbox; folders, drag-and-drop, bulk actions, server search
- Instant push for new mail (IMAP IDLE), Windows notifications, tray icon with unread badge
- Rich-text compose, attachments, pasted images, signatures, contact autocomplete
- Undo send, scheduled send, drafts synced to the server, snooze, flags, read receipts
- Remote images and tracking pixels blocked by default; dark reading mode
- Keyboard shortcuts (press `?`), print, save as `.eml`, raw headers

## Privacy & security
- Passwords encrypted with Windows DPAPI, tied to your Windows account
- HTML email renders in a script-free sandbox with a strict Content Security Policy
- No telemetry and no servers of ours: the app talks only to your mail provider

| Inbox | Compose |
|---|---|
| ![Inbox](docs/inbox.png) | ![Compose](docs/compose.png) |

## Install
Download **Maypen Mail Setup.exe** from [Releases](https://github.com/MaypenCS/maypen-mail/releases/latest) and run it. No admin rights needed.
The installer isn't code-signed yet, so Windows SmartScreen may warn you: click **More info → Run anyway**.

## Build from source
```bash
npm install
npm start                                  # run in development
npx electron-builder --win dir --x64       # build the app
makensis -DPLUGINDIR=<path-to-WinShell-plugin> build/installer.nsi   # build the installer
```
Stack: Electron, ImapFlow, Nodemailer, mailparser, sanitize-html.

---
<p align="center"><i>think like an attacker. build the defense.</i></p>
