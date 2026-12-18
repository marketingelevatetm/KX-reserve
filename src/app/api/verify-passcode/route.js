import { NextResponse } from 'next/server';
import { db } from '../../../firebase';
import { doc, getDoc } from 'firebase/firestore';

/**
 * Verifies a branch-level or global Super Admin override passcode stored in `franchiseSecrets`.
 * - `franchiseSecrets/hq.adminPasscode` -> grants `super_admin` scope across ALL branches.
 * - `franchiseSecrets/{franchiseId}.adminPasscode` -> grants `franchise` scope for that branch only.
 */
export async function POST(request) {
  try {
    const body = await request.json();
    const { passcode = '', franchiseId = '' } = body || {};
    const entered = String(passcode || '').trim();

    if (!entered) {
      return NextResponse.json(
        { valid: false, error: 'Please enter the admin override passcode.' },
        { status: 400 }
      );
    }

    let hqConfigured = false;
    try {
      const hqSnap = await getDoc(doc(db, 'franchiseSecrets', 'hq'));
      if (hqSnap.exists()) {
        const hqPasscode = String(hqSnap.data()?.adminPasscode || '').trim();
        if (hqPasscode) {
          hqConfigured = true;
          if (entered === hqPasscode) {
            return NextResponse.json({ valid: true, scope: 'super_admin' });
          }
        }
      }
    } catch (e) {
      console.warn('HQ passcode read warning:', e);
    }

    let branchConfigured = false;
    if (franchiseId && franchiseId !== 'hq' && franchiseId !== 'all') {
      try {
        const branchSnap = await getDoc(doc(db, 'franchiseSecrets', franchiseId));
        if (branchSnap.exists()) {
          const branchPasscode = String(branchSnap.data()?.adminPasscode || '').trim();
          if (branchPasscode) {
            branchConfigured = true;
            if (entered === branchPasscode) {
              return NextResponse.json({ valid: true, scope: 'franchise' });
            }
          }
        }
      } catch (e) {
        console.warn('Branch passcode read warning:', e);
      }
    }

    if (!hqConfigured && !branchConfigured) {
      return NextResponse.json(
        {
          valid: false,
          error: 'No Admin Override Passcode has been configured yet. Set one under Settings.'
        },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { valid: false, error: 'Incorrect admin passcode for this franchise.' },
      { status: 403 }
    );
  } catch (error) {
    console.error('Error verifying admin passcode:', error);
    return NextResponse.json(
      { valid: false, error: error.message || 'Verification error.' },
      { status: 500 }
    );
  }
}
