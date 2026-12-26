# Jobcan for employees

Ask “How do I check this month's hours?”, “昨日の退勤打刻を忘れた” or “Help me request next Friday off and block my calendar.” The agent guides you. You review records and submit in a private terminal. Keep that terminal out of screen sharing, transcripts and agent sessions.

## Install

Use a trusted, writable copy of this skill on Linux or macOS with Git, Node.js 22+ and npm. From this directory run

```sh
sh scripts/setup.sh
node scripts/jobcan.mjs doctor personal
```

Setup fetches the [MIT-licensed Jobcan MCP client](https://github.com/clins1994/jobcan-agent/tree/e6ed1de32ee0c0bdb767a278e9b5c5999b84716e/packages/mcp) at a fixed commit, keeps its LICENSE, installs locked dependencies with lifecycle scripts disabled and builds locally in ignored `.runtime/`. No separate MCP registration, browser, shared skill or vault service is needed. After an upgrade use a fresh copy if the pinned revision changed. Never start the upstream server or export its session. This wrapper imports the HTTP client and leave planner directly, keeps cookies only in memory and uses the upstream endpoint allowlist. Each command signs in independently.

Use this unofficial integration only where permitted for Jobcan ID email/password login and employee attendance. If required to use SSO, MFA, a kiosk, GPS, a managed device or another sign-in process, use the employer's approved interface. Stop on challenges or unexpected responses. Never export cookies or change security settings.

## Credentials

Replace `personal` with a short lowercase alias beginning with a letter. Use one alias per account. The two fields are `email` and `password`, each a single line. The local doctor checks prerequisites without retrieving entries or changing settings. It cannot prove decryption, account access or workplace permission.

- Linux requires an existing private pass store with one personal GPG recipient (long key ID or fingerprint) and encryption-capable secret key. Check privately that it belongs to you and has no shared sync destination. The helper refuses recipient and GPG option overrides. It uses `clins/jobcan/personal/email` and `clins/jobcan/personal/password`.
- macOS requires Swift and an unlocked writable default login Keychain. Generic password services use the same paths, account `jobcan`. Approve access only for your trusted local helper.
- If storage is unavailable or shared, stop. Do not initialize a store, edit recipients, unlock a keychain or change policy on the user's behalf.

Only after explicit consent to persist each missing field, use T3 `request_secret` with file delivery. Feed the delivered file directly into the matching command by stdin redirection, then remove the temporary delivery file in cleanup even on failure. Never inspect its contents. For example, use `node scripts/jobcan.mjs save personal email < "$delivery_file"` with the temporary path, then repeat separately for `password`. Never use command substitution, shell tracing, environment values, debug logging or clipboard helpers for secrets. Existing entries are preserved. The helper refuses inserts into a Git-backed pass store. Without T3, the user can create the two entries directly in their password manager. Without persistence consent, use the official interface. Rotate or remove credentials privately through the same manager.

With authorization, `node scripts/jobcan.mjs check personal` signs in and checks attendance without business writes. No personal data is printed. For actual queries and actions see [the workflow](SKILL.md). The optional upstream preset at `~/.config/jobcan-agent/preset.md` stays local. Only a backtick-quoted attendance note on a line like the following is suggested privately. Keep it generic. Never save credentials or records in a preset.

```md
- Attendance note: `Manual entry`
```

## Recovery and limits

A submission reserves `~/.config/jobcan-agent/personal.inflight` across processes. After a timeout, rejection, interruption or missing read-back, leave the guard in place. Check the original date and pending requests in Jobcan. If unclear, contact the approver. Once reconciled and no command is running, the user can remove that empty directory with `rmdir`. Never clear it automatically to retry. Other devices and aliases cannot see the guard.

One submission covers one missing clock time or one leave date. Leave requires an explicit reason and an available workday within the next 365 days including today. Pending estimates use the upstream request window (180 days back and 365 ahead). Unknown forms, missing calendar data and ambiguous punches need manual review. No scheduled clocking or unattended submission.

## Offline regression checks

After setup, run `node --test scripts/test.mjs` and `(cd .runtime && npm test)`. These use synthetic fixtures. For conversation checks use [the evals](evals/evals.json) with mock connectors and a fictional account. Never exercise a real write for validation.
