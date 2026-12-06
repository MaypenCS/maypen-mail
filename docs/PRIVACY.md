# Maypen Mail — privacy

Scope: Maypen Mail v1.0.1 for Windows, as written in this repository.

**Short version:** Maypen Mail runs on your PC and talks only to your own mail provider. Maypen Cybersecurity runs no server for it and receives none of your email, contacts, passwords or usage data.

## What data the app processes

| Data | What the app does with it | Leaves your PC? |
|---|---|---|
| **Email content** (body, HTML, text) | Downloaded from your provider over IMAP when you open a message, parsed in memory, sanitised and shown. Not saved to disk by the app, except scheduled messages (below) and `.eml` files you choose to save | Only to your provider (drafts and sent mail are saved to your provider's folders) |
| **Metadata** (sender, recipients, subject, date, flags, size) | Used to build message lists. The first 50 messages per folder (80 for the unified inbox) are cached locally for fast startup | No |
| **Headers** (`Authentication-Results`, `Received`, `Reply-To` …) | Read by Maypen Shield to check SPF/DKIM/DMARC results, spoofing and the delivery path | No |
| **Links** | Extracted from the message HTML and checked locally (deceptive text, raw IPs, shorteners). **No link is looked up online** and no URL reputation service is called | Only if you click a link: your default browser opens it |
| **Attachments** | Held in memory (up to 300 recent ones) and checked by file name and extension only — contents are not scanned. Written to disk only when you save, open or forward one | No |
| **Remote images** | Blocked by default. If you load them (per message, a trusted sender, or the global setting), your PC fetches them from the sender's servers, which can tell the sender you opened the email | Yes, to the image host, only when you allow it |
| **Contacts** | Addresses you send to, senders of new incoming mail, and senders of inbox messages you've replied to are collected automatically for autocomplete | No |
| **Passwords** | Encrypted with Windows DPAPI and used to log in to your provider | Only to your provider, over the connection security you choose. Certificates are checked by default; a hidden per-account setting (`allowInvalidCert`, not in the account form) turns that off. See `THREAT-MODEL.md`, section 3 and W7 |
| **Read receipts** | If you tick "Read receipt" on a message you send, a `Disposition-Notification-To` header with your address is added. Incoming receipt requests aren't answered automatically | With that sent message |

## Third-party calls

| Call | When | What is sent |
|---|---|---|
| Your IMAP and SMTP servers | Always | Your login and mail |
| Remote image hosts | Only when you allow remote images | A normal image request from your IP address (referrer is suppressed) |
| Your web browser | When you open a link | The link |

There are **no** breach lookups, link-scanning services, analytics, crash reporting, advertising or update checks in this version.

## What is stored on your PC

All in `%APPDATA%\Maypen Mail\data\` unless noted. The **Open data folder** button in Settings opens it.

| File | Contents | Encrypted? |
|---|---|---|
| `accounts.json` | Account names, email addresses, server settings, signatures, encrypted passwords | Passwords: yes (DPAPI)*. Everything else: no |
| `settings.json` | App preferences, trusted-sender list | No |
| `contacts.json` | Auto-collected addresses, names, use count, last used | No |
| `listcache.json` | Recent message summaries (sender, subject, snippet, date) per folder | No |
| `scheduled.json` | Messages scheduled to send later, including full content, until they're sent or cancelled | No |
| `snoozed.json` | Snoozed message references and summaries until they return | No |
| `window.json` | Window size and position | No |
| `%TEMP%\maypen-mail\` | Copies of attachments you opened or forwarded | No — currently not cleaned up automatically |

\* If Windows encryption is unavailable, passwords fall back to base64, which is not encryption. See `THREAT-MODEL.md`, W3.

## Retention

- The app keeps local data until you remove it. Removing an account deletes its entry from `accounts.json` (including its encrypted passwords). Cached lists and contacts aren't deleted per account.
- Uninstalling the app doesn't necessarily delete `%APPDATA%\Maypen Mail\`; delete that folder to remove everything.
- Your email itself stays on your provider's servers under their retention rules.

## Logs

The app doesn't write log files. The IMAP library's logger is turned off. Errors may appear in the developer console only.

## Contact

Questions: admin@maypencs.net
