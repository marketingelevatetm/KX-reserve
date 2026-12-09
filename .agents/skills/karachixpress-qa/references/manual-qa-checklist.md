# Manual QA checklist for the owner

Things an agent cannot truly judge. Do these on real devices and tick them in `QA_REPORT.md`.

## Customer (your own phone, mobile data, not Wi-Fi)
- [ ] Book a table end to end with a Stripe test card; confirmation page and email look right on iPhone Safari and Android Chrome.
- [ ] Card field works with autofill; keyboard does not hide the Pay/Confirm button.
- [ ] Book as a second person at the same time on a different phone for the same last slot; only one succeeds.
- [ ] Cancel from `/reservations`; the hold disappears in the Stripe test dashboard.
- [ ] Receive the real SMS (kill switch off, your own number) with a working pass link.

## Host (tablet at the stand)
- [ ] Drag a ticket onto a table with a finger; tap-to-assign also works.
- [ ] Combine two tables, seat, change tables, mark a no-show.
- [ ] Two hosts logged in on two devices assign at once; no double booking.
- [ ] Floor plan readable in bright light; table labels not clipped.

## Kiosk / TV
- [ ] Open the board on the actual TV or a 1080p monitor from across the room.
- [ ] Add a walk-in on the host device; it appears within a second or two.
- [ ] Mark ready: green highlight and countdown visible and correct.
- [ ] Leave it open 8+ hours or simulate midnight; the next day starts clean.
- [ ] Wi-Fi off for a minute then on; board recovers.

## Queue pass (customer phone)
- [ ] Open the pass link; position updates live as the host seats others.
- [ ] Open an old pass link (yesterday's); shows expired with no numbers.
- [ ] Try changing the `party=` value; no other guest's details appear.

## Admin
- [ ] Staff account sees only its branch; owner account sees only its branch.
- [ ] Reporting numbers (covers, wait, deposit revenue) match what you actually created.
- [ ] Print/PDF report looks acceptable.
