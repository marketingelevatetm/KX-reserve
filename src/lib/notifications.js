import { db } from '../firebase';
import { collection, addDoc, getDoc, doc, query, where, getDocs } from 'firebase/firestore';
import { buildCustomerEmail, buildStaffAlertEmail } from './emailTemplates';

export const sendNotification = async ({ type, recipientId, role, subject, message, email, phone, html }) => {
  // type: 'email' | 'sms' | 'fcm'
  // role: 'customer' | 'franchise_admin' | 'super_admin'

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
      // Normalize to E.164
      let cleanPhone = phone.replace(/[^\d+]/g, '');
      if (!cleanPhone.startsWith('+')) {
        if (cleanPhone.length === 10) cleanPhone = '+1' + cleanPhone;
        else if (cleanPhone.length === 11 && cleanPhone.startsWith('1')) cleanPhone = '+' + cleanPhone;
        else cleanPhone = '+' + cleanPhone;
      }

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
        formattedDate = new Date(reservationData.date + 'T12:00:00').toLocaleDateString('en-US', {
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
    if (reservationData.phone && status !== 'seated') {
      const branchName = franchiseData?.name || reservationData.franchiseName || 'KarachiXpress';
      const customerName = reservationData.name || 'Guest';
      let smsMessage = '';

      if (reservationData.type === 'ramadan') {
        if (status === 'confirmed' || status === 'accepted') {
          smsMessage = `KarachiXpress: Ramadan Buffet CONFIRMED! Ref: ${reservationData.bookingRef || reservationData.id || ''}. Date: ${formattedDate}. Party: ${reservationData.partySize} guests. See you at ${branchName}!`;
        } else if (status === 'declined' || status === 'cancelled') {
          smsMessage = `KarachiXpress: Your Ramadan Buffet request for ${formattedDate} at ${branchName} could not be accommodated and has been cancelled. Card hold released.`;
        } else {
          smsMessage = `KarachiXpress: Ramadan Buffet reservation request for ${formattedDate} received and PENDING review at ${branchName}. Ref: ${reservationData.bookingRef || reservationData.id || ''}.`;
        }
      } else {
        if (status === 'confirmed' || status === 'accepted') {
          smsMessage = `KarachiXpress: Reservation CONFIRMED for ${customerName}! Date: ${formattedDate}, Time: ${reservationData.time || ''} at ${branchName}. Guests: ${reservationData.partySize}. We look forward to welcoming you!`;
        } else if (status === 'declined' || status === 'cancelled') {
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
