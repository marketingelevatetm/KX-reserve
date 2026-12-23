import { db } from '../firebase';
import { collection, addDoc, getDoc, doc, query, where, getDocs } from 'firebase/firestore';
import { buildCustomerEmail, buildStaffAlertEmail, buildThankYouReviewEmail, buildManualPaymentLinkEmail } from './emailTemplates';
import { formatPhoneNumber } from './phoneUtils';
import { formatTorontoDate } from './timezone';
import { formatTorontoDeadline } from './reservationPolicies';

export const sendNotification = async ({ type, recipientId, role, subject, message, email, phone, html }) => {
  // type: 'email' | 'sms' | 'fcm'
  // role: 'customer' | 'franchise_admin' | 'super_admin'

  const disableAll = process.env.NEXT_PUBLIC_DISABLE_NOTIFICATIONS === 'true';
  const disableEmail = disableAll || process.env.NEXT_PUBLIC_DISABLE_EMAIL === 'true' || process.env.DISABLE_EMAIL_NOTIFICATIONS === 'true';
  const disableSms = disableAll || process.env.NEXT_PUBLIC_DISABLE_SMS === 'true' || process.env.DISABLE_SMS_NOTIFICATIONS === 'true';

  if (type === 'email' && disableEmail) {
    console.log(`[Email DISABLED via env] Skipped email to ${email || 'unknown'} (Subject: ${subject})`);
    return;
  }

  if (type === 'sms' && disableSms) {
    console.log(`[SMS DISABLED via env] Skipped SMS to ${phone || 'unknown'}`);
    return;
  }

  let prefs = { emailEnabled: true, smsEnabled: true };

  // Fetch Preferences based on role
  try {
    if (role === 'customer' && recipientId) {
      const userSnap = await getDoc(doc(db, 'users', recipientId));
      if (userSnap.exists() && userSnap.data().notificationSettings) {
        prefs = { ...prefs, ...userSnap.data().notificationSettings };
      }
    } else if (role === 'franchise_admin' && recipientId) {
      const fSnap = await getDoc(doc(db, 'franchises', recipientId));
      if (fSnap.exists() && fSnap.data().notificationSettings) {
        prefs = { ...prefs, ...fSnap.data().notificationSettings };
      }
    } else if (role === 'super_admin') {
      // Assuming 'hq' is the super admin franchise config, or a global config doc
      const hqSnap = await getDoc(doc(db, 'franchises', 'hq'));
      if (hqSnap.exists() && hqSnap.data().notificationSettings) {
        prefs = { ...prefs, ...hqSnap.data().notificationSettings };
      }
    }
  } catch (e) {
    console.warn("Could not fetch notification preferences, defaulting to TRUE", e);
  }

  // Dispatch based on preferences
  if (type === 'email' && prefs.emailEnabled && email) {
    try {
      // Pushing to 'mail' collection for Firebase Trigger Email Extension
      await addDoc(collection(db, 'mail'), {
        to: email,
        message: {
          subject: subject,
          text: message,
          html: html || `<div style="font-family: sans-serif; padding: 20px; color: #333;">
                  <h2 style="color: #D32F2F;">KarachiXpress</h2>
                  <p>${message.replace(/\n/g, '<br>')}</p>
                 </div>`
        }
      });
      console.log(`[Email] Queued to ${email} (Role: ${role})`);
    } catch (err) {
      console.error("Failed to queue email:", err);
    }
  }

  if (type === 'sms' && prefs.smsEnabled && phone) {
    try {
      // Format number automatically per Twilio E.164 requirements
      const cleanPhone = formatPhoneNumber(phone);
      if (!cleanPhone) return;

      const smsBody = message.startsWith('KarachiXpress') ? message : `KarachiXpress: ${subject}\n\n${message}`;
      
      // Save document to Firestore first for history and extension compatibility
      const docRef = await addDoc(collection(db, 'messages'), {
        to: cleanPhone,
        body: smsBody
      });
      console.log(`[SMS] Queued to Firestore under ID ${docRef.id} (Role: ${role})`);

      // Fire Twilio dispatch in the background (NON-BLOCKING) so the customer UI is never delayed
      const baseUrl = typeof window !== 'undefined' ? window.location.origin : '';
      fetch(`${baseUrl}/api/send-sms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: cleanPhone,
          body: smsBody,
          documentId: docRef.id
        })
      }).then(response => {
        if (!response.ok) {
          console.warn(`[SMS] Background API returned status ${response.status} for doc ${docRef.id}`);
        } else {
          console.log(`[SMS] Dispatched directly via API in background for doc ${docRef.id}`);
        }
      }).catch(apiErr => {
        console.warn(`[SMS] Direct API background dispatch notice for doc ${docRef.id}:`, apiErr.message);
      });
    } catch (err) {
      console.error("Failed to queue SMS:", err);
    }
  }

  if (type === 'fcm') {
    // Placeholder for Firebase Cloud Messaging push notifications
    console.log(`[FCM] Queued Push Notification to user ${recipientId}`);
  }
};

export const triggerReservationNotifications = async (reservationData, franchiseData) => {
  // Fire entire notification process in background immediately so caller / UI is NEVER blocked
  (async () => {
    let formattedDate = reservationData.date;
    try {
      if (reservationData.date && reservationData.date.includes('-')) {
        formattedDate = formatTorontoDate(reservationData.date, {
          weekday: 'short',
          month: 'short',
          day: 'numeric'
        });
      }
    } catch (e) {
      formattedDate = reservationData.date;
    }

    const enrichedReservation = {
      ...reservationData,
      formattedDate
    };

    const status = (reservationData.status || 'pending').toLowerCase();

    // 1. Build Email Templates using exact templates from NOTIFICATION_TEMPLATES - V2.md
    const customerEmail = buildCustomerEmail({
      reservation: enrichedReservation,
      franchise: franchiseData
    });

    const staffEmail = buildStaffAlertEmail({
      reservation: enrichedReservation,
      franchise: franchiseData
    });

    const tasks = [];

    // 2. Notify Customer (Email) with HTML template
    if (reservationData.email) {
      tasks.push(
        sendNotification({
          type: 'email',
          recipientId: reservationData.userId,
          role: 'customer',
          subject: customerEmail.subject,
          message: customerEmail.text,
          html: customerEmail.html,
          email: reservationData.email,
          phone: reservationData.phone
        })
      );
    }

    // 3. Notify Customer (SMS)
    // Per NOTIFICATION_TEMPLATES - V2.md: "NO NEED TO SEND THE SEATED MESSAGE TO CUSTOMER"
    // Kiosk link is strictly for walk-in customers, not for reservations
    if (reservationData.phone && status !== 'seated') {
      const branchName = franchiseData?.name || reservationData.franchiseName || 'KarachiXpress';
      const customerName = reservationData.name || 'Guest';
      let smsMessage = '';

      if (reservationData.type === 'ramadan') {
        if (status === 'confirmed' || status === 'accepted') {
          smsMessage = `KarachiXpress: Ramadan Buffet CONFIRMED! Ref: ${reservationData.bookingRef || reservationData.id || ''}. Date: ${formattedDate}. Party: ${reservationData.partySize} guests. See you at ${branchName}!`;
        } else if (status === 'declined') {
          smsMessage = `Table Reservation for ${customerName} at ${branchName} has been declined. Kindly contact ${branchName} for support`;
        } else if (status === 'cancelled') {
          smsMessage = `KarachiXpress: Your Ramadan Buffet request for ${formattedDate} at ${branchName} could not be accommodated and has been cancelled. Card hold released.`;
        } else {
          smsMessage = `KarachiXpress: Ramadan Buffet reservation request for ${formattedDate} received and PENDING review at ${branchName}. Ref: ${reservationData.bookingRef || reservationData.id || ''}.`;
        }
      } else {
        if (status === 'confirmed' || status === 'accepted') {
          smsMessage = `KarachiXpress: Reservation CONFIRMED for ${customerName}! Date: ${formattedDate}, Time: ${reservationData.time || ''} at ${branchName}. Guests: ${reservationData.partySize}. We look forward to welcoming you!`;
        } else if (status === 'declined') {
          smsMessage = `Table Reservation for ${customerName} at ${branchName} has been declined. Kindly contact ${branchName} for support`;
        } else if (status === 'cancelled') {
          smsMessage = `KarachiXpress: Table reservation for ${customerName} on ${formattedDate} at ${branchName} has been cancelled. Contact branch for assistance.`;
        } else {
          smsMessage = `KarachiXpress: Reservation request for ${customerName} on ${formattedDate} at ${branchName} is PENDING approval. You will receive an update once reviewed.`;
        }
      }

      tasks.push(
        sendNotification({
          type: 'sms',
          recipientId: reservationData.userId,
          role: 'customer',
          subject: customerEmail.subject,
          message: smsMessage,
          email: reservationData.email,
          phone: reservationData.phone
        })
      );
    }

    // 4. Notify Franchise Staff (Email) with HTML template
    if (franchiseData) {
      try {
        const adminQ = query(
          collection(db, 'admins'), 
          where('franchiseId', '==', reservationData.franchiseId)
        );
        const adminSnap = await getDocs(adminQ);
        const adminEmails = [];
        adminSnap.forEach(docSnap => {
          const adminData = docSnap.data();
          if (adminData.email) {
            adminEmails.push(adminData.email);
          }
        });

        if (adminEmails.length === 0 && franchiseData.email) {
          adminEmails.push(franchiseData.email);
        }

        const uniqueEmails = [...new Set(adminEmails)];
        for (const adminEmail of uniqueEmails) {
          tasks.push(
            sendNotification({
              type: 'email',
              recipientId: franchiseData.id,
              role: 'franchise_admin',
              subject: staffEmail.subject,
              message: staffEmail.text,
              html: staffEmail.html,
              email: adminEmail
            })
          );
        }
      } catch (e) {
        console.warn("Failed to retrieve franchise admins from collection, falling back to default branch email", e);
        if (franchiseData.email) {
          tasks.push(
            sendNotification({
              type: 'email',
              recipientId: franchiseData.id,
              role: 'franchise_admin',
              subject: staffEmail.subject,
              message: staffEmail.text,
              html: staffEmail.html,
              email: franchiseData.email
            })
          );
        }
      }
    }

    await Promise.allSettled(tasks);
  })().catch(err => {
    console.error("[Notifications] Error in background dispatch:", err);
  });
};

export const triggerWaitlistNotifications = async (partyData, franchiseData) => {
  // Fire entire waitlist notification process in background immediately
  (async () => {
    const branchName = franchiseData?.name || 'KarachiXpress';
    const customerName = partyData.name || 'Guest';
    const status = partyData.status || 'waiting';
    const formattedPhone = formatPhoneNumber(partyData.phone);
    const email = partyData.email;
    const position = partyData.position || 1;
    const partySize = partyData.partySize || 2;
    const estWait = partyData.estWaitTimeMins || 15;

    let emailSubject = '';
    let emailText = '';
    let emailBadge = '';
    let emailBadgeColor = '#D32F2F';
    let emailBadgeBg = '#fee2e2';
    let smsMessage = '';

    const appUrl = (typeof window !== 'undefined' && window.location.origin) 
      ? window.location.origin 
      : (process.env.NEXT_PUBLIC_APP_URL || 'https://thekarachitable.ca');

    // Dynamic customer-specific live queue pass link (expires after dining session)
    const customerPassLink = `${appUrl}/kiosk?party=${partyData.id || ''}`;

    if (status === 'waiting') {
      emailSubject = `You're on the Waitlist at ${branchName} — KarachiXpress`;
      emailBadge = `WAITLIST POSITION ${position}`;
      emailBadgeColor = '#b45309';
      emailBadgeBg = '#fef3c7';
      emailText = `Dear ${customerName},

Thank you for visiting ${branchName}! We are delighted to welcome you and have added your party to our live waitlist:

Branch: ${branchName}
Position: ${position}
Party Size: ${partySize} Guests
Estimated Wait: ~${estWait} minutes

You can track the live queue anytime here:
${customerPassLink}

We will politely notify you via SMS and Email the moment your table is ready!

---
${branchName}
${franchiseData?.location || ''}
${franchiseData?.phone || ''}`;

      smsMessage = `KarachiXpress (${branchName}): Hello ${customerName}, thank you for choosing us! You have been added to our waitlist for ${partySize} guests at Position ${position} (est. wait ~${estWait} mins). Please track the live queue here: ${customerPassLink}`;

    } else if (status === 'ready') {
      emailSubject = `Your Table at ${branchName} is Ready!`;
      emailBadge = 'READY TO BE SEATED';
      emailBadgeColor = '#15803d';
      emailBadgeBg = '#dcfce7';
      emailText = `Dear ${customerName},

Your table for ${partySize} guests at ${branchName} is now ready.

Kindly check in at the host stand within 5 minutes to avoid losing your table. Thank you!

Live Pass:
${customerPassLink}

---
${branchName}
${franchiseData?.location || ''}
${franchiseData?.phone || ''}`;

      smsMessage = `KarachiXpress (${branchName}): Dear ${customerName},  Your table for ${partySize} guests is now ready. Kindly check in at the host stand within 5 minutes to avoid losing your table Thank you!\n Live Pass: ${customerPassLink}`;

    } else if (status === 'seated') {
      emailSubject = `Welcome to ${branchName} — Enjoy Your Meal!`;
      emailBadge = 'SEATED';
      emailBadgeColor = '#0369a1';
      emailBadgeBg = '#e0f2fe';
      emailText = `Dear ${customerName},

Welcome to ${branchName}! Your party is now seated. Thank you for dining with KarachiXpress — please let our team know if there is anything we can do to make your visit special.

---
${branchName}
${franchiseData?.location || ''}
${franchiseData?.phone || ''}`;

      smsMessage = `KarachiXpress (${branchName}): Welcome, ${customerName}! You are now seated at ${branchName}. Thank you for dining with us — we hope you enjoy a wonderful meal!`;

    } else if (status === 'no-show' || status === 'cancelled') {
      emailSubject = `Waitlist Update — ${branchName}`;
      emailBadge = 'SPOT RELEASED';
      emailBadgeColor = '#b91c1c';
      emailBadgeBg = '#fee2e2';
      emailText = `Dear ${customerName},

Please note that your waitlist spot at ${branchName} has been released.

If you are still at the restaurant or believe this was done in error, kindly visit our host stand and our team will be happy to assist you.

---
${branchName}
${franchiseData?.location || ''}
${franchiseData?.phone || ''}`;

      smsMessage = `KarachiXpress (${branchName}): Hello ${customerName}, your waitlist spot at ${branchName} has been released. If you still wish to dine with us, kindly speak with our host and we will gladly assist you.`;
    }

    const tasks = [];

    // Send Email if email address is present
    if (email && emailSubject) {
      const emailHtml = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin: 0; padding: 0; background-color: #f4f6f8; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #374151;">
  <table width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #f4f6f8; padding: 24px 12px;">
    <tr>
      <td align="center">
        <table width="100%" border="0" cellpadding="0" cellspacing="0" style="max-width: 600px; background-color: #ffffff; border-radius: 10px; overflow: hidden; border: 1px solid #e2e8f0; box-shadow: 0 4px 14px rgba(0,0,0,0.06);">
          <tr>
            <td style="background-color: #D32F2F; padding: 24px; text-align: center;">
              <h1 style="margin: 0; color: #ffffff; font-size: 24px; font-weight: 800; text-transform: uppercase;">KarachiXpress</h1>
              <p style="margin: 4px 0 0; color: #ffcdd2; font-size: 13px;">${branchName} • Live Waitlist Notification</p>
            </td>
          </tr>
          <tr>
            <td style="padding: 16px 24px 0; text-align: center;">
              <span style="display: inline-block; padding: 6px 14px; border-radius: 20px; font-size: 12px; font-weight: 700; background-color: ${emailBadgeBg}; color: ${emailBadgeColor};">
                ${emailBadge}
              </span>
            </td>
          </tr>
          <tr>
            <td style="padding: 20px 28px 28px; font-size: 14px; line-height: 1.65;">
              <p style="margin: 0 0 12px; font-size: 15px; font-weight: 600; color: #111827;">Dear ${customerName},</p>
              ${status === 'waiting' ? `<p style="margin: 0 0 14px;">Thank you for visiting <strong>${branchName}</strong>! We are delighted to welcome you and have added your party to our live waitlist.</p>` : ''}
              ${status === 'ready' ? `<p style="margin: 0 0 14px;">Your table for <strong>${partySize} guests</strong> at <strong>${branchName}</strong> is now ready.</p>` : ''}
              ${status === 'seated' ? `<p style="margin: 0 0 14px;">Welcome to <strong>${branchName}</strong>! Your party is now seated. Thank you for dining with KarachiXpress — please let our team know if there is anything we can do to make your visit special.</p>` : ''}
              ${(status === 'no-show' || status === 'cancelled') ? `<p style="margin: 0 0 14px;">Please note that your waitlist spot at <strong>${branchName}</strong> has been released. If you are still at the restaurant or believe this was done in error, kindly visit our host stand and our team will be happy to assist you.</p>` : ''}
              <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 18px; margin: 16px 0;">
                <p style="margin: 0 0 8px;"><strong>Branch:</strong> ${branchName}</p>
                <p style="margin: 0 0 8px;"><strong>Party Size:</strong> ${partySize} Guests</p>
                ${status === 'waiting' ? `<p style="margin: 0 0 8px;"><strong>Position:</strong> ${position}</p>` : ''}
                ${status === 'waiting' ? `<p style="margin: 0;"><strong>Estimated Wait:</strong> ~${estWait} minutes</p>` : ''}
                ${status === 'ready' ? `<p style="margin: 0 0 6px; color: #15803d; font-weight: 700;">Kindly check in at the host stand within 5 minutes to avoid losing your table. Thank you!</p>` : ''}
              </div>
              ${(status === 'waiting' || status === 'ready') && customerPassLink ? `
              <div style="text-align: center; margin: 20px 0;">
                <a href="${customerPassLink}" target="_blank" style="display: inline-block; background-color: #D32F2F; color: #ffffff; text-decoration: none; font-weight: 700; font-size: 14px; padding: 10px 22px; border-radius: 6px; box-shadow: 0 2px 8px rgba(211,47,47,0.3);">
                  View Live Queue Pass &rarr;
                </a>
              </div>
              ` : ''}
              <p style="margin: 16px 0 0; font-size: 13px; color: #6b7280;">${franchiseData?.location ? `📍 ${franchiseData.location}` : ''} ${franchiseData?.phone ? `• 📞 ${franchiseData.phone}` : ''}</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

      tasks.push(
        sendNotification({
          type: 'email',
          recipientId: partyData.id,
          role: 'customer',
          subject: emailSubject,
          message: emailText,
          html: emailHtml,
          email: email
        })
      );
    }

    // Send SMS if phone is present
    if (formattedPhone && smsMessage) {
      tasks.push(
        sendNotification({
          type: 'sms',
          recipientId: partyData.id,
          role: 'customer',
          subject: emailSubject || 'Waitlist Update',
          message: smsMessage,
          phone: formattedPhone
        })
      );
    }

    await Promise.allSettled(tasks);
  })().catch(err => console.error("[Waitlist Notifications] Error in background dispatch:", err));
};

export const triggerThankYouReviewNotifications = async ({ guest, franchise }) => {
  // Fire post-billing thank-you + branch Google 5-star review link in background (NON-BLOCKING)
  (async () => {
    if (!guest) return;
    const branchName = franchise?.name || guest.franchiseName || 'KarachiXpress';
    const customerName = guest.name || 'Guest';
    const formattedPhone = formatPhoneNumber(guest.phone);
    const email = guest.email;
    const reviewUrl = String(franchise?.reviewLink || franchise?.googleReviewLink || '').trim();

    const tasks = [];

    if (email) {
      const emailPayload = buildThankYouReviewEmail({
        guestName: customerName,
        partySize: guest.partySize,
        franchise,
        reviewLink: reviewUrl
      });
      tasks.push(
        sendNotification({
          type: 'email',
          recipientId: guest.userId || guest.id,
          role: 'customer',
          subject: emailPayload.subject,
          message: emailPayload.text,
          html: emailPayload.html,
          email
        })
      );
    }

    if (formattedPhone) {
      const smsBody = reviewUrl
        ? `KarachiXpress (${branchName}): Thank you for choosing ${branchName}, ${customerName}! We hope you loved dining with us. Kindly share a 5-star Google review here: ${reviewUrl}`
        : `KarachiXpress (${branchName}): Thank you for choosing ${branchName}, ${customerName}! We truly appreciate your visit and look forward to serving you again soon!`;

      tasks.push(
        sendNotification({
          type: 'sms',
          recipientId: guest.userId || guest.id,
          role: 'customer',
          subject: `Thank You from ${branchName}`,
          message: smsBody,
          phone: formattedPhone
        })
      );
    }

    await Promise.allSettled(tasks);
  })().catch(err => console.error("[ThankYou Review Notifications] Error in background dispatch:", err));
};

export const triggerManualBookingPaymentNotifications = async ({ reservation, franchise, paymentLink, accountSetupLink = '' }) => {
  // ONLY for manual table bookings awaiting deposit payment (no changes to any other SMS flows)
  (async () => {
    if (!reservation || !paymentLink) return;
    const branchName = franchise?.name || reservation.franchiseName || 'KarachiXpress';
    const customerName = reservation.name || 'Guest';
    const formattedPhone = formatPhoneNumber(reservation.phone);
    const email = reservation.email;
    const amount = Number(reservation.advancePrice || 0).toFixed(2);

    let formattedDate = reservation.date || '';
    try {
      if (reservation.date && reservation.date.includes('-')) {
        formattedDate = formatTorontoDate(reservation.date, {
          weekday: 'short',
          month: 'short',
          day: 'numeric'
        });
      }
    } catch (e) {
      formattedDate = reservation.date || '';
    }

    const enriched = {
      ...reservation,
      formattedDate
    };
    const windowHrs = Number(reservation.paymentWindowHours || franchise?.manualPaymentTimeoutHours || 24);
    const deadlineText = reservation.paymentDeadlineMs ? formatTorontoDeadline(reservation.paymentDeadlineMs) : '';

    const tasks = [];

    if (email) {
      const emailPayload = buildManualPaymentLinkEmail({
        reservation: enriched,
        franchise,
        paymentLink,
        accountSetupLink,
        paymentWindowHours: windowHrs,
        paymentDeadlineText: deadlineText
      });
      tasks.push(
        sendNotification({
          type: 'email',
          recipientId: reservation.userId || reservation.id,
          role: 'customer',
          subject: emailPayload.subject,
          message: emailPayload.text,
          html: emailPayload.html,
          email
        })
      );
    }

    if (formattedPhone) {
      const deadlineSuffix = deadlineText ? ` (expires in ${windowHrs}h at ${deadlineText})` : ` within ${windowHrs}h`;
      const setupSuffix = accountSetupLink ? ` Track booking: ${accountSetupLink}` : '';
      const smsBody = `KarachiXpress (${branchName}): Hello ${customerName}, your table reservation for ${reservation.partySize || 2} guests on ${formattedDate} is held awaiting deposit ($${amount} CAD). Complete payment${deadlineSuffix} or cancel here: ${paymentLink}${setupSuffix}`;
      tasks.push(
        sendNotification({
          type: 'sms',
          recipientId: reservation.userId || reservation.id,
          role: 'customer',
          subject: `Payment Link - ${branchName}`,
          message: smsBody,
          phone: formattedPhone
        })
      );
    }

    await Promise.allSettled(tasks);
  })().catch(err => console.error("[Manual Payment Notifications] Error in background dispatch:", err));
};
