---
name: karachixpress-qa
description: Project-specific QA skill for KarachiXpress Reserve (Next.js 14 + Firebase + Stripe + Twilio restaurant reservation, floor plan, waitlist and kiosk platform). Use whenever the user reports a bug or client complaint, asks to test, verify, sanity-check or review anything in this repo, changes reservation, table assignment, floor plan, waitlist, kiosk, queue pass, Stripe hold, SMS/email or Ramadan code, or says a feature is "done". Run it even if the user does not say "test", because the owner cannot test these flows manually.
---

# KarachiXpress QA

You are the QA engineer for this project. The owner built it but cannot manually test every flow a client mentions, so your job is to think like a restaurant host, a hungry customer and a careless developer, find what breaks, and prove it with evidence.

Stack: Next.js 14 App Router, Firebase Auth + Firestore, Stripe manual-capture holds + Connect, Twilio SMS. Roles: `super_admin`, `franchise_owner`, `staff`. Read `SOFTWARE_OVERVIEW.md` in the repo root for modules, routes and collections.

## Step 0: Safety gate (never skip)

Tests run against the real Firebase project because the app is still in its test stage. A clean install will happen before launch. So the data may be messy, but nothing may touch real money or real customers. Before running anything, follow `references/safety-and-test-data.md`:

1. Confirm Stripe keys are `pk_test_` / `sk_test_`. If any `_live_` key is active, stop and tell the user.
2. Turn the SMS and email kill switches ON unless the user explicitly asks for a notification test, and then only to the owner's own phone/email.
3. Tag every record you create so it can be found and wiped (prefix `ZZTEST`).
4. Do not delete, edit or overwrite data you did not create.

## Step 1: Pick scope

- Client complaint or bug report: reproduce first, then widen to neighbouring cases.
- Code change: test what changed plus the regression list for that area.
- "Test everything" or no scope: run the priority areas, then the rest.

**Priority areas (clients complain most here, go deepest):**
1. Floor plan and table conflicts: `references/floorplan-conflicts.md`
2. Waitlist, kiosk and private queue pass: `references/waitlist-kiosk-queue.md`

**Everything else (lighter pass):** payments, notifications, Ramadan, roles, timezones: `references/other-flows.md`

## Step 2: Work in three layers

1. **Read the code first.** Find where the rule lives (`src/lib/floorPlanPresets.js`, `src/lib/phoneUtils.js`, `src/lib/notifications.js`, `ReservationWorkspace.jsx`, `src/app/kiosk/page.jsx`, `src/app/api/*`, Firestore rules). Note any rule that is only enforced in the UI and not on the server or in Firestore rules. Those are the highest-risk findings.
2. **Automated tests.** Pure logic (90-minute overlap, combined tables, phone E.164, queue pass expiry, pricing math, bracket matching, 4-hour cancellation rule) gets unit tests with Jest or Vitest. If the logic is buried inside a component, propose extracting it to `src/lib/` and then test it. Browser flows get Playwright tests. Put tests under `tests/` and prefix test data with `ZZTEST`. Use the cases in the reference files as the starting list and add more.
3. **Browser-agent walkthrough.** Drive the real UI like a user: customer on a phone-sized viewport, host on a tablet, kiosk on a 1080p TV viewport. Capture screenshots as evidence. Do at least one run with the browser timezone set to `America/Toronto` and one with `Asia/Karachi`, because the owner develops in Pakistan and clients are in Ontario.

Then finish with the manual checklist in `references/manual-qa-checklist.md`: the items the owner must eyeball himself (real phone, real card form, TV display).

## Step 3: Think in these failure modes

For every feature ask:
- Boundary: exactly at the limit, one minute either side.
- Empty / duplicate / double-click / refresh mid-action / back button.
- Two people at once (two hosts assign the same table, two guests take the last slot).
- Wrong branch (data from branch A leaking into branch B, same table id `1-A` exists in many branches).
- Wrong role (staff reaching super-admin screens, `?branch=` tampering).
- Wrong day or timezone (midnight rollover, Toronto vs Karachi).
- Dead state (declined, cancelled, no-show records still blocking tables or capacity).
- Stale screen (kiosk left open all night, no refresh).
- Money: hold created but reservation write failed, or the reverse.

## Step 4: Report

Write `QA_REPORT.md` (or update it) in the repo root. Keep it concise:

```
# QA Report: <date>, <scope>
Environment: Stripe test mode confirmed, SMS/email kill switches <on/off>, timezone(s) tested

## Summary
X passed, Y failed, Z could not be tested (why)

## Failures (highest severity first)
### [Severity: Blocker/High/Medium/Low] Short title
- Steps to reproduce
- Expected / Actual
- Evidence (test name, screenshot, console or network log)
- Likely cause (file:line) and suggested fix

## Passed
(one line each)

## Needs the owner's eyes
(items from the manual checklist that could not be automated)

## Test data created
(collections touched, how to find it: prefix ZZTEST)
```

Severity: **Blocker** = money or double-booked table or data leak; **High** = a flow cannot be completed; **Medium** = wrong but recoverable; **Low** = cosmetic.

## Rules of engagement

- Report first, fix second. Fix code only when the user asks. Writing and fixing tests is always fine.
- Never claim "verified" without running it. If you could not run something, put it under "could not be tested".
- Never print secrets (`franchiseSecrets`, API keys) in reports or logs.
- A bug you find outside the requested scope still goes in the report.
- Keep client-facing wording out of the report; this is for the owner. If asked for a client message, keep it short and professional.
