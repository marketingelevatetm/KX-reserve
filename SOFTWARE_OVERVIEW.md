# KarachiXpress ("The Karachi Table") — Software Overview

**KarachiXpress Reserve** is a multi-branch restaurant reservation, seasonal Ramadan buffet booking, walk-in waitlist, live floor-plan management, and in-store kiosk platform built with **Next.js 14 (App Router)**, **Firebase (Auth & Firestore)**, **Stripe (Manual-Capture Holds & Stripe Connect)**, and **Twilio (SMS)**.

---

## 1. Tech Stack & Architecture

- **Frontend / App Framework**: Next.js 14 (`src/app/`) with React 18, Lucide icons, and custom Apple-inspired glassmorphism CSS (`src/styles/`).
- **Database & Auth**: Firebase Firestore & Firebase Authentication (`src/firebase.js`).
- **Payments**: Stripe PaymentIntents with `capture_method: 'manual'` (card hold authorization at booking; captured on acceptance, voided on decline/cancellation) + Stripe Connect OAuth (`src/app/api/*`).
- **Notifications**:
  - **Email**: Queued to Firestore `mail` collection (Firebase Trigger Email Extension) with responsive HTML templates (`src/lib/emailTemplates.js`).
  - **SMS**: Normalized to E.164 (`src/lib/phoneUtils.js`) and dispatched asynchronously via `/api/send-sms` using Twilio SDK (`src/lib/notifications.js`, `src/app/api/send-sms/route.js`).
  - **Testing Kill Switches**: `.env.local` flags (`NEXT_PUBLIC_DISABLE_NOTIFICATIONS`, `NEXT_PUBLIC_DISABLE_SMS`, `NEXT_PUBLIC_DISABLE_EMAIL`, `DISABLE_SMS_NOTIFICATIONS`, `DISABLE_EMAIL_NOTIFICATIONS`) short-circuit dispatch cleanly without spending credits.

---

## 2. User-Facing Modules & Routes

### A. Table Reservation Portal (`/`, `src/app/page.jsx`)
- **Authentication**: Customer sign-in / registration backed by Firebase Auth and `users` collection.
- **5-Step Guided Booking Flow**:
  1. **Branch Selection**: Choose a franchise branch (`franchises`).
  2. **Party Size & Bracket**: Select dynamic party bracket (`partyBrackets`, e.g., Small/Large Group) and exact guest count.
  3. **Date & Time**: Displays only valid upcoming slots from `slots` minus confirmed bookings (accounting for multi-table combined reservations).
  4. **Contact Details**: Auto-normalizes phone numbers (`+1...` E.164).
  5. **Review & Card Hold**: Displays bracket deposit (`advancePrice` or `$10/person`), mounts Stripe Card Element (`hidePostalCode: true` for international/Canadian postal compatibility), pops up the **Important Reservation Information** policy modal (90-min table time, 10-min grace period, deposit applied to bill, 15% gratuity for 5+ guests), authorizes the hold via `/api/create-payment-intent`, creates the reservation (`pending` or auto-`confirmed` if `autoAcceptReservations` is enabled), triggers non-blocking notifications, and redirects to `/confirmation`.

### B. Ramadan Buffet Booking (`/ramadan`, `src/app/ramadan/page.jsx`)
- **Date-Window Visibility**: Shown in `Navbar` (`src/components/Navbar.jsx`) when `ramadanConfig/global` is enabled and the current date is within range.
- **Dynamic Age-Bracket & Weekday/Weekend Pricing**: Computes totals per age group (Adults, Kids, Infants) based on configured `weekendDays` and `specialWeekendDates`, checks live remaining `dailyCapacity`, places a Stripe authorization hold, and submits a `type: 'ramadan'` reservation.

### C. Customer Booking Tracker (`/reservations`, `src/app/reservations/page.jsx`)
- Lists **Active** and **History** reservations (including assigned table numbers `T-1-A + T-1-B` and Ramadan details) plus a **Live Waitlist Tracker** if the customer's email is currently on a branch waitlist.
- Enforces the **4-hour cancellation rule** before reservation time and voids the Stripe hold via `/api/cancel-payment` on cancellation.

### D. Booking Confirmation (`/confirmation`, `src/app/confirmation/page.jsx`)
- Displays booking reference (`KX-...`), status (`Request Received` vs `Reservation Confirmed!`), summary details, and restaurant dining policies.

---

## 3. In-Store Kiosk & Private Customer Queue Pass (`/kiosk`, `/queue`)

Implemented in `src/app/kiosk/page.jsx` (and wrapped at `/queue` via `src/app/queue/page.jsx`):

### A. Private Customer Live Queue Pass (`/kiosk?party={partyId}` or `/queue?party={partyId}`)
- Sent exclusively to **walk-in waitlist customers** (never reservation bookings).
- Shows real-time queue position (`#X`), parties ahead in the same bracket, elapsed wait timer, and a 5-minute countdown when `ready`.
- **Dynamic Expiration & Privacy Protection**: Automatically expires if opened on a different calendar day, $>4$ hours after creation, $>45$ minutes after `seated`, or $>15$ minutes after `cancelled`/`no-show`. Expired passes hide all queue sizes and wait counts.

### B. In-Store Staff / TV Kiosk Board (`/kiosk` or `/kiosk?branch={franchiseId}`)
- **Role-Protected**: Requires Firebase Auth staff/admin login (`admins` collection).
- **Franchise Owners / Staff**: Locked strictly to their assigned `franchiseId` with no branch switcher dropdown.
- **Super Admins**: Can switch across any branch via the header selector (`?branch=...`).
- Displays real-time brackets (`waiting`, `ready` highlighted green with 5-minute hold countdown, brief `no-show` fade-out).

---

## 4. Admin & Operations Command Center (`/admin`, `src/app/admin/page.jsx`)

Protected by Firebase Auth + RBAC (`admins` collection roles: `super_admin`, `franchise_owner`, `staff`). Supports dark/light theme and responsive mobile drawer navigation.

### Tabs & Modules

1. **Host Stand & Reservations (`src/components/admin/ReservationWorkspace.jsx`)**:
   - **Chef Order Ticket Rail**: Horizontal scrollable strip of pending and unassigned reservations (`draggable` or click-to-assign).
   - **Dual View Modes**: Segmented switcher between **Floor Plan** and **Simple View**.
   - **Interactive Floor Plan & 90-Minute Conflict Locking (`src/lib/floorPlanPresets.js`)**:
     - Shows multi-zone rooms, table shapes, live occupancy (`Reserved`, `Seated`, `Multi-booking`), and exact 90-minute time blocks (e.g., `5:00 PM – 6:30 PM`).
     - Supports drag-and-drop or tap-to-assign onto any non-overlapping table.
     - Clicking any table opens the **Table Schedule Modal** showing all bookings for that table on that day with direct `Mark Seated`, `Change Tables`, and `No-Show` actions.
   - **Manual 2-Table Combining**: Toggle `Combine 2 Tables` on the floor plan or inside the assignment dropdown modal to lock two tables together (`tables: ['1-A', '1-B']`, `isCombined: true`), drawn with a dashed gold connector line on the floor plan.
   - **Rich Calendar Popup & Other-Date Alerts**: Live badge alerts staff to pending/upcoming bookings on other dates (`🔔 X Pending on Other Dates`) and opens an interactive month calendar showing per-day total and pending counts.
   - **Auto-Accept Toggle & Stripe Lifecycle**: Captures Stripe holds on confirmation (`/api/capture-payment`) or releases holds on decline (`/api/cancel-payment`).
   - All modals render via `AdminModal` (`src/components/admin/AdminModal.jsx`) using a React Portal (`document.body`) for full-viewport backdrop coverage.

2. **Timing & Floor Plan Studio (`ScheduleStudio.jsx` & `FloorPlanBuilder.jsx`)**:
   - **Timing Calendar (`ScheduleStudio`)**:
     - **Weekly Service Blueprint**: Define default `Sun`–`Sat` shifts once, auto-sync capacities from physical floorplan tables, and apply across the month.
     - **Month Calendar + Day Inspector**: Click any date to add multiple time ranges/shifts, adjust bracket capacities inline (`−` / `+`), close a day, or copy schedules to weekends/matching weekdays.
   - **Floor Plan Builder (`FloorPlanBuilder`)**:
     - Multi-zone room tabs (`Dining Area 1`, `Dining Area 2`, etc.), 1:1 pointer drag & corner resize for table shapes (`square`, `rect`, `circle`, `diamond`) and fixtures (`HOST`, `BAR`, `COUNTER`, `WASHROOM`, `WALL`).
     - Built-in 1-click vector presets + optional `/public/floorplans/*.jpeg` **Blueprint Image Guide** underlay for **Scarborough**, **Etobicoke**, **Ajax (2 Areas)**, and **Mississauga (2 Areas)**.

3. **Waitlist Overview (`WaitlistTab`)**:
   - Add walk-in guests with auto-formatted E.164 phone numbers, manage live bracket queues (`Ready` → `Seated` / `No Show`), reorder/re-index positions, view historical wait durations, and launch the branch kiosk display.

4. **Ramadan Buffet (`RamadanTab`)**:
   - Manage Ramadan reservations, assign tables & capture Stripe totals via `AdminModal`, decline/cancel holds, and configure global Ramadan dates, age-bracket weekday/weekend pricing, weekend rules, and daily seat capacity (`ramadanConfig/global`).

5. **Reporting (`ReportingTab`)**:
   - Filterable KPIs (Total Seated Covers, Average Walk-in Wait, Reservation Seat Rate, Deposit Revenue), SVG Seated Guests Trend chart, Booking Funnel, Franchise Contribution breakdown (HQ), Party Size Distribution, Popular Dining Brackets, Cancellation/No-Show Impact, and printable PDF/Print report export.

6. **Franchises & Staff (`FranchisesTab` — Super Admin Only)**:
   - Create, edit, and delete restaurant branches (`franchises`), create secondary Firebase Auth staff accounts without logging out (`admins`), edit staff roles/branch assignments, delete staff records, and open branch-specific kiosks.

7. **Settings (`SettingsTab`)**:
   - Configure per-branch `partyBrackets` (min/max size & deposit), email/SMS toggles, custom confirmation email message, **Stripe Connect OAuth** (`/api/stripe-connect/exchange`) or manual Test/Live API keys (`franchiseSecrets`), and HQ global legal links.

---

## 5. Backend API Routes (`src/app/api/`)

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/api/create-payment-intent` | `POST` | Creates manual-capture CAD Stripe `PaymentIntent` using branch secret key in `franchiseSecrets`. |
| `/api/capture-payment` | `POST` | Captures an authorized Stripe hold and marks reservation `paymentStatus: 'paid'`. |
| `/api/cancel-payment` | `POST` | Voids/cancels an authorized Stripe hold and marks reservation `paymentStatus: 'void'`. |
| `/api/send-sms` | `POST` / `GET` | Sends SMS via Twilio SDK (respecting env disable flags) and logs to Firestore `messages`; `GET` inspects Twilio delivery status by `?sid=`. |
| `/api/stripe-connect/exchange` | `POST` | Exchanges Stripe Connect OAuth `code` for connected branch account credentials and saves keys into `franchises` & `franchiseSecrets`. |

---

## 6. Firestore Collections

- `franchises` — Branch details, `partyBrackets`, `notificationSettings`, `customMessage`, `autoAcceptReservations`, `weeklySchedule`, `floorPlan`, Stripe public settings.
- `franchiseSecrets` — Branch Stripe secret keys and OAuth tokens (`stripeSecretKey`, `stripeSecretKeyTest`, `stripeSecretKeyLive`).
- `admins` — Staff/admin accounts (`email`, `role`, `franchiseId`).
- `users` — Customer profile details (`name`, `email`, `phone`, `notificationSettings`).
- `slots` — Open booking dates, times, and bracket capacities per branch (`date`, `time`, `capacities`, `franchiseId`).
- `reservations` — Standard & Ramadan reservations, payment intent state, status, and assigned/combined tables (`table`, `tables`, `isCombined`).
- `waitlist` — Walk-in queue entries per branch and bracket (`position`, `status`, `estWaitTimeMins`, `statusUpdatedAt`).
- `ramadanConfig` — Global Ramadan buffet window, pricing tiers, weekend days, and daily capacity (`global` doc).
- `mail` & `messages` — Outbound email and SMS audit/queue logs.
