# Private operations

Use Python 3.9+ on Linux. If clins:yamato is installed, the launcher uses its sibling scripts directory or YAMATO_SCRIPTS pointing at that installed directory. It reuses its GPG implementation and waybill commands unchanged. Otherwise use public estimates and private self-entry on Yamato's site. Packing helpers work independently.

- Run `scripts/snow profile status home` and the destination equivalent. It reports missing required and optional field names only. Use generic aliases only. Ask permission to retain each new or changed profile encrypted on this machine. Files live in ~/.config/yamato (0700, ciphertext 0600). A single GPG fingerprint in ~/.password-store/.gpg-id and an unlocked key are required. Other processes with that key can decrypt. Never inspect the store, key or raw helper output.
- Required fields are name (`姓 名`), seven-digit postal, full address including unit and Japanese phone. Optional `kana` (`セイ メイ` in katakana) and `email` are needed only when this profile is the pickup/sender contact for a live guest booking. Recipient profiles do not need them. Use T3 `request_secret` with delivery=file; explain purpose, recipient service and encrypted retention on the card. Use separate cards per person with masked single-line fields for only the missing values. Request links and waybill numbers in their own cards. Use returned file paths only. Honor tool expiry and cleanup. No shell tracing, secret interpolation, file dumps, debug logs, screenshots, recordings, raw browser snapshots or Git storage. If secure input or consent is unavailable let the user enter data privately on the official site. Never request login secrets.
- After permission, resolve each Google Maps place with `scripts/snow map trip1 --link-file "$LINK_PATH"`. Only Google receives the link. Static metadata and place URLs are tried first, then an isolated Playwright place card. A new alias saves only the postal code by default. For an explicitly requested new Japanese address candidate add --address-candidate. Existing aliases are compared by postal code only. Never treat a match as proof of identity. For ambiguous results, pins, mismatches or missing units use a secure correction. Require private verification of candidates before use. Never send a private URL to web search.
- Use save for a new alias and update after map or to correct requested fields. Omit flags for fields already present. A plan needs only postal codes. It sends them by POST to Yamato and fetches public rates and holidays. On failure check the official [leisure](https://date.kuronekoyamato.co.jp/date/Main?LINK=LT) or [residential](https://date.kuronekoyamato.co.jp/date/Main?LINK=TK) form privately. Never put postal codes in URLs.

~~~sh
scripts/snow profile update trip1 --name-file "$NAME_PATH" --address-file "$ADDRESS_PATH" --phone-file "$PHONE_PATH"
scripts/snow profile update home --kana-file "$KANA_PATH" --email-file "$EMAIL_PATH"
scripts/snow waybill home trip1 2027-01-04 --item スノーボード
scripts/snow track --number-file "$NUMBER_PATH"
~~~

The encrypted offline draft replaces draft.json.gpg. Use actual desired delivery day. It creates no request. Only use --sender-contact with explicit authorization and carrier acceptance, then regenerate after correction. On request delete separately with `scripts/snow forget-draft` and `scripts/snow profile forget trip1`.

Tracking sends the waybill via POST. Report only a recognized unambiguous state. For multiple scans, missing echoes or errors, use [private tracking](https://toi.kuronekoyamato.co.jp/cgi-bin/tneko) and have the user verify the latest time and state privately. Separate estimates from observed events. Never use a pickup receipt number as a waybill.

For private review, ask the user to run `scripts/snow review home trip1` themselves in a private, unrecorded terminal. Never invoke it from agent tools. Use the arrow keys to scroll and press q to close and clear the display. Ask for confirmation by alias only.

The live pickup helper reads profiles only through the internal fd3 pipe. Its review file contains nonprivate aliases, dates, windows, item text, a fingerprint and a short-lived token; no personal values. Its pending marker blocks new attempts after any uncertain submission until the user reconciles and runs `scripts/snow reconciled`.
