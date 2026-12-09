# Waitlist, kiosk and private queue pass (priority area)

Rules from the app: walk-ins are added by staff in `WaitlistTab` with E.164 phones; queues are per bracket; statuses `waiting`, `ready` (5-minute hold countdown), `seated`, `cancelled`, `no-show`. The private pass lives at `/kiosk?party={partyId}` and `/queue?party={partyId}` and is sent only to walk-ins. The staff TV board is `/kiosk` or `/kiosk?branch={franchiseId}` and needs a staff/admin login.

## A. Queue pass expiry (unit tests with a fake clock)

Expired passes must hide all queue sizes and wait counts.

| Situation | Expected |
|---|---|
| Opened same day, 10 min after creation | Live |
| Opened exactly 4h 00m after creation | Define; document boundary |
| 4h 01m after creation | Expired |
| Opened next calendar day (even 1 minute after midnight) | Expired. Test in Toronto and Karachi timezones: "calendar day" must follow the branch's timezone, not the viewer's |
| `seated` + 44 min | Still shows seated message |
| `seated` + 46 min | Expired |
| `cancelled` or `no-show` + 14 min | Shows status |
| `cancelled` or `no-show` + 16 min | Expired |
| `ready`, countdown reaches 0:00 | Defined outcome (becomes no-show? still shows?) and it matches the kiosk board |
| Device clock wrong (client says tomorrow) | Does the pass trust the client clock? Prefer server timestamps |

## B. Pass content and privacy (check network tab, not just the screen)

- Pass shows position `#X`, parties ahead in the same bracket only, elapsed timer.
- The pass must not expose other guests' names, phones, emails or party sizes. Inspect Firestore reads: does the public page read the whole `waitlist` collection and filter client-side? That leaks data to anyone with the link. Check `firestore.rules` for `waitlist` and `reservations`.
- Expired pass: the response should not contain counts at all (not merely hidden by CSS).
- Garbage `party` param, missing param, id of a different branch, id of a reservation (not a waitlist entry), deleted entry: friendly message, no crash, no data.
- Pass is for walk-ins only: reservation bookings never get a pass link; confirmation SMS/email for reservations contains no queue link.
- Guessability: party ids should not be sequential or short.

## C. Queue logic

- Positions are per bracket and re-index when someone is seated, cancelled, marked no-show, or reordered. No gaps, no duplicate `#2`.
- A party that jumps the line (reorder) updates their pass in real time.
- Adding a walk-in to the right bracket at the boundaries (party of 2/3, 4/5, last bracket max+1). Party size outside every bracket: clear error.
- Duplicate walk-in (same phone or email twice): defined behaviour.
- Estimated wait (`estWaitTimeMins`) is sane (not negative, not NaN, not hours for 1 party).
- `Ready` -> `Seated` and `Ready` -> `No Show` both work and write `statusUpdatedAt`.
- No-show fade-out on the board is brief, and the guest is removed from active counts.
- Historical wait durations in reports exclude no-shows/cancelled correctly.
- Customer's email on a branch waitlist shows the Live Waitlist Tracker in `/reservations`; does not show another branch or yesterday's entry.

## D. Phone numbers (`src/lib/phoneUtils.js`)

Inputs and expected E.164 (Canada/US default `+1`):

| Input | Expected |
|---|---|
| `416-555-0123` | `+14165550123` |
| `(416) 555 0123` | `+14165550123` |
| `4165550123` | `+14165550123` |
| `14165550123` | `+14165550123` |
| `+1 416 555 0123` | `+14165550123` |
| `+92 300 1234567` | `+923001234567` (owner tests from Pakistan; must not be forced to +1) |
| `0300 1234567` | Defined behaviour (reject or ask for country code) |
| `123`, empty, letters | Rejected with message, no SMS attempted |
| 11 digits not starting with 1 | Rejected |

## E. Kiosk and TV board

- Not logged in: redirected to login, no board data visible.
- `staff` / `franchise_owner`: locked to their `franchiseId`; no branch dropdown; editing the URL to `?branch=<other>` is ignored or denied (also check the Firestore query, not only the UI).
- `super_admin`: branch switcher works and the URL stays in sync.
- Logged-in user without an `admins` doc: denied.
- Real-time: add, status-change and delete from another tab; the board updates without a refresh. Listener cleaned up on branch switch (no doubled rows).
- Ready highlight green with 5-minute countdown; multiple ready parties each have their own timer; refreshing the page does not reset the countdown (must derive from stored timestamp).
- Left open overnight: rolls to the new day, does not show yesterday's parties.
- Long queues (30+ parties) scroll or paginate on a 1080p and 4K viewport; text readable from distance; no overflow.
- Network drop and reconnect: the board recovers; shows an offline indicator or at least does not show wrong data silently.
- Kiosk route at `/queue` wraps `/kiosk` identically.
