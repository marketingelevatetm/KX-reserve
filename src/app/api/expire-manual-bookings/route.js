import { NextResponse } from 'next/server';
import { sweepExpiredManualBookings } from '../../../lib/manualExpiryServer';

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const { franchiseId = '', reservationId = '' } = body || {};
    const result = await sweepExpiredManualBookings({ franchiseId, reservationId });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error('Error sweeping expired manual bookings:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Sweep failed.' },
      { status: 500 }
    );
  }
}

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const franchiseId = searchParams.get('franchiseId') || '';
    const reservationId = searchParams.get('reservationId') || '';
    const result = await sweepExpiredManualBookings({ franchiseId, reservationId });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error('Error in GET /api/expire-manual-bookings:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Sweep failed.' },
      { status: 500 }
    );
  }
}
