"use client";
import React, { useState, useEffect } from 'react';
import { collection, query, where, onSnapshot, orderBy, doc, getDoc, getDocs } from 'firebase/firestore';
import { signInWithEmailAndPassword, onAuthStateChanged, signOut } from 'firebase/auth';
import { auth, db } from '../../firebase';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { LogOut, ExternalLink } from 'lucide-react';
import { getTorontoDateStr, formatTorontoClock } from '../../lib/timezone';
import { resolveAdminBranchAccess } from '../../lib/adminAccess';

function KioskContent() {
  const searchParams = useSearchParams();
  const branchParam = searchParams.get('branch') || searchParams.get('franchise') || '';

  // Auth State
  const [currentUser, setCurrentUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  const [franchises, setFranchises] = useState([]);
  const [selectedBranch, setSelectedBranch] = useState(branchParam || '');
  const [waitlist, setWaitlist] = useState({ small: [], large: [] });
  const [currentTime, setCurrentTime] = useState('');
  const [now, setNow] = useState(Date.now());
  const [activeBrackets, setActiveBrackets] = useState([]);

  // Check auth state & fetch admin role
  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, async (u) => {
      if (u) {
        try {
          const adminSnap = await getDoc(doc(db, 'admins', u.uid));
          if (adminSnap.exists()) {
            const data = adminSnap.data();
            const access = resolveAdminBranchAccess({
              role: data.role || 'staff',
              franchiseId: data.franchiseId || '',
              franchiseIds: data.franchiseIds
            });
            setCurrentUser(Object.assign(u, {
              role: data.role || 'staff',
              franchiseId: data.franchiseId || '',
              franchiseIds: access.allowedBranchIds,
              branchAccess: access
            }));
          } else {
            await signOut(auth);
            setCurrentUser(null);
            setAuthError('Access Denied: Only authorized staff and administrators can access the kiosk display.');
          }
        } catch (err) {
          console.error('Kiosk auth error:', err);
          setCurrentUser(null);
          setAuthError('Authentication verification failed.');
        }
      } else {
        setCurrentUser(null);
      }
      setAuthLoading(false);
    });

    return () => unsubAuth();
  }, []);

  const handleLogin = async (e) => {
    e.preventDefault();
    setAuthError('');
    setLoggingIn(true);
    try {
      await signInWithEmailAndPassword(auth, loginEmail, loginPassword);
    } catch (err) {
      console.error('Kiosk login failed:', err);
      setAuthError(err.message.replace('Firebase:', '').replace('auth/', ''));
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
      setCurrentUser(null);
    } catch (err) {
      console.error('Kiosk sign out error:', err);
    }
  };

  const access = currentUser?.branchAccess || resolveAdminBranchAccess(currentUser || {});
  const isSuperAdmin = currentUser?.role === 'super_admin';
  const canSwitchBranch = access.isMultiBranch;
  const accessibleFranchises = React.useMemo(
    () => access.filterAccessibleBranches(franchises),
    [franchises, access.isGlobalAll, JSON.stringify(access.allowedBranchIds)]
  );

  // Fetch franchises and set initial branch
  useEffect(() => {
    const unsubF = onSnapshot(collection(db, 'franchises'), snap => {
      const list = snap.docs.map(d => ({ id: d.id, name: d.data().name, slug: d.data().slug }));
      setFranchises(list);
    });

    setCurrentTime(formatTorontoClock());
    setNow(Date.now());
    const timer = setInterval(() => {
      setCurrentTime(formatTorontoClock());
      setNow(Date.now());
    }, 1000);

    return () => {
      clearInterval(timer);
      unsubF();
    };
  }, []);

  // Enforce branch assignment based on role / multi-franchise access
  useEffect(() => {
    if (!currentUser) return;

    if (!canSwitchBranch) {
      // Single-branch owner/staff is strictly locked to their one branch
      setSelectedBranch(access.primaryBranchId);
      return;
    }

    if (branchParam) {
      const matched = accessibleFranchises.find(f =>
        f.id === branchParam ||
        f.slug === branchParam ||
        (f.name && f.name.toLowerCase() === branchParam.toLowerCase())
      );
      if (matched) {
        setSelectedBranch(matched.id);
        return;
      }
    }

    if ((!selectedBranch || !access.canAccessBranch(selectedBranch)) && accessibleFranchises.length > 0) {
      const saved = localStorage.getItem('kioskBranch');
      if (saved && accessibleFranchises.some(f => f.id === saved)) {
        setSelectedBranch(saved);
      } else {
        setSelectedBranch(accessibleFranchises[0].id);
      }
    }
  }, [currentUser, canSwitchBranch, branchParam, accessibleFranchises, selectedBranch]);

  // Handle branch selection from dropdown (Super Admin or Multi-Franchise Manager)
  const handleSelectBranch = (branchId) => {
    if (!canSwitchBranch || !branchId || !access.canAccessBranch(branchId)) return;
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
        const kioskList = (data.kioskBrackets && data.kioskBrackets.length > 0)
          ? data.kioskBrackets
          : (data.partyBrackets && data.partyBrackets.length > 0
            ? data.partyBrackets
            : [
                { id: 'small', name: 'Small Groups', minSize: 2, maxSize: 5 },
                { id: 'large', name: 'Large Groups', minSize: 5, maxSize: 10 }
              ]);
        setActiveBrackets(kioskList);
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
              {party.status === 'ready' && <span style={{color: 'var(--color-success)', fontWeight: 'bold', marginLeft: '1rem', fontSize: '1.05rem'}}>READY TO BE SEATED {timerText}</span>}
              {party.status === 'no-show' && <span style={{color: 'var(--color-error)', fontWeight: 'bold', marginLeft: '1rem', fontSize: '1.05rem'}}>CUSTOMER NO-SHOW</span>}
            </div>
          </div>
        </div>
      );
    });
  };

  if (authLoading) {
    return (
      <div style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'var(--color-background)',
        color: 'var(--color-text)',
        gap: '1rem',
        padding: '2rem',
        textAlign: 'center'
      }}>
        <div style={{ fontSize: '2.5rem', animation: 'spin 2s linear infinite' }}>⏳</div>
        <h3 style={{ fontSize: '1.25rem', fontWeight: 600 }}>Verifying Terminal Authorization...</h3>
        <p style={{ color: 'var(--color-text-muted)', fontSize: '0.88rem' }}>Please wait a moment while we check your staff credentials.</p>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <div className="login-wrapper">
        <div className="login-card animate-fade-in" style={{ maxWidth: '420px', width: '100%' }}>
          <div style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
            <img src="/logo.webp" alt="KarachiXpress" style={{ height: '70px', marginBottom: '1rem' }} />
            <h2 className="title-primary" style={{ fontSize: '1.8rem', marginBottom: '0.35rem' }}>
              Kiosk Terminal
            </h2>
            <p style={{ color: 'var(--color-text-muted)', fontSize: '0.88rem' }}>
              Authorized Staff & Admin Access Only
            </p>
          </div>

          {authError && (
            <div style={{
              background: 'rgba(255, 59, 48, 0.12)',
              border: '1px solid rgba(255, 59, 48, 0.3)',
              color: 'var(--color-error)',
              borderRadius: '8px',
              padding: '0.75rem',
              marginBottom: '1.25rem',
              fontSize: '0.85rem',
              textAlign: 'center'
            }}>
              {authError}
            </div>
          )}

          <form onSubmit={handleLogin}>
            <div className="form-group" style={{ marginBottom: '1rem' }}>
              <label className="form-label" style={{ fontSize: '0.85rem' }}>Staff / Admin Email</label>
              <input 
                type="email" 
                required 
                className="form-control" 
                value={loginEmail} 
                onChange={e => setLoginEmail(e.target.value)} 
                placeholder="staff@karachixpress.com"
                autoComplete="username"
              />
            </div>
            <div className="form-group" style={{ marginBottom: '1.25rem' }}>
              <label className="form-label" style={{ fontSize: '0.85rem' }}>Password</label>
              <input 
                type="password" 
                required 
                className="form-control" 
                value={loginPassword} 
                onChange={e => setLoginPassword(e.target.value)} 
                placeholder="••••••••"
                autoComplete="current-password"
              />
            </div>
            <button 
              type="submit" 
              className="btn btn-primary" 
              disabled={loggingIn}
              style={{ width: '100%', padding: '0.75rem', fontWeight: 600 }}
            >
              {loggingIn ? 'Authenticating...' : 'Unlock Kiosk Terminal'}
            </button>
          </form>

          <div style={{ textAlign: 'center', marginTop: '1.5rem', borderTop: '1px solid var(--color-border)', paddingTop: '1rem' }}>
            <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>
              Are you a waiting guest? Please refer to the SMS sent to your phone for your private live queue pass.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (!canSwitchBranch && !access.primaryBranchId) {
    return (
      <div className="login-wrapper">
        <div className="login-card animate-fade-in" style={{ textAlign: 'center', maxWidth: '440px' }}>
          <h2 className="title-primary" style={{ marginBottom: '1rem' }}>No Franchise Assigned</h2>
          <p style={{ color: 'var(--color-text-muted)', marginBottom: '1.5rem', fontSize: '0.9rem' }}>
            Your staff account ({currentUser.email}) has not been assigned to a franchise location. Please contact a Super Administrator to assign your branch.
          </p>
          <button onClick={handleLogout} className="btn btn-outline">Sign Out</button>
        </div>
      </div>
    );
  }

  return (
    <div className="kiosk-wrapper animate-fade-in">
      {canSwitchBranch && !selectedBranch && (
        <div style={{position: 'fixed', top:0, left:0, right:0, bottom:0, background: 'var(--color-background)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', padding: '1.5rem', textAlign: 'center'}}>
           <img src="/logo.webp" alt="Logo" style={{height: '90px', marginBottom: '1.5rem'}} />
           <h2 className="title-primary" style={{marginBottom: '1rem'}}>Initialize Kiosk Terminal</h2>
           <p style={{color: 'var(--color-text-muted)', marginBottom: '2rem'}}>Please select which physical branch this screen represents.</p>
           <select 
             className="form-control" 
             style={{maxWidth: '400px'}} 
             onChange={(e) => handleSelectBranch(e.target.value)}
             defaultValue=""
           >
             <option value="">-- Select Branch --</option>
             {accessibleFranchises.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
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
          {canSwitchBranch ? (
            <div style={{display: 'flex', alignItems: 'center', gap: '0.5rem'}}>
              <span style={{background: 'rgba(211, 47, 47, 0.15)', border: '1px solid rgba(211, 47, 47, 0.3)', color: 'var(--color-primary)', padding: '0.25rem 0.5rem', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 700}}>
                {isSuperAdmin ? 'SUPER ADMIN' : 'MULTI-BRANCH'}
              </span>
              <select 
                 value={selectedBranch || ""} 
                 onChange={(e) => handleSelectBranch(e.target.value)}
                 className="form-control"
                 style={{width: 'auto', background: 'var(--color-surface)', border:'1px solid var(--color-border)', color:'var(--color-text)', padding:'0.4rem 0.75rem', borderRadius:'6px', fontSize:'0.85rem', outline:'none', cursor:'pointer'}}
              >
                 <option value="">-- Switch Franchise --</option>
                 {accessibleFranchises.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </div>
          ) : (
            <span style={{background: 'rgba(211, 47, 47, 0.12)', border: '1px solid rgba(211, 47, 47, 0.25)', color: 'var(--color-primary)', padding: '0.35rem 0.75rem', borderRadius: '6px', fontSize: '0.85rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '0.35rem'}}>
              📍 {currentBranchName}
            </span>
          )}
          <div className="kiosk-time">{currentTime}</div>
          <div style={{display: 'flex', alignItems: 'center', gap: '0.6rem', borderLeft: '1px solid var(--color-border)', paddingLeft: '0.75rem'}}>
            <a 
              href="/admin" 
              style={{ color: 'var(--color-text-muted)', textDecoration: 'none', fontSize: '0.8rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
              title="Go to Admin Panel"
            >
              <ExternalLink size={14} /> Admin
            </a>
            <button 
              onClick={handleLogout}
              style={{ background: 'transparent', border: 'none', color: 'var(--color-text-muted)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.8rem', padding: '0.2rem 0.35rem' }}
              title="Sign out of Kiosk Terminal"
            >
              <LogOut size={14} /> Exit
            </button>
          </div>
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

function CustomerQueuePass({ partyId }) {
  const [party, setParty] = useState(null);
  const [franchise, setFranchise] = useState(null);
  const [partiesAhead, setPartiesAhead] = useState(0);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!partyId) {
      setLoading(false);
      return;
    }

    const partyRef = doc(db, 'waitlist', partyId);
    const unsub = onSnapshot(partyRef, async (docSnap) => {
      if (docSnap.exists()) {
        const data = { id: docSnap.id, ...docSnap.data() };
        setParty(data);

        // Fetch franchise if franchiseId is present
        if (data.franchiseId) {
          try {
            const fSnap = await getDoc(doc(db, 'franchises', data.franchiseId));
            if (fSnap.exists()) {
              setFranchise({ id: fSnap.id, ...fSnap.data() });
            }
          } catch (e) {
            console.error("Error fetching franchise for pass:", e);
          }

          // Count active parties ahead in the queue
          try {
            const qAhead = query(
              collection(db, 'waitlist'),
              where('franchiseId', 'in', [data.franchiseId, 'all', 'hq']),
              where('bracket', '==', data.bracket || 'small'),
              where('status', 'in', ['waiting', 'ready'])
            );
            const snap = await getDocs(qAhead);
            const count = snap.docs.filter(d => {
              const dData = d.data();
              return d.id !== partyId && (dData.position || 0) < (data.position || 0) && dData.status === 'waiting';
            }).length;
            setPartiesAhead(count);
          } catch (e) {
            console.error("Error calculating queue ahead:", e);
          }
        }
      } else {
        setParty(null);
      }
      setLoading(false);
    }, (err) => {
      console.error("Error subscribing to customer party pass:", err);
      setLoading(false);
    });

    return () => unsub();
  }, [partyId]);

  if (loading) {
    return (
      <div className="customer-pass-wrapper">
        <div className="customer-pass-card animate-fade-in" style={{ textAlign: 'center', padding: '3.5rem 2rem' }}>
          <img src="/logo.webp" alt="Logo" style={{ height: '65px', marginBottom: '1.5rem' }} />
          <h3 style={{ fontSize: '1.35rem', color: 'var(--color-text)', fontWeight: 600 }}>Connecting to Live Queue...</h3>
          <p style={{ color: 'var(--color-text-muted)', fontSize: '0.9rem', marginTop: '0.5rem' }}>Fetching your table status</p>
        </div>
      </div>
    );
  }

  // Dynamic expiration check
  const checkExpiration = () => {
    if (!party) return { expired: true, message: 'Queue pass not found or already closed.' };

    const createdMs = party.timestamp?.toMillis 
      ? party.timestamp.toMillis() 
      : (typeof party.timestamp?.toDate === 'function' ? party.timestamp.toDate().getTime() : (party.createdMs || now));

    // 1. Session date check: Walkin queues are valid only for today's Toronto session
    const isToday = getTorontoDateStr(createdMs) === getTorontoDateStr(now);
    if (!isToday) {
      return { expired: true, message: 'This queue pass has expired because the dining session has ended.' };
    }

    // 2. 4-Hour Time Limit: Walkin passes expire after 4 hours from creation
    if ((now - createdMs) > 4 * 60 * 60 * 1000) {
      return { expired: true, message: 'This queue pass has expired (time limit reached).' };
    }

    // 3. Seated expiration: Once seated, pass expires after 45 minutes
    if (party.status === 'seated') {
      const seatedMs = party.statusUpdatedAt?.toMillis 
        ? party.statusUpdatedAt.toMillis() 
        : (typeof party.statusUpdatedAt?.toDate === 'function' ? party.statusUpdatedAt.toDate().getTime() : createdMs);
      if ((now - seatedMs) > 45 * 60 * 1000) {
        return { expired: true, message: 'Your dining visit has concluded and this pass has expired.' };
      }
    }

    // 4. Cancelled or No-show: Pass expires after 15 minutes
    if (['cancelled', 'no-show'].includes(party.status)) {
      const cancelledMs = party.statusUpdatedAt?.toMillis 
        ? party.statusUpdatedAt.toMillis() 
        : (typeof party.statusUpdatedAt?.toDate === 'function' ? party.statusUpdatedAt.toDate().getTime() : createdMs);
      if ((now - cancelledMs) > 15 * 60 * 1000) {
        return { expired: true, message: 'This waitlist spot has been closed.' };
      }
    }

    return { expired: false };
  };

  const expiration = checkExpiration();

  if (expiration.expired) {
    return (
      <div className="customer-pass-wrapper">
        <div className="customer-pass-card animate-fade-in" style={{ textAlign: 'center' }}>
          <img src="/logo.webp" alt="Logo" style={{ height: '70px', marginBottom: '1.5rem' }} />

          <div style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.5rem',
            padding: '0.4rem 1rem',
            borderRadius: '9999px',
            background: 'rgba(255, 59, 48, 0.12)',
            color: 'var(--color-error)',
            fontWeight: 700,
            fontSize: '0.85rem',
            marginBottom: '1.25rem',
            letterSpacing: '0.04em'
          }}>
            PASS EXPIRED
          </div>

          <h2 style={{ fontSize: '1.65rem', fontWeight: 700, color: 'var(--color-text)', marginBottom: '0.75rem', letterSpacing: '-0.02em' }}>
            Queue Pass No Longer Active
          </h2>

          <p style={{ color: 'var(--color-text-muted)', fontSize: '0.95rem', lineHeight: 1.6, marginBottom: '2rem' }}>
            {expiration.message || 'Waitlist passes expire automatically after your dining session concludes to protect queue privacy.'}
          </p>

          <div style={{
            background: 'var(--color-surface)',
            border: '1px solid var(--color-border)',
            borderRadius: '12px',
            padding: '1.25rem',
            marginBottom: '2rem',
            textAlign: 'left'
          }}>
            <strong style={{ display: 'block', color: 'var(--color-text)', marginBottom: '0.4rem', fontSize: '0.95rem' }}>
              Want to join today's waitlist?
            </strong>
            <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--color-text-muted)', lineHeight: 1.5 }}>
              Please visit our host stand in person at the restaurant, or reserve a guaranteed table online in advance.
            </p>
          </div>

          <a href="/" className="btn btn-primary" style={{ width: '100%', padding: '0.85rem', fontSize: '1rem', textDecoration: 'none', display: 'block', marginBottom: '1rem' }}>
            Book a Table Online
          </a>

          {franchise && (
            <div style={{ marginTop: '1.5rem', fontSize: '0.85rem', color: 'var(--color-text-muted)', lineHeight: 1.5 }}>
              <strong>{franchise.name}</strong><br />
              {franchise.location} {franchise.phone ? `• ${franchise.phone}` : ''}
            </div>
          )}
        </div>
      </div>
    );
  }

  const branchName = franchise?.name || 'KarachiXpress';
  const createdMs = party.timestamp?.toMillis 
    ? party.timestamp.toMillis() 
    : (typeof party.timestamp?.toDate === 'function' ? party.timestamp.toDate().getTime() : (party.createdMs || now));
  const elapsedSecs = Math.max(0, Math.floor((now - createdMs) / 1000));
  const elapsedMins = Math.floor(elapsedSecs / 60);
  const elapsedSecsRem = elapsedSecs % 60;

  // Ready countdown (5 minutes hold window from statusUpdatedAt)
  let readyRemainingText = null;
  if (party.status === 'ready') {
    const updatedMs = party.statusUpdatedAt?.toMillis 
      ? party.statusUpdatedAt.toMillis() 
      : (typeof party.statusUpdatedAt?.toDate === 'function' ? party.statusUpdatedAt.toDate().getTime() : now);
    const elapsedReady = Math.floor((now - updatedMs) / 1000);
    const remaining = Math.max(0, 300 - elapsedReady);
    const remMins = Math.floor(remaining / 60).toString().padStart(2, '0');
    const remSecs = (remaining % 60).toString().padStart(2, '0');
    readyRemainingText = `${remMins}:${remSecs}`;
  }

  return (
    <div className="customer-pass-wrapper">
      <div className="customer-pass-card animate-fade-in">
        {/* Pass Top Branding */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--color-border)', paddingBottom: '1rem', marginBottom: '1.5rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <img src="/logo.webp" alt="Logo" style={{ height: '40px' }} />
            <div>
              <div style={{ fontWeight: 700, fontSize: '1.1rem', color: 'var(--color-primary)' }}>{branchName}</div>
              <div style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>Live Dining Pass</div>
            </div>
          </div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.75rem', fontWeight: 600, color: 'var(--color-success)', background: 'rgba(52, 199, 89, 0.1)', padding: '0.3rem 0.6rem', borderRadius: '20px' }}>
            <span className="live-pulse-dot" /> LIVE PASS
          </div>
        </div>

        {/* Guest Greeting */}
        <div style={{ textAlign: 'center', marginBottom: '1.25rem' }}>
          <div style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Walk-in Guest</div>
          <h2 style={{ fontSize: '1.6rem', fontWeight: 700, color: 'var(--color-text)', margin: '0.25rem 0' }}>{party.name}</h2>
          <div style={{ fontSize: '0.95rem', color: 'var(--color-text-muted)' }}>
            Party of <strong>{party.partySize} Guests</strong>
          </div>
        </div>

        {/* State-specific Hero Cards */}
        {party.status === 'ready' && (
          <div className="customer-queue-hero ready">
            <div style={{ fontSize: '2.5rem', marginBottom: '0.5rem' }}>🔔</div>
            <div style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--color-success)', letterSpacing: '-0.02em', marginBottom: '0.5rem' }}>
              YOUR TABLE IS READY TO BE SEATED!
            </div>
            <p style={{ margin: '0 0 0.65rem', fontSize: '1.02rem', fontWeight: 600, color: 'var(--color-text)' }}>
              Please head to the host stand right now to be seated.
            </p>
            <p style={{ margin: '0 0 1rem', fontSize: '0.86rem', fontWeight: 600, color: '#b45309' }}>
              Your table will be held for 5 minutes, after which it will be allocated to the next guest in line.
            </p>
            <div style={{ background: 'rgba(52, 199, 89, 0.15)', border: '1px solid rgba(52, 199, 89, 0.3)', borderRadius: '8px', padding: '0.6rem 1.25rem', display: 'inline-block' }}>
              <span style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)' }}>Table held for next: </span>
              <strong style={{ fontSize: '1.2rem', color: 'var(--color-success)', fontFamily: 'monospace' }}>{readyRemainingText}</strong>
            </div>
          </div>
        )}

        {party.status === 'waiting' && (
          <div className="customer-queue-hero">
            <div style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '0.25rem' }}>
              Your Queue Position
            </div>
            <div className="customer-position-badge">
              #{party.position}
            </div>
            <div style={{ fontSize: '1.05rem', fontWeight: 600, color: partiesAhead === 0 ? 'var(--color-success)' : 'var(--color-text)', marginBottom: '1.25rem' }}>
              {partiesAhead <= 0 ? "🎉 You're next in line!" : `${partiesAhead} ${partiesAhead === 1 ? 'party' : 'parties'} ahead of you`}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', borderTop: '1px solid var(--color-border)', paddingTop: '1rem', textAlign: 'left' }}>
              <div>
                <span style={{ display: 'block', fontSize: '0.75rem', color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>Est. Total Wait</span>
                <strong style={{ fontSize: '1.05rem', color: 'var(--color-text)' }}>~{party.estWaitTimeMins || 15} mins</strong>
              </div>
              <div>
                <span style={{ display: 'block', fontSize: '0.75rem', color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>Time In Queue</span>
                <strong style={{ fontSize: '1.05rem', color: 'var(--color-primary)' }}>{elapsedMins}m {elapsedSecsRem.toString().padStart(2, '0')}s</strong>
              </div>
            </div>
          </div>
        )}

        {party.status === 'seated' && (
          <div className="customer-queue-hero" style={{ borderColor: '#0284c7', background: 'rgba(2, 132, 199, 0.08)' }}>
            <div style={{ fontSize: '2.5rem', marginBottom: '0.5rem' }}>🍽️</div>
            <div style={{ fontSize: '1.4rem', fontWeight: 800, color: '#0284c7', marginBottom: '0.5rem' }}>
              YOU ARE SEATED
            </div>
            <p style={{ margin: 0, fontSize: '0.95rem', color: 'var(--color-text)' }}>
              Welcome to KarachiXpress! Enjoy your meal. This pass will close after dining.
            </p>
          </div>
        )}

        {['cancelled', 'no-show'].includes(party.status) && (
          <div className="customer-queue-hero" style={{ borderColor: 'var(--color-error)', background: 'rgba(255, 59, 48, 0.08)' }}>
            <div style={{ fontSize: '1.4rem', fontWeight: 800, color: 'var(--color-error)', marginBottom: '0.5rem' }}>
              SPOT RELEASED
            </div>
            <p style={{ margin: 0, fontSize: '0.95rem', color: 'var(--color-text)' }}>
              Your queue spot was cancelled or marked as no-show. Please speak with the host at the entrance if you still require a table.
            </p>
          </div>
        )}

        {/* Helpful Tips */}
        {party.status === 'waiting' && (
          <div style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid var(--color-border)', borderRadius: '10px', padding: '1rem', fontSize: '0.85rem', color: 'var(--color-text-muted)', lineHeight: 1.5, textAlign: 'center', marginBottom: '1.5rem' }}>
            💡 <strong>Please stay nearby.</strong> This pass updates automatically in real-time. We will also send you an immediate SMS the moment your table is ready.
          </div>
        )}

        {/* Footer Notice */}
        <div style={{ textAlign: 'center', borderTop: '1px solid var(--color-border)', paddingTop: '1rem', fontSize: '0.78rem', color: 'var(--color-text-muted)', lineHeight: 1.5 }}>
          🔒 This live pass is private, dynamic, and automatically expires after your dining session concludes.
        </div>
      </div>
    </div>
  );
}

function KioskRouter() {
  const searchParams = useSearchParams();
  const partyId = searchParams.get('party') || searchParams.get('id');

  if (partyId) {
    return <CustomerQueuePass partyId={partyId} />;
  }

  return <KioskContent />;
}

export default function Kiosk() {
  return (
    <Suspense fallback={<div style={{padding: '2rem', color: 'white', textAlign: 'center'}}>Loading Kiosk Terminal...</div>}>
      <KioskRouter />
    </Suspense>
  );
}
