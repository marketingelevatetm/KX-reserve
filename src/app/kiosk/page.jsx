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
import { getBracketEffectiveLanes, flattenWalkinLanes, resolvePartyLaneId } from '../../lib/waitlistLanes';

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
  const [rawWaitlist, setRawWaitlist] = useState([]);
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
      const items = [];
      snapshot.forEach(doc => {
        const data = { id: doc.id, ...doc.data() };
        const createdMs = data.timestamp ? (typeof data.timestamp.toDate === 'function' ? data.timestamp.toDate().getTime() : Date.now()) : Date.now();
        const updatedMs = data.statusUpdatedAt ? (typeof data.statusUpdatedAt.toDate === 'function' ? data.statusUpdatedAt.toDate().getTime() : createdMs) : createdMs;
        data.createdMs = createdMs;
        data.updatedMs = updatedMs;

        if (['waiting', 'ready', 'no-show'].includes(data.status)) {
          items.push(data);
        }
      });
      setRawWaitlist(items);
    });

    return () => { unsubBrackets(); unsubscribe(); };
  }, [selectedBranch]);

  const waitlist = React.useMemo(() => {
    const grouped = {};
    rawWaitlist.forEach(data => {
      const laneId = resolvePartyLaneId(data, activeBrackets);
      if (!grouped[laneId]) grouped[laneId] = [];
      grouped[laneId].push(data);
    });
    for (let key in grouped) {
      grouped[key].sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0));
    }
    return grouped;
  }, [rawWaitlist, activeBrackets]);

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
        {activeBrackets.map(b => {
          const subLanes = getBracketEffectiveLanes(b);
          return (
            <div className="kiosk-column" key={b.id}>
              <h2 className="kiosk-column-title">{b.name} ({b.minSize}-{b.maxSize})</h2>
              {subLanes.length === 1 && !subLanes[0].isSubLane ? (
                <div className="waitlist-list">
                  {renderList(waitlist[subLanes[0].id] || [])}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  {subLanes.map(lane => (
                    <div key={lane.id}>
                      <div style={{
                        fontSize: '0.9rem',
                        fontWeight: 700,
                        color: 'var(--color-primary)',
                        padding: '0.25rem 0.5rem',
                        marginBottom: '0.4rem',
                        borderLeft: '3px solid var(--color-primary)',
                        background: 'var(--subtle-bg)',
                        borderRadius: '0 6px 6px 0'
                      }}>
                        {lane.name} ({lane.minSize}–{lane.maxSize} Guests)
                      </div>
                      <div className="waitlist-list">
                        {renderList(waitlist[lane.id] || [])}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </main>
    </div>
  );
}

function CustomerQueuePass({ partyId, isDemo = false, demoBranchId = '' }) {
  const [party, setParty] = useState(null);
  const [franchise, setFranchise] = useState(null);
  const [branchList, setBranchList] = useState([]);
  const [selectedDemoBranchId, setSelectedDemoBranchId] = useState(demoBranchId || '');
  const [demoStatus, setDemoStatus] = useState('waiting'); // 'waiting' | 'ready' | 'seated' | 'expired'
  const [branchWaitlist, setBranchWaitlist] = useState([]);
  const [partiesAhead, setPartiesAhead] = useState(0);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Demo Mode: load franchises so Admin / Franchise Owner can preview any accessible branch
  useEffect(() => {
    if (!isDemo) return;
    const unsub = onSnapshot(collection(db, 'franchises'), (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(f => f.id !== 'hq');
      setBranchList(list);
      if (list.length > 0) {
        const chosen = list.find(f => f.id === selectedDemoBranchId || f.id === demoBranchId) || list[0];
        setSelectedDemoBranchId(chosen.id);
        setFranchise(chosen);
      }
      setLoading(false);
    });
    return () => unsub();
  }, [isDemo, demoBranchId]);

  // Live Party Mode: subscribe to the specific party document
  useEffect(() => {
    if (isDemo) return;
    if (!partyId) {
      setLoading(false);
      return;
    }

    const partyRef = doc(db, 'waitlist', partyId);
    const unsub = onSnapshot(partyRef, (docSnap) => {
      if (docSnap.exists()) {
        setParty({ id: docSnap.id, ...docSnap.data() });
      } else {
        setParty(null);
      }
      setLoading(false);
    }, (err) => {
      console.error("Error subscribing to customer party pass:", err);
      setLoading(false);
    });

    return () => unsub();
  }, [partyId, isDemo]);

  // Subscribe to the target franchise config (for configured brackets & branch name)
  const targetFranchiseId = isDemo
    ? (selectedDemoBranchId || demoBranchId || franchise?.id || '')
    : (party?.franchiseId || '');

  useEffect(() => {
    if (!targetFranchiseId || targetFranchiseId === 'all' || targetFranchiseId === 'hq') return;
    const unsubF = onSnapshot(doc(db, 'franchises', targetFranchiseId), (fSnap) => {
      if (fSnap.exists()) {
        setFranchise({ id: fSnap.id, ...fSnap.data() });
      }
    });
    return () => unsubF();
  }, [targetFranchiseId]);

  // Subscribe in real-time to ALL waiting/ready guests across all brackets for this branch
  useEffect(() => {
    if (!targetFranchiseId) {
      setBranchWaitlist([]);
      return;
    }
    const qBranch = query(
      collection(db, 'waitlist'),
      where('franchiseId', 'in', [targetFranchiseId, 'all', 'hq']),
      where('status', 'in', ['waiting', 'ready'])
    );
    const unsubQ = onSnapshot(qBranch, (snap) => {
      const items = snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0));
      setBranchWaitlist(items);
    }, (err) => {
      console.error("Error subscribing to branch waitlist:", err);
    });
    return () => unsubQ();
  }, [targetFranchiseId]);

  // Configured kiosk brackets for the branch
  const branchBrackets = React.useMemo(() => {
    if (franchise?.kioskBrackets && franchise.kioskBrackets.length > 0) return franchise.kioskBrackets;
    if (franchise?.partyBrackets && franchise.partyBrackets.length > 0) return franchise.partyBrackets;
    return [
      { id: 'small', name: 'Small Groups', minSize: 2, maxSize: 4 },
      { id: 'large', name: 'Large Groups', minSize: 5, maxSize: 10 }
    ];
  }, [franchise]);

  // In Demo Mode, synthesize a realistic preview pass & sample waiting parties across brackets & sub-lanes
  const flatBranchLanes = React.useMemo(() => flattenWalkinLanes(branchBrackets), [branchBrackets]);
  const demoPrimaryBracketId = flatBranchLanes[0]?.id || 'small';
  const effectiveParty = React.useMemo(() => {
    if (!isDemo) return party;
    return {
      id: 'demo-guest-self',
      name: 'Ayesha Khan (Sample)',
      partySize: Math.max(2, Number(flatBranchLanes[0]?.minSize) || 2),
      bracket: demoPrimaryBracketId,
      position: 2,
      estWaitTimeMins: 20,
      status: demoStatus === 'expired' ? 'seated' : demoStatus,
      franchiseId: targetFranchiseId || 'demo',
      createdMs: now - 11 * 60 * 1000,
      updatedMs: now - 65 * 1000
    };
  }, [isDemo, party, demoPrimaryBracketId, demoStatus, targetFranchiseId, flatBranchLanes]);

  const effectiveWaitlist = React.useMemo(() => {
    if (!isDemo) return branchWaitlist;
    if (branchWaitlist.length > 0) {
      return branchWaitlist;
    }
    const sampleItems = [];
    flatBranchLanes.forEach((lane, lIdx) => {
      if (lIdx === 0) {
        sampleItems.push(
          { id: 'demo-g1', name: 'Hamza Tariq', partySize: Number(lane.minSize) || 2, bracket: lane.id, position: 1, status: 'ready', estWaitTimeMins: 15 },
          { id: 'demo-guest-self', name: 'Ayesha Khan (Sample)', partySize: Number(lane.maxSize) || 4, bracket: lane.id, position: 2, status: demoStatus === 'ready' ? 'ready' : 'waiting', estWaitTimeMins: 20 },
          { id: 'demo-g3', name: 'Omar Farooq', partySize: Number(lane.maxSize) || 4, bracket: lane.id, position: 3, status: 'waiting', estWaitTimeMins: 25 }
        );
      } else {
        sampleItems.push(
          { id: `demo-l${lIdx}-1`, name: 'Sana Siddiqui', partySize: Number(lane.minSize) || 5, bracket: lane.id, position: 1, status: 'waiting', estWaitTimeMins: 30 },
          { id: `demo-l${lIdx}-2`, name: 'Bilal Ahmed', partySize: Number(lane.maxSize) || 8, bracket: lane.id, position: 2, status: 'waiting', estWaitTimeMins: 40 }
        );
      }
    });
    return sampleItems;
  }, [isDemo, branchWaitlist, flatBranchLanes, demoStatus]);

  // Keep partiesAhead updated live strictly within the guest's exact lane
  useEffect(() => {
    if (!effectiveParty) {
      setPartiesAhead(0);
      return;
    }
    const myLaneId = resolvePartyLaneId(effectiveParty, branchBrackets);
    const count = effectiveWaitlist.filter(item =>
      item.id !== effectiveParty.id &&
      resolvePartyLaneId(item, branchBrackets) === myLaneId &&
      (Number(item.position) || 0) < (Number(effectiveParty.position) || 0) &&
      item.status === 'waiting'
    ).length;
    setPartiesAhead(count);
  }, [effectiveParty, effectiveWaitlist, branchBrackets]);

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
    if (isDemo) {
      if (demoStatus === 'expired') {
        return { expired: true, message: 'Preview of how the automatic session-end expiration notice looks to guests.' };
      }
      return { expired: false };
    }

    if (!effectiveParty) return { expired: true, message: 'Queue pass not found or already closed.' };

    const createdMs = effectiveParty.timestamp?.toMillis 
      ? effectiveParty.timestamp.toMillis() 
      : (typeof effectiveParty.timestamp?.toDate === 'function' ? effectiveParty.timestamp.toDate().getTime() : (effectiveParty.createdMs || now));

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
    if (effectiveParty.status === 'seated') {
      const seatedMs = effectiveParty.statusUpdatedAt?.toMillis 
        ? effectiveParty.statusUpdatedAt.toMillis() 
        : (typeof effectiveParty.statusUpdatedAt?.toDate === 'function' ? effectiveParty.statusUpdatedAt.toDate().getTime() : createdMs);
      if ((now - seatedMs) > 45 * 60 * 1000) {
        return { expired: true, message: 'Your dining visit has concluded and this pass has expired.' };
      }
    }

    // 4. Cancelled or No-show: Pass expires after 15 minutes
    if (['cancelled', 'no-show'].includes(effectiveParty.status)) {
      const cancelledMs = effectiveParty.statusUpdatedAt?.toMillis 
        ? effectiveParty.statusUpdatedAt.toMillis() 
        : (typeof effectiveParty.statusUpdatedAt?.toDate === 'function' ? effectiveParty.statusUpdatedAt.toDate().getTime() : createdMs);
      if ((now - cancelledMs) > 15 * 60 * 1000) {
        return { expired: true, message: 'This waitlist spot has been closed.' };
      }
    }

    return { expired: false };
  };

  const expiration = checkExpiration();
  const activePass = effectiveParty;

  const DemoControlBar = isDemo ? (
    <div className="customer-pass-demo-bar">
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
        <span className="badge badge-primary" style={{ fontSize: '0.74rem' }}>DEMO PREVIEW MODE</span>
        <span style={{ fontSize: '0.84rem', color: 'var(--color-text-muted)' }}>
          Customer SMS Queue Pass + All Brackets View
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
        {branchList.length > 1 && (
          <select
            className="form-control"
            value={selectedDemoBranchId}
            onChange={e => {
              const nextId = e.target.value;
              setSelectedDemoBranchId(nextId);
              const found = branchList.find(f => f.id === nextId);
              if (found) setFranchise(found);
            }}
            style={{ width: 'auto', padding: '0.35rem 0.65rem', fontSize: '0.82rem' }}
          >
            {branchList.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        )}
        {[
          { key: 'waiting', label: 'Waiting' },
          { key: 'ready', label: 'Ready (5m Hold)' },
          { key: 'seated', label: 'Seated' },
          { key: 'expired', label: 'Expired' }
        ].map(st => (
          <button
            key={st.key}
            type="button"
            className={`btn ${demoStatus === st.key ? 'btn-primary' : 'btn-outline'}`}
            onClick={() => setDemoStatus(st.key)}
            style={{ padding: '0.32rem 0.7rem', fontSize: '0.78rem', borderRadius: '8px' }}
          >
            {st.label}
          </button>
        ))}
        <a href="/admin" className="btn btn-outline" style={{ padding: '0.32rem 0.7rem', fontSize: '0.78rem', borderRadius: '8px', textDecoration: 'none' }}>
          ← Admin
        </a>
      </div>
    </div>
  ) : null;

  if (expiration.expired) {
    return (
      <div className="customer-pass-wrapper">
        {DemoControlBar}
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
              Want to join today&apos;s waitlist?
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
  const createdMs = activePass.timestamp?.toMillis 
    ? activePass.timestamp.toMillis() 
    : (typeof activePass.timestamp?.toDate === 'function' ? activePass.timestamp.toDate().getTime() : (activePass.createdMs || now));
  const elapsedSecs = Math.max(0, Math.floor((now - createdMs) / 1000));
  const elapsedMins = Math.floor(elapsedSecs / 60);
  const elapsedSecsRem = elapsedSecs % 60;

  // Ready countdown (5 minutes hold window from statusUpdatedAt)
  let readyRemainingText = null;
  if (activePass.status === 'ready') {
    const updatedMs = activePass.statusUpdatedAt?.toMillis 
      ? activePass.statusUpdatedAt.toMillis() 
      : (typeof activePass.statusUpdatedAt?.toDate === 'function' ? activePass.statusUpdatedAt.toDate().getTime() : (activePass.updatedMs || now));
    const elapsedReady = Math.floor((now - updatedMs) / 1000);
    const remaining = Math.max(0, 300 - elapsedReady);
    const remMins = Math.floor(remaining / 60).toString().padStart(2, '0');
    const remSecs = (remaining % 60).toString().padStart(2, '0');
    readyRemainingText = `${remMins}:${remSecs}`;
  }

  return (
    <div className="customer-pass-wrapper">
      {DemoControlBar}

      {/* 1. Live Lineup Across ALL Brackets (First) */}
      <div className="customer-pass-board animate-fade-in">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '1rem' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 700, color: 'var(--color-text)' }}>
              Live Branch Lineup — All Party Brackets
            </h3>
            <p style={{ margin: '0.15rem 0 0', fontSize: '0.82rem', color: 'var(--color-text-muted)' }}>
              {branchName} • {effectiveWaitlist.length} {effectiveWaitlist.length === 1 ? 'party' : 'parties'} currently in line
            </p>
          </div>
          <span className="badge badge-success" style={{ fontSize: '0.74rem' }}>Live Sync</span>
        </div>

        <div
          role="note"
          aria-label="Seating Policy"
          style={{
            background: 'linear-gradient(135deg, rgba(255, 149, 0, 0.16), rgba(255, 65, 6, 0.1))',
            border: '1.5px solid rgba(255, 149, 0, 0.55)',
            borderLeft: '5px solid var(--color-primary)',
            borderRadius: '12px',
            padding: '0.9rem 1.1rem',
            marginBottom: '1.15rem',
            boxShadow: '0 4px 14px rgba(255, 107, 0, 0.12)',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.3rem'
          }}
        >
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.45rem',
            fontSize: '0.76rem',
            fontWeight: 800,
            letterSpacing: '0.06em',
            textTransform: 'uppercase',
            color: 'var(--color-primary)'
          }}>
            <span aria-hidden="true">ℹ️</span>
            <span>Seating Policy</span>
          </div>
          <p style={{
            margin: 0,
            fontSize: '0.92rem',
            fontWeight: 600,
            lineHeight: 1.55,
            color: 'var(--color-text)'
          }}>
            Guests are seated based on arrival time and suitable table availability. Parties arriving later may be seated earlier if a table appropriate for their group size becomes available first. Thank you for your patience and understanding.
          </p>
        </div>

        <div className="customer-pass-brackets-grid">
          {branchBrackets.map((b) => {
            const subLanes = getBracketEffectiveLanes(b);
            const totalBracketWaiting = subLanes.reduce(
              (sum, lane) => sum + effectiveWaitlist.filter(item => resolvePartyLaneId(item, branchBrackets) === lane.id).length,
              0
            );

            return (
              <div className="customer-pass-bracket-col" key={b.id}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--color-border)', paddingBottom: '0.6rem', marginBottom: '0.2rem' }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.96rem', color: 'var(--color-text)' }}>{b.name}</div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)' }}>{b.minSize}-{b.maxSize} Guests</div>
                  </div>
                  <span className="badge badge-warning" style={{ fontSize: '0.74rem' }}>
                    {totalBracketWaiting} waiting
                  </span>
                </div>

                {subLanes.map(lane => {
                  const laneItems = effectiveWaitlist
                    .filter(item => resolvePartyLaneId(item, branchBrackets) === lane.id)
                    .sort((a, c) => (Number(a.position) || 0) - (Number(c.position) || 0));

                  return (
                    <div key={lane.id} style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', marginTop: lane.isSubLane ? '0.55rem' : 0 }}>
                      {lane.isSubLane && (
                        <div style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: '0.28rem 0.5rem',
                          borderRadius: '6px',
                          background: 'var(--subtle-bg)',
                          borderLeft: '3px solid var(--color-primary)',
                          fontSize: '0.78rem',
                          fontWeight: 700,
                          color: 'var(--color-text)'
                        }}>
                          <span>{lane.name} ({lane.minSize}–{lane.maxSize})</span>
                          <span style={{ color: 'var(--color-text-muted)', fontWeight: 600 }}>{laneItems.length} in line</span>
                        </div>
                      )}

                      {laneItems.length === 0 ? (
                        <div style={{ padding: lane.isSubLane ? '0.6rem 0.5rem' : '1.25rem 0.5rem', textAlign: 'center', color: 'var(--color-text-muted)', fontSize: '0.82rem', fontStyle: 'italic' }}>
                          No parties currently waiting
                        </div>
                      ) : (
                        laneItems.map((item) => {
                          const isMe = item.id === activePass.id;
                          const isReady = item.status === 'ready';
                          return (
                            <div
                              key={item.id}
                              className={`customer-pass-queue-row ${isMe ? 'is-me' : ''} ${isReady ? 'is-ready' : ''}`}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', minWidth: 0, flex: 1 }}>
                                <span style={{ fontWeight: 800, fontSize: '1.08rem', color: isReady ? 'var(--color-success)' : 'var(--color-primary)', minWidth: '30px' }}>
                                  #{item.position}
                                </span>
                                {isMe ? (
                                  <div style={{ minWidth: 0 }}>
                                    <div style={{ fontWeight: 700, fontSize: '0.92rem', color: 'var(--color-text)', display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.name}</span>
                                      <span className="badge badge-primary" style={{ fontSize: '0.65rem', padding: '0.1rem 0.4rem' }}>YOU</span>
                                    </div>
                                    <div style={{ fontSize: '0.76rem', color: 'var(--color-text-muted)' }}>
                                      {item.partySize} Guests
                                    </div>
                                  </div>
                                ) : (
                                  <div className="customer-pass-blurred" aria-hidden="true" style={{ minWidth: 0 }}>
                                    <div style={{ fontWeight: 600, fontSize: '0.9rem', color: 'var(--color-text)' }}>
                                      Guest Party
                                    </div>
                                    <div style={{ fontSize: '0.76rem', color: 'var(--color-text-muted)' }}>
                                      Private Member
                                    </div>
                                  </div>
                                )}
                              </div>
                              {isMe ? (
                                <span
                                  className={`badge ${isReady ? 'badge-success' : 'badge-warning'}`}
                                  style={{ fontSize: '0.68rem', whiteSpace: 'nowrap' }}
                                >
                                  {isReady ? 'READY' : `~${item.estWaitTimeMins || 15}m`}
                                </span>
                              ) : (
                                <span
                                  aria-hidden="true"
                                  className={`badge customer-pass-blurred ${isReady ? 'badge-success' : 'badge-warning'}`}
                                  style={{ fontSize: '0.68rem', whiteSpace: 'nowrap' }}
                                >
                                  {isReady ? 'READY' : '~15m'}
                                </span>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>

      {/* 2. Customer Personal Dining Pass Card (Second) */}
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
          <h2 style={{ fontSize: '1.6rem', fontWeight: 700, color: 'var(--color-text)', margin: '0.25rem 0' }}>{activePass.name}</h2>
          <div style={{ fontSize: '0.95rem', color: 'var(--color-text-muted)' }}>
            Party of <strong>{activePass.partySize} Guests</strong>
          </div>
        </div>

        {/* State-specific Hero Cards */}
        {activePass.status === 'ready' && (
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

        {activePass.status === 'waiting' && (
          <div className="customer-queue-hero">
            <div style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '0.25rem' }}>
              Your Queue Position
            </div>
            <div className="customer-position-badge">
              #{activePass.position}
            </div>
            <div style={{ fontSize: '1.05rem', fontWeight: 600, color: partiesAhead === 0 ? 'var(--color-success)' : 'var(--color-text)', marginBottom: '1.25rem' }}>
              {partiesAhead <= 0 ? "🎉 You're next in line!" : `${partiesAhead} ${partiesAhead === 1 ? 'party' : 'parties'} ahead of you`}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', borderTop: '1px solid var(--color-border)', paddingTop: '1rem', textAlign: 'left' }}>
              <div>
                <span style={{ display: 'block', fontSize: '0.75rem', color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>Est. Total Wait</span>
                <strong style={{ fontSize: '1.05rem', color: 'var(--color-text)' }}>~{activePass.estWaitTimeMins || 15} mins</strong>
              </div>
              <div>
                <span style={{ display: 'block', fontSize: '0.75rem', color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>Time In Queue</span>
                <strong style={{ fontSize: '1.05rem', color: 'var(--color-primary)' }}>{elapsedMins}m {elapsedSecsRem.toString().padStart(2, '0')}s</strong>
              </div>
            </div>
          </div>
        )}

        {activePass.status === 'seated' && (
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

        {['cancelled', 'no-show'].includes(activePass.status) && (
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
        {activePass.status === 'waiting' && (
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
  const isDemo = searchParams.get('demo') === '1' || searchParams.get('demo') === 'true';
  const branchParam = searchParams.get('branch') || searchParams.get('franchise') || '';

  if (partyId || isDemo) {
    return <CustomerQueuePass partyId={partyId} isDemo={isDemo && !partyId} demoBranchId={branchParam} />;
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
