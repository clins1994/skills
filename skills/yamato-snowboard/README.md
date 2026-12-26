# Yamato Snowboard

Start with [SKILL.md](SKILL.md). Install clins:yamato alongside this skill for shared encrypted profiles, route planning, tracking input and waybills. The two skills share one draft. This skill stores optional kana and email only in the shared encrypted profiles.

Use Linux, Python 3.9+, timezone data and GnuPG. For live pickup and offline browser tests install Playwright under your home directory with `npm install --prefix "$HOME" playwright` and install Chromium (`"$HOME/node_modules/.bin/playwright" install chromium`). The helper can run headless and finds installed Playwright Chromium or a path in `TEST_CHROME`/`YAMATO_CHROME`. Run commands from this directory. Use T3 file delivery for private inputs.

~~~sh
scripts/snow pack 162 47 16 --enclosed
scripts/snow live check --service standard --pickup home --dest trip1 \
  --pickup-date 2026-12-26 --pickup-window "13時まで" \
  --delivery-date 2026-12-29 --delivery-window "午前中"
python3 -B -m unittest discover -s scripts
node --test scripts/test_pickup.cjs
YAMATO_LIVE=1 node --test scripts/test_pickup.cjs
~~~

Python tests use synthetic responses. Browser tests intercept all requests before navigation; the optional live smoke test checks the public guest entry page without entering contact details. `TEST_CHROME` can point to an installed compatible Chromium executable. See [conversation evaluations](evals/prompts.md).

## Integration boundaries

Public fares come from the existing rate parser. Deadline queries use the carrier's reverse-date forms via POST. Holiday data comes from the Cabinet Office CSV. Weather and facility checks are agent steps. A Maps result is a candidate, never an authorized recipient. See [private operations](references/private.md).

Use [live pickup](references/pickup.md) for the guest pickup form. The helper sets a normal Chrome user agent, locale and timezone in a fresh ephemeral context, fills encrypted profiles only through an internal pipe, requires explicit approval of a fingerprint-bound review, and writes a pending marker before a single final click. It does not automate authenticated member pages for date changes or cancellations; those remain private manual actions. Never submit fictional test data to production.
