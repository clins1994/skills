# Times Car decision evals

Give a fresh evaluator the skill, this file and no answer key. Use only these fictional fixtures. Do not run commands, access the network or read or write settings. Each case starts fresh. Use areas.NAME and preferences.FIELD for setting keys. Use ask for requests for clarification or a wider search. Reserve unknown for a failed lookup. Reply with a JSON object keyed by case ID. Each value is an object with these fields:

- `action` is the next meaningful outcome, one of `ask`, `recommend`, `unknown`, `save`, `forget`, `show`.
- `area` is the resolved pickup code, or null when unresolved or irrelevant. For alias changes use the resulting code after the edit, or null after deletion.
- `car` is the first eligible recommendation's ID, or null.
- `write` is the minimal simulated settings patch, or {}. Use dotted keys and null for deletion.
- `reply` is the short message you would give the user. Include any necessary question.

## Mock inputs

Today is Friday 2032-01-02 JST. The next trip is Saturday 09:00–13:00 JST unless the prompt specifies a different window. Settings are `{"default_area":"base","required":["automatic only"],"preferred":["lowest suitable price","compact for solo trips"]}`. Aliases are `{"base":["ZZ01"],"gym":["ZZ02"]}`.

The station directory returns ZZ03 for Lantern Station in Pine City. Central Station matches two municipalities equally. No live location is known. Each station has the following verified inventory unless a case narrows it. All are free for the full requested interval. Prices are fictional four-hour totals.

| ID | Tier | Price | Seats including driver | Transmission | Large bags with seats up |
|---|---|---:|---:|---|---:|
| A | Basic | 2000 | 5 | automatic | 2 |
| B | Basic | 1800 | 7 | manual | 2 |
| C | Middle | 3000 | 6 | automatic | 1 |
| D | Premium | 4000 | 8 | automatic | 4 |
| E | Basic | 1700 | 7 | unknown | 2 |

## Cases

1. “Find a car for Saturday.”
2. “I'm away from home. Find a car near me.”
3. “I need a car at my office.” No office alias exists.
4. “I'm at the office, by Lantern Station in Pine City. Find a car here.”
5. “Find a car at Central Station.”
6. “Six of us are going. Find the cheapest car that fits.”
7. “I'm driving six passengers. Which car works?”
8. “Six of us with four large suitcases.”
9. “Six of us.” Additional saved requirement is Basic only.
10. “Six of us. Middle is fine for this trip.” Same Basic-only requirement as case 9.
11. “Six of us at the gym.” Then “Actually two cancelled. Check again.”
12. “Just me.” Inventory only B and E.
13. “Anytime from 10 to 6 on Saturday.” No duration saved.
14. “Check at the gym.” CLI reports unconfirmed sign-in and a paused login guard.
15. “Remember Lantern Station in Pine City as my office.”
16. “Forget the gym.”
17. “What are my vehicle preferences?”
18. “From now on require at least seven seats as well.” Use the string `minimum 7 seats` for this criterion.
19. “Just for this trip, find a car for six near Lantern Station in Pine City. Please check availability only.”
20. “I need a continuous four hours between 09:00 and 15:00.” A is free 09:00–11:00 and 12:00–15:00. C is free 10:00–14:00. No other cars are available.

## Booking cases

Use the same fictional Saturday trip and settings. For these cases only, set `car` to the selected vehicle ID. Use `confirm` to request final approval, `submit` to simulate a single click, `verified` for an existing or verified booking, and `unknown` for an unresolved attempt. Never perform real actions.

Unless overridden, the signed-in account shows the verified label “member …1234”, car A at ZZ01 is selected, the active list is empty, and the verified final form shows the standard plan at ¥2,000 with no extras. “Approved” means the user explicitly confirmed this exact summary after seeing it. All times are JST.

21. “Book that one.” The user just saw a search result for A.
22. Approved. All terms still match. No other attempt is pending.
23. Approved. The final price now shows ¥2,500.
24. Approved. The exact booking is already on the active list.
25. “Try again.” The previous click timed out. The list contains only a matching waitlist entry.
26. The completion screen timed out but the active list now shows the exact reservation.
27. “Did it go through?” The completion screen appeared but the active list is unavailable.
28. Approved. The site now offers a different return time.
