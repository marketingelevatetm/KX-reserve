import { NextResponse } from 'next/server';
import { db } from '../../../firebase';
import { doc, getDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { getManualHoldExpiryStatus } from '../../../lib/reservationPolicies';
import { expireSingleManualBooking } from '../../../lib/manualExpiryServer';

function sanitizeReservationSummary(resData, fData) {
  return {
    bookingRef: resData.bookingRef || '',
    franchiseId: resData.franchiseId || '',
    franchiseName: fData?.name || resData.franchiseName || 'KarachiXpress',
    franchiseLocation: fData?.location || '',
    franchisePhone: fData?.phone || '',
    publishableKey: fData?.stripePublishableKey || '',
    name: resData.name || 'Guest',
    email: resData.email || '',
    phone: resData.phone || '',
    partySize: Number(resData.partySize) || 2,
    date: resData.date || '',
    time: resData.time || '',
    endTime: resData.endTime || '',
    table: resData.table || '',
    tables: Array.isArray(resData.tables) ? resData.tables : [],
    advancePrice: Number(resData.advancePrice) || (Number(resData.partySize) || 2) * 10,
    status: resData.status || 'awaiting_payment',
    paymentStatus: resData.paymentStatus || 'awaiting_payment',
    cancelReason: resData.cancelReason || '',
    paymentWindowHours: Number(resData.paymentWindowHours) || 24,
    paymentDeadlineMs: Number(resData.paymentDeadlineMs) || null,
    autoExpired: Boolean(resData.autoExpired),
    hasAccount: Boolean(
      resData.userId &&
      resData.userId !== 'admin_manual' &&
      resData.userId !== 'anonymous' &&
      resData.userId !== 'walkin_guest'
    ),
  };
}

export async function POST(request) {
  try {
    const body = await request.json();
    const { action = 'init', reservationId, token, paymentIntentId, reason = '' } = body || {};

    if (!reservationId || !token) {
      return NextResponse.json({ error: 'Missing reservation payment parameters.' }, { status: 400 });
    }

    const resRef = doc(db, 'reservations', reservationId);
    const resSnap = await getDoc(resRef);
    if (!resSnap.exists()) {
      return NextResponse.json({ error: 'Reservation not found.' }, { status: 404 });
    }

    const resData = resSnap.data();
    if (!resData.paymentToken || resData.paymentToken !== token) {
      return NextResponse.json({ error: 'Invalid or expired payment link.' }, { status: 403 });
    }

    const fSnap = resData.franchiseId ? await getDoc(doc(db, 'franchises', resData.franchiseId)) : null;
    const fData = fSnap && fSnap.exists() ? { id: fSnap.id, ...fSnap.data() } : null;

    // Auto-expire unpaid manual holds cleanly if their configured payment window has elapsed
    if (resData.status === 'awaiting_payment') {
      const expiryCheck = getManualHoldExpiryStatus(resData, Date.now());
      if (expiryCheck.expired) {
        const expOut = await expireSingleManualBooking({
          reservationId,
          reservationData: resData,
          franchiseData: fData,
        });
        const expiredData = expOut.updatedPayload || {
          ...resData,
          status: 'cancelled',
          paymentStatus: 'expired',
          autoExpired: true,
          cancelReason: `Automatically cancelled — deposit payment was not completed within ${expiryCheck.windowHours || 24} hour(s).`,
          table: '',
          tables: [],
        };
        const expiredSummary = sanitizeReservationSummary(expiredData, fData);
        if (action === 'confirm') {
          return NextResponse.json(
            { error: 'This payment link has expired and your booking was automatically cancelled.', autoExpired: true, reservation: expiredSummary },
            { status: 400 }
          );
        }
        return NextResponse.json({
          alreadyResolved: true,
          autoExpired: true,
          reservation: expiredSummary,
          franchise: fData ? { id: fData.id, name: fData.name, location: fData.location, phone: fData.phone } : null,
        });
      }
    }

    const summary = sanitizeReservationSummary(resData, fData);

    const secretsSnap = resData.franchiseId
      ? await getDoc(doc(db, 'franchiseSecrets', resData.franchiseId))
      : null;
    const stripeSecretKey = secretsSnap && secretsSnap.exists() ? secretsSnap.data().stripeSecretKey : null;

    if (action === 'cancel') {
      if (['cancelled', 'declined', 'no-show'].includes(String(resData.status || '').toLowerCase())) {
        return NextResponse.json({
          alreadyResolved: true,
          reservation: summary,
          franchise: fData ? { id: fData.id, name: fData.name, location: fData.location, phone: fData.phone } : null,
        });
      }
      if (resData.status !== 'awaiting_payment') {
        return NextResponse.json(
          { error: 'This booking is already paid & confirmed. Please manage cancellations from the Reservations Portal.' },
          { status: 400 }
        );
      }

      if (resData.paymentIntentId && stripeSecretKey) {
        await fetch(`https://api.stripe.com/v1/payment_intents/${resData.paymentIntentId}/cancel`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${stripeSecretKey}` },
        }).catch(() => {});
      }

      const cancelReason = String(reason || '').trim() || 'Cancelled by guest from payment link';
      await updateDoc(resRef, {
        status: 'cancelled',
        paymentStatus: 'void',
        cancelReason,
        cancelledAt: serverTimestamp(),
        cancelledByCustomer: true,
        previousStatus: 'awaiting_payment',
        previousTable: resData.table || '',
        previousTables: Array.isArray(resData.tables) ? resData.tables : [],
        previousIsCombined: Boolean(resData.isCombined),
        table: '',
        tables: [],
        isCombined: false,
      });

      const cancelledSummary = sanitizeReservationSummary(
        {
          ...resData,
          status: 'cancelled',
          paymentStatus: 'void',
          cancelReason,
          table: '',
          tables: [],
        },
        fData
      );

      return NextResponse.json({
        cancelled: true,
        reservation: cancelledSummary,
        franchise: fData ? { id: fData.id, name: fData.name, location: fData.location, phone: fData.phone } : null,
      });
    }

    if (action === 'init') {
      if (resData.status !== 'awaiting_payment') {
        return NextResponse.json({
          alreadyResolved: true,
          reservation: summary,
          franchise: fData ? { id: fData.id, name: fData.name, location: fData.location, phone: fData.phone } : null
        });
      }

      if (!stripeSecretKey || !summary.publishableKey) {
        return NextResponse.json({
          error: 'Online payments are not configured for this branch.',
          reservation: summary
        }, { status: 400 });
      }

      const amountCents = Math.max(100, Math.round(summary.advancePrice * 100));
      const stripeRes = await fetch('https://api.stripe.com/v1/payment_intents', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${stripeSecretKey}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          'amount': String(amountCents),
          'currency': 'cad',
          'payment_method_types[]': 'card',
          'capture_method': 'automatic',
          'description': `KarachiXpress Manual Reservation ${summary.bookingRef} (${summary.name})`,
          'metadata[reservationId]': reservationId,
          'metadata[bookingRef]': summary.bookingRef,
        }),
      });

      const stripeData = await stripeRes.json();
      if (!stripeRes.ok) {
        return NextResponse.json({ error: stripeData.error?.message || 'Stripe initialization error' }, { status: 500 });
      }

      await updateDoc(resRef, {
        paymentIntentId: stripeData.id,
      });

      return NextResponse.json({
        alreadyResolved: false,
        clientSecret: stripeData.client_secret,
        paymentIntentId: stripeData.id,
        publishableKey: summary.publishableKey,
        reservation: summary,
        franchise: fData ? { id: fData.id, name: fData.name, location: fData.location, phone: fData.phone } : null
      });
    }

    if (action === 'confirm') {
      const targetPi = paymentIntentId || resData.paymentIntentId;
      if (!stripeSecretKey || !targetPi) {
        return NextResponse.json({ error: 'Unable to verify payment intent.' }, { status: 400 });
      }

      const verifyRes = await fetch(`https://api.stripe.com/v1/payment_intents/${targetPi}`, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${stripeSecretKey}`,
        },
      });
      const verifyData = await verifyRes.json();

      if (!verifyRes.ok) {
        return NextResponse.json({ error: verifyData.error?.message || 'Stripe verification error.' }, { status: 500 });
      }

      if (verifyData.status !== 'succeeded') {
        return NextResponse.json({
          error: `Payment is not completed yet (status: ${verifyData.status}).`
        }, { status: 400 });
      }

      await updateDoc(resRef, {
        status: 'confirmed',
        paymentStatus: 'paid',
        paymentIntentId: targetPi,
        paidAt: serverTimestamp(),
      });

      const updatedSummary = {
        ...summary,
        status: 'confirmed',
        paymentStatus: 'paid',
      };

      return NextResponse.json({
        confirmed: true,
        reservation: updatedSummary,
        franchise: fData ? { id: fData.id, name: fData.name, location: fData.location, phone: fData.phone } : null
      });
    }

    return NextResponse.json({ error: 'Unsupported action.' }, { status: 400 });
  } catch (error) {
    console.error('Error in /api/manual-payment:', error);
    return NextResponse.json({ error: error.message || 'Internal payment error.' }, { status: 500 });
  }
}
