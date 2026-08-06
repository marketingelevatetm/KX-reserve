import { NextResponse } from 'next/server';
import { db } from '../../../../firebase';
import { doc, getDoc, updateDoc, setDoc } from 'firebase/firestore';

export async function POST(request) {
  try {
    const { code, branchId, mode } = await request.json();
    if (!code || !branchId || !mode) {
      return NextResponse.json({ error: 'Missing parameters' }, { status: 400 });
    }

    // 1. Fetch Platform HQ secret key from franchiseSecrets/hq
    const hqSecretsRef = doc(db, 'franchiseSecrets', 'hq');
    const hqSecretsSnap = await getDoc(hqSecretsRef);
    if (!hqSecretsSnap.exists()) {
      return NextResponse.json({ error: 'HQ credentials are not configured' }, { status: 500 });
    }

    const hqSecrets = hqSecretsSnap.data();
    const platformSecretKey = mode === 'live' 
      ? hqSecrets.stripePlatformSecretKeyLive 
      : hqSecrets.stripePlatformSecretKeyTest;

    if (!platformSecretKey) {
      return NextResponse.json({ error: `HQ Platform Stripe Secret Key for ${mode} mode is not configured` }, { status: 400 });
    }

    // 2. Exchange authorization code for Stripe Access Token
    const exchangeResponse = await fetch('https://api.stripe.com/oauth/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        client_secret: platformSecretKey,
        code,
        grant_type: 'authorization_code'
      })
    });

    const exchangeData = await exchangeResponse.json();
    if (!exchangeResponse.ok) {
      return NextResponse.json({ error: exchangeData.error_description || 'OAuth token exchange failed' }, { status: 500 });
    }

    const { access_token, refresh_token, stripe_publishable_key, stripe_user_id } = exchangeData;

    // 3. Fetch Connected Account Details
    const accountResponse = await fetch(`https://api.stripe.com/v1/accounts/${stripe_user_id}`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${platformSecretKey}`
      }
    });

    let accountName = 'Stripe Connected Account';
    let accountEmail = '';

    if (accountResponse.ok) {
      const accountData = await accountResponse.json();
      accountName = accountData.settings?.dashboard?.display_name 
        || accountData.business_profile?.name 
        || accountData.company?.name 
        || accountData.individual?.first_name 
        || 'Stripe Account';
      accountEmail = accountData.email || '';
    }

    // 4. Update public branch document in franchises
    const franchiseRef = doc(db, 'franchises', branchId);
    const franchiseSnap = await getDoc(franchiseRef);
    const existingFranchiseData = franchiseSnap.exists() ? franchiseSnap.data() : {};

    const publicUpdates = {
      stripeAccountId: stripe_user_id,
      stripeAccountName: accountName,
      stripeAccountEmail: accountEmail,
      stripeMode: mode,
      stripePublishableKey: stripe_publishable_key
    };

    if (mode === 'live') {
      publicUpdates.stripePublishableKeyLive = stripe_publishable_key;
      publicUpdates.stripePublishableKeyTest = existingFranchiseData.stripePublishableKeyTest || '';
    } else {
      publicUpdates.stripePublishableKeyTest = stripe_publishable_key;
      publicUpdates.stripePublishableKeyLive = existingFranchiseData.stripePublishableKeyLive || '';
    }

    await updateDoc(franchiseRef, publicUpdates);

    // 5. Update secret branch document in franchiseSecrets
    const secretRef = doc(db, 'franchiseSecrets', branchId);
    const secretSnap = await getDoc(secretRef);
    const existingSecretData = secretSnap.exists() ? secretSnap.data() : {};

    const secretUpdates = {
      stripeSecretKey: access_token,
      stripeAccessToken: access_token,
      stripeRefreshToken: refresh_token
    };

    if (mode === 'live') {
      secretUpdates.stripeSecretKeyLive = access_token;
      secretUpdates.stripeSecretKeyTest = existingSecretData.stripeSecretKeyTest || '';
    } else {
      secretUpdates.stripeSecretKeyTest = access_token;
      secretUpdates.stripeSecretKeyLive = existingSecretData.stripeSecretKeyLive || '';
    }

    await setDoc(secretRef, secretUpdates, { merge: true });

    return NextResponse.json({
      success: true,
      accountName,
      accountEmail,
      accountId: stripe_user_id
    });

  } catch (error) {
    console.error('Error in stripe token exchange:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
