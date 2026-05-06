"use client";
import React, { useState, useEffect } from 'react';
import { collection, query, where, onSnapshot, orderBy, doc } from 'firebase/firestore';
import { db } from '../../firebase';

import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';

function KioskContent() {
  const [franchises, setFranchises] = useState([]);
  const [selectedBranch, setSelectedBranch] = useState('');
  const [waitlist, setWaitlist] = useState({ small: [], large: [] });
  const [currentTime, setCurrentTime] = useState('');
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const saved = localStorage.getItem('kioskBranch');
    if (saved) setSelectedBranch(saved);

    const unsubF = onSnapshot(collection(db, 'franchises'), snap => {
      setFranchises(snap.docs.map(d => ({id: d.id, name: d.data().name})));
    });

    setCurrentTime(new Date().toLocaleTimeString());
    setNow(Date.now());
    const timer = setInterval(() => {
      setCurrentTime(new Date().toLocaleTimeString());
      setNow(Date.now());
    }, 1000);
    return () => {
       clearInterval(timer);
       unsubF();
    }
  }, []);

  const [activeBrackets, setActiveBrackets] = useState([]);

  useEffect(() => {
    if (!selectedBranch) return;

    const unsubBrackets = onSnapshot(doc(db, 'franchises', selectedBranch), docSnap => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        setActiveBrackets(data.partyBrackets || [
           { id: 'small', name: 'Small Groups', minSize: 2, maxSize: 5 },
           { id: 'large', name: 'Large Groups', minSize: 5, maxSize: 10 }
        ]);
      }
    });

    let q = query(collection(db, 'waitlist'), where('franchiseId', 'in', [selectedBranch, 'hq', 'all', '']));

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const grouped = {};
      snapshot.forEach(doc => {
        const data = { id: doc.id, ...doc.data() };
        const createdMs = data.timestamp ? (typeof data.timestamp.toDate === 'function' ? data.timestamp.toDate().getTime() : Date.now()) : Date.now();
        const updatedMs = data.statusUpdatedAt ? (typeof data.statusUpdatedAt.toDate === 'function' ? data.statusUpdatedAt.toDate().getTime() : createdMs) : createdMs;
        data.createdMs = createdMs;
        data.updatedMs = updatedMs;

        if (['waiting', 'ready', 'no-show'].includes(data.status)) {
          const bId = data.bracket || 'small';
          if (!grouped[bId]) grouped[bId] = [];
          grouped[bId].push(data);
        }
      });
      
      for(let key in grouped) {
         grouped[key].sort((a,b) => a.position - b.position);
      }
      setWaitlist(grouped);
    });

    return () => { unsubBrackets(); unsubscribe(); };
  }, [selectedBranch]);

  const renderList = (items) => {
    if (items.length === 0) {
      return <div className="waitlist-empty">No parties in queue</div>;
    }

    return items.map((party) => {
      const elapsedNoShow = now - (party.updatedMs || now);
      if (party.status === 'no-show' && elapsedNoShow > 3000) return null;

      let timerText = null;
      let waitingComponent = null;
      let isOverdue = false;
      
      if (party.status === 'ready') {
        const elapsedReady = Math.floor((now - (party.updatedMs || now)) / 1000);
        const remaining = Math.max(0, 300 - elapsedReady);
        const remMins = Math.floor(remaining / 60).toString().padStart(2, '0');
        const remSecs = (remaining % 60).toString().padStart(2, '0');
        timerText = remaining > 0 ? ` (${remMins}:${remSecs})` : ' (00:00)';
      } else if (party.status === 'waiting') {
        const elapsedSecs = Math.floor((now - (party.createdMs || now)) / 1000);
        const elapsedWaitingMinsStr = Math.floor(elapsedSecs / 60).toString().padStart(2, '0');
        const elapsedWaitingSecsStr = (elapsedSecs % 60).toString().padStart(2, '0');
        const estTotalMins = party.estWaitTimeMins || 15;
        isOverdue = (elapsedSecs / 60) > estTotalMins;
        
        waitingComponent = (
          <span style={{ marginLeft: '1.5rem', display: 'inline-flex', alignItems: 'center', gap: '1rem', fontSize: '1.1rem' }}>
            <span style={{ color: 'var(--color-text-muted)', fontWeight: 500 }}>Commited Wait: {estTotalMins} mins</span>
            <span style={{ 
              color: isOverdue ? 'var(--color-error)' : 'var(--color-primary)', 
              fontWeight: 700, 
              background: isOverdue ? 'rgba(255, 65, 6, 0.1)' : 'transparent',
              padding: isOverdue ? '0.2rem 0.6rem' : '0',
              borderRadius: '4px'
            }}>
              Elapsed: {elapsedWaitingMinsStr}:{elapsedWaitingSecsStr}
            </span>
          </span>
        );
      }

      return (
        <div key={party.id} className={`waitlist-card ${party.status === 'ready' ? 'ready' : ''} ${party.status === 'no-show' ? 'no-show' : ''}`} style={isOverdue ? {borderColor: 'var(--color-error)'} : {}}>
          <div className="waitlist-pos">#{party.position}</div>
          <div className="waitlist-details">
            <div className="waitlist-name" style={{color: isOverdue ? 'var(--color-error)' : 'inherit'}}>{party.name}</div>
            <div className="waitlist-size">
              {party.partySize} Guests 
              {party.status === 'waiting' && waitingComponent}
              {party.status === 'ready' && <span style={{color: 'var(--color-success)', fontWeight: 'bold', marginLeft: '1.5rem', fontSize: '1.1rem'}}>READY TO SEAT {timerText}</span>}
              {party.status === 'no-show' && <span style={{color: 'var(--color-error)', fontWeight: 'bold', marginLeft: '1.5rem', fontSize: '1.1rem'}}>CUSTOMER NO-SHOW</span>}
            </div>
          </div>
        </div>
      );
    });
  };

  return (
    <div className="kiosk-wrapper animate-fade-in">
      {!selectedBranch && (
        <div style={{position: 'fixed', top:0, left:0, right:0, bottom:0, background: 'var(--color-background)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column'}}>
           <img src="/logo.webp" alt="Logo" style={{height: '100px', marginBottom: '2rem'}} />
           <h2 className="title-primary" style={{marginBottom: '1rem'}}>Initialize Kiosk Terminal</h2>
           <p style={{color: 'var(--color-text-muted)', marginBottom: '2rem'}}>Please select which physical branch this screen represents.</p>
           <select className="form-control" style={{maxWidth: '400px'}} onChange={(e) => {
             if (!e.target.value) return;
             localStorage.setItem('kioskBranch', e.target.value);
             setSelectedBranch(e.target.value);
           }}>
             <option value="">-- Select Branch --</option>
             {franchises.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
           </select>
        </div>
      )}

      <div className="kiosk-header">
        <div style={{display: 'flex', alignItems: 'center', gap: '1rem'}}>
          <img src="/logo.webp" alt="Logo" style={{height: '60px'}} />
          <div>
            <div className="kiosk-title">Live Waitlist</div>
            <div style={{color: 'var(--color-text-muted)'}}>Please check in with the host</div>
          </div>
        </div>
        <div style={{display:'flex', gap:'1rem', alignItems:'center'}}>
          <select 
             value={selectedBranch || ""} 
             onChange={(e) => {
               localStorage.setItem('kioskBranch', e.target.value);
               setSelectedBranch(e.target.value);
             }}
             style={{background: 'rgba(255,255,255,0.05)', border:'1px solid rgba(255,255,255,0.1)', color:'var(--color-text-muted)', padding:'0.25rem', borderRadius:'4px', fontSize:'0.75rem', outline:'none', cursor:'pointer'}}
          >
             {franchises.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <div className="kiosk-time">{currentTime}</div>
        </div>
      </div>

      <div style={{ textAlign: 'center', background: 'var(--color-surface)', color: 'var(--color-text)', padding: '1rem', fontWeight: 500, fontSize: '1.2rem', borderBottom: '1px solid var(--color-border)', boxShadow: '0 2px 8px rgba(0,0,0,0.2)' }}>
        Please be patient. Once your table is prepared, your name will turn <span style={{fontWeight: 700, color: 'var(--color-success)'}}>GREEN</span>. Thank you!
      </div>

      <main className="kiosk-main" style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.max(1, activeBrackets.length)}, 1fr)`, gap: '2rem' }}>
        {activeBrackets.map(b => (
          <div className="kiosk-column" key={b.id}>
            <h2 className="kiosk-column-title">{b.name} ({b.minSize}-{b.maxSize})</h2>
            <div className="waitlist-list">
              {renderList(waitlist[b.id] || [])}
            </div>
          </div>
        ))}
      </main>
    </div>
  );
}

export default function Kiosk() {
  return (
    <Suspense fallback={<div style={{padding: '2rem', color: 'white'}}>Loading Kiosk UI...</div>}>
      <KioskContent />
    </Suspense>
  );
}
