## Maypen Mail v1.0.1

First public release of Maypen Mail, a secure, security-first email client for Windows 11.

**Highlights**
- Maypen Shield: per-message threat analysis (SPF/DKIM/DMARC, spoofing, lookalike domains, deceptive links, dangerous attachments) with a risk score
- Tracking pixels and remote images blocked by default
- Works with any IMAP/SMTP provider (presets for IONOS, Gmail, Microsoft 365, Yahoo, iCloud)
- Push notifications, unified inbox, undo send, scheduled send, snooze, drafts

**Fixed in 1.0.1**
- Outgoing mail now picks the right encryption for the port automatically (465 → SSL/TLS, 587 → STARTTLS) and retries once if a server expects the other mode. This fixes `WRONG_VERSION_NUMBER` send errors.

**Install:** download the installer below and run it (no admin rights needed). It isn't code-signed yet, so if SmartScreen appears, click *More info → Run anyway*.
