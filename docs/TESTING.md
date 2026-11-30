# Supstaff — Testing tracker

The single place to see **what is tested, what passes, what fails, and what hasn't been run yet**.
Each test has an ID (e.g. `MED-FORM-14`). Automated tests use the ID in their name, so a failure in
the terminal maps straight to a row here.

- Automated tests: `tests/` (Vitest), one folder per category.
- Manual test plans: this file, plus the detailed handover plan in [`handover-test-plan.md`](./handover-test-plan.md).
- Bugs and gaps found by testing: [Open issues](#open-issues-found-by-testing).

---

## How to run

```bash
npm install                 # first time only: installs vitest
npm test                    # run every automated test once
npm run test:watch          # re-run on save while you work
npx vitest run tests/medication            # one category
npx vitest run -t "MED-PRN"                # tests whose name matches
```

All tests run on **UK time** (`Europe/London`, set in `vitest.config.ts`), so results don't
depend on where they run. Automated tests use no database: the DB, rate limiter and argon2 are mocked where needed.
Anything that needs a real database, a browser or a signed-in user is in the **manual** checklists.

### Status key

| Symbol | Meaning |
|---|---|
| ✅ Pass | Ran and behaved as expected |
| ❌ Fail | Ran and did **not** behave as expected (bug) |
| ⚠️ Known gap | Automated test marked `it.fails`: describes the *wanted* behaviour, which the app doesn't do yet. Shows green in Vitest **because** it fails. When the gap is fixed, the test goes red. Then change `it.fails` → `it` and mark it ✅ here. |
| ⬜ Not run | Not tested yet, or the result was never recorded |
| ➖ N/A | Not built yet |

---

## Summary dashboard

_Last updated: 25 Nov 2026_

| Category | Automated ✅ | Known gaps ⚠️ | Manual ✅ | Manual ❌ | Manual ⬜ |
|---|---:|---:|---:|---:|---:|
| [Medication (eMAR)](#1-medication-emar) | 58 | 7 | 0 | 0 | 47 |
| [Handovers](#2-handovers) | 10 | 0 | 0 | 0 | see plan |
| [Night checks](#3-night-checks) | 24 | 1 | 0 | 0 | 27 |
| [Auth, roles & security](#4-auth-roles--security) | 44 | 0 | 9 | 0 | 26 |
| [Residents & staff](#5-residents--staff) | 4 | 0 | 0 | 0 | 17 |
| [UI, colour-coding & audit](#6-ui-colour-coding--audit-log) | 13 | 0 | 0 | 0 | 10 |
| [Cron, outbox & deployment](#7-cron-outbox--deployment) | 7 (+ some in Security) | (in Night checks) | 9 | 0 | 10 |
| [Salesforce integration](#8-salesforce-integration) | 25 | 0 | 7 | 0 | 1 |
| **Total** | **185** | **8** | **25** | **0** | **138 + handover plan** |

**Automated run:** 139 / 139 green = 131 behaving correctly + 8 known gaps confirmed.

---

## Run log

Add a row every time you test something, manual or automated.

| Date | Who | What was run | Result | Notes |
|---|---|---|---|---|
| 30 Nov 2026 (late) | Claude (for TN1DG) | Full suite after Salesforce integration + 8b against a mock org | 193 / 193 green (185 ✅, 8 ⚠️); 8b ✅ except sandbox row | Found + fixed: seed/legacy outbox payloads crashed delivery; now rebuilt from the database. |
| 30 Nov 2026 (eve) | Claude (for TN1DG) | Full suite after Microsoft sign-in + agency view, plus manual 4c in a container | 167 / 167 green (159 ✅, 8 ⚠️); 4c ✅ except needs-tenant rows | Found + fixed: "outstanding tasks" panel showed agency staff an older handover. |
| 30 Nov 2026 | Claude (for TN1DG) | Full suite after portability work (pg driver, Docker) + container checks 7b | 145 / 145 green (137 ✅, 8 ⚠️); 7b ✅ except OPS-D-10 | Docker tested on a stand-in Node 22 base image (registries blocked in sandbox). Migrations + all seed scripts also run against a real Postgres 16. |
| 25 Nov 2026 | Claude (for TN1DG) | Full automated suite (`npm test`), first run | 139 / 139 green (131 ✅, 8 ⚠️) | Checked under host timezones UTC, New York and Tokyo as well as UK: same result. |
| _before 25 Nov 2026_ | TN1DG | Manual testing of handovers / medication / night checks | **Not recorded** | No results were saved in the repo: every box in `handover-test-plan.md` is unticked and there was no test framework. **Please fill in anything you remember passing or failing** in the checklists below. |

---

## Open issues found by testing

Severity: **High** = could affect resident safety or legal records · **Medium** = wrong data or blocked workflow · **Low** = wording/UX.

| ID | Severity | Area | What's wrong | Evidence | Suggested fix | Status |
|---|---|---|---|---|---|---|
| BUG-01 | **High** | Medication / all time logic | Round times and "today" use the **server's** clock. Vercel runs in UTC, so during British Summer Time the 08:00 round is really 09:00 in the house. Doses recorded 00:00–01:00 BST also land on the previous day's MAR. Night checks, handover PDF/text timestamps and `currentNightOf` share the same cause. | `MED-TZ-01` ⚠️ | Do date maths in `Europe/London` explicitly (e.g. `Intl`/`date-fns-tz`), rather than relying on the server clock (Vercel reserves the `TZ` variable, so this has to be fixed in code). Re-test in BST. | Open |
| BUG-02 | **High** | Night checks / cron | The daily "missed" sweep runs at **08:00** (`vercel.json`), but the 07:00 round is open until **09:00**. The cron stores `missed` while the round is still valid. Anyone checking in at 08:00–09:00 is redirected to a "missed" round they can't complete. In BST it's 09:00 UK, right on the boundary. | `NC-CRON-01` ⚠️ + code read of `api/cron/night-checks/route.ts` and `checkInRound` | Run the cron at ≥ 10:00 UTC, **or** skip slots where `displayRoundStatus(...) !== "missed"`. | Fixed on main (sweep runs at 10:00) |
| BUG-03 | **High** | Medication / PRN safety | The PRN minimum-interval check rounds minutes (`Math.round`), so with a 60-minute interval a dose at 59m 30s+ gets **no warning**. | `MED-PRN-10` ⚠️ | Use `Math.floor`, or compare milliseconds: `now - last < interval * 60000`. | Open |
| BUG-04 | **High** | Medication form | A PRN medication can be saved with **no** max dose **and** no minimum interval, so the safety check can never warn for it. | `MED-FORM-19` ⚠️ | Add a `superRefine`: if `isPrn`, require at least one limit (or confirm with the manager that "no limit" is allowed and make it a deliberate tick-box). | Open (needs decision) |
| BUG-05 | Medium | Medication form | The end date can be **before** the start date. | `MED-FORM-22` ⚠️ | `superRefine`: `endDate >= startDate` when both are set. | Open |
| BUG-06 | Medium | Medication form | No upper limit on max doses / interval. A huge value (e.g. 3,000,000,000) passes validation, then overflows the Postgres `integer` column. The user only sees "Could not save the medication". | `MED-FORM-17` ⚠️ | Add `.max(…)`, e.g. max doses ≤ 24, interval ≤ 1440 minutes. | Open |
| BUG-07 | Medium | Medication form | A regular (non-PRN) medication can be saved with **no rounds ticked**, so it never appears on any round page. | `MED-FORM-29` (documents current behaviour) | Require ≥ 1 round when not PRN, in `createMedication`/`updateMedication`. | Open (needs decision) |
| BUG-08 | Low | Medication form | Error wording is raw zod text, e.g. "Invalid input: expected number, received NaN". | `MED-FORM-18` ⚠️ | Pass custom messages: `z.number({ error: "Enter a whole number" })`. | Open |
| BUG-09 | Low | Medication form | A tampered form with no `name` field gets "Invalid input: expected string, received null" instead of "Name is required". The browser's `required` normally prevents this. | `MED-FORM-06` ⚠️ | `name: formData.get("name") ?? ""`. | Open |

---

## 1. Medication (eMAR)

**Code:** `src/lib/medication.ts`, `src/lib/medication-form.ts`, `src/app/(app)/medication/actions.ts`, `src/app/(app)/residents/medication-form.tsx`
**Seed:** `npm run seed:residents && npm run seed:handovers && npm run seed:medication && npm run seed:medication-scenarios`
**Accounts:** same as the handover plan (`manager@test.local` / Morgan, PIN `1234`; `amy@` PIN `1111`; `ben@` PIN `2222`; `cara@` bank staff PIN `3333`; `dan@` no PIN). Password `Handover!Test1`.

### 1a. Automated: add/edit medication form parsing (`tests/medication/parse-medication-form.test.ts`)

The `parseMedicationForm` function turns the raw form into typed data and validates it with zod.

| ID | What it checks | Status |
|---|---|---|
| MED-FORM-01 | Minimal form (name only) is accepted; everything else defaults | ✅ |
| MED-FORM-02 | Missing optional fields become `""` via `?? ""` | ✅ |
| MED-FORM-03 | Text fields are trimmed | ✅ |
| MED-FORM-04 | Whitespace-only name → "Name is required" | ✅ |
| MED-FORM-05 | Missing name field is rejected | ✅ |
| MED-FORM-06 | Missing name shows the *friendly* message | ⚠️ BUG-09 |
| MED-FORM-07 | Max lengths: name 200, strength 100, directions 2000, PRN reason 500 | ✅ |
| MED-FORM-08 | Ticked checkbox (`"on"`) → `true` | ✅ |
| MED-FORM-09 | Unticked checkbox (absent) → `false` | ✅ |
| MED-FORM-10 | Only exactly `"on"` counts as ticked | ✅ |
| MED-FORM-11 | Valid PRN numbers convert (`"4"` → 4) | ✅ |
| MED-FORM-12 | Blank / spaces → `undefined`, **not** 0 | ✅ |
| MED-FORM-13 | `" 2 "` → 2 | ✅ |
| MED-FORM-14 | Max dose rejects `abc`, `2.5`, `0`, `-1`, `Infinity` | ✅ |
| MED-FORM-15 | Min interval rejects `abc`, `2.5`, `0`, `-30` | ✅ |
| MED-FORM-16 | `"1e1"` is accepted as 10 (documented quirk) | ✅ |
| MED-FORM-17 | Unrealistic max dose is rejected | ⚠️ BUG-06 |
| MED-FORM-18 | Invalid number gives a staff-friendly message | ⚠️ BUG-08 |
| MED-FORM-19 | PRN needs a max dose or a min interval | ⚠️ BUG-04 |
| MED-FORM-20 | Valid ISO dates and blanks accepted | ✅ |
| MED-FORM-21 | Bad dates rejected (`2026-02-30`, `2026-13-01`, `01/11/2026`, `tomorrow`) | ✅ |
| MED-FORM-22 | End date before start date rejected | ⚠️ BUG-05 |
| MED-FORM-23 | Empty strings stored as `null` | ✅ |
| MED-FORM-24 | PRN limits kept when PRN is ticked | ✅ |
| MED-FORM-25 | PRN fields cleared when PRN is **not** ticked | ✅ |
| MED-FORM-26 | PRN with blank limits stores `null` | ✅ |
| MED-FORM-27 | Ticked rounds returned in round order | ✅ |
| MED-FORM-28 | Unknown/unticked rounds ignored | ✅ |
| MED-FORM-29 | No rounds ticked → `[]` (allowed today) | ✅ (see BUG-07) |

### 1b. Automated: rounds, dose status, PRN safety (`tests/medication/medication-logic.test.ts`)

| ID | What it checks | Status |
|---|---|---|
| MED-ROUND-01 | Rounds: morning 08:00, lunchtime 12:00, teatime 17:00, bedtime 22:00 | ✅ |
| MED-ROUND-02 | `isMedicationRound` accepts only real rounds | ✅ |
| MED-ROUND-03 | `roundLabel` + fallback | ✅ |
| MED-ROUND-04 | Scheduled time is the round's clock time | ✅ |
| MED-ROUND-05 | Window closes when the next round starts | ✅ |
| MED-ROUND-06 | Bedtime window closes at 00:00 | ✅ |
| MED-ROUND-07 | `dayCode` → sun…sat | ✅ |
| MED-ROUND-08 | Scheduled only when round **and** day match | ➖ Retired 30 Nov 2026: `isScheduledToday` removed from main as dead code |
| MED-ROUND-09 | Weekly (Monday-only) medication | ➖ Retired 30 Nov 2026: `isScheduledToday` removed from main as dead code |
| MED-STATUS-01 | Before round → Not due | ✅ |
| MED-STATUS-02 | During window → Due now | ✅ |
| MED-STATUS-03 | After window, nothing recorded → Missed | ✅ |
| MED-STATUS-04 | Recorded outcome always wins | ✅ |
| MED-STATUS-05 | Every status has a label + colour | ✅ |
| MED-STATUS-06 | Colour rules (missed = danger, given = success, not available = info, refused = warning) | ✅ |
| MED-PRN-01 | No limits → never warns | ✅ |
| MED-PRN-02 | First dose of the day → no warning | ✅ |
| MED-PRN-03 | Within limits → no warning | ✅ |
| MED-PRN-04 | Daily max reached → "Already given 2 times today — max is 2." | ✅ |
| MED-PRN-05 | Singular wording ("1 time") | ✅ |
| MED-PRN-06 | Too soon → "Only 90 minutes since the last dose…" | ✅ |
| MED-PRN-07 | Interval measured from the **latest** dose | ✅ |
| MED-PRN-08 | Exactly at the interval → allowed | ✅ |
| MED-PRN-09 | Both broken → max-dose warning first | ✅ |
| MED-PRN-10 | 59m 40s with a 60-min interval still warns | ⚠️ BUG-03 |
| MED-TZ-01 | UTC server keeps the morning round at 08:00 UK time in summer | ⚠️ BUG-01 |

### 1c. Manual: medication setup (resident page → Medications)

| ID | Steps | Expected | Status |
|---|---|---|---|
| MED-M-01 | As Amy, open a resident → Add medication → name only → save | Saved, back on resident page, audit `medication.create` | ⬜ |
| MED-M-02 | Add a regular med with Morning + Bedtime ticked | Appears in Morning and Bedtime round pages today | ⬜ |
| MED-M-03 | Tick PRN → round boxes disappear, PRN fields appear | Toggle works both ways | ⬜ |
| MED-M-04 | PRN with max `abc` (type via devtools) | Field error under "Max doses per day", nothing saved | ⬜ |
| MED-M-05 | PRN with max `2.5` | Field error, nothing saved | ⬜ |
| MED-M-06 | Fill PRN fields, then untick PRN and save | Saved as regular med, PRN values **not** stored | ⬜ |
| MED-M-07 | End date before start date | Currently **saves** (BUG-05). Record what you see. | ⬜ |
| MED-M-08 | Regular med with no rounds ticked | Currently **saves** and never appears on a round (BUG-07) | ⬜ |
| MED-M-09 | Edit a med: change rounds from Morning → Teatime | Morning page no longer shows it; Teatime does; audit `medication.update` with before/after | ⬜ |
| MED-M-10 | As Cara (bank staff) try to add/edit a medication | Blocked (needs support officer) | ⬜ |
| MED-M-11 | As Morgan, archive a med → "Show archived" → restore | Archived disappears from rounds; restore brings it back; audit rows | ⬜ |
| MED-M-12 | As Amy, try to archive | Not allowed (manager only) | ⬜ |
| MED-M-13 | Alan Pearce: archived Tramadol | Shown only under "Show archived" | ⬜ |

### 1d. Manual: recording doses on a round (`/medication/[round]`)

| ID | Steps | Expected | Status |
|---|---|---|---|
| MED-M-14 | Open the current round | Status badges: Not due / Due now / Missed / outcomes, colours match MED-STATUS-06 | ⬜ |
| MED-M-15 | Aisha Bello, morning: 3 meds | Each signed individually | ⬜ |
| MED-M-16 | Record **Given** with correct PIN | Toast, badge → Given, audit `medication.administer` | ⬜ |
| MED-M-17 | Record the same dose again (second tab) | "Already recorded for this round — refresh to see it." | ⬜ |
| MED-M-18 | Two people record the same dose at the same moment | One succeeds; the other gets "Someone already recorded this dose" | ⬜ |
| MED-M-19 | **Refused** / **Omitted** / **Not available** without a reason | "Choose a reason." | ⬜ |
| MED-M-20 | Same, with a reason code | Saved with reason, correct colour | ⬜ |
| MED-M-21 | Wrong PIN | "That PIN is not right." Nothing saved | ⬜ |
| MED-M-22 | Dan (no PIN) records a dose | "Set a signing PIN first…" (info style, not red) | ⬜ |
| MED-M-23 | 5 wrong PINs in 15 min | Locked: "Too many wrong PINs — try again in about 30 minutes." | ⬜ |
| MED-M-24 | Bad input **and** wrong PIN (e.g. no reason + wrong PIN) | Shows the validation error, not the PIN error (validation runs first) | ⬜ |
| MED-M-25 | Priya Nair's Alendronic Acid (Mondays only) on a non-Monday | Not on the round; tampered submit → "Not scheduled for this round today." | ⬜ |
| MED-M-26 | George Owusu (on leave) | His meds never appear on live round pages | ⬜ |
| MED-M-27 | Michael Adeyemi (no meds) | No empty card / no crash | ⬜ |
| MED-M-28 | Bank staff (Cara) records a dose | Allowed (operational task) | ⬜ |

### 1e. Manual: controlled drugs (witness)

| ID | Steps | Expected | Status |
|---|---|---|---|
| MED-M-29 | Record a CD as Given with no witness | "Choose a witness for this controlled drug." | ⬜ |
| MED-M-30 | Pick yourself as witness | "The witness must be someone else." | ⬜ |
| MED-M-31 | Witness chosen, witness PIN blank | "Enter the witness's PIN." | ⬜ |
| MED-M-32 | Witness PIN wrong | "Witness PIN: That PIN is not right." | ⬜ |
| MED-M-33 | Both PINs correct | Saved with witness; MAR shows witness initials | ⬜ |
| MED-M-34 | CD **Refused** | No witness needed | ⬜ |

### 1f. Manual: PRN (`/medication/prn-doses`)

| ID | Steps | Expected | Status |
|---|---|---|---|
| MED-M-35 | Give a PRN without "why now" | "Say why this PRN dose is being given now." | ⬜ |
| MED-M-36 | Margaret Hughes' Paracetamol (seeded) | **Min-interval** warning banner shows | ⬜ |
| MED-M-37 | Margaret Hughes' Lorazepam (CD, seeded) | **Max-dose** warning + witness required | ⬜ |
| MED-M-38 | Give despite the warning | Allowed; record flagged `prnSafetyWarningAcknowledged` | ⬜ |
| MED-M-39 | Fatima Khan's Salbutamol (no limits) | Never warns (see BUG-04) | ⬜ |
| MED-M-40 | Add an effect note to a given PRN | Saved, no PIN needed; audit `medication.prn_effect_note` | ⬜ |
| MED-M-41 | Effect note on a refused dose (tamper) | "Only a given dose can have an effect note." | ⬜ |

### 1g. Manual: reason codes (manager) and reports

| ID | Steps | Expected | Status |
|---|---|---|---|
| MED-M-42 | Morgan: add / rename / reorder / archive a reason code | Works, audit rows; archived code not offered when recording | ⬜ |
| MED-M-43 | Amy opens `/medication/reason-codes` | Denied | ⬜ |
| MED-M-44 | Reports page: missed / refused counts for last week | Match the seeded history | ⬜ |
| MED-M-45 | MAR PDF for a resident/week | Grid correct, "not due" blank vs "due not recorded", CD witness initials, PRN list | ⬜ |
| MED-M-46 | CSV export | Downloads; manager only; columns correct | ⬜ |
| MED-M-47 | During BST, check that the morning round turns "Due now" at 08:00 UK time | Currently expected to be 09:00 on Vercel (BUG-01) | ⬜ |

---

## 2. Handovers

**Detailed manual plan:** [`handover-test-plan.md`](./handover-test-plan.md): 15 seeded scenarios and about 60 checks covering the list page, editing, concurrent editing, submit/PIN, addenda, acknowledgements, PDF, CSV and audit.
**Status:** every item in that plan is unticked, so ⬜ **Not run / unrecorded**. Tick boxes there as you go, and log the run [above](#run-log).

### 2a. Automated: plain-text export (`tests/handovers/handover-text.test.ts`)

| ID | What it checks | Status |
|---|---|---|
| HO-TEXT-01 | Shift labels + fallback | ✅ |
| HO-TEXT-02 | Header: site, shift, long date, "Started by" | ✅ |
| HO-TEXT-03 | "Contributors:" only when > 1 | ✅ |
| HO-TEXT-04 | "Submitted … by X" | ✅ |
| HO-TEXT-05 | House notes only when present | ✅ |
| HO-TEXT-06 | Room + "[INCIDENT LOGGED]" | ✅ |
| HO-TEXT-07 | All-blank card → "Nothing to report this shift." | ✅ |
| HO-TEXT-08 | Only filled-in fields printed | ✅ |
| HO-TEXT-09 | No room → no bracket | ✅ |
| HO-TEXT-10 | Addenda under "ADDED AFTERWARDS" | ✅ |

### 2b. Not yet automatable (needs a test DB)

Concurrent-edit conflict detection, one-handover-per-shift race, submit with PIN, and acknowledgements are covered by the manual plan. Automating them needs a throwaway Postgres; see [Next steps](#next-steps-for-test-coverage).

---

## 3. Night checks

**Code:** `src/lib/night-checks.ts`, `src/app/(app)/night-checks/actions.ts`, `src/app/api/cron/night-checks/route.ts` · **Seed:** `npm run seed:night-checks`

### 3a. Automated (`tests/night-checks/night-checks-logic.test.ts`)

| ID | What it checks | Status |
|---|---|---|
| NC-DATE-01 | `isoDate` uses the local date, not UTC | ✅ |
| NC-DATE-02 | Zero-padding | ✅ |
| NC-DATE-03 | 23:30 → tonight | ➖ Retired 30 Nov 2026: fixed 5-round model replaced by the waking night checklist (tested in `src/lib/waking-night/__tests__`) |
| NC-DATE-04 | 03:00 → previous evening's night | ➖ Retired 30 Nov 2026: fixed 5-round model replaced by the waking night checklist (tested in `src/lib/waking-night/__tests__`) |
| NC-DATE-05 | Noon switch-over | ➖ Retired 30 Nov 2026: fixed 5-round model replaced by the waking night checklist (tested in `src/lib/waking-night/__tests__`) |
| NC-DATE-06 | Month/year boundaries | ➖ Retired 30 Nov 2026: fixed 5-round model replaced by the waking night checklist (tested in `src/lib/waking-night/__tests__`) |
| NC-ROUND-01 | Slots 23:00, 01:00, 03:00, 05:00, 07:00 | ➖ Retired 30 Nov 2026: fixed 5-round model replaced by the waking night checklist (tested in `src/lib/waking-night/__tests__`) |
| NC-ROUND-02 | `isRoundTime` | ➖ Retired 30 Nov 2026: fixed 5-round model replaced by the waking night checklist (tested in `src/lib/waking-night/__tests__`) |
| NC-ROUND-03 | 01:00–07:00 roll to the next day | ➖ Retired 30 Nov 2026: fixed 5-round model replaced by the waking night checklist (tested in `src/lib/waking-night/__tests__`) |
| NC-ROUND-04 | Roll-over across the end of a month | ➖ Retired 30 Nov 2026: fixed 5-round model replaced by the waking night checklist (tested in `src/lib/waking-night/__tests__`) |
| NC-STATUS-01…05 | Not due → Due → Missed; stored status wins; 07:00 due until 09:00 | ➖ Retired 30 Nov 2026: fixed 5-round model replaced by the waking night checklist (tested in `src/lib/waking-night/__tests__`) |
| NC-STATUS-06 | Every round status has a label/colour | ➖ Retired 30 Nov 2026: round statuses replaced by the waking night checklist |
| NC-STATUS-07 | Checklist item statuses ok / attention / na have labels | ✅ |
| NC-CRON-01 | The cron's "missed" sweep happens after the last window closes | ➖ Retired 30 Nov 2026: BUG-02 fixed on main (sweep moved to 10:00) |
| NC-ROOM-01…03 | 15 rooms / 3 floors; 0, 16, -1, 2.5, NaN rejected | ✅ |

### 3b. Manual

| ID | Steps | Expected | Status |
|---|---|---|---|
| NC-M-01 | `/night-checks` at 23:10 | 23:00 slot "Due now", check-in button | ⬜ |
| NC-M-02 | Check in | Round created, in progress, audit `night_check.start` | ⬜ |
| NC-M-03 | Two people check in to the same slot together | Both land on the same round | ⬜ |
| NC-M-04 | Check in to an already-started slot | Redirected to the existing round | ⬜ |
| NC-M-05 | Mark items OK / Needs attention / N/A, save | Saved, colours correct | ⬜ |
| NC-M-06 | Complete with an "attention" item and no note | "Add a note for anything flagged as needing attention." | ⬜ |
| NC-M-07 | Complete with correct PIN | Complete; audit row | ⬜ |
| NC-M-08 | Complete with wrong PIN / no PIN / locked out | Same messages as MED-M-21…23 | ⬜ |
| NC-M-09 | Complete twice | "Already completed." | ⬜ |
| NC-M-10 | Edit items after completion | "This round is already complete." | ⬜ |
| NC-M-11 | Welfare drill-down: all rooms default OK | Clean round completes without visiting each room | ⬜ |
| NC-M-12 | Flag a room with a situation type | Saved, shown on the room card | ⬜ |
| NC-M-13 | Tamper room number to 16 | "Not a real room." | ⬜ |
| NC-M-14 | Dot-grid shows missed slots after their window | Red "Missed" without the cron | ⬜ |
| NC-M-15 | **Check in to the 07:00 round at 08:15** | Should work. Currently breaks if the cron already ran (BUG-02) | ⬜ |
| NC-M-16 | Manager: add / edit / reorder / archive template items | Works, audit rows; new rounds use the new template | ⬜ |
| NC-M-17 | Manager: situation types (add / edit / reorder / archive) | Works | ⬜ |
| NC-M-18 | Amy/Cara open `/night-checks/template` | Denied | ⬜ |
| NC-M-19…27 | Night spanning midnight; month end; BST change nights (last Sun March / Oct) | Rounds stay on the right `check_date` | ⬜ |

---

## 4. Auth, roles & security

### 4a. Automated (`tests/auth/security.test.ts`)

| ID | What it checks | Status |
|---|---|---|
| SEC-ROLE-01…04 | Role hierarchy manager > support officer > bank staff; labels | ✅ |
| SEC-PIN-01 | Correct PIN succeeds and clears failures | ✅ |
| SEC-PIN-02 | Wrong PIN message + counts a failure | ✅ |
| SEC-PIN-03 | Malformed PINs (`123`, `1234567`, `12a4`, blank) rejected without argon2 | ✅ |
| SEC-PIN-04 | Surrounding spaces trimmed | ✅ |
| SEC-PIN-05 | No PIN set → setup nudge | ✅ |
| SEC-PIN-06 | Already locked → lockout message, no argon2 | ✅ |
| SEC-PIN-07 | The failure that trips the limit → lockout message | ✅ |
| SEC-PIN-08 | "1 minute" singular | ✅ |
| SEC-CRON-01…04 | Cron secret: allow / 401 / 503 in prod with no secret / open in dev | ✅ |
| SEC-REAUTH-01/02 | "in about a minute" / "in about N minutes" | ✅ |

### 4b. Manual

| ID | Steps | Expected | Status |
|---|---|---|---|
| SEC-M-01 | Visit any page signed out | Redirect to `/login?from=…` | ⬜ |
| SEC-M-02 | Visit `/login` signed in | Redirect to `/` | ⬜ |
| SEC-M-03 | Wrong password | "Those details don't match an active account." | ⬜ |
| SEC-M-04 | Invalid email format | "Enter a valid email address" | ⬜ |
| SEC-M-05 | Repeated wrong passwords | Throttled | ⬜ |
| SEC-M-06 | Deactivated staff signs in | Rejected | ⬜ |
| SEC-M-07 | Bank staff past `engagedUntil` | Auto-deactivated | ⬜ |
| SEC-M-08 | New account with temp password | Forced to `/welcome` to set a password | ⬜ |
| SEC-M-09 | Change password: wrong current / mismatch / success | Correct messages; audit | ⬜ |
| SEC-M-10 | Set PIN: 3 digits / letters / mismatch | "Your PIN must be 4 to 6 digits." etc. | ⬜ |
| SEC-M-11 | Set PIN with wrong current password 5× | "Too many attempts — try again in about 15 minutes." | ⬜ |
| SEC-M-12 | Bank staff opens `/staff`, `/audit`, resident edit | Denied | ⬜ |
| SEC-M-13 | Support officer opens `/staff`, `/audit` | Denied | ⬜ |
| SEC-M-14 | Manager opens everything | Allowed | ⬜ |
| SEC-M-15 | Random UUID in any `[id]` URL | 404 (tenant isolation) | ⬜ |
| SEC-M-16 | Another site's record ID (second site in DB) | 404 | ⬜ |
| SEC-M-17 | Server action called by a role that's too low (tamper) | Rejected server-side, not just hidden in UI | ⬜ |
| SEC-M-18 | PDF route > 20/min, CSV > 10/min | 429 + `Retry-After` | ⬜ |
| SEC-M-19 | `/api/cron/*` without the bearer secret in prod | 401 | ⬜ |
| SEC-M-20 | Session cookie removed mid-session | Next navigation goes to login | ⬜ |
| SEC-M-21 | `.env.local` is not committed | `git ls-files .env.local` prints nothing | ⬜ |
| SEC-M-22 | Every PIN-signed action writes actor, IP, user-agent to audit | Yes | ⬜ |

---


### 4b. Automated: Microsoft sign-in, agency access & shift windows (`tests/auth/sso-policy.test.ts`, `tests/auth/agency-shifts.test.ts`)

| ID | What it checks | Status |
|---|---|---|
| SSO-01 | Before Microsoft is configured, every role can use a password | ✅ |
| SSO-02 | Once configured, only agency (bank) staff can use a password | ✅ |
| SSO-03 | Microsoft account matched by linked `oid` first | ✅ |
| SSO-04 | First Microsoft sign-in links by email | ✅ |
| SSO-05 | Reused email already linked to another `oid` is refused | ✅ |
| SSO-06 | Unknown Microsoft account refused (`not_registered`) | ✅ |
| SSO-07 | Inactive account / ended agency engagement refused | ✅ (2 cases) |
| SSO-08 | Session re-checks staff row every 5 min (and old tokens at once) | ✅ |
| SSO-09 | PIN step-up: allowed up to 10 min after Microsoft sign-in, refused 1 s later / 2 h later | ✅ (3 cases) |
| SSO-10 | Only a single-tenant issuer enables Microsoft (`common`/`organizations` refused) | ✅ |
| AG-01 | Agency: tonight's + previous shift handover only; permanent staff all | ✅ (2 cases) |
| SH-01…07 | Shift windows at 03:00, 14:00 overlap, 20:50 overlap, 08:00 boundary, 07:59, BST, older shifts excluded | ✅ |

### 4c. Microsoft sign-in & agency view (manual, run 30 Nov 2026 by Claude in a container, dummy tenant)

| ID | Steps | Expected | Status |
|---|---|---|---|
| SSO-M-01 | Login page with Microsoft configured | "Sign in with Microsoft" + "Agency staff" password form | ✅ |
| SSO-M-02 | Manager / support officer sign in with correct password | Refused with "use Microsoft" (`microsoft_required`) | ✅ |
| SSO-M-03 | Agency (Cara) signs in with password | Signed in; session `authMethod: password` | ✅ |
| SSO-M-04 | Microsoft configured off | No Microsoft button; support officer signs in by password, sees all handovers + medication | ✅ |
| SSO-M-05 | Real Microsoft round trip on a real tenant: first sign-in links `entra_oid`, audit `staff.microsoft_linked` | | ⬜ needs a tenant |
| SSO-M-06 | Deactivate a signed-in user in Supstaff | Session ends within 5 min | ⬜ |
| SSO-M-07 | Microsoft user sets PIN: stale → "Sign in again with Microsoft"; fresh → PIN form with no password field | | ⬜ needs a tenant |
| AG-M-01 | Agency at 20:35: handover list shows today's early + late only (incl. "outstanding tasks" panel) | Only allowed shifts | ✅ (panel leak found + fixed) |
| AG-M-02 | Agency opens older handover by URL (view / edit / PDF) | 404 | ✅ |
| AG-M-03 | Agency opens /medication, a round, PRN | Redirect to /denied; Medication hidden in menu | ✅ |
| AG-M-04 | Agency opens a resident | Risk flags + support notes; no DOB, full name, admission, key worker, medicines | ✅ |
| AG-M-05 | Agency on night checks | Allowed (200) | ✅ |
| AG-M-06 | MAR PDF route (`medication/reports/mar/[residentId]/pdf`) for agency | 403 | ⬜ file too deeply nested for Claude to read — check its `guardRoute("manager")` |

## 5. Residents & staff

### 5a. Automated (`tests/ui/status-and-display.test.ts`)

| ID | What it checks | Status |
|---|---|---|
| RES-01 | Active / on leave / discharged all look different | ✅ |
| RES-02 | Rooms sort 1, 2, 10, 15, then no room | ✅ |
| RES-03 | Risk flags matched case-insensitively by substring | ✅ |
| RES-04 | Unknown flag → generic fallback text | ✅ |

### 5b. Manual

| ID | Steps | Expected | Status |
|---|---|---|---|
| RES-M-01 | Add resident (all fields) | Saved; audit | ⬜ |
| RES-M-02 | Add resident with no first name | Field error | ⬜ |
| RES-M-03 | Edit resident as support officer | Allowed | ⬜ |
| RES-M-04 | Edit resident as bank staff | Denied | ⬜ |
| RES-M-05 | Archive / discharge | Leaves active lists; still on old handovers | ⬜ |
| RES-M-06 | Risk flag tooltips | Description shown | ⬜ |
| RES-M-07 | Residents list order | By room | ⬜ |
| STAFF-M-01 | Manager creates a staff member | Temp password card shown once; audit | ⬜ |
| STAFF-M-02 | Duplicate email | Error, nothing created | ⬜ |
| STAFF-M-03 | Invalid email | "Enter a valid email" | ⬜ |
| STAFF-M-04 | Demote / deactivate the only active manager | "This is the only active manager — assign another first." | ⬜ |
| STAFF-M-05 | Reset a staff password | New temp password; user forced to `/welcome` | ⬜ |
| STAFF-M-06 | Set `engagedUntil` in the past for bank staff | Can't sign in | ⬜ |
| STAFF-M-07 | Support officer opens `/staff/new` | Denied | ⬜ |
| STAFF-M-08 | Edit role → menu items change after re-login | Yes | ⬜ |
| STAFF-M-09 | Deactivated staff no longer offered as CD witness | Yes | ⬜ |
| STAFF-M-10 | Key-worker badge on handover cards | Matches assignment | ⬜ |

---

## 6. UI, colour-coding & audit log

### 6a. Automated

| ID | What it checks | Status |
|---|---|---|
| UI-AUDIT-01 | Audit badge colours: PIN/password = danger, archive = warning, update/restore = info, others = success | ✅ |
| UI-AUDIT-02 | Security actions win over their verb | ✅ |
| UI-ERR-01…04 | "Set a PIN" = info; lockout and wrong PIN = danger with different icons | ✅ |

### 6b. Manual

| ID | Steps | Expected | Status |
|---|---|---|---|
| UI-M-01 | Light + dark theme on every main page | Readable, no harsh red (sage/amber/coral) | ⬜ |
| UI-M-02 | `/design` page | All tones and badges render | ⬜ |
| UI-M-03 | Keyboard only: record a dose, submit a handover | Possible without a mouse; focus visible | ⬜ |
| UI-M-04 | Screen reader on PIN dialog | Labels read out | ⬜ |
| UI-M-05 | Narrow window (tablet) | Sidebar collapses; nothing cut off | ⬜ |
| UI-M-06 | Every form: pending state | Button shows "Saving…", disabled | ⬜ |
| UI-M-07 | Toasts | Appear and clear | ⬜ |
| AUD-M-01 | `/audit` as manager | Newest first, actor, IP, user agent, colour by category | ⬜ |
| AUD-M-02 | Every create/update/archive in §1–5 has an audit row | Spot-check 10 | ⬜ |
| AUD-M-03 | Audit rows can't be edited/deleted from the UI | Read-only | ⬜ |

---

## 7. Cron, outbox & deployment

| ID | Steps | Expected | Status |
|---|---|---|---|
| OPS-M-01 | `curl -H "Authorization: Bearer $CRON_SECRET" /api/cron/outbox` | `{ ok, attempted, failed, prunedRateLimits }` | ⬜ |
| OPS-M-02 | Outbox row hits 10 attempts | Status → `failed`, "Gave up after 10 attempts" | ⬜ |
| OPS-M-03 | Outbox retry backoff | Row tried < 5 min ago is skipped | ⬜ |
| OPS-M-04 | Night-check cron | Missing slots for last night stored as `missed`, audit `night_check.auto_missed` | ⬜ |
| OPS-M-05 | Night-check cron run twice | No duplicates | ⬜ |
| OPS-M-06 | Vercel deploy from `main` | Build passes; production shows latest phase | ⬜ |
| OPS-M-07 | `CRON_SECRET` set in Vercel env | Yes | ⬜ |
| OPS-M-08 | `npm run typecheck && npm run lint && npm run build && npm test` | All green before every push | ⬜ |
| OPS-M-09 | Production timezone check (BUG-01) | Record what `new Date().getTimezoneOffset()` is on Vercel | ⬜ |

### 7a. Automated: cron schedule parsing for the Docker cron runner (`tests/ops/cron-schedule.test.ts`)

| ID | What it checks | Status |
|---|---|---|
| OPS-CRON-01 | `0 3 * * *` fires at 03:00 UTC only | ✅ |
| OPS-CRON-02 | `*/n` steps and comma lists match correctly | ✅ |
| OPS-CRON-03 | Unsupported (`1-5` ranges) or malformed expressions throw instead of mis-scheduling | ✅ |
| OPS-CRON-04 | Every cron in the real `vercel.json` loads (outbox + night-checks) | ✅ |
| OPS-CRON-05 | Config with no `crons` array gives no jobs | ✅ |
| OPS-CRON-06 | Same minute key within a minute, so a job fires at most once | ✅ |

### 7b. Container deployment (manual, run 30 Nov 2026 by Claude in a sandbox)

| ID | Steps | Expected | Status |
|---|---|---|---|
| OPS-D-01 | `docker build` | Image builds with no Google Fonts / internet access beyond npm | ✅ |
| OPS-D-02 | `node migrate.cjs` on an empty Postgres 16, then again | All migrations applied; second run is a no-op | ✅ |
| OPS-D-03 | `node seed.cjs --demo` | Site, manager and 4 residents created | ✅ |
| OPS-D-04 | `GET /api/health` and `?db=1` | `{"ok":true}` / `{"ok":true,"db":"up"}` | ✅ |
| OPS-D-05 | Sign in as seeded manager via Auth.js credentials | Session issued; redirected to `/welcome` (must change password) | ✅ |
| OPS-D-06 | `node cron.cjs` with every-minute schedules | Both cron routes return 200; unauthenticated call gets 401 | ✅ |
| OPS-D-07 | Render a PDF with `@react-pdf/renderer` inside the container | Valid `%PDF` output | ✅ |
| OPS-D-08 | Process user inside container | uid 1000 (non-root) | ✅ |
| OPS-D-09 | `TZ=Europe/London` in image | 00:30 UTC on 1 Jul reads as 01:30 local (BUG-01 mitigated in containers only) | ✅ |
| OPS-D-10 | Same checks on the real `node:22-bookworm-slim` base and on Azure | | ⬜ |

---

## 8. Salesforce integration

### 8a. Automated (`tests/salesforce/resident-sync.test.ts`, `tests/salesforce/delivery.test.ts`)

| ID | What it checks | Status |
|---|---|---|
| SF-01…05 | New admission created · room move updates only that field · no-op when unchanged · missing from snapshot → archived · readmitted → reactivated | ✅ |
| SF-06 | Contact with no first name skipped and reported | ✅ |
| SF-07 | Same-name residents told apart by Salesforce ID | ✅ |
| SF-08…10 | Hand-entered resident linked only on exact unique name+DOB match (case-insensitive); ambiguous → new + reported; no DOB → never linked by name | ✅ |
| SF-11…12 | Guard: empty snapshot / most residents vanishing → nobody discharged | ✅ |
| SF-M-01…04 | Contact field mapping · SOQL fetches only mapped fields for one project · SOQL injection via project ID refused · per-deployment mapping override validated | ✅ |
| DL-01…04 | One Daily Log per card with content · stable external ID · mapped fields + Contact link · unlinked residents reported, not sent | ✅ |
| SFC-01…05 | JWT bearer assertion RS256-signed · query follows pages · expired session re-auths once · **timeout after write → retry → exactly one record** · 400 not retryable, 5xx retryable | ✅ |

### 8b. End to end against a mock Salesforce org (manual, run 30 Nov 2026 by Claude)

| ID | Steps | Expected | Status |
|---|---|---|---|
| SF-E-01 | First sync | 4 hand-entered residents linked (incl. room move), 1 created, 1 skipped, other project's Contact never fetched | ✅ |
| SF-E-02 | Second sync | No changes | ✅ |
| SF-E-03 | Resident removed in Salesforce, sync | Discharged + archived, not deleted; audited `resident.sf_discharge` | ✅ |
| SF-E-04 | Delivery with first reply dropped | Row stays pending (network error); record already in Salesforce | ✅ |
| SF-E-05 | Delivery with unlinked residents | Linked ones sent; row waits "Waiting for N resident(s) to be linked" | ✅ |
| SF-E-06 | Run inside 5-min backoff | Nothing retried | ✅ |
| SF-E-07 | Retry after backoff (incl. legacy, seed-placeholder and duplicate-queued rows) | All sent; 11 records for 11 cards, **0 duplicates** | ✅ (found + fixed: placeholder payloads crashed delivery) |
| SF-E-08 | Real sandbox: integration user, connected app, real field names | | ⬜ needs Riverside sandbox |

## Next steps for test coverage

1. **Fix or decide on BUG-01…09.** For each fix, flip its `it.fails` to `it` and mark ✅.
2. **Database integration tests.** Run server actions (`recordAdministration`, `checkInRound`, handover save/submit) against a throwaway Postgres (e.g. a Neon branch or Docker) to cover the races and role checks that are manual today.
3. **End-to-end (Playwright).** Script the seeded scenarios: login → record dose → PIN → MAR.
4. **CI.** A GitHub Action running `npm run typecheck && npm run lint && npm test` on every push.

## Adding a new test

1. Put it in the right folder: `tests/<category>/<thing>.test.ts`.
2. Start the test name with the next free ID (e.g. `MED-FORM-30 …`).
3. Add a row to the matching table here, with its status.
4. Found a bug? Write the test for the **correct** behaviour with `it.fails`, add a `BUG-xx` row, and link them.
