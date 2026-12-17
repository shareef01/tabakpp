# Release notes & pre-upgrade advisory — proposed v1.0.25

Proposed version: **1.0.25** (Android `versionName 1.0.25`, derived
`versionCode 10025`). Tag `v1.0.25` is not present in the repository at the
time of preparation; the human release operator must confirm availability
before the release workflow creates it. Repository convention: release notes
live in `.github/release-notes/v<version>.md` and the protected
`release-android.yml` workflow requires that file before tagging/publishing;
this package adds `.github/release-notes/v1.0.25.md`.

## Supported languages

The repository currently ships **English only**: `androidApp/src/main/res/values/strings.xml`
contains only `app_name`, the Compose UI strings are English literals, and no
`values-<locale>` / web i18n locale resources exist. The Android upgrade notice
is implemented through Android string resources (`composeApp/src/androidMain/res/values/strings.xml`)
so it is localizable without code changes; only English is supplied because no
other application language is currently supported. The short store variants
below are therefore English; add translations only when the corresponding app
locale is actually supported.

## Pre-upgrade advisory (publish before rollout where channels permit)

> **Improved privacy protection by removing legacy locally stored Firestore data. Before updating, open tabak++ while connected to the internet and allow any offline changes to synchronize. Changes that have not synchronized before the update may be lost. Data already synchronized with your account is not deleted by this cleanup.**

Do not promise that automatic updates can be prevented or that pre-upgrade
synchronization can be guaranteed. Existing channels to use, where available:
GitHub Releases (draft/notes), repository README / pinned issue, and any
existing user communication channel. Publication is a human release-operator
action; nothing was published by this audit.

## Android release notes (full — `.github/release-notes/v1.0.25.md`)

See `.github/release-notes/v1.0.25.md`. Key points:

- **Privacy protection update:** removes the legacy on-disk Firestore cache on
  first launch after upgrade and uses memory-only persistence. Synchronized
  data is untouched. Unsynchronized offline changes may be lost.
- One-time **Privacy protection update** notice when pending legacy mutations
  were detected or the pending state could not be determined; accurate retry
  wording when removal could not complete.
- Counter/revision reliability fixes; Option B/trusted ledger remains disabled.

## Short store-release-note variants (English)

- **Short (≤ 240 chars):** Privacy update: removes old local cache; sync online before updating. Unsynchronized offline changes may be lost; synced data is kept.
- **Short (≤ 400 chars):** Privacy protection update: this version removes older locally stored Firestore data for privacy. Before updating, open tabak++ online and let offline changes sync; changes not synced before the update may be lost. Data already synced with your account is not deleted.

## Web release notes

- Reliability fixes for counter acknowledgement and revision handling; no data
  migration and no breaking change. Option B/trusted ledger remains disabled.
  The pre-upgrade advisory above is Android-specific; the web client does not
  keep a durable legacy Firestore cache (memory-only persistence).

## Support note (users reporting lost offline edits)

Explain: the cleanup intentionally removes the legacy local cache under the
approved privacy policy (IR-02-A); data that existed only in that cache cannot
be recovered by tabak++. Synchronized data remains available. Do not promise
recovery and do not suggest downgrading to a persistence-enabled version
(that would reintroduce disk-cache privacy risk and cannot recover deleted
pending mutations).
