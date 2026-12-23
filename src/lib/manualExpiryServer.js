import twilio from 'twilio';
import { db } from '../firebase';
import {
  collection,
  query,
  where,
  getDocs,
  getDoc,
  addDoc,
  doc,
  updateDoc,
  serverTimestamp,
} from 'firebase/firestore';
import { getManualHoldExpiryStatus } from './reservationPolicies';
import { buildManualPaymentExpiredEmail } from './emailTemplates';
import { formatPhoneNumber } from './phoneUtils';
import { formatBookingTimeRange } from './floorPlanPresets';
import { formatTorontoDate } from './timezone';

/**
 * Cancels an expired manual booking (`awaiting_payment`), releases its tables,
 * cancels any pending Stripe PaymentIntent, and dispatches SMS + Email once.
 */
export async function expireSingleManualBooking({ reservationId, reservationData, franchiseData = null }) {
  if (!reservationId || !reservationData) return { expired: false };
  if (reservationData.autoExpiredNotified || String(reservationData.status || '').toLowerCase() !== 'awaiting_payment') {
    return { expired: false };
  }

  const expiry = getManualHoldExpiryStatus(reservationData, Date.now());
  if (!expiry.expired) {
    return { expired: false };
  }

  const resRef = doc(db, 'reservations', reservationId);
  // Re-read fresh doc to prevent race conditions across concurrent requests
  const freshSnap = await getDoc(resRef);
  if (!freshSnap.exists()) return { expired: false };
  const freshData = freshSnap.data();
  if (freshData.autoExpiredNotified || String(freshData.status || '').toLowerCase() !== 'awaiting_payment') {
    return { expired: false };
  }

  let fDoc = franchiseData;
  if (!fDoc && freshData.franchiseId) {
    const fSnap = await getDoc(doc(db, 'franchises', freshData.franchiseId));
    if (fSnap.exists()) fDoc = { id: fSnap.id, ...fSnap.data() };
  }

  // Void any Stripe PaymentIntent that was created when guest previously opened /pay
  if (freshData.paymentIntentId && freshData.franchiseId) {
    try {
      const secretsSnap = await getDoc(doc(db, 'franchiseSecrets', freshData.franchiseId));
      const stripeSecretKey = secretsSnap.exists() ? secretsSnap.data()?.stripeSecretKey : null;
      if (stripeSecretKey) {
        await fetch(`https://api.stripe.com/v1/payment_intents/${freshData.paymentIntentId}/cancel`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${stripeSecretKey}` },
        }).catch(() => {});
      }
    } catch (stripeErr) {
      console.warn('Auto-expire Stripe cancel warning:', stripeErr);
    }
  }

  const windowHrs = expiry.windowHours || 24;
  const cancelReason = `Automatically cancelled — deposit payment was not completed within ${windowHrs} hour(s).`;

  const updatePayload = {
    status: 'cancelled',
    paymentStatus: 'expired',
    cancelReason,
    cancelledAt: serverTimestamp(),
    autoExpired: true,
    autoExpiredNotified: true,
    previousStatus: 'awaiting_payment',
    previousTable: freshData.table || '',
    previousTables: Array.isArray(freshData.tables) ? freshData.tables : [],
    previousIsCombined: Boolean(freshData.isCombined),
    table: '',
    tables: [],
    isCombined: false,
  };

  await updateDoc(resRef, updatePayload);

  // Dispatch guest notification (respecting kill switches & branch notificationSettings)
  const disableAll = process.env.NEXT_PUBLIC_DISABLE_NOTIFICATIONS === 'true';
  const disableEmail = disableAll || process.env.NEXT_PUBLIC_DISABLE_EMAIL === 'true' || process.env.DISABLE_EMAIL_NOTIFICATIONS === 'true';
  const disableSms = disableAll || process.env.NEXT_PUBLIC_DISABLE_SMS === 'true' || process.env.DISABLE_SMS_NOTIFICATIONS === 'true';

  const branchPrefs = fDoc?.notificationSettings || { emailEnabled: true, smsEnabled: true };
  const branchName = fDoc?.name || freshData.franchiseName || 'KarachiXpress';
  const branchPhone = fDoc?.phone || '';

  let formattedDate = freshData.date || '';
  try {
    if (freshData.date && freshData.date.includes('-')) {
      formattedDate = formatTorontoDate(freshData.date, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      });
    }
  } catch {
    formattedDate = freshData.date || '';
  }

  const enriched = {
    ...freshData,
    ...updatePayload,
    formattedDate,
    timeRange: formatBookingTimeRange(freshData),
    paymentWindowHours: windowHrs,
  };

  if (!disableEmail && branchPrefs.emailEnabled !== false && freshData.email) {
    try {
      const emailPayload = buildManualPaymentExpiredEmail({ reservation: enriched, franchise: fDoc });
      await addDoc(collection(db, 'mail'), {
        to: freshData.email,
        message: {
          subject: emailPayload.subject,
          text: emailPayload.text,
          html: emailPayload.html,
        },
      });
    } catch (mailErr) {
      console.warn('Auto-expire email warning:', mailErr);
    }
  }

  const cleanPhone = formatPhoneNumber(freshData.phone);
  if (!disableSms && branchPrefs.smsEnabled !== false && cleanPhone) {
    const smsBody = `KarachiXpress (${branchName}): Hello ${freshData.name || 'Guest'}, your table hold (${freshData.bookingRef || reservationId}) for ${formattedDate} was automatically cancelled as payment was not completed within ${windowHrs}h. Contact ${branchPhone || branchName} to rebook.`;
    try {
      const msgDoc = await addDoc(collection(db, 'messages'), {
        to: cleanPhone,
        body: smsBody,
      });

      const accountSid = process.env.TWILIO_ACCOUNT_SID;
      const authToken = process.env.TWILIO_AUTH_TOKEN;
      const from = process.env.TWILIO_SENDER_NUMBER || '+13659773773';
      if (accountSid && authToken && from) {
        const client = twilio(accountSid, authToken);
        const twRes = await client.messages.create({
          body: smsBody,
          to: cleanPhone,
          from,
        });
        await updateDoc(doc(db, 'messages', msgDoc.id), {
          status: 'sent',
          messageSid: twRes.sid,
          sentAt: serverTimestamp(),
        }).catch(() => {});
      }
    } catch (smsErr) {
      console.warn('Auto-expire SMS warning:', smsErr);
    }
  }

  return {
    expired: true,
    id: reservationId,
    updatedPayload: { ...freshData, ...updatePayload },
  };
}

/**
 * Sweeps unpaid manual reservations (`awaiting_payment`) that have crossed their deadline.
 */
export async function sweepExpiredManualBookings({ franchiseId = '', reservationId = '' } = {}) {
  const nowMs = Date.now();
  const expiredIds = [];

  if (reservationId) {
    const snap = await getDoc(doc(db, 'reservations', reservationId));
    if (snap.exists()) {
      const res = await expireSingleManualBooking({
        reservationId: snap.id,
        reservationData: snap.data(),
      });
      if (res.expired) expiredIds.push(snap.id);
    }
    return { checked: 1, expiredCount: expiredIds.length, expiredIds };
  }

  const q = query(collection(db, 'reservations'), where('status', '==', 'awaiting_payment'));
  const snap = await getDocs(q);
  let checked = 0;

  for (const dSnap of snap.docs) {
    const data = dSnap.data();
    if (franchiseId && franchiseId !== 'all' && franchiseId !== 'hq' && data.franchiseId !== franchiseId) {
      continue;
    }
    checked++;
    const status = getManualHoldExpiryStatus(data, nowMs);
    if (status.expired) {
      const out = await expireSingleManualBooking({
        reservationId: dSnap.id,
        reservationData: data,
      });
      if (out.expired) expiredIds.push(dSnap.id);
    }
  }

  return { checked, expiredCount: expiredIds.length, expiredIds };
}
