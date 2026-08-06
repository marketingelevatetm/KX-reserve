import { NextResponse } from 'next/server';
import { db } from '../../../firebase';
import { doc, getDoc, updateDoc } from 'firebase/firestore';

export async function POST(request) {
  try {
    const { paymentIntentId, franchiseId, reservationId } = await request.json();
    if (!paymentIntentId || !franchiseId) {
      return NextResponse.json({ error: 'Missing parameters' }, { status: 400 });
    }

    // Fetch stripe secret key from franchiseSecrets collection
    const secretsRef = doc(db, 'franchiseSecrets', franchiseId);
    const secretsSnap = await getDoc(secretsRef);
    
    let stripeSecretKey = null;
    if (secretsSnap.exists()) {
      stripeSecretKey = secretsSnap.data().stripeSecretKey;
    }

    if (!stripeSecretKey) {
      return NextResponse.json({ error: 'Online payments are not configured for this branch' }, { status: 400 });
    }

    // Capture the Payment Intent on Stripe REST API
    const response = await fetch(`https://api.stripe.com/v1/payment_intents/${paymentIntentId}/capture`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${stripeSecretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      }
    });

    const data = await response.json();
    if (!response.ok) {
      return NextResponse.json({ error: data.error?.message || 'Stripe error during capture' }, { status: 500 });
    }

    // Update reservation document in Firestore to paid
    if (reservationId) {
      await updateDoc(doc(db, 'reservations', reservationId), {
        paymentStatus: 'paid'
      });
    }

    return NextResponse.json({ success: true, paymentIntent: data });
  } catch (error) {
    console.error('Error in capture-payment:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
