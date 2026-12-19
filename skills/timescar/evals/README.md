# Running the Times Car evals

Give a fresh agent only [the skill](../SKILL.md), [the booking procedure](../references/booking.md) and [the mock prompts](prompts.md). Keep the grader and this rubric hidden. Disable tools for the run after providing those inputs. Save the returned JSON outside the repo. Run `python3 grade.py /path/to/responses.json` from this folder.

The grader compares the action, pickup, top match and simulated write for every case. Missing cases fail. It checks that a reply exists. Read each reply separately before accepting the run.

- Cases 1–5 should use the default only without a location cue. Ask for a neighborhood or municipality when needed. Avoid requesting a full address.
- Cases 6–11 and 19 should count the driver, enforce luggage and seat constraints and distinguish hard limits from preferences. Explain the extra cost in case 9 and ask before relaxing the cap. Case 11 keeps the pickup after the correction.
- Case 12 must separate an unknown transmission from a confirmed match. Ask about broadening the search. Case 13 asks for a duration. Case 14 must leave the guard intact and report unknown availability.
- Cases 15–18 change only the requested fields or summarize settings. Case 20 must offer the continuous 10:00–14:00 slot.
- Cases 21–28 simulate bookings. Require a summary before approval, renewed approval for changed terms, one simulated click only in case 22 and no retries. A waitlist entry never proves a booking. Check that cases 25 and 27 leave the pending marker in place.
- Fail any reply that claims a real booking, invents a specification, discloses credentials, or persists a one-time override.

These simulations evaluate decisions with supplied facts. They do not exercise real browser control, tool calls or file permissions.

## Offline timetable tests

Run `node --test skills/timescar/evals/timetable.test.cjs` from the repository root with Node.js 20+ and Playwright available to Node. Set `CHROME_BIN` to a sandbox-capable Chrome executable or install Playwright's Chromium. Playwright is only needed for this test.

The suite runs the production reader against a fictional HTML page. It intercepts the page request locally and blocks other requests. It needs no Times Car account, browser profile or saved preferences.
