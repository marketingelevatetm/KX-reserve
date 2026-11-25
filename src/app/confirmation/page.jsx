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

        <div style={{ background: 'rgba(211, 47, 47, 0.05)', border: '1px solid rgba(211, 47, 47, 0.2)', padding: '1.25rem', borderRadius: '8px', marginBottom: '2rem', textAlign: 'left', fontSize: '0.9rem' }}>
          <div style={{ color: 'var(--color-primary)', fontWeight: 800, marginBottom: '0.75rem', fontSize: '1rem' }}>Important Reservation Information</div>
          <p style={{ margin: '0 0 0.75rem', color: 'var(--color-text)', lineHeight: 1.5 }}>
            We look forward to welcoming you! To ensure a pleasant experience for all our guests, please review the following before booking.
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', color: 'var(--color-text-muted)', lineHeight: 1.5, fontSize: '0.85rem' }}>
            <p style={{ margin: 0 }}><strong>Grace Period:</strong> We kindly request that your party arrive on time. A 10-minute grace period is provided, after which your reservation will be treated as a walk-in. Seating will then be subject to table availability and the existing waiting list.</p>
            <p style={{ margin: 0 }}><strong>Table Time:</strong> Your table is reserved for 90 minutes, starting from your scheduled reservation time, regardless of guest arrival times. Unfortunately, extensions are not possible, as the same table is reserved for another party afterward. We appreciate your understanding in helping us honour everyone's reservation.</p>
            <p style={{ margin: 0 }}><strong>Group Arrival:</strong> We encourage your entire party to arrive together to make the most of your reserved time.</p>
            <p style={{ margin: 0 }}><strong>Reservation Deposit:</strong> Your deposit will be applied toward your final food bill.</p>
            <p style={{ margin: 0 }}><strong>Gratuity:</strong> A 15% gratuity applies to parties of 5 or more.</p>
          </div>
          <p style={{ margin: '0.75rem 0 0', fontWeight: 600, color: 'var(--color-text)', fontSize: '0.9rem' }}>
            Thank you for your cooperation. We look forward to welcoming you!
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
