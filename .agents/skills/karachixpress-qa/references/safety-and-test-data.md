# Safety and test data

The Firebase project is real, but the app is pre-launch. Data can be messy; money and customers cannot be touched.

## Pre-flight checklist (run every session)

- [ ] `.env.local` / Firestore `franchises` + `franchiseSecrets`: Stripe publishable key starts `pk_test_`, secret key starts `sk_test_`. Check `stripeSecretKeyTest` vs `stripeSecretKeyLive` and which mode is active. If live is active anywhere, STOP.
- [ ] Do not print secret values; only confirm the prefix.
- [ ] Kill switches set for tests: `NEXT_PUBLIC_DISABLE_NOTIFICATIONS=true`, `NEXT_PUBLIC_DISABLE_SMS=true`, `NEXT_PUBLIC_DISABLE_EMAIL=true`, `DISABLE_SMS_NOTIFICATIONS=true`, `DISABLE_EMAIL_NOTIFICATIONS=true`. Restart the dev server after changing.
- [ ] Notification test (only on explicit request): turn the relevant switch off, use only the owner's own number/email, send one message, turn the switch back on.
- [ ] Confirm which branch (`franchiseId`) you are testing in. Prefer a dedicated branch named `ZZTEST QA Branch`. Create it if absent (needs super admin) rather than using a real branch.

## Test data conventions

- Customer names: `ZZTEST <purpose>` (e.g. `ZZTEST Overlap A`).
- Emails: `<owner-email>+zztestN@gmail.com` style aliases, or `zztestN@example.com` (email kill switch on).
- Phones: owner's own number or the obviously fake `+1 416 555 01NN` range. Never a stranger's number.
- Stripe test cards only: `4242 4242 4242 4242` (success), `4000 0000 0000 0002` (declined), `4000 0025 0000 3155` (3-D Secure), any future expiry, any CVC. Postal code is hidden in the UI (`hidePostalCode: true`).
- Admin accounts created for role tests: `zztest-staff@...`, `zztest-owner@...`.
- If the schema allows it, add `isTestData: true` on created docs.
- Keep a running list of collections touched in the report.

## Never

- Never delete or modify documents that do not carry the ZZTEST marker without asking.
- Never run bulk deletes against `reservations`, `waitlist`, `users`, `admins`, `franchises` or `franchiseSecrets` on your own initiative.
- Never email or text real customers.
- Never commit secrets or test credentials.
