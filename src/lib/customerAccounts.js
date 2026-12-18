import {
  collection,
  getDocs,
  query,
  where,
  writeBatch
} from 'firebase/firestore';

export function normalizeCustomerEmail(email = '') {
  return String(email || '').trim().toLowerCase();
}

/**
 * Looks up an existing customer account UID by email (case-insensitive).
 * Returns null if no customer account exists yet.
 */
export async function findCustomerUidByEmail(db, email) {
  const cleanLower = normalizeCustomerEmail(email);
  if (!db || !cleanLower) return null;

  try {
    const rawTrimmed = String(email || '').trim();
    const qLower = query(collection(db, 'users'), where('emailLower', '==', cleanLower));
    const snapLower = await getDocs(qLower);
    if (!snapLower.empty) return snapLower.docs[0].id;

    const qExact = query(collection(db, 'users'), where('email', '==', rawTrimmed));
    const snapExact = await getDocs(qExact);
    if (!snapExact.empty) return snapExact.docs[0].id;

    const allUsersSnap = await getDocs(collection(db, 'users'));
    for (const d of allUsersSnap.docs) {
      const dEmail = normalizeCustomerEmail(d.data()?.email);
      if (dEmail === cleanLower) return d.id;
    }
  } catch (err) {
    console.warn('Customer lookup warning:', err);
  }
  return null;
}

/**
 * Claims any previously unlinked / manual reservations matching a customer's email
 * onto their authenticated `users/{uid}` account so they appear in My Reservations.
 */
export async function claimUnlinkedReservationsForUser(db, uid, email) {
  const cleanLower = normalizeCustomerEmail(email);
  if (!db || !uid || !cleanLower) return 0;

  try {
    const snap = await getDocs(collection(db, 'reservations'));
    const batch = writeBatch(db);
    let updatedCount = 0;

    snap.forEach((docSnap) => {
      const d = docSnap.data();
      const docEmail = normalizeCustomerEmail(d.emailLower || d.email);
      if (docEmail !== cleanLower) return;

      const curUid = String(d.userId || '').trim();
      if (!curUid || curUid === 'admin_manual' || curUid === 'anonymous' || curUid === 'walkin_guest') {
        batch.update(docSnap.ref, {
          userId: uid,
          emailLower: cleanLower
        });
        updatedCount++;
      }
    });

    if (updatedCount > 0) {
      await batch.commit();
    }
    return updatedCount;
  } catch (err) {
    console.warn('Could not link unlinked reservations:', err);
    return 0;
  }
}
