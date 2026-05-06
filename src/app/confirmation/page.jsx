"use client";
import React, { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Check } from 'lucide-react';

function ConfirmationContent() {
  const searchParams = useSearchParams();
  const ref = searchParams.get('ref');
  const date = searchParams.get('date');
  const time = searchParams.get('time');
  const partySize = searchParams.get('partySize');
  const name = searchParams.get('name');
  const isPending = searchParams.get('pending') === 'true';

  if (!ref) {
    return (
      <div style={{padding: '4rem', textAlign: 'center'}}>
         <p>No valid booking reference found.</p>
         <Link href="/" className="btn btn-primary" style={{marginTop: '1rem'}}>Return Home</Link>
      </div>
    );
  }

  return (
    <div className="confirmation-wrapper animate-fade-in">
      <div className="confirmation-card">
        <div className="success-icon-container" style={{background: 'rgba(230, 119, 0, 0.1)'}}>
          <Check size={40} color="var(--color-warning)" strokeWidth={3} />
        </div>
        
        <h2 className="title-primary" style={{fontSize: '2rem'}}>{isPending ? 'Request Received' : 'Reservation Confirmed!'}</h2>
        <p style={{color: 'var(--color-text-muted)', marginBottom: '1rem'}}>
          {isPending ? (
            <>We've authorized your deposit. Your table assignment is currently <strong>pending review</strong> by our staff. You will receive an SMS once accepted.</>
          ) : (
            <>We've authorized your deposit. Your reservation has been <strong>automatically confirmed</strong>! We look forward to hosting you.</>
          )}
        </p>

        <div className="ref-box">
          <div style={{fontSize: '0.9rem', color: 'var(--color-text-muted)'}}>YOUR BOOKING REFERENCE</div>
          <div className="ref-code">{ref}</div>
        </div>

        <div style={{textAlign: 'left', marginBottom: '1.5rem'}}>
          <div className="detail-row"><span>Date & Time</span> <strong>{date} at {time}</strong></div>
          <div className="detail-row"><span>Party Size</span> <strong>{partySize} Guests</strong></div>
          <div className="detail-row"><span>Name</span> <strong>{name}</strong></div>
        </div>

        <div style={{ background: 'rgba(255, 65, 6, 0.05)', border: '1px solid rgba(255, 65, 6, 0.2)', padding: '1rem', borderRadius: '8px', marginBottom: '2rem', textAlign: 'left', fontSize: '0.9rem' }}>
          <div style={{ color: 'var(--color-primary)', fontWeight: 700, marginBottom: '0.5rem' }}>Important Dining Policy</div>
          <p style={{ margin: 0, color: 'var(--color-text-muted)', lineHeight: 1.5 }}>
            Your table reservation is strictly allocated for a <strong>maximum 90-minute limit</strong>. 
            There is a strict <strong style={{color: 'var(--color-error)'}}>10-minute grace period</strong> for late arrivals. If your party fails to check-in within that timeframe, the reservation will be automatically released. If your party is 6 or above, we charge a 15% gratuity.
          </p>
        </div>

        <Link href="/" className="btn btn-primary" style={{width: '100%'}}>Return Home</Link>
      </div>
    </div>
  );
}

export default function Confirmation() {
  return (
    <Suspense fallback={<div>Loading...</div>}>
      <ConfirmationContent />
    </Suspense>
  )
}
