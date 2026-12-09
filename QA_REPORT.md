# QA Report: 2026-12-09, Full Application Audit & Automated QA Run
**Environment:** Stripe test mode confirmed (`pk_test_` in `.env.local` & Mississauga `franchises`/`franchiseSecrets`; secret `sk_test_` active; zero `_live_` active), SMS & Email kill switches **ON** (`NEXT_PUBLIC_DISABLE_NOTIFICATIONS=true`, `NEXT_PUBLIC_DISABLE_SMS=true`, `NEXT_PUBLIC_DISABLE_EMAIL=true`, `DISABLE_SMS_NOTIFICATIONS=true`, `DISABLE_EMAIL_NOTIFICATIONS=true`), Timezones tested: `America/Toronto` & `Asia/Karachi`.

---

## Summary
- **Passed:** 11 automated unit test suites (`tests/qa-suite.test.mjs`) in both `America/Toronto` and `Asia/Karachi`; 3 live API safety probes (`/api/send-sms`, `/api/create-payment-intent` missing key branch); all 7 route HTTP 200 renders (`/`, `/ramadan`, `/reservations`, `/kiosk`, `/queue`, `/admin`, `/confirmation`).
- **Failed / Defects Found:** 13 actionable code, security, and logic defects identified via code audit, Firestore permission probe, live API probe, and unit boundary tests (5 Blockers, 5 High, 3 Medium).
- **Could Not Be Tested:** Interactive Chrome UI walkthrough across viewports (`375×812`, `1024×768`, `1920×1080`) because `chrome_devtools` could not connect (`DevToolsActivePort` missing / Chrome remote debugging disabled); live Stripe card submission & concurrent two-browser race tests deferred.

---

## Failures (Highest Severity First)

### 1. [Severity: Blocker] Unauthenticated Public Read Access to All Firestore Collections (Including `franchiseSecrets`)
- **Steps to Reproduce:** Run an unauthenticated Firebase client `getDocs(query(collection(db, col), limit(1)))` query against Firestore project `karachixpress-table`.
- **Expected / Actual:**
  - *Expected:* `franchiseSecrets`, `admins`, `reservations`, `waitlist`, `mail`, and `messages` must deny unauthenticated public reads; guests may only read their own bookings.
  - *Actual:* All 8 collections returned `UNAUTH_READ_ALLOWED` (`franchises`, `franchiseSecrets`, `admins`, `reservations`, `waitlist`, `mail`, `messages`, `slots`). Zero `firestore.rules` file exists in the repository.
- **Evidence:** Direct unauthenticated Node Firebase SDK probe against `karachixpress-table`; `waitlist` queue query on `/kiosk?party=...` also queries `collection(db, 'waitlist')` publicly (`src/app/kiosk/page.jsx:485-490`).
- **Likely Cause & Suggested Fix:** Missing or permissive Firestore Security Rules. Author and deploy strict `firestore.rules` denying all client access to `franchiseSecrets`, locking `mail`/`messages`/`admins` to authorized roles, and restricting `reservations`/`waitlist` reads cleanly (e.g., via server routes or scoped auth tokens).

### 2. [Severity: Blocker] Unauthenticated Stripe Payment API Endpoints (`/api/capture-payment`, `/api/cancel-payment`, `/api/create-payment-intent`)
- **Steps to Reproduce:** `POST http://localhost:3099/api/capture-payment` with JSON `{"paymentIntentId":"pi_zztest_fake","franchiseId":"j4akMZrJSu5UP7eocczn"}` and no Authorization header.
- **Expected / Actual:**
  - *Expected:* `401 Unauthorized` without a verified Firebase Auth admin/owner token matching `franchiseId`.
  - *Actual:* Server read the branch secret key from `franchiseSecrets` and executed the live Stripe REST call (`HTTP 500 {"error":"No such payment_intent: 'pi_zztest_fake'"}`).
- **Evidence:** Live API probe (`task-2404`); `src/app/api/capture-payment/route.js:5-32`, `src/app/api/cancel-payment/route.js:5-32`, `src/app/api/create-payment-intent/route.js:5-38`.
- **Likely Cause & Suggested Fix:** API route handlers inspect no `Authorization` token or Firestore reservation state. Verify Firebase ID tokens server-side (`firebase-admin`) and assert caller role (`super_admin` / branch staff) before capturing or cancelling holds.

### 3. [Severity: Blocker] Ramadan Booking Passes Dollars Instead of Cents to Stripe PaymentIntent
- **Steps to Reproduce:** Open `/ramadan`, select guests totaling e.g. `$20.00`, submit checkout.
- **Expected / Actual:**
  - *Expected:* `/api/create-payment-intent` receives `grandTotal * 100` (`2000` cents = `$20.00 CAD`), matching regular table reservations (`src/app/page.jsx:261`).
  - *Actual:* `src/app/ramadan/page.jsx:234` sends `amount: grandTotal` (`20`), authorizing `$0.20 CAD` or failing Stripe's minimum charge threshold!
- **Evidence:** Code comparison `src/app/ramadan/page.jsx:230-235` vs `src/app/page.jsx:261` vs `src/app/api/create-payment-intent/route.js:33`.
- **Likely Cause & Suggested Fix:** Change `amount: grandTotal` to `amount: Math.round(grandTotal * 100)` in `src/app/ramadan/page.jsx:234` (and compute deposit amounts server-side from Firestore prices rather than trusting client-supplied `amount`).

### 4. [Severity: Blocker] Client-Only Concurrency Checks Risk Double-Booked Tables & Oversold Slots/Ramadan Seats (Plus Unvoided Holds on Write Failure)
- **Steps to Reproduce:** Two hosts assign different tickets to the same table simultaneously, or two customers reserve the last slot / last Ramadan seats at once, or Firestore `addDoc` fails right after Stripe `confirmCardPayment`.
- **Expected / Actual:**
  - *Expected:* Server/Firestore transaction prevents two concurrent bookings from claiming the same table or slot; if reservation creation fails after payment hold, `/api/cancel-payment` voids the hold automatically.
  - *Actual:*
    1. Table conflicts (`ReservationWorkspace.jsx:199-215`) only check in-memory `branchReservations` before calling `updateDoc`.
    2. Customer booking (`src/app/page.jsx:360-380`) calls `stripeInstance.confirmCardPayment` and then `addDoc` with zero transaction lock and no rollback `/api/cancel-payment` in `catch` (`src/app/page.jsx:418`).
    3. Ramadan (`src/app/ramadan/page.jsx:253-299`) reads `bookedSeatsCount` once on load and charges + writes without re-checking seat count in a transaction.
- **Evidence:** Code audit of `src/components/admin/ReservationWorkspace.jsx:199-245`, `src/app/page.jsx:343-425`, `src/app/ramadan/page.jsx:108-132,253-314`.
- **Likely Cause & Suggested Fix:** Introduce transactional slot/table lock documents (e.g., keyed `tableLocks/{franchiseId}_{date}_{slot}_{table}` or Cloud Function / Next.js server endpoint with `firebase-admin` `runTransaction`) and wrap `confirmCardPayment` + `addDoc` with automatic hold voiding on failure.

### 5. [Severity: Blocker] Walk-In Waitlist Position Re-Indexing Mutates Other Branches' Queues
- **Steps to Reproduce:** Have an active `#1` / `#2` walk-in in Branch A (`small`) and Branch B (`small`). Mark `#1` in Branch A as `seated` or `no-show`.
- **Expected / Actual:**
  - *Expected:* Only waiting/ready parties in Branch A (`franchiseId == party.franchiseId`) decrement positions.
  - *Actual:* `WaitlistTab.updateStatus` (`src/app/admin/page.jsx:406-417`) queries `where('bracket', '==', party.bracket)` without filtering `franchiseId` — decrementing positions for parties in all other branches too!
- **Evidence:** Code inspection at `src/app/admin/page.jsx:405-417`.
- **Likely Cause & Suggested Fix:** Add `where('franchiseId', '==', party.franchiseId)` to `qBehind` in `WaitlistTab.updateStatus`.

### 6. [Severity: High] Browser Timezone & Clock Dependency Breaks Queue Pass Expiry & 4-Hour Cancellation (`America/Toronto` vs `Asia/Karachi`)
- **Steps to Reproduce:** View a Toronto branch queue pass (`created` at `2026-12-10 23:30 EST`) from a device in `Asia/Karachi` (where local time is already `2026-12-11 09:30 PKT`), or test cancellation in `/reservations` from Karachi.
- **Expected / Actual:**
  - *Expected:* Calendar-day pass expiration (`checkExpiration`) and 4-hour cancellation window compare against the **branch's timezone** (`America/Toronto`) and server time, not viewer clock/timezone.
  - *Actual:* `new Date(createdMs).toDateString() === new Date(now).toDateString()` (`src/app/kiosk/page.jsx:534`) and `new Date(\`\${targetDate}T\${targetTime}:00\`)` (`src/app/reservations/page.jsx:85`, `src/app/page.jsx:134`) evaluate in the viewer browser's local timezone. Verified `torontoDate: '2026-12-10'` vs `karachiDate: '2026-12-11'` divergence at `2026-12-10T23:30-05:00`.
- **Evidence:** Timezone check script output + `tests/qa-suite.test.mjs` (`QueuePass A`, `OtherFlows 4-hour cancellation`).
- **Likely Cause & Suggested Fix:** Store an explicit branch `timezone` (default `'America/Toronto'`) and format/compare dates via `Intl.DateTimeFormat('en-CA', { timeZone: branchTz })` and offset-aware parsing.

### 7. [Severity: High] Customer Slot Capacity Math Ignores 90-Min Overlaps, Seated Parties, and Leaks `hq`/`all` Records
- **Steps to Reproduce:** Book a `17:00` slot (blocking 90 mins until `18:30`) or mark a confirmed party `seated`; then inspect available slots on `/` for `17:30` / `18:00`.
- **Expected / Actual:**
  - *Expected:* Both `confirmed` and `seated` bookings count toward consumed capacity across overlapping 90-min windows, isolated per branch.
  - *Actual:* `src/app/page.jsx:115, 131` filters `d.status === 'confirmed'` (excluding `seated`), only checks exact `r.time === s.time` equality (ignoring 30/60-min overlapping bookings), and merges `d.franchiseId === 'hq' || 'all' || !d.franchiseId` into every branch.
- **Evidence:** Code audit of `src/app/page.jsx:108-132`.
- **Likely Cause & Suggested Fix:** Include `seated` in active bookings, evaluate overlap via `timesOverlap90Min`, and require strict `franchiseId` equality.

### 8. [Severity: High] Seated Party Overstaying 90 Minutes Appears Free for Next Slot & Midnight-Crossing Overlaps Missed
- **Steps to Reproduce:** A reservation at `17:00` is currently `status: 'seated'` at `19:00` (guest hasn't left yet). Host selects a `19:00` ticket to assign. Also, a `23:00` booking on Dec 15 vs `00:00` on Dec 16 (`date` mismatch).
- **Expected / Actual:**
  - *Expected:* Currently `seated` tables show an "Occupied / Overstay" warning even after 90 minutes until cleared/completed; late-night `23:00–00:30` bookings block `00:00` on the next date.
  - *Actual:* `findTableConflict` checks exact `r.date !== date` and `Math.abs(minsA - minsB) < 90`, marking the still-`seated` table free at `19:00` and ignoring next-day midnight overlap.
- **Evidence:** `tests/qa-suite.test.mjs` (`FloorPlan A2`) + `src/lib/floorPlanPresets.js:304-327`.
- **Likely Cause & Suggested Fix:** Warn on any actively `seated` party regardless of start time (or add a "Completed" status so seated means physically at the table), and check `date - 1 day` late slots crossing midnight.

### 9. [Severity: High] `/ramadan` Direct URL Accessible Outside Date Window & Allows Kids-Only Bookings
- **Steps to Reproduce:** Disable Ramadan in Admin or set dates outside today, then navigate directly to `/ramadan`; or set `Adults: 0`, `Kids: 1` on Step 2.
- **Expected / Actual:**
  - *Expected:* `/ramadan` shows a "Ramadan Buffet is currently closed" notice outside `enabled && startDate <= today <= endDate`, and clarifies whether `adults == 0` is blocked.
  - *Actual:* Navbar hides the link (`src/components/Navbar.jsx:35-38`), while `src/app/ramadan/page.jsx` renders the full booking wizard and allows checkout unconditionally (and permits `0` adults).
- **Evidence:** Code inspection of `src/app/ramadan/page.jsx:213-219, 316-418`.
- **Likely Cause & Suggested Fix:** Guard `/ramadan` render & submit handler against `ramadanConfig.enabled` and `[startDate, endDate]`.

### 10. [Severity: High] Floor Plan & Schedule Edits Lack Orphaned-Table, Cross-Zone, Duplicate-ID, and Capacity-Reduction Guards
- **Steps to Reproduce:**
  - Rename/delete a table with future confirmed reservations in `FloorPlanBuilder.jsx`, or create two tables named `5`.
  - Check `Combine a 2nd table` in `ReservationWorkspace.jsx` and leave 2nd dropdown empty, or pick tables from two different rooms (`Dining Area 1` + `Dining Area 2`).
  - Reduce slot table capacity in `ScheduleStudio.jsx` below existing confirmed bookings.
- **Expected / Actual:**
  - *Expected:* Warn/block deleting/renaming tables with future bookings, reject duplicate table IDs, warn on cross-zone combine or blank 2nd table, warn when reducing slot capacity below booked count.
  - *Actual:* None of these checks currently exist in `FloorPlanBuilder.jsx`, `ReservationWorkspace.jsx:873-880`, or `ScheduleStudio.jsx:379-388`.
- **Evidence:** Code audit of `src/components/admin/FloorPlanBuilder.jsx`, `ReservationWorkspace.jsx`, `ScheduleStudio.jsx`.
- **Likely Cause & Suggested Fix:** Add validation alerts before saving modified floorplans, slot reductions, or incomplete combined assignments.

### 11. [Severity: Medium] `formatPhoneNumber` Accepts Short (`"123"`) & Non-`+1` 11-Digit Strings Without Rejecting
- **Steps to Reproduce:** Call `formatPhoneNumber("123")` or `formatPhoneNumber("0300 1234567")` (`src/lib/phoneUtils.js`).
- **Expected / Actual:**
  - *Expected:* Reject short strings like `"123"` and 11 digits not starting with `1` (e.g. `"0300 1234567"` without `+92`) with an empty/validation error.
  - *Actual:* Returns `"+1123"` and `"+03001234567"`.
- **Evidence:** `tests/qa-suite.test.mjs` output: `AUDIT OUTPUT phoneUtils: { '123': '+1123', '0300 1234567': '+03001234567' }`.
- **Likely Cause & Suggested Fix:** Enforce minimum E.164 digit length (`>= 10` for `+1`, valid E.164 `^\+[1-9]\d{6,14}$`) and reject `digitsOnly.length === 11 && !digitsOnly.startsWith('1')`.

### 12. [Severity: Medium] 7-Day Stripe Authorization Hold Expiration Unhandled + Waitlist `Ready` Countdown Stays at `00:00`
- **Steps to Reproduce:**
  - Customer books a date $>7$ days ahead -> Stripe manual capture expires after 7 days; UI gives no warning on booking or host dashboard.
  - Waitlist party marked `ready`: after 5 minutes on `/kiosk` (`src/app/kiosk/page.jsx:208,645`), timer freezes at `00:00` with no automatic transition to `no-show`.
  - Out-of-bracket party size (e.g. `11` when max is `10`) silently assigns `activeBrackets[0]` (`small`) in `WaitlistTab.handleAdd` (`src/app/admin/page.jsx:364`).
- **Evidence:** Code audit + `tests/qa-suite.test.mjs` (`Waitlist bracket boundary matching gap`).
- **Likely Cause & Suggested Fix:** Warn/auto-capture or use SetupIntent for $>7$-day bookings, decide explicit owner rule for `00:00` expiry, and validate walk-in party sizes strictly against `minSize..maxSize`.

### 13. [Severity: Medium] Secondary Branch Missing `admins` Role Verification on Direct Admin Tabs vs Super Admin & Unverified Route Protection
- **Steps to Reproduce:** Check `src/app/admin/page.jsx:191-200` (`renderContent()`). Note `FranchisesTab` is hidden from sidebar nav (`user.role === 'super_admin'`), and `ScheduleStudio`/`Settings` accept `userFranchiseId`. If a client tampered with React state to switch `activeTab === 'franchises'`, `FranchisesTab` does not re-check `currentUser.role === 'super_admin'` internally (and Firestore `admins` allows public reads).
- **Evidence:** `src/app/admin/page.jsx:191-202, 855`.

---

## Passed
- `FloorPlan A`: 90-minute overlap boundary matrix around 5:00 PM (`17:00`, `17:30`, `18:15`, `18:29`, `18:30`, `16:00`, `15:30`, `15:31`, next day, cross-branch) — passed under both `America/Toronto` and `Asia/Karachi`.
- `FloorPlan B`: Status blocking checks (`confirmed` & `seated` block; `declined`, `cancelled`, `no-show`, `pending` do not block) — passed.
- `FloorPlan C`: Combined 2-table locking (`1-A + 1-B`), dual-half `getTableBookingsForDate` visibility, and `T-1-A + T-1-B` formatting — passed.
- `FloorPlan D`: Multiple non-overlapping bookings on same table sorted chronologically + `formatTimeRange90m` (`5:00 PM – 6:30 PM`, `11:00 PM – 12:30 AM`) — passed.
- `QueuePass A`: Expiry rules (+10m live, +4h00m live, +4h01m expired, next calendar day expired, seated +44m/+46m, cancelled +14m/+16m, missing party expired) — passed.
- `PhoneUtils D (Valid Formats)`: North American `(416) 555 0123`, `416-555-0123`, `14165550123`, `+1 416 555 0123` -> `+14165550123`, and Pakistan `+92 300 1234567` -> `+923001234567` — passed.
- `OtherFlows`: 4-hour cancellation boundary (`4h01m` allowed, `3h59m` blocked) & Ramadan weekday/weekend math (`2*10+1*5=25`, `2*14+1*8=36`) — passed.
- `Kill Switches (API)`: `POST /api/send-sms` returned `{"success":true,"disabled":true,"status":"skipped_via_env"}` with zero Twilio dispatch.
- `Missing Stripe Key Branch (API)`: `POST /api/create-payment-intent` for Scarborough (`rFfBPP0ZHFtIj4rvwEG0`) cleanly returned `HTTP 400 {"error":"Online payments are not configured for this branch"}` (no stack trace).
- `HTTP Route Smoke Checks`: `/`, `/ramadan`, `/reservations`, `/kiosk`, `/queue`, `/admin`, `/confirmation` all returned `HTTP 200`.
- `HTML Template Safety`: Verified `escapeHtml(customMessage)` in `src/lib/emailTemplates.js:122` and reservation confirmation notifications contain no kiosk/waitlist links (`src/lib/notifications.js:153-181`).

---

## Could Not Be Tested (Blocked / Deferred)
- Live Chrome DevTools walkthrough (`375×812` mobile, `1024×768` tablet, `1920×1080` TV, drag-and-drop gestures, two-browser race condition, and runtime browser console checks): blocked because `chrome_devtools` could not find `DevToolsActivePort` (`chrome://inspect/#remote-debugging` not enabled).
- End-to-end Stripe Checkout submission (`4242...`, declined `4000...0002`, 3DS `4000...3155`) and live Firestore listener synchronization in-browser: deferred pending browser connection and isolated `ZZTEST QA Branch` test run.

---

## Needs the Owner's Eyes
(From `references/manual-qa-checklist.md`)
- [ ] **Customer (Real Phone, Mobile Data)**: End-to-end Stripe test-card booking, email rendering, keyboard vs button placement on iPhone Safari / Android Chrome, simultaneous last-slot race on 2 phones, cancellation voiding hold in Stripe dashboard, live SMS (kill switch temporarily off to own number).
- [ ] **Host (Stand Tablet)**: Touch drag-and-drop ticket onto floorplan table, tap-to-assign, 2-table combine visual readability in bright restaurant light, two-device concurrent table assignment test.
- [ ] **Kiosk / TV (1080p / 4K)**: Unauthenticated redirect + locked role behavior (`staff` vs `super_admin`), live walk-in arrival latency, green ready highlight & countdown refresh persistence, overnight roll to clean day, Wi-Fi drop recovery.
- [ ] **Admin & Reporting**: Staff vs owner vs super-admin account manual spot check, Reporting totals accuracy, Print/PDF report output.

---

## Test Data Created
- **Firestore documents created:** **None** (0 records written to `reservations`, `slots`, `waitlist`, `franchises`, `admins`, `users`, `mail`, or `messages`; existing `franchises`/`franchiseSecrets` left untouched).
- **Local automated test file added:** [tests/qa-suite.test.mjs](file:///d:/elevate/karachi/application/tests/qa-suite.test.mjs) (cleanly isolated, no network/database mutations).
