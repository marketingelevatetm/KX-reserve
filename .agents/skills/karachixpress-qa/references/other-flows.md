# Other flows (lighter pass)

## Payments (Stripe, manual capture, CAD)
- Deposit = bracket `advancePrice` or fallback `$10/person`; total matches what the card hold shows and what the confirmation page/emails say.
- Hold created on booking; captured on accept (`/api/capture-payment`, `paymentStatus: 'paid'`); voided on decline/cancel (`/api/cancel-payment`, `'void'`). Test each, and each twice (idempotency / double click).
- Declined card `4000 0000 0000 0002` and 3-D Secure `4000 0025 0000 3155`: user sees a clear message, no reservation created, no slot consumed.
- Stripe authorization holds expire after about 7 days. A booking made for a date further out than that may lose its hold before the host confirms. Check how the app handles a booking more than 7 days ahead (does the capture fail? is the customer told?). Flag as High if unhandled.
- Capture fails after the host clicks Confirm (expired hold): host sees an error, reservation does not silently show as confirmed/paid.
- Each branch uses its own key from `franchiseSecrets`; a branch with no key set fails with a clear message, not a 500 with a stack trace.
- `/api/*` routes reject requests without a valid reservation/branch, and cannot be used to capture or cancel another branch's payment. Check auth on these endpoints.
- 4-hour cancellation rule in `/reservations`: cancel at 4h 01m ok, 3h 59m blocked; uses the branch timezone; Cancel button disabled with explanation, not hidden.
- Policy modal (90-min table time, 10-min grace, deposit applied to bill, 15% gratuity for 5+) appears before the hold and must be accepted; text matches the actual rules.

## Notifications
- With kill switches on: no SMS/email sent, no credits spent, app flow continues.
- Notification failure never blocks the booking (non-blocking).
- Email goes to the Firestore `mail` collection; template renders on mobile; correct branch name, date, time, party size, reference `KX-...`.
- SMS body uses the normalized number; sent per branch toggle (`notificationSettings`); logged in `messages`.
- Custom confirmation message from Settings appears and HTML is escaped.
- Pass link in a walk-in SMS points to the correct domain (not localhost).

## Ramadan buffet
- Only visible in the Navbar when `ramadanConfig/global` is enabled and today is inside the window; `/ramadan` direct URL outside the window shows a closed message.
- Age brackets (Adults, Kids, Infants) and weekday/weekend pricing: Friday/Saturday/special dates per `weekendDays` and `specialWeekendDates`. Total = sum of brackets; infants free if configured.
- `dailyCapacity`: the last seats can be booked, one more is refused; two simultaneous bookings for the last seat cannot both succeed.
- Zero adults with only kids: defined behaviour.
- Admin edits to pricing do not change existing reservations' stored totals.

## Roles and security
- `staff` cannot open Franchises & Staff or other branches' data; `franchise_owner` limited to own branch; `super_admin` sees all. Test by URL and by direct Firestore reads.
- Creating a staff account does not log the super admin out.
- Customers cannot read other customers' `reservations`, `users`, `waitlist`, `mail`, `messages` and can never read `franchiseSecrets`.
- Review `firestore.rules`: any `allow read, write: if true` or expiring test-mode rules are a Blocker before launch.

## Timezones and dates
- Run key flows with the browser in `America/Toronto` and `Asia/Karachi`. A reservation for 7:00 PM Toronto must show 7:00 PM Toronto to every viewer and sort/expire by branch time.
- Date strings (`YYYY-MM-DD`) are not shifted a day by `new Date()` UTC parsing.
- Daylight saving change weekend: slots and 90-minute blocks still correct.
- "Today" in the host view rolls over at branch midnight, not UTC midnight.

## General UI sanity
- Mobile (375px), tablet, desktop; dark and light admin theme; no horizontal scroll.
- Loading, empty and error states exist (no blank white screen when Firestore is slow or the user is offline).
- Modals (`AdminModal` via portal) close with Esc/backdrop, trap scroll, and work on iOS Safari.
- Double-clicking any submit button creates one record.
- Console shows no uncaught errors during a full customer booking and a full host session.
