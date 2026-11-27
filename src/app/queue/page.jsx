"use client";
import React, { Suspense } from 'react';
import Kiosk from '../kiosk/page';

export default function QueuePage() {
  return (
    <Suspense fallback={<div style={{ padding: '2rem', color: 'white', textAlign: 'center' }}>Loading Queue Pass...</div>}>
      <Kiosk />
    </Suspense>
  );
}
