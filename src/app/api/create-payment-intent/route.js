import { NextResponse } from 'next/server';
import { db } from '../../../firebase';
import { doc, getDoc } from 'firebase/firestore';

export async function POST(request) {
  try {
    const { franchiseId, amount } = await request.json();
    if (!franchiseId || !amount) {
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

    // Call Stripe REST API to create Payment Intent (Manual capture mode for authorization)
    const response = await fetch('https://api.stripe.com/v1/payment_intents', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${stripeSecretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        'amount': String(Math.round(amount)),
        'currency': 'cad',
        'payment_method_types[]': 'card',
        'capture_method': 'manual',
      }),
    });

    const data = await response.json();
    if (!response.ok) {
      return NextResponse.json({ error: data.error?.message || 'Stripe initialization error' }, { status: 500 });
    }

    return NextResponse.json({ clientSecret: data.client_secret });
  } catch (error) {
    console.error('Error in create-payment-intent:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
