import { db } from '../firebase';
import { collection, addDoc, getDoc, doc, query, where, getDocs } from 'firebase/firestore';

export const sendNotification = async ({ type, recipientId, role, subject, message, email, phone }) => {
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
          html: `<div style="font-family: sans-serif; padding: 20px; color: #333;">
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

      const smsBody = `KarachiXpress: ${subject}\n\n${message}`;
      
      // Save document to Firestore first for history and extension compatibility
      const docRef = await addDoc(collection(db, 'messages'), {
        to: cleanPhone,
        body: smsBody
      });
      console.log(`[SMS] Queued to Firestore under ID ${docRef.id} (Role: ${role})`);

      // Call the API route immediately to dispatch via Twilio and update document status
      try {
        const baseUrl = typeof window !== 'undefined' ? window.location.origin : '';
        const response = await fetch(`${baseUrl}/api/send-sms`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            to: cleanPhone,
            body: smsBody,
            documentId: docRef.id
          })
        });
        if (!response.ok) {
          throw new Error(`API returned status ${response.status}`);
        }
        console.log(`[SMS] Dispatched directly via API successfully for doc ${docRef.id}`);
      } catch (apiErr) {
        console.warn(`[SMS] Direct API dispatch failed for doc ${docRef.id}, relying on background queue:`, apiErr.message);
      }
    } catch (err) {
      console.error("Failed to queue or send SMS:", err);
    }
  }

  if (type === 'fcm') {
    // Placeholder for Firebase Cloud Messaging push notifications
    console.log(`[FCM] Queued Push Notification to user ${recipientId}`);
  }
};

export const triggerReservationNotifications = async (reservationData, franchiseData) => {
  const dateStr = new Date(reservationData.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const timeStr = reservationData.time;

  // Format Customer Footer
  let customAddon = '';
  if (franchiseData && franchiseData.customMessage) {
    customAddon = `\n\n📝 **Message from Branch:**\n${franchiseData.customMessage}`;
  }

  let footer = '\n\n---\nKarachiXpress';
  if (franchiseData) {
    const locLine = franchiseData.location ? `\n📍 ${franchiseData.location}` : '';
    const phoneLine = franchiseData.phone ? `\n📞 ${franchiseData.phone}` : '';
    footer = `\n\n---\n**${franchiseData.name}**${locLine}${phoneLine}`;
  }

  const customerSubject = `Reservation ${reservationData.status.toUpperCase()} - KarachiXpress`;
  const customerMessage = `Hello ${reservationData.name || 'Guest'},\n\nYour table reservation for ${reservationData.partySize} guests is currently ${reservationData.status.toUpperCase()}.\n\n📅 Date: ${dateStr}\n⏰ Time: ${timeStr}\n📍 Location: ${franchiseData?.name || 'KarachiXpress'}${customAddon}${footer}`;

  // 1a. Notify Customer (Email)
  await sendNotification({
    type: 'email',
    recipientId: reservationData.userId,
    role: 'customer',
    subject: customerSubject,
    message: customerMessage,
    email: reservationData.email,
    phone: reservationData.phone
  });

  // 1b. Notify Customer (SMS)
  if (reservationData.phone) {
    await sendNotification({
      type: 'sms',
      recipientId: reservationData.userId,
      role: 'customer',
      subject: customerSubject,
      message: customerMessage,
      email: reservationData.email,
      phone: reservationData.phone
    });
  }

  // 2. Notify Franchise Admin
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
        await sendNotification({
          type: 'email',
          recipientId: franchiseData.id,
          role: 'franchise_admin',
          subject: `New Reservation Request - ${franchiseData.name}`,
          message: `A new reservation was made.\n\nStatus: ${reservationData.status.toUpperCase()}\nDate: ${dateStr}\nTime: ${timeStr}\nGuests: ${reservationData.partySize}\nCustomer: ${reservationData.email}`,
          email: adminEmail
        });
      }
    } catch (e) {
      console.warn("Failed to retrieve franchise admins from collection, falling back to default branch email", e);
      if (franchiseData.email) {
        await sendNotification({
          type: 'email',
          recipientId: franchiseData.id,
          role: 'franchise_admin',
          subject: `New Reservation Request - ${franchiseData.name}`,
          message: `A new reservation was made.\n\nStatus: ${reservationData.status.toUpperCase()}\nDate: ${dateStr}\nTime: ${timeStr}\nGuests: ${reservationData.partySize}\nCustomer: ${reservationData.email}`,
          email: franchiseData.email
        });
      }
    }
  }
};
