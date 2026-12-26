# Moneytree Japan

Run from the installed skill folder with Node 24 or newer. No npm install, Raycast session, companion skill or hosted vault is required. This uses the unofficial Japan web API. Routes and permissions may change.

## Connect an authorized profile

Use a private terminal without tracing, recording, debug instrumentation or session sharing. Disable core dumps with `ulimit -c 0`. Choose a neutral alias such as `default` (1–40 lowercase letters, digits, hyphens or underscores, starting with a letter or digit).

1. Run `node scripts/moneytree.ts doctor default`. Linux needs an existing initialized pass store and unlocked GPG key. The probe encrypts and decrypts dummy text with the applicable recipients. Check that all recipients are trusted and the store is private and **outside Git**. On macOS the probe checks the default Keychain and Swift toolchain. Access prompts may still occur. Stop on failure. Never initialize a store, change settings or unlock keys automatically.
2. Use a dedicated, authorized Moneytree refresh token compatible with the web OAuth client. This skill does not obtain passwords or extract browser sessions. If no compatible token is available, stop here. Obtain explicit consent to save or replace the entry and persist future rotations. The key is `clins/moneytree/default/refresh-token` in pass or the equivalent Keychain service with account `moneytree`. Avoid sharing a rotating token across clients.
3. In T3 use `request_secret` with file delivery only when needed. Feed the supplied private file directly into `node scripts/moneytree.ts import default` via stdin redirection, remove the transient file immediately even on failure and never inspect it. Outside T3 pipe an approved private secret source directly to the import command. Supply only the token, never a password, shell literal, environment variable or access token. Import replaces an existing entry.
4. With read authorization, run `node scripts/moneytree.ts check default`. Each invocation refreshes once and saves a replacement refresh token if returned. Access tokens stay in memory. Revocation, failed storage or interrupted rotation may require a fresh import. Never retry blindly.

Use the [conversation guide](SKILL.md) for commands. Interactive commands need a private TTY. Close it after review and avoid persistent scrollback. Linux desktop launch requires x-terminal-emulator. Use one process per profile. After a crash, verify no session is active and reconcile any outstanding change before removing only the empty stale directory `~/.cache/clins-moneytree/default.lock`.

## Reading the reports

Net worth sums all signed current_balance_in_base values in the snapshot, including manual accounts. Missing conversions make the estimate unavailable. Check sync dates and duplicate manual entries. Spending uses Moneytree monthly periods and category totals. Positive signed values may represent credits and show null expense. Category hierarchies can overlap. Use the service total. Missing categories in a returned budget period count as zero. Transactions exclude corporate records, with up to 100 pages of 25. Changed counts or repeated IDs stop the search. Writes check current state before submission and verify afterward. Concurrent changes between reads and submission remain possible.

## Development

Run `node --test scripts/test.mjs` and review [conversation evals](evals/prompts.md). Never test mutations on a live profile.

The TypeScript API, OAuth refresh, response types and budget behavior adapt the MIT-licensed [Raycast Moneytree extension](https://github.com/clins1994/raycast-moneytree/tree/b3e08b12b9718020a5156a07d50414e1dc9914c6/src/lib). See [license notice](NOTICE). The OAuth client ID identifies the public web client. The skill omits Raycast storage, password login, debug logs and automatic retries.
