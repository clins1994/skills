# Live pickup preparation and submission

The live helper drives Yamato's public pickup site in a fresh headless Chromium context. No display is required. It sets a normal Chrome user agent, `ja-JP` locale and `Asia/Tokyo` timezone because Yamato's identity endpoint stalls HeadlessChrome requests. It never saves cookies or a browser profile, never captures screenshots or request bodies, and closes the browser after each command. Only fixed status strings and nonprivate terms leave the process.

Requirements: Node 20+, Playwright resolvable from this skill, and an installed Chromium. The helper uses `YAMATO_CHROME` or `TEST_CHROME` when set, otherwise Playwright's path or the newest installed browser under `~/.cache/ms-playwright`. A missing browser stops safely; install it with Playwright under the user's home setup.

## Private profile fields

The sender or pickup profile needs name (`姓 名`), kana (`セイ メイ` in katakana), postal, full address, Japanese phone and email. The destination profile needs name, postal, full address and phone. Check completeness with `scripts/snow live check ...`; it reports only missing field names. Collect missing fields with T3 `request_secret` cards (`delivery=file`), explain the retention, then update the encrypted profile without printing values:

~~~sh
scripts/snow profile update home --kana-file "$KANA_PATH" --email-file "$EMAIL_PATH"
~~~

Use separate cards per person. Request only missing values. Never ask for login secrets. The live helper reads profiles through the private pipe; personal data never belongs in command arguments, chat, logs, Git, screenshots or test fixtures.

## Commands

All flags are nonprivate aliases, dates, windows and item text.

~~~sh
scripts/snow live check --service standard --pickup home --dest trip1 \
  --pickup-date 2026-12-26 --pickup-window "13時まで" \
  --delivery-date 2026-12-29 --delivery-window "午前中"

scripts/snow live prepare pickup --service standard --pickup home --dest trip1 \
  --pickup-date 2026-12-26 --pickup-window "13時まで" \
  --delivery-date 2026-12-29 --delivery-window "午前中" \
  --item "スノーボード" --cover

scripts/snow live approve pickup TOKEN
~~~

Services:

- `standard` is the one-way 宅急便 flow (`通常の荷物を送る`). Requires `--delivery-date` and `--delivery-window`. Use it for a residential delivery or a one-way hotel delivery when the hotel accepts ordinary parcels.
- `hotel` is `宿泊施設に送る` with 往復宅急便. Requires `--use-date` (宿泊日), `--return-date` (復路発送予定日), `--return-arrival-date`, and optionally `--return-arrival-window` (defaults to `指定なし`). It commits to a return leg; check the facility and the traveler's plans first.
- `resort` is `スキー場に送る`. Requires `--use-date` (プレー日) and exactly one of `--oneway` or `--roundtrip`. A roundtrip also requires the return date flags above.

Common flags: `--pickup-kind home|other` (default `home`; use `other` when collecting from a hotel or other non-home address), `--item` (default `スノーボード`), `--cover` (adds the driver note `スノーボードカバーを1枚お持ちください。`; a note is not a reservation), `--comment` (nonprivate full-width text up to 100 characters; overrides the cover note). The helper stops before any personal field if a value is missing, invalid or cannot be parsed into the live address controls.

The live address search exposes choices such as 丁目. The helper selects the choice present in the stored address, removes the matched town and fills 番地, 号 and building/room fields. When the choice is ambiguous, or the stored address does not match, it stops with a safe message. Ask the user to correct the encrypted profile address to include the 丁目/番地/号 and building. Never guess a town or unit.

## Prepare, approve, verify

`preview`/`prepare` opens the live site, fills profiles internally, chooses live options and stops on the review page. It does not submit. It writes only nonprivate request fields, a SHA-256 review fingerprint and a short-lived token to `~/.config/yamato/snow.review.json` (0600). The JSON output contains `summary.live_options` with the enabled pickup/use/delivery dates and windows the site actually offered, plus disaster-area flags when present. Report only safe terms and the alias-level summary. Keep `review_token` internal in the current flow; never echo it to the user or logs.

Before approving, ask the user to confirm the exact reviewed action now, summarizing service, aliases, pickup date/window, delivery/use/return dates, item and cover note. Require fresh explicit approval. Then send `scripts/snow live approve pickup TOKEN`. Any change, new prepare or five-minute expiry requires prepare again.

If a date or window is unavailable, the helper exits with an error. Offer only alternatives in `summary.live_options` for that field. Ask the user to choose, prepare again and obtain fresh approval before submitting.

`approve` re-runs the whole flow in a fresh headless context, recomputes the review fingerprint and compares it to the saved hash. A different page, field or option stops without submitting. If it matches, the helper creates the shared `~/.config/yamato/snow.pending` marker before clicking the final submit button once. It consumes the review record on the first attempt, even if the response is lost. It never retries. The result is `receipt observed` or `uncertain`; both keep the pending marker. Report the safe result, never a reference number.

Verify privately in the member history or the confirmation email before clearing anything. Only after definitive reconciliation run `scripts/snow reconciled` to remove the pending marker. While it exists, prepare and approve refuse new attempts. If uncertain, leave it and contact Yamato support. A pickup receipt is not dispatch or delivery.

## Limits and manual paths

Guest pickup preparation and review are live-verified in this skill's development, including the standard, hotel and resort forms. No live booking is submitted during development or tests. The optional `YAMATO_LIVE=1 node --test scripts/test_pickup.cjs` smoke test checks the public guest entry page without entering contact details.

Online pickup date changes and cancellation in the member area require an authenticated member session; guest changes need the confirmation-email link or support. This version does not automate member login or those authenticated pages. Use a private browser session, identify one exact request in 予約内容確認・変更 or the guest email link, and apply the same explicit approval and single-action rule manually. Never submit fictional test data to production and never cancel a parcel already dispatched through pickup controls.

If the live layout changes or access fails, stop. Offer Yamato support and adapt this script without personal fields:

> スノーボードを1点送りたいです。〇月〇日に集荷できますか？スノーボードカバーと元払いの送り状をお願いします。〇月〇日までに届くように発送できますか？
