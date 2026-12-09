# Pre-launch clean install checklist

Use when the owner says the test stage is over. Do not execute destructive steps without explicit confirmation of each one, and prefer a Firestore export/backup first.

## Wipe (test data)
- `reservations`, `waitlist`, `mail`, `messages`, `users` (test customers), test staff in `admins` (`zztest-*`), ZZTEST branch in `franchises`, test-only `slots`.
- Keep: real `franchises` config (brackets, floor plans, schedules), real `admins`, `ramadanConfig/global`.
- Confirm with `grep`/queries for `ZZTEST` that nothing test-marked remains; list any unmarked leftovers for the owner to judge.

## Switch to production
- Stripe: replace test keys with live keys per branch (`franchiseSecrets`), set Connect OAuth to live mode, confirm the live webhook/redirect URLs, run one real low-value hold and void it.
- Remove the five kill switches (`NEXT_PUBLIC_DISABLE_NOTIFICATIONS`, `NEXT_PUBLIC_DISABLE_SMS`, `NEXT_PUBLIC_DISABLE_EMAIL`, `DISABLE_SMS_NOTIFICATIONS`, `DISABLE_EMAIL_NOTIFICATIONS`) in production env; verify a real SMS and email arrive.
- Firestore rules: no test-mode/open rules; deny-by-default; `franchiseSecrets` unreadable from clients.
- Twilio: sender number/verified sender for Canada and US; correct production domain in pass links.
- Remove or protect any debug routes, console logs with PII, and default/test admin accounts; rotate any credential used during testing.
- Domain, HTTPS, Firebase Auth authorized domains, email sender domain (SPF/DKIM) set.

## Final smoke test (production, real branch)
One reservation, one walk-in with pass, one table assignment, one cancellation. Then wipe those four records.
