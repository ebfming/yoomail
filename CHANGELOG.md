<!--
  - SPDX-FileCopyrightText: 2026 TigerSprite Team
  - SPDX-License-Identifier: AGPL-3.0-only
-->
# Changelog

YooMail is a fork of [Nextcloud Mail](https://github.com/nextcloud/mail).
All releases in this repository currently build on top of upstream
[5.10.12](https://github.com/nextcloud/mail/releases/tag/v5.10.12).

## [Unreleased]

### Security

- Fixed a delegation authorization gap that allowed delegated users to move
  or snooze mail into mailboxes belonging to other accounts of the owner.
- Derive the realtime WebSocket URL from the configured Nextcloud URL instead
  of the request Host header, preventing token redirection via Host spoofing.
- Scope contact photo lookups to the current user and respect the configured
  contact/user enumeration privacy settings.
- Count `Mail server denied authentication.` as an IMAP authentication failure
  for rate limiting.
- Restrict message body cache files to the Nextcloud runtime user and remove
  cached bodies when an account is deleted.
- Sign and verify internal realtime channel messages.
- Use YooMail route names instead of legacy upstream `mail.*` routes.
- Return generic errors for message deletion and HTML body loading failures.
- Updated DOMPurify, node-forge and CKEditor to patched versions.

## [0.3.0] - 2026-12-08

### Added

- Added an optional Nextcloud notification bell channel for new mail. It is
  configured together with the other personal notification channels and is
  disabled by default. Notifications are removed when the mail is read or
  deleted; dismissing a notification does not mark the mail as read.

### Changed

- Refactored notification handling into a shared mail-event layer (new mail,
  read, deleted) and independent sound, top app icon, toast, native browser,
  and Nextcloud notification channels. Read/delete changes now close the
  matching reminders on the other channels; dismissing a notification still
  does not change the mail state.

### Fixed

- Composer modal load failures no longer throw when the close or maximize
  action is used; the session now closes cleanly and the user gets a reload
  hint if the lazy chunk cannot be loaded.
- Deleting a message now removes its unread badge immediately, retries
  transient failures, and restores the badge with an error toast if all
  attempts fail. Delete attempts also clear the Nextcloud, top icon, toast,
  and native notification surfaces for that mail; a failed delete does not
  re-announce the same mail.
- Deduplicated bottom-right new-mail toasts across realtime and mailbox-sync
  sources by claiming every available message identifier.
- Use a dedicated high-contrast YooMail icon for Nextcloud notifications.
- Fixed unread badges that flickered when an IMAP server reported an
  impossible `UNSEEN` count (more unread messages than the mailbox total).
  Inconsistent server values are now verified with `SEARCH UNSEEN` and
  clamped to the mailbox size.
- Added a visible error toast when mailbox synchronization fails. IMAP
  authentication failures now return a clear message asking the user to check
  the account password or app password instead of the generic "Server error".
- Persisted newly sent messages into the local Sent cache immediately after a
  successful copy to the IMAP Sent mailbox, instead of waiting for the next
  background or realtime mailbox sync.
- Reconciled read/unread flag changes made by other clients: IMAP IDLE
  `FETCH` responses now trigger a mailbox sync, so unread badges clear as soon
  as the message is read elsewhere.
- Cleared the top app icon marker once the INBOX unread count reaches zero,
  including messages read on another device, and reconciled the marker with
  the current unread state when a page loads.
- Deduplicated new-mail notifications per message instead of per sync batch,
  so one email no longer plays the sound or shows the toast multiple times
  across realtime events, mailbox sync responses, or browser tabs. Initial
  mailbox syncs also no longer notify for old messages.

## [0.2.0] - 2026-09-06

### Added

- Added same-site global new-mail notifications with browser notification,
  sound, YooMail toast, and top app icon marker channels.
- Added YooMail admin settings for realtime mode, time format defaults, delete
  synchronization, cleanup policy, fetch range, and OAuth integration.
- Added richer composer image layout controls, including block alignment,
  inline image mode, and text-wrapping styles.

### Changed

- Hardened realtime delivery with signed local IPC messages, safer reconnects,
  improved worker recovery, and runtime logs under the Nextcloud data
  directory.
- Aligned Gmail and Microsoft OAuth callbacks to YooMail routes for standalone
  distribution.
- Updated release metadata, README, deployment notes, code standards, security
  notes, and upgrade documentation for public App Store preparation.

### Fixed

- Fixed notification settings persistence, initialization, and cross-tab
  delivery edge cases.
- Fixed stale message, stale folder, mailbox subscribe/unsubscribe, remote
  deletion, and initial sync failure cases.
- Fixed attachment links that still pointed to upstream Mail routes and could
  break downloads from cached message bodies.
- Fixed signature editor crashes and YooMail route HTTP 500 errors introduced
  during realtime hardening.

## [0.1.0] - 2026-08-13

### Added

- Added realtime delivery through the `realtime/` service
  (Workerman + IMAP IDLE + WebSocket), with automatic list refresh in the
  browser.
- Added persistent message body caching through `MessageBodyStorage` for
  near-instant reopen performance.
- Added compatibility fixes for some Chinese mail providers whose localized
  special-use folders could trigger repeated UIDVALIDITY cache resets.
- Added the product README, changelog, and deployment guide
  (`help/DEPLOYMENT.md`).

### Changed

- Renamed the app to **YooMail**, independent from the upstream `mail` app.
- Renamed the PHP namespace from `OCA\Mail` to `OCA\YooMail`.
- Renamed database tables from `mail_*` to `yoomail_*`, keeping data isolated
  from upstream Mail.
- Renamed occ commands from `mail:*` to `yoomail:*`
  (for example `yoomail:account:sync`).
- Assigned dedicated realtime service ports
  (`WS 8789 / IPC 8790 / Channel 2207`) so YooMail can coexist with the
  upstream realtime stack.

### Upstream base

- Based on Nextcloud Mail **5.10.12**, preserving upstream mail features such
  as multiple accounts, threading, encryption, S/MIME, and integration with
  Contacts, Calendar, and Files.

[0.3.0]: https://github.com/tigersprite/yoomail/releases/tag/v0.3.0
[0.2.0]: https://github.com/tigersprite/yoomail/releases/tag/v0.2.0
[0.1.0]: https://github.com/tigersprite/yoomail/releases/tag/v0.1.0
