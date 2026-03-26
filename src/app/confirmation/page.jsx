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
        
        <h2 className="title-primary" style={{fontSize: '2rem'}}>Request Received</h2>
        <p style={{color: 'var(--color-text-muted)', marginBottom: '1rem'}}>
          We've authorized your deposit. Your table assignment is currently <strong>pending review</strong> by our staff. You will receive an SMS once accepted.
        </p>

        <div className="ref-box">
          <div style={{fontSize: '0.9rem', color: 'var(--color-text-muted)'}}>YOUR BOOKING REFERENCE</div>
          <div className="ref-code">{ref}</div>
        </div>

        <div style={{textAlign: 'left', marginBottom: '2rem'}}>
          <div className="detail-row"><span>Date & Time</span> <strong>{date} at {time}</strong></div>
          <div className="detail-row"><span>Party Size</span> <strong>{partySize} Guests</strong></div>
          <div className="detail-row"><span>Name</span> <strong>{name}</strong></div>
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
