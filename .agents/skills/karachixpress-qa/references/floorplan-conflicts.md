# Floor plan and table conflicts (priority area)

Rules from the app: each seating blocks a table for **90 minutes**; staff can assign by drag-and-drop or tap; **Combine 2 Tables** stores `tables: ['1-A','1-B']`, `isCombined: true`; the Table Schedule Modal offers Mark Seated, Change Tables, No-Show; slots shown to customers are valid `slots` minus confirmed bookings (including combined ones). Logic lives mainly in `src/lib/floorPlanPresets.js`, `ReservationWorkspace.jsx`, `ScheduleStudio.jsx`, `FloorPlanBuilder.jsx`.

First locate the overlap function. Is conflict checking done only in the UI, or also server-side / in a Firestore transaction? Note it in the report.

## A. 90-minute overlap (unit tests)

Existing booking on table 5 at 5:00 PM (blocks 5:00-6:30 PM), same date, same branch.

| New booking at | Expected | Why |
|---|---|---|
| 5:00 PM | Blocked | identical |
| 5:30 PM | Blocked | starts inside |
| 6:15 PM | Blocked | starts 15 min before end |
| 6:29 PM | Blocked | one minute before end |
| 6:30 PM | Allowed | back-to-back, boundaries touch |
| 4:00 PM | Blocked | ends 5:30, overlaps |
| 3:30 PM | Allowed | ends 5:00 exactly |
| 3:31 PM | Blocked | ends 5:01 |
| Next day 5:00 PM | Allowed | different date |
| Different branch, same table id | Allowed | table ids repeat across branches |

Also: midnight crossing (11:00 PM booking blocks until 12:30 AM; does a 12:00 AM next-day booking conflict?), 12h/24h parsing (`12:00 PM`, `12:30 AM`), and times stored as strings vs timestamps.

## B. Which records block a table

- Blocks: `pending` (check the app's intent), `confirmed`, `seated`.
- Must NOT block: `declined`, `cancelled`, `no-show`, completed/past. Verify a cancelled customer's table becomes free immediately, and that `/api/cancel-payment` ran.
- A seated party that overstays 90 minutes: does the table show as free while still occupied? Document what happens.
- Seated early (before booking time): does it collide with the next booking on that table?

## C. Combining tables

- Combine 1-A + 1-B: both tables blocked for the window; dashed connector drawn.
- Combine when one table already has an overlapping booking: must be rejected with a clear message.
- Combine a table with itself, or with a table in another zone/room, or with a third table: define and test expected behaviour.
- Change Tables on a combined booking: both old tables freed, both new tables checked for conflicts.
- Decline / cancel / no-show a combined booking: both tables freed.
- Customer slot availability: a combined booking consumes capacity for both tables, not one. Compare `slots.capacities` before and after.
- Table Schedule Modal for either half of a combined pair lists the same booking.
- Party larger than the combined seats, or tiny party on a big table: at least a warning.

## D. Assignment behaviour

- Drag-and-drop and tap-to-assign give identical results (data written, status, notifications).
- Dropping onto an occupied/overlapping table: rejected, booking stays in the Order Ticket Rail.
- Double assign: assign the same reservation twice quickly, or from two browser sessions at once. Expect one winner and no duplicate/overlapping data. Same for two hosts assigning two different reservations to the same table at the same time (race condition; needs a transaction).
- Reassign (Change Tables): old table freed, no ghost occupancy.
- Mark Seated then Change Tables; Mark Seated then No-Show: allowed? sensible?
- Auto-accept ON: reservation arrives `confirmed`, Stripe hold captured; does it still land in the rail as unassigned?
- Auto-accept OFF: confirm captures hold, decline voids hold; confirm and decline both idempotent on double click.
- Pending-on-other-dates badge and month calendar counts match actual data. Change date in the picker and verify the rail refreshes with no stale cards.

## E. Floor Plan Builder and Schedule Studio

- Delete or rename a table that has future bookings: must warn or block; no orphaned `table: '3-A'` pointing at nothing.
- Duplicate table ids in one plan: rejected.
- Resize/drag stays inside the canvas; mobile drawer/touch drag works.
- Apply a preset (Scarborough, Etobicoke, Ajax, Mississauga) on a plan with existing bookings: confirm warning.
- Blueprint image underlay missing (404): builder still loads.
- Weekly blueprint auto-sync capacities from physical tables: capacities equal real seat counts per bracket; a day marked closed shows no customer slots; overlapping shifts on one day are rejected or merged.
- Copy schedule to weekends / matching weekdays does not overwrite days the user did not target.
- Reducing capacity below existing confirmed bookings: warn.

## F. Customer-side consistency

- Customer sees only slots that are future, open, and have capacity for their bracket. The slot disappears right after the last table is taken, without needing a refresh (or booking fails gracefully with a message and no Stripe charge/hold left behind).
- Booking exactly at the closing/last slot.
- Back-to-back customers booking the last slot at the same moment (test with two browser contexts).
- Failure ordering: if the reservation write fails after the Stripe hold, the hold must be voided. If the hold fails, no reservation exists.
