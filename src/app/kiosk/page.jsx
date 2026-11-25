"use client";
import React, { useState, useEffect } from 'react';
import { collection, query, where, onSnapshot, orderBy, doc } from 'firebase/firestore';
import { db } from '../../firebase';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';

function KioskContent() {
  const searchParams = useSearchParams();
  const branchParam = searchParams.get('branch') || searchParams.get('franchise') || '';
  const isLocked = Boolean(branchParam);

  const [franchises, setFranchises] = useState([]);
  const [selectedBranch, setSelectedBranch] = useState(branchParam || '');
  const [waitlist, setWaitlist] = useState({ small: [], large: [] });
  const [currentTime, setCurrentTime] = useState('');
  const [now, setNow] = useState(Date.now());
  const [activeBrackets, setActiveBrackets] = useState([]);

  // Fetch franchises and set initial branch
  useEffect(() => {
    const unsubF = onSnapshot(collection(db, 'franchises'), snap => {
      const list = snap.docs.map(d => ({ id: d.id, name: d.data().name, slug: d.data().slug }));
      setFranchises(list);

      // If branchParam was provided, resolve by ID or slug or name
      if (branchParam) {
        const matched = list.find(f => 
          f.id === branchParam || 
          f.slug === branchParam || 
          (f.name && f.name.toLowerCase() === branchParam.toLowerCase())
        );
        if (matched) {
          setSelectedBranch(matched.id);
        } else {
          setSelectedBranch(branchParam);
        }
      } else {
        const saved = localStorage.getItem('kioskBranch');
        if (saved) setSelectedBranch(saved);
      }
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
    };
  }, [branchParam]);

  // Handle branch selection from dropdown
  const handleSelectBranch = (branchId) => {
    if (!branchId) return;
    localStorage.setItem('kioskBranch', branchId);
    setSelectedBranch(branchId);

    // Update query parameter so it stays in URL as requested
    if (typeof window !== 'undefined') {
      const newUrl = new URL(window.location.href);
      newUrl.searchParams.set('branch', branchId);
      window.history.replaceState({}, '', newUrl.toString());
    }
  };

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

  const currentBranchName = franchises.find(f => f.id === selectedBranch)?.name || 'KarachiXpress';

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
          <span style={{ marginLeft: '1rem', display: 'inline-flex', alignItems: 'center', gap: '0.75rem', fontSize: '1rem', flexWrap: 'wrap' }}>
            <span style={{ color: 'var(--color-text-muted)', fontWeight: 500 }}>Committed Wait: {estTotalMins} mins</span>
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
              {party.status === 'ready' && <span style={{color: 'var(--color-success)', fontWeight: 'bold', marginLeft: '1rem', fontSize: '1.05rem'}}>READY TO SEAT {timerText}</span>}
              {party.status === 'no-show' && <span style={{color: 'var(--color-error)', fontWeight: 'bold', marginLeft: '1rem', fontSize: '1.05rem'}}>CUSTOMER NO-SHOW</span>}
            </div>
          </div>
        </div>
      );
    });
  };

  return (
    <div className="kiosk-wrapper animate-fade-in">
      {!selectedBranch && !branchParam && (
        <div style={{position: 'fixed', top:0, left:0, right:0, bottom:0, background: 'var(--color-background)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', padding: '1.5rem', textAlign: 'center'}}>
           <img src="/logo.webp" alt="Logo" style={{height: '90px', marginBottom: '1.5rem'}} />
           <h2 className="title-primary" style={{marginBottom: '1rem'}}>Initialize Kiosk Terminal</h2>
           <p style={{color: 'var(--color-text-muted)', marginBottom: '2rem'}}>Please select which physical branch this screen represents.</p>
           <select 
             className="form-control" 
             style={{maxWidth: '400px'}} 
             onChange={(e) => handleSelectBranch(e.target.value)}
           >
             <option value="">-- Select Branch --</option>
             {franchises.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
           </select>
        </div>
      )}

      <div className="kiosk-header">
        <div style={{display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap'}}>
          <img src="/logo.webp" alt="Logo" style={{height: '50px'}} />
          <div>
            <div className="kiosk-title">Live Waitlist</div>
            <div style={{color: 'var(--color-text-muted)', fontSize: '0.9rem'}}>
              {currentBranchName} &bull; Please check in with the host
            </div>
          </div>
        </div>
        <div style={{display:'flex', gap:'1rem', alignItems:'center', flexWrap: 'wrap'}}>
          {!isLocked ? (
            <select 
               value={selectedBranch || ""} 
               onChange={(e) => handleSelectBranch(e.target.value)}
               style={{background: 'rgba(255,255,255,0.05)', border:'1px solid rgba(255,255,255,0.15)', color:'var(--color-text)', padding:'0.4rem 0.6rem', borderRadius:'6px', fontSize:'0.85rem', outline:'none', cursor:'pointer'}}
            >
               <option value="">-- Switch Branch --</option>
               {franchises.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          ) : (
            <span style={{background: 'rgba(211, 47, 47, 0.12)', border: '1px solid rgba(211, 47, 47, 0.25)', color: 'var(--color-primary)', padding: '0.35rem 0.75rem', borderRadius: '6px', fontSize: '0.85rem', fontWeight: 600}}>
              📍 {currentBranchName}
            </span>
          )}
          <div className="kiosk-time">{currentTime}</div>
        </div>
      </div>

      <div style={{ textAlign: 'center', background: 'var(--color-surface)', color: 'var(--color-text)', padding: '0.85rem 1rem', fontWeight: 500, fontSize: '1.05rem', borderBottom: '1px solid var(--color-border)', boxShadow: '0 2px 8px rgba(0,0,0,0.1)' }}>
        Please be patient. Once your table is prepared, your name will turn <span style={{fontWeight: 700, color: 'var(--color-success)'}}>GREEN</span>. Thank you!
      </div>

      <main className="kiosk-main" style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, 340px), 1fr))`, gap: '1.5rem', marginTop: '1.5rem' }}>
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
    <Suspense fallback={<div style={{padding: '2rem', color: 'white', textAlign: 'center'}}>Loading Kiosk Terminal...</div>}>
      <KioskContent />
    </Suspense>
  );
}
