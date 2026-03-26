"use client";
import React, { useState, useEffect } from 'react';
import { collection, query, where, onSnapshot, orderBy } from 'firebase/firestore';
import { db } from '../../firebase';

export default function Kiosk() {
  const [waitlist, setWaitlist] = useState({ small: [], large: [] });
  const [currentTime, setCurrentTime] = useState('');
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    setCurrentTime(new Date().toLocaleTimeString());
    setNow(Date.now());
    const timer = setInterval(() => {
      setCurrentTime(new Date().toLocaleTimeString());
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const q = query(collection(db, 'waitlist'));

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const small = [];
      const large = [];
      snapshot.forEach(doc => {
        const data = { id: doc.id, ...doc.data() };
        let timestampMs = data.statusUpdatedAt ? (typeof data.statusUpdatedAt.toDate === 'function' ? data.statusUpdatedAt.toDate().getTime() : Date.now()) : Date.now();
        data.timestampMs = timestampMs;

        if (['waiting', 'ready', 'no-show'].includes(data.status)) {
          if (data.bracket === 'small') small.push(data);
          else large.push(data);
        }
      });
      small.sort((a,b) => a.position - b.position);
      large.sort((a,b) => a.position - b.position);
      setWaitlist({ small, large });
    });

    return () => unsubscribe();
  }, []);

  const renderList = (items) => {
    if (items.length === 0) {
      return <div className="waitlist-empty">No parties in queue</div>;
    }

    return items.map((party) => {
      const elapsedNoShow = now - (party.timestampMs || now);
      if (party.status === 'no-show' && elapsedNoShow > 3000) return null;

      let timerText = null;
      if (party.status === 'ready') {
        const elapsedReady = Math.floor((now - (party.timestampMs || now)) / 1000);
        const remaining = Math.max(0, 60 - elapsedReady);
        timerText = remaining > 0 ? ` (00:${remaining.toString().padStart(2, '0')})` : ' (00:00)';
      }

      return (
        <div key={party.id} className={`waitlist-card ${party.status === 'ready' ? 'ready' : ''} ${party.status === 'no-show' ? 'no-show' : ''}`}>
          <div className="waitlist-pos">#{party.position}</div>
          <div className="waitlist-details">
            <div className="waitlist-name">{party.name}</div>
            <div className="waitlist-size">
              {party.partySize} Guests 
              {party.status === 'ready' && <span style={{color: 'var(--color-success)', fontWeight: 'bold', marginLeft: '1rem'}}>READY TO SEAT {timerText}</span>}
              {party.status === 'no-show' && <span style={{color: 'var(--color-error)', fontWeight: 'bold', marginLeft: '1rem'}}>CUSTOMER NO-SHOW</span>}
            </div>
          </div>
        </div>
      );
    });
  };

  return (
    <div className="kiosk-wrapper animate-fade-in">
      <div className="kiosk-header">
        <div style={{display: 'flex', alignItems: 'center', gap: '1rem'}}>
          <img src="/logo.webp" alt="Logo" style={{height: '60px'}} />
          <div>
            <div className="kiosk-title">Live Waitlist</div>
            <div style={{color: 'var(--color-text-muted)'}}>Please check in with the host</div>
          </div>
        </div>
        <div className="kiosk-time">{currentTime}</div>
      </div>

      <div className="kiosk-grid">
        <div className="kiosk-column">
          <h2 className="kiosk-column-title">Small Groups (2-5)</h2>
          <div className="waitlist-list">
            {renderList(waitlist.small)}
          </div>
        </div>
        <div className="kiosk-column">
          <h2 className="kiosk-column-title">Large Groups (5-10)</h2>
          <div className="waitlist-list">
            {renderList(waitlist.large)}
          </div>
        </div>
      </div>
    </div>
  );
}
