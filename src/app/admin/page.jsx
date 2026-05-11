"use client";
import React, { useState, useEffect } from 'react';
import { 
  signInWithEmailAndPassword, 
  onAuthStateChanged, 
  signOut 
} from 'firebase/auth';
import { initializeApp } from 'firebase/app';
import { getAuth as getSecondaryAuth, createUserWithEmailAndPassword as createSecondaryUser } from 'firebase/auth';
import { 
  collection, 
  addDoc, 
  query, 
  orderBy, 
  onSnapshot, 
  doc, 
  serverTimestamp,
  where,
  getDocs,
  writeBatch,
  getDoc,
  updateDoc,
  deleteDoc,
  setDoc
} from 'firebase/firestore';
import { auth, db, firebaseConfig } from '../../firebase';
import { 
  Users, CalendarDays, Settings, BarChart3, List, Layers, LogOut, Clock, Star, Building
} from 'lucide-react';

export default function AdminDashboard() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [activeTab, setActiveTab] = useState('reservations');
  const [authError, setAuthError] = useState('');

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      if (u) {
        try {
          const adminSnap = await getDoc(doc(db, 'admins', u.uid));
          if (adminSnap.exists()) {
            const data = adminSnap.data();
            setUser(Object.assign(u, { role: data.role || 'staff', franchiseId: data.franchiseId }));
          } else {
            // No admin document found, deny access
            await signOut(auth);
            setAuthError('Access Denied: You do not have staff or admin permissions.');
            setUser(null);
          }
        } catch(err) {
          console.error(err);
          setUser(null);
        }
      } else {
        setUser(null);
      }
      setLoading(false);
    });
    return () => unsub();
  }, []);

  const handleLogin = async (e) => {
    e.preventDefault();
    setAuthError('');
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (err) {
      console.error(err);
      setAuthError(err.message.replace('Firebase:', ''));
    }
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
      setUser(null);
    } catch (err) {
      console.error(err);
      setUser(null);
    }
  };

  if (loading) return <div>Loading...</div>;

  if (!user) {
    return (
      <div className="login-wrapper">
        <div className="login-card animate-fade-in">
          <h2 className="title-primary" style={{textAlign: 'center', marginBottom: '2rem'}}>Staff Login</h2>
          {authError && <div style={{color: 'var(--color-error)', marginBottom:'1rem', fontSize:'0.85rem', textAlign:'center'}}>{authError}</div>}
          <form onSubmit={handleLogin}>
            <div className="form-group">
              <label className="form-label">Email Address</label>
              <input type="email" required className="form-control" value={email} onChange={e=>setEmail(e.target.value)} placeholder="admin@karachixpress.com"/>
            </div>
            <div className="form-group">
              <label className="form-label">Password</label>
              <input type="password" required className="form-control" value={password} onChange={e=>setPassword(e.target.value)} placeholder="••••••••"/>
            </div>
            <button type="submit" className="btn btn-primary" style={{width: '100%', marginTop: '1rem'}}>Sign In</button>
            <p style={{textAlign: 'center', marginTop: '1rem', fontSize: '0.85rem', color: 'var(--color-text-muted)'}}>
              Secure platform. Only verified staff and super-admins can access this terminal.
            </p>
          </form>
        </div>
      </div>
    );
  }

  const renderContent = () => {
    const fId = user?.franchiseId || 'all';
    switch (activeTab) {
      case 'franchises': return <FranchisesTab />;
      case 'waitlist': return <WaitlistTab userFranchiseId={fId} />;
      case 'reservations': return <ReservationsTab userFranchiseId={fId} />;
      case 'slots': return <SlotsTab userFranchiseId={fId} />;
      case 'reporting': return <PlaceholderTab title="Reporting & Analytics" desc="View daily summaries and returning guest ratio." icon={<BarChart3 size={48} opacity={0.2}/>} />;
      case 'settings': return <SettingsTab userFranchiseId={fId} />;
      default: return null;
    }
  };

  return (
    <div className="admin-container animate-fade-in">
      <aside className="admin-sidebar">
        <div className="admin-brand" style={{flexDirection: 'column', alignItems: 'flex-start', gap: '0.25rem'}}>
          <div style={{display:'flex', alignItems:'center', gap:'0.75rem'}}>
             <img src="/logo.webp" alt="Logo" style={{height: '32px'}} />
             <span style={{fontWeight: 700, fontSize: '1.2rem', color: 'var(--color-primary)'}}>KX Admin</span>
          </div>
          <span className="badge badge-warning" style={{marginTop: '0.5rem'}}>{user.role?.toUpperCase()}</span>
        </div>
        <nav className="admin-nav">
          {user.role === 'super_admin' && (
            <button className={`admin-nav-item ${activeTab==='franchises'?'active':''}`} onClick={()=>setActiveTab('franchises')}><Building size={20}/> Franchises & Staff</button>
          )}
          <button className={`admin-nav-item ${activeTab==='reservations'?'active':''}`} onClick={()=>setActiveTab('reservations')}><CalendarDays size={20}/> Reservations</button>
          <button className={`admin-nav-item ${activeTab==='waitlist'?'active':''}`} onClick={()=>setActiveTab('waitlist')}><List size={20}/> Waitlist Overview</button>
          <button className={`admin-nav-item ${activeTab==='slots'?'active':''}`} onClick={()=>setActiveTab('slots')}><Layers size={20}/> Table Config</button>
          <button className={`admin-nav-item ${activeTab==='reporting'?'active':''}`} onClick={()=>setActiveTab('reporting')}><BarChart3 size={20}/> Reporting</button>
          <button className={`admin-nav-item ${activeTab==='settings'?'active':''}`} onClick={()=>setActiveTab('settings')}><Settings size={20}/> Settings</button>
        </nav>
        <div style={{marginTop: 'auto', padding: '1rem'}}>
          <button className="admin-nav-item" onClick={handleLogout} style={{color: 'var(--color-error)'}}>
            <LogOut size={20}/> Logout
          </button>
        </div>
      </aside>
      <main className="admin-content">
        {renderContent()}
      </main>
    </div>
  );
}

function WaitlistTab({ userFranchiseId }) {
  const [waitlist, setWaitlist] = useState({});
  const [historyList, setHistoryList] = useState([]);
  const [franchises, setFranchises] = useState([]);
  const [viewHistory, setViewHistory] = useState(false);
  const [newParty, setNewParty] = useState({ name: '', phone: '', email: '', bracket: 'small', partySize: 2, estWaitTimeMins: 15, franchiseId: '' });
  const [activeBrackets, setActiveBrackets] = useState([]);

  useEffect(() => {
    if (userFranchiseId === 'all') {
      const unsubF = onSnapshot(collection(db, 'franchises'), snap => {
        setFranchises(snap.docs.map(d => ({id: d.id, name: d.data().name})));
      });
    }

    const q = query(collection(db, 'waitlist'));
    const unsub = onSnapshot(q, (snap) => {
      const grouped = {};
      const historyArr = [];
      snap.forEach(doc => {
        const d = { id: doc.id, ...doc.data() };
        if (userFranchiseId !== 'all' && d.franchiseId !== userFranchiseId) return;
        
        if (['waiting', 'ready'].includes(d.status)) {
          const bId = d.bracket || 'small';
          if (!grouped[bId]) grouped[bId] = [];
          grouped[bId].push(d);
        } else {
          historyArr.push(d);
        }
      });
      
      for(let key in grouped) {
         grouped[key].sort((a,b) => a.position - b.position);
      }
      historyArr.sort((a,b) => b.timestamp - a.timestamp);
      setWaitlist(grouped);
      setHistoryList(historyArr);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const targetFid = userFranchiseId === 'all' ? newParty.franchiseId : userFranchiseId;
    if (!targetFid) {
       setActiveBrackets([
         { id: 'small', name: 'Small Groups', minSize: 2, maxSize: 5 },
         { id: 'large', name: 'Large Groups', minSize: 5, maxSize: 10 }
       ]);
       return;
    }
    const unsub = onSnapshot(doc(db, 'franchises', targetFid), docSnap => {
       if (docSnap.exists()) {
          const brackets = docSnap.data().partyBrackets || [
            { id: 'small', name: 'Small Groups', minSize: 2, maxSize: 5 },
            { id: 'large', name: 'Large Groups', minSize: 5, maxSize: 10 }
          ];
          setActiveBrackets(brackets);
       }
    });
    return () => unsub();
  }, [newParty.franchiseId, userFranchiseId]);

  const handleAdd = async (e) => {
    e.preventDefault();
    if (userFranchiseId === 'all' && !newParty.franchiseId) return alert('Select target branch');

    // Ensure accurate bracket binding
    const s = parseInt(newParty.partySize);
    const matchingBracket = activeBrackets.find(b => s >= Number(b.minSize) && s <= Number(b.maxSize)) || activeBrackets[0];
    const targetBracketId = matchingBracket ? matchingBracket.id : 'small';

    const position = (waitlist[targetBracketId] || []).length + 1;
    try {
      await addDoc(collection(db, 'waitlist'), {
        ...newParty,
        bracket: targetBracketId,
        position,
        status: 'waiting',
        franchiseId: userFranchiseId === 'all' ? newParty.franchiseId : userFranchiseId,
        timestamp: serverTimestamp()
      });
      setNewParty({ name: '', phone: '', email: '', bracket: targetBracketId, partySize: 2, estWaitTimeMins: 15, franchiseId: newParty.franchiseId });
    } catch(err) {
      console.error(err);
      alert('Error adding to waitlist. Setup Firebase correctly.');
    }
  };

  const updateStatus = async (party, newStatus) => {
    try {
      const batch = writeBatch(db);
      const partyRef = doc(db, 'waitlist', party.id);
      batch.update(partyRef, { status: newStatus, statusUpdatedAt: serverTimestamp() });

      // Auto-bump logic: If removing from active queue, decrement positions of everyone behind them.
      if (['seated', 'no-show', 'cancelled'].includes(newStatus) && ['waiting', 'ready'].includes(party.status)) {
        const qBehind = query(
          collection(db, 'waitlist'),
          where('bracket', '==', party.bracket)
        );
        const behindSnap = await getDocs(qBehind);
        behindSnap.forEach(d => {
          const data = d.data();
          if (['waiting', 'ready'].includes(data.status) && data.position > party.position) {
            batch.update(d.ref, { position: data.position - 1 });
          }
        });
      }

      await batch.commit();
    } catch(err) {
      console.error(err);
    }
  };

  const renderTable = (items) => (
    <div className="data-table-container">
      <table className="data-table">
        <thead>
          <tr>
            <th>Pos</th>
            <th>Name</th>
            <th>Party</th>
            <th>Phone</th>
            <th>Status</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {items.map(p => (
            <tr key={p.id}>
              <td><strong style={{fontSize: '1.2rem'}}>#{p.position}</strong></td>
              <td style={{fontWeight: 600}}>
                {p.name}
                {userFranchiseId === 'all' && <div style={{fontSize:'0.75rem', color:'var(--color-primary)', marginTop: '0.2rem'}}>📍 {franchises.find(f => f.id === p.franchiseId)?.name || (p.franchiseId === 'hq' ? 'All Branches' : 'HQ')}</div>}
              </td>
              <td>{p.partySize} Guests</td>
              <td>{p.phone}</td>
              <td>
                <span className={`badge ${p.status === 'ready' ? 'badge-success' : 'badge-warning'}`}>
                  {p.status}
                </span>
              </td>
              <td style={{display: 'flex', gap: '0.5rem'}}>
                {p.status === 'waiting' && <button className="action-btn action-seat" style={{background: 'var(--color-primary)'}} onClick={()=>updateStatus(p, 'ready')}>Ready</button>}
                {p.status === 'ready' && <button className="action-btn action-seat" onClick={()=>updateStatus(p, 'seated')}>Seat</button>}
                <button className="action-btn action-cancel" onClick={()=>updateStatus(p, 'no-show')}>No Show</button>
              </td>
            </tr>
          ))}
          {items.length === 0 && <tr><td colSpan="6" style={{textAlign: 'center', color: 'var(--color-text-muted)'}}>No parties in queue.</td></tr>}
        </tbody>
      </table>
    </div>
  );

  return (
    <div>
      <div className="dashboard-header">
        <h1 className="dashboard-title">Waitlist Management</h1>
        <div style={{display:'flex', alignItems: 'center', gap: '1rem'}}>
          <button className={`btn ${!viewHistory ? 'btn-primary' : 'btn-outline'}`} onClick={()=>setViewHistory(false)}>Active Queue</button>
          <button className={`btn ${viewHistory ? 'btn-primary' : 'btn-outline'}`} onClick={()=>setViewHistory(true)}>Backend History</button>
        </div>
      </div>
      
      {!viewHistory ? (
      <>
      <form className="add-panel" onSubmit={handleAdd} style={{display: 'flex', flexWrap: 'wrap', gap: '1rem', alignItems: 'end'}}>
        <div className="form-group" style={{margin: 0, flex: '1 1 150px'}}>
          <label className="form-label">Customer Name</label>
          <input type="text" required className="form-control" value={newParty.name} onChange={e=>setNewParty({...newParty, name:e.target.value})} placeholder="Walk-in Name" />
        </div>
        <div className="form-group" style={{margin: 0, flex: '1 1 150px'}}>
          <label className="form-label">Phone Num</label>
          <input type="tel" required className="form-control" value={newParty.phone} onChange={e=>setNewParty({...newParty, phone:e.target.value})} placeholder="+1..." />
        </div>
        
        {userFranchiseId === 'all' && (
        <div className="form-group" style={{margin: 0, flex: '1 1 150px'}}>
          <label className="form-label">Branch Assign</label>
          <select className="form-control" value={newParty.franchiseId} onChange={e=>setNewParty({...newParty, franchiseId: e.target.value})}>
            <option value="">Select Branch...</option>
            {franchises.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </div>
        )}

        <div className="form-group" style={{margin: 0, flex: '1 1 150px'}}>
          <label className="form-label">Wait Time</label>
          <select className="form-control" value={newParty.estWaitTimeMins} onChange={e=>setNewParty({...newParty, estWaitTimeMins: parseInt(e.target.value)})}>
            <option value={15}>15 mins</option>
            <option value={30}>30 mins</option>
            <option value={45}>45 mins</option>
            <option value={60}>60 mins</option>
            <option value={90}>1 hr 30m</option>
            <option value={120}>2 hours</option>
          </select>
        </div>
        <div className="form-group" style={{margin: 0, flex: '1 1 150px'}}>
          <label className="form-label">Group Size</label>
          <select className="form-control" value={newParty.partySize} onChange={e=>{
            const s = parseInt(e.target.value);
            const matchingBracket = activeBrackets.find(b => s >= b.minSize && s <= b.maxSize) || activeBrackets[0];
            setNewParty({...newParty, partySize: s, bracket: matchingBracket ? matchingBracket.id : 'small'});
          }}>
            {Array.from({length: 19}, (_, i) => i + 2).map(s=><option key={s} value={s}>{s} People</option>)}
          </select>
        </div>
        <button type="submit" className="btn btn-primary" style={{height: 'fit-content'}}>Add Walk-in</button>
      </form>

      <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(350px, 1fr))', gap: '2rem'}}>
        {activeBrackets.map(b => (
          <div key={b.id}>
            <h3 className="title-primary" style={{fontSize: '1.25rem', marginBottom: '1rem'}}>{b.name} ({b.minSize}-{b.maxSize})</h3>
            {renderTable(waitlist[b.id] || [])}
          </div>
        ))}
      </div>
      </>
      ) : (
        <div>
          <h3 className="title-primary" style={{fontSize: '1.25rem', marginBottom: '1rem'}}>Historical Metrics</h3>
          <div className="data-table-container">
            <table className="data-table">
              <thead><tr><th>Name</th><th>Party</th><th>Committed Wait</th><th>Actual Duration</th><th>Final Status</th></tr></thead>
              <tbody>
                {historyList.map(h => {
                  let start = h.timestamp?.toMillis ? h.timestamp.toMillis() : Date.now();
                  let end = h.statusUpdatedAt?.toMillis ? h.statusUpdatedAt.toMillis() : Date.now();
                  let diffMins = Math.floor((end - start) / 60000);
                  return (
                    <tr key={h.id}>
                      <td style={{fontWeight: 600}}>
                        {h.name}
                        {userFranchiseId === 'all' && <div style={{fontSize:'0.75rem', color:'var(--color-primary)'}}>{franchises.find(f => f.id === h.franchiseId)?.name || (h.franchiseId === 'hq' ? 'All Branches' : 'HQ')}</div>}
                      </td>
                      <td>{h.partySize}</td>
                      <td>{h.estWaitTimeMins || 15} mins</td>
                      <td><strong>{diffMins} mins</strong></td>
                      <td><span className={`badge ${h.status === 'seated' ? 'badge-success' : 'badge-error'}`}>{h.status}</span></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function ReservationsTab({ userFranchiseId }) {
  const [reservations, setReservations] = useState([]);
  const [returningIds, setReturningIds] = useState(new Set());
  const [franchises, setFranchises] = useState([]);
  const [myFranchiseDoc, setMyFranchiseDoc] = useState(null);
  
  // Modal state
  const [acceptTarget, setAcceptTarget] = useState(null);
  const [tableAssigned, setTableAssigned] = useState('');

  useEffect(() => {
    if (userFranchiseId === 'all') {
      const unsubF = onSnapshot(collection(db, 'franchises'), snap => {
        setFranchises(snap.docs.map(d => ({id: d.id, name: d.data().name})));
      });
    } else {
      const unsubMyF = onSnapshot(doc(db, 'franchises', userFranchiseId), snap => {
        if (snap.exists()) setMyFranchiseDoc({ id: snap.id, ...snap.data() });
      });
    }

    // 1. Snapshot reservations sorted by timestamp
    const q = query(collection(db, 'reservations'), orderBy('timestamp', 'desc'));
    const unsub = onSnapshot(q, (snap) => {
      const arr = [];
      snap.forEach(doc => {
        const d = { id: doc.id, ...doc.data() };
        if (userFranchiseId !== 'all' && d.franchiseId !== userFranchiseId) return;
        arr.push(d);
      });
      setReservations(arr);
    });

    // 2. Fetch all successful past bookings to calculate 'returning guests' set.
    // In production we'd do a grouped query, but for simple app grabbing confirmed instances IDs into a set.
    const fetchReturning = async () => {
      try {
        const retQ = query(collection(db, 'reservations'), where('status', '==', 'confirmed'));
        const docsSnap = await getDocs(retQ);
        const userCounts = {};
        docsSnap.forEach(d => {
           const data = d.data();
           if (userFranchiseId !== 'all' && data.franchiseId !== userFranchiseId) return;
           let uid = data.userId;
           userCounts[uid] = (userCounts[uid] || 0) + 1;
        });
        const returningSet = new Set(Object.keys(userCounts).filter(k => userCounts[k] >= 1));
        setReturningIds(returningSet);
      } catch (err) {
        console.error(err);
      }
    };
    fetchReturning();

    return () => unsub();
  }, []);

  const initiateAccept = (res) => {
    setAcceptTarget(res);
    setTableAssigned('');
  };

  const confirmAccept = async () => {
    if(!tableAssigned) return alert('Please assign a table number to block capacity.');
    try {
      await updateDoc(doc(db, 'reservations', acceptTarget.id), { 
        status: 'confirmed', 
        table: tableAssigned 
      });
      setAcceptTarget(null);
    } catch(err) {
      console.error(err);
      alert('Error assigning table.');
    }
  };

  const updateStatus = async (id, status) => {
    try {
      await updateDoc(doc(db, 'reservations', id), { status });
    } catch(err) {
      console.error(err);
    }
  };

  const renderBadge = (status) => {
    switch(status) {
      case 'pending': return <span className="badge badge-warning">Pending Review</span>;
      case 'confirmed': return <span className="badge badge-primary">Confirmed</span>;
      case 'seated': return <span className="badge badge-success">Seated</span>;
      default: return <span className="badge badge-error">{status}</span>;
    }
  }

  const toggleAutoAccept = async () => {
    if (!myFranchiseDoc) return;
    try {
      await updateDoc(doc(db, 'franchises', myFranchiseDoc.id), {
        autoAcceptReservations: !myFranchiseDoc.autoAcceptReservations
      });
    } catch(err) {
      console.error(err);
    }
  };

  return (
    <div>
      <div className="dashboard-header" style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center'}}>
        <h1 className="dashboard-title">Reservation Requests</h1>
        {myFranchiseDoc && (
          <div style={{display: 'flex', alignItems: 'center', gap: '0.5rem'}}>
            <span style={{fontWeight: 600, color: 'var(--color-text-muted)'}}>Auto-Accept Reservations:</span>
            <button onClick={toggleAutoAccept} className={`btn ${myFranchiseDoc.autoAcceptReservations ? 'btn-primary' : 'btn-outline'}`} style={{padding: '0.4rem 1rem'}}>
              {myFranchiseDoc.autoAcceptReservations ? 'ON' : 'OFF'}
            </button>
          </div>
        )}
      </div>

      <div className="data-table-container relative">
        <table className="data-table">
          <thead>
            <tr>
              <th>Ref</th>
              <th>Customer</th>
              <th>Date & Time</th>
              <th>Party</th>
              <th>Table</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {reservations.map(r => {
              const returning = returningIds.has(r.userId);
              return (
                <tr key={r.id} style={{background: r.status === 'pending' ? 'rgba(230,119,0,0.03)' : 'transparent'}}>
                  <td style={{fontFamily: 'monospace', fontWeight: 'bold'}}>{r.bookingRef}</td>
                  <td>
                    <div style={{fontWeight: 600, display:'flex', alignItems:'center', gap:'0.25rem'}}>
                      {r.name}
                      {returning && <Star size={14} color="var(--color-secondary)" fill="var(--color-secondary)" title="Returning Customer"/>}
                    </div>
                    {userFranchiseId === 'all' && <div style={{fontSize: '0.75rem', color: 'var(--color-primary)'}}>📍 {franchises.find(f => f.id === r.franchiseId)?.name || (r.franchiseId === 'hq' ? 'All Branches' : 'HQ')}</div>}
                    <div style={{fontSize: '0.8rem', color: 'var(--color-text-muted)'}}>{r.email}</div>
                  </td>
                  <td>
                    <div>{r.date}</div>
                    <strong style={{color: 'var(--color-primary)'}}>{r.time}</strong>
                  </td>
                  <td>{r.partySize} Guests</td>
                  <td>
                    {r.table ? <strong>T-{r.table}</strong> : <span style={{color:'var(--color-text-muted)'}}>--</span>}
                  </td>
                  <td>{renderBadge(r.status)}</td>
                  <td style={{display: 'flex', gap: '0.5rem'}}>
                    {r.status === 'pending' && (
                      <>
                        <button className="action-btn action-seat" style={{background:'var(--color-primary)'}} onClick={()=>initiateAccept(r)}>Accept & Assign</button>
                        <button className="action-btn action-cancel" onClick={()=>updateStatus(r.id, 'declined')}>Decline</button>
                      </>
                    )}
                    {r.status === 'confirmed' && (
                      <>
                        <button className="action-btn action-seat" onClick={()=>updateStatus(r.id, 'seated')}>Seat</button>
                        <button className="action-btn action-cancel" onClick={()=>updateStatus(r.id, 'no-show')}>No Show</button>
                      </>
                    )}
                  </td>
                </tr>
              )
            })}
            {reservations.length === 0 && <tr><td colSpan="7" style={{textAlign: 'center', color: 'var(--color-text-muted)'}}>No requests found.</td></tr>}
          </tbody>
        </table>
      </div>

      {acceptTarget && (
        <div style={{
          position:'fixed', top:0, left:0, right:0, bottom:0, background:'rgba(0,0,0,0.5)', 
          display:'flex', alignItems:'center', justifyContent:'center', zIndex: 999
        }}>
          <div className="booking-card animate-fade-in" style={{width: 400, padding: '2rem'}}>
            <h3 className="title-primary" style={{fontSize:'1.5rem', marginBottom:'1rem'}}>Assign Table</h3>
            <p style={{marginBottom:'1rem', color:'var(--color-text-muted)', fontSize:'0.9rem'}}>
              You are accepting the reservation for <strong>{acceptTarget.name}</strong> ({acceptTarget.partySize} Guests) at {acceptTarget.time}. Please assign an available table to block capacity.
            </p>
            <div className="form-group">
              <label className="form-label">Table Number/Zone</label>
              <input type="text" autoFocus className="form-control" placeholder="e.g. 12, P1, VIP" value={tableAssigned} onChange={e=>setTableAssigned(e.target.value)} />
            </div>
            <div style={{display:'flex', gap:'1rem', justifyContent:'flex-end'}}>
              <button className="btn btn-outline" onClick={()=>setAcceptTarget(null)}>Cancel</button>
              <button className="btn btn-primary" onClick={confirmAccept}>Confirm & Block Slot</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SlotsTab({ userFranchiseId }) {
  const [slots, setSlots] = useState([]);
  const [franchises, setFranchises] = useState([]);
  const [newSlot, setNewSlot] = useState({ date: new Date().toISOString().split('T')[0], startTime: '09:00', endTime: '18:00', capacities: {}, franchiseId: '' });
  const [activeBrackets, setActiveBrackets] = useState([]);

  useEffect(() => {
    if (userFranchiseId === 'all') {
      const unsubF = onSnapshot(collection(db, 'franchises'), snap => {
        setFranchises(snap.docs.map(d => ({id: d.id, ...d.data()})));
      });
    }

    const q = query(collection(db, 'slots'));
    const unsub = onSnapshot(q, (snap) => {
      const arr = [];
      snap.forEach(doc => {
        const d = { id: doc.id, ...doc.data() };
        if (userFranchiseId !== 'all' && d.franchiseId !== userFranchiseId) return;
        arr.push(d);
      });
      // Sort locally: date then time
      arr.sort((a,b) => {
        if(a.date !== b.date) return a.date > b.date ? 1 : -1;
        return a.time > b.time ? 1 : -1;
      });
      setSlots(arr);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const targetFid = userFranchiseId === 'all' ? newSlot.franchiseId : userFranchiseId;
    if (!targetFid) {
       setActiveBrackets([]);
       return;
    }
    const unsub = onSnapshot(doc(db, 'franchises', targetFid), docSnap => {
       if (docSnap.exists()) {
          const brackets = docSnap.data().partyBrackets || [];
          setActiveBrackets(brackets);
          const initCap = {};
          brackets.forEach(b => initCap[b.id] = newSlot.capacities[b.id] || 5);
          setNewSlot(prev => ({...prev, capacities: initCap}));
       }
    });
    return () => unsub();
  }, [newSlot.franchiseId, userFranchiseId]);

  const handleBulkAdd = async (e) => {
    e.preventDefault();
    if (!newSlot.date || !newSlot.startTime || !newSlot.endTime) return alert("Fill all fields");
    if (userFranchiseId === 'all' && !newSlot.franchiseId) return alert("Select a target branch for these slots!");

    const [startH, startM] = newSlot.startTime.split(':').map(Number);
    const [endH, endM] = newSlot.endTime.split(':').map(Number);
    let currentMins = startH * 60 + startM;
    const finalMins = endH * 60 + endM;

    if (currentMins >= finalMins) return alert("End time must be after Start time");

    try {
      const batchList = [];
      while (currentMins < finalMins) {
        const h = Math.floor(currentMins / 60).toString().padStart(2, '0');
        const m = (currentMins % 60).toString().padStart(2, '0');
        
        const processedCaps = {};
        for(const bId in newSlot.capacities) {
            processedCaps[bId] = parseInt(newSlot.capacities[bId] || 0);
        }

        batchList.push({
          date: newSlot.date,
          time: `${h}:${m}`,
          capacities: processedCaps,
          franchiseId: userFranchiseId === 'all' ? newSlot.franchiseId : userFranchiseId
        });
        currentMins += 90;
      }
      
      const batch = writeBatch(db);
      batchList.forEach(slotData => {
         const ref = doc(collection(db, 'slots'));
         batch.set(ref, slotData);
      });
      await batch.commit();

    } catch (err) {
      console.error(err);
      alert('Error saving bulk slots: ' + err.message);
    }
  };

  const removeSlot = async (id) => {
    try {
      await deleteDoc(doc(db, 'slots', id));
    } catch(err) {
      console.error(err);
    }
  };

  return (
    <div>
      <div className="dashboard-header">
        <h1 className="dashboard-title">Slot Capacity Configuration</h1>
        <div style={{color: 'var(--color-text-muted)'}}>Manage Table Availabilities</div>
      </div>
      
      <form className="add-panel" onSubmit={handleBulkAdd} style={{display: 'flex', flexWrap: 'wrap', gap: '1rem', alignItems: 'end'}}>
        <div className="form-group" style={{margin: 0}}>
          <label className="form-label">Date</label>
          <input type="date" required className="form-control" value={newSlot.date} onChange={e=>setNewSlot({...newSlot, date:e.target.value})} />
        </div>
        <div className="form-group" style={{margin: 0}}>
          <label className="form-label">Start Time</label>
          <input type="time" required className="form-control" value={newSlot.startTime} onChange={e=>setNewSlot({...newSlot, startTime:e.target.value})} />
        </div>
        <div className="form-group" style={{margin: 0}}>
          <label className="form-label">End Time</label>
          <input type="time" required className="form-control" value={newSlot.endTime} onChange={e=>setNewSlot({...newSlot, endTime:e.target.value})} />
        </div>
        {userFranchiseId === 'all' && (
          <div className="form-group" style={{margin: 0}}>
            <label className="form-label">Branch Assign</label>
            <select className="form-control" value={newSlot.franchiseId} onChange={e=>setNewSlot({...newSlot, franchiseId: e.target.value})}>
              <option value="">Select Branch...</option>
              {franchises.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </div>
        )}
        {activeBrackets.length > 0 ? activeBrackets.map(b => (
          <div className="form-group" style={{margin: 0, minWidth: '100px'}} key={b.id}>
            <label className="form-label">{b.name} Cap</label>
            <input type="number" min="0" required className="form-control" value={newSlot.capacities[b.id] || ''} onChange={e => setNewSlot(s => ({...s, capacities: {...s.capacities, [b.id]: e.target.value}}))} />
          </div>
        )) : (
          <div style={{color: 'var(--color-warning)', paddingBottom: '0.5rem'}}>Select branch with active brackets.</div>
        )}
        <button type="submit" className="btn btn-primary" style={{height: 'fit-content'}}>Bulk Generate (90m)</button>
      </form>

      <div className="data-table-container">
        <table className="data-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Time</th>
              {userFranchiseId === 'all' && <th>Branch</th>}
              <th>Capacity Allocations</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {slots.map(s => {
               const bName = franchises.find(f => f.id === s.franchiseId)?.name || s.franchiseId;
               return (
                 <tr key={s.id}>
                   <td><strong>{s.date}</strong></td>
                   <td>{s.time}</td>
                   {userFranchiseId === 'all' && <td>{bName}</td>}
                   <td>
                     {s.capacities && Object.entries(s.capacities).map(([k,v]) => {
                        const bracketName = activeBrackets.find(b => b.id === k)?.name || k.split('_')[1] || 'Group';
                        return <div key={k}>{bracketName}: <strong>{v}</strong> Tables</div>
                     })}
                     {s.capSmall !== undefined && <div>Small: <strong>{s.capSmall}</strong> Tables</div>}
                     {s.capLarge !== undefined && <div>Large: <strong>{s.capLarge}</strong> Tables</div>}
                   </td>
                   <td>
                     <button className="action-btn action-cancel" onClick={()=>removeSlot(s.id)}>Remove</button>
                   </td>
                 </tr>
               )
             })}
            {slots.length === 0 && <tr><td colSpan="6" style={{textAlign: 'center', color: 'var(--color-text-muted)'}}>No slots generated. Customers will have no booking options.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function FranchisesTab() {
  const [franchises, setFranchises] = useState([]);
  const [staff, setStaff] = useState([]);
  const [loading, setLoading] = useState(true);
  
  const [showAddFranchise, setShowAddFranchise] = useState(false);
  const [newFranchise, setNewFranchise] = useState({ name: '', location: '', phone: '', email: '' });
  
  const [showAddStaff, setShowAddStaff] = useState(false);
  const [newStaff, setNewStaff] = useState({ email: '', password: '', role: 'franchise_owner', franchiseId: '' });

  useEffect(() => {
    const unsubF = onSnapshot(collection(db, 'franchises'), snap => {
      setFranchises(snap.docs.map(d => ({id: d.id, ...d.data()})));
      setLoading(false);
    });
    const unsubS = onSnapshot(collection(db, 'admins'), snap => {
      setStaff(snap.docs.map(d => ({id: d.id, ...d.data()})));
    });
    return () => { unsubF(); unsubS(); };
  }, []);

  const handleSaveFranchise = async (e) => {
    e.preventDefault();
    if(!newFranchise.name) return;
    try {
      if (newFranchise.id) {
        await updateDoc(doc(db, 'franchises', newFranchise.id), {
          name: newFranchise.name,
          location: newFranchise.location,
          phone: newFranchise.phone || '',
          email: newFranchise.email || ''
        });
      } else {
        await addDoc(collection(db, 'franchises'), {
          ...newFranchise,
          createdAt: serverTimestamp()
        });
      }
      setNewFranchise({name: '', location: '', phone: '', email: ''});
      setShowAddFranchise(false);
    } catch(err) {
      console.error(err);
      alert('Failed to save franchise');
    }
  };

  const handleAddStaff = async (e) => {
    e.preventDefault();
    if(!newStaff.email || !newStaff.password || !newStaff.franchiseId) return alert('Fill all required fields');
    
    try {
      // Create a secondary app to avoid logging out the super_admin
      const secondaryApp = initializeApp(firebaseConfig, "SecondaryApp" + Math.random());
      const secondaryAuth = getSecondaryAuth(secondaryApp);
      
      const userCred = await createSecondaryUser(secondaryAuth, newStaff.email, newStaff.password);
      
      await setDoc(doc(db, 'admins', userCred.user.uid), {
        email: newStaff.email,
        role: newStaff.role,
        franchiseId: newStaff.franchiseId,
        createdAt: serverTimestamp()
      });
      
      // Cleanup auth instance
      await secondaryAuth.signOut();
      
      setNewStaff({ email: '', password: '', role: 'franchise_owner', franchiseId: '' });
      setShowAddStaff(false);
      alert('Staff created successfully.');
    } catch(err) {
      console.error(err);
      alert('Failed to add staff: ' + err.message);
    }
  };

  if (loading) return <div>Loading...</div>;

  return (
    <div className="animate-fade-in">
      <div className="dashboard-header">
        <h2 className="dashboard-title">System Franchises</h2>
        <div style={{display:'flex', gap:'1rem'}}>
          <button className="btn btn-outline" onClick={() => setShowAddStaff(!showAddStaff)}>+ Add Staff</button>
          <button className="btn btn-primary" onClick={() => {
            setNewFranchise({name: '', location: '', phone: '', email: ''});
            setShowAddFranchise(!showAddFranchise);
          }}>+ Add Franchise</button>
        </div>
      </div>

      {showAddFranchise && (
        <div className="add-panel" style={{gridTemplateColumns: '1fr 1fr 1fr 1fr auto'}}>
          <div className="form-group" style={{marginBottom: 0}}>
            <label className="form-label">Branch Name</label>
            <input type="text" className="form-control" placeholder="e.g. Clifton Branch" value={newFranchise.name} onChange={e=>setNewFranchise({...newFranchise, name: e.target.value})}/>
          </div>
          <div className="form-group" style={{marginBottom: 0}}>
            <label className="form-label">Location/Address</label>
            <input type="text" className="form-control" placeholder="e.g. Block 4, Clifton" value={newFranchise.location} onChange={e=>setNewFranchise({...newFranchise, location: e.target.value})}/>
          </div>
          <div className="form-group" style={{marginBottom: 0}}>
            <label className="form-label">Contact Phone</label>
            <input type="text" className="form-control" placeholder="e.g. 0300-123... " value={newFranchise.phone} onChange={e=>setNewFranchise({...newFranchise, phone: e.target.value})}/>
          </div>
          <div className="form-group" style={{marginBottom: 0}}>
            <label className="form-label">Contact Email</label>
            <input type="email" className="form-control" placeholder="e.g. info@kx.com" value={newFranchise.email} onChange={e=>setNewFranchise({...newFranchise, email: e.target.value})}/>
          </div>
          <button className="btn btn-primary" onClick={handleSaveFranchise}>{newFranchise.id ? 'Update Branch' : 'Save Branch'}</button>
        </div>
      )}

      {showAddStaff && (
        <div className="add-panel" style={{gridTemplateColumns: '1fr 1fr 1fr 1fr auto'}}>
          <div className="form-group" style={{marginBottom: 0}}>
            <label className="form-label">Staff Email</label>
            <input type="email" className="form-control" value={newStaff.email} onChange={e=>setNewStaff({...newStaff, email: e.target.value})}/>
          </div>
          <div className="form-group" style={{marginBottom: 0}}>
            <label className="form-label">Temp Password</label>
            <input type="password" className="form-control" value={newStaff.password} onChange={e=>setNewStaff({...newStaff, password: e.target.value})}/>
          </div>
          <div className="form-group" style={{marginBottom: 0}}>
            <label className="form-label">Role</label>
            <select className="form-control" value={newStaff.role} onChange={e=>setNewStaff({...newStaff, role: e.target.value})}>
              <option value="staff">Branch Staff</option>
              <option value="franchise_owner">Franchise Owner</option>
              <option value="super_admin">Super Admin</option>
            </select>
          </div>
          <div className="form-group" style={{marginBottom: 0}}>
            <label className="form-label">Assign Branch</label>
            <select className="form-control" value={newStaff.franchiseId} onChange={e=>setNewStaff({...newStaff, franchiseId: e.target.value})}>
              <option value="">Select Branch...</option>
              <option value="all">Global (All Branches)</option>
              {franchises.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </div>
          <button className="btn btn-primary" onClick={handleAddStaff}>Create Auth</button>
        </div>
      )}

      <div style={{display:'grid', gridTemplateColumns:'1fr 1fr', gap:'2rem'}}>
        {/* Branches List */}
        <div>
           <h3 className="title-primary" style={{fontSize: '1.2rem', marginBottom: '1rem'}}>Active Branches ({franchises.length})</h3>
           <div className="data-table-container" style={{overflowX: 'auto'}}>
             <table className="data-table" style={{whiteSpace: 'nowrap'}}>
               <thead><tr><th>Branch</th><th>Location</th><th>Phone</th><th>Email</th><th>Actions</th></tr></thead>
               <tbody>
                 {franchises.map(f => (
                   <tr key={f.id}>
                     <td style={{fontWeight: 600}}>{f.name}</td>
                     <td>{f.location}</td>
                     <td>{f.phone || '-'}</td>
                     <td>{f.email || '-'}</td>
                     <td>
                        <button className="action-btn action-seat" style={{background: 'var(--color-primary)'}} onClick={() => {
                           setNewFranchise(f);
                           setShowAddFranchise(true);
                           window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}>Edit</button>
                     </td>
                   </tr>
                 ))}
               </tbody>
             </table>
           </div>
        </div>

        {/* Staff List */}
        <div>
           <h3 className="title-primary" style={{fontSize: '1.2rem', marginBottom: '1rem'}}>System Access Directory</h3>
           <div className="data-table-container">
             <table className="data-table">
               <thead><tr><th>Account</th><th>Role</th><th>Branch Access</th></tr></thead>
               <tbody>
                 {staff.map(s => {
                   const branch = franchises.find(f => f.id === s.franchiseId);
                   return (
                     <tr key={s.id}>
                       <td>{s.email}</td>
                       <td><span className={`badge ${s.role === 'super_admin' ? 'badge-primary' : (s.role === 'franchise_owner' ? 'badge-success' : '')}`}>{s.role?.replace('_', ' ')}</span></td>
                       <td>{branch ? branch.name : s.franchiseId}</td>
                     </tr>
                   );
                 })}
               </tbody>
             </table>
           </div>
        </div>
      </div>
    </div>
  );
}

function SettingsTab({ userFranchiseId }) {
  const [franchises, setFranchises] = useState([]);
  const [selectedBranchId, setSelectedBranchId] = useState(userFranchiseId === 'all' ? '' : userFranchiseId);
  const [brackets, setBrackets] = useState([]);
  const [notifs, setNotifs] = useState({ emailEnabled: true, smsEnabled: true });
  const [customMessage, setCustomMessage] = useState("");
  const [globalLinks, setGlobalLinks] = useState({ terms: '', policies: '', cancel: '' });
  
  useEffect(() => {
    if (userFranchiseId === 'all') {
      const unsub = onSnapshot(collection(db, 'franchises'), snap => {
        setFranchises(snap.docs.map(d => ({id: d.id, ...d.data()})));
      });
      return () => unsub();
    }
  }, [userFranchiseId]);

  useEffect(() => {
    if (!selectedBranchId && userFranchiseId === 'all') {
      setBrackets([]);
      return;
    }
    const branchToFetch = userFranchiseId === 'all' ? selectedBranchId : userFranchiseId;
    const unsub = onSnapshot(doc(db, 'franchises', branchToFetch), docSnap => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        setBrackets(data.partyBrackets || []);
        if (data.notificationSettings) setNotifs(data.notificationSettings);
        else setNotifs({ emailEnabled: true, smsEnabled: true });
        setCustomMessage(data.customMessage || "");
        if (branchToFetch === 'hq') {
          setGlobalLinks(data.globalLinks || { terms: '', policies: '', cancel: '' });
        }
      }
    });
    return () => unsub();
  }, [selectedBranchId, userFranchiseId]);

  const saveBrackets = async () => {
    try {
      const target = userFranchiseId === 'all' ? selectedBranchId : userFranchiseId;
      const updateData = {
        partyBrackets: brackets,
        notificationSettings: notifs,
        customMessage: customMessage
      };
      if (target === 'hq') {
        updateData.globalLinks = globalLinks;
      }
      await updateDoc(doc(db, 'franchises', target), updateData);
      alert('Settings saved successfully!');
    } catch(err) {
      console.error(err);
      alert('Error saving brackets');
    }
  };

  const addBracket = () => {
    setBrackets([...brackets, { id: 'br_' + Date.now(), name: 'New Bracket', minSize: 1, maxSize: 5, advancePrice: 50 }]);
  };

  const updateBracket = (id, key, val) => {
    setBrackets(brackets.map(b => b.id === id ? { ...b, [key]: key === 'name' ? val : Number(val) } : b));
  };
  
  const removeBracket = (id) => {
    setBrackets(brackets.filter(b => b.id !== id));
  };

  return (
    <div>
      <div className="dashboard-header">
        <h1 className="dashboard-title">System Settings</h1>
        <p style={{color: 'var(--color-text-muted)'}}>Manage Franchise Party Brackets and Pricing Engine.</p>
      </div>

      <div className="data-table-container relative" style={{padding: '2rem'}}>
        {userFranchiseId === 'all' && (
          <div style={{marginBottom: '2rem', maxWidth: '400px'}}>
             <label className="form-label">Select Branch to Configure</label>
             <select className="form-control" value={selectedBranchId} onChange={(e) => setSelectedBranchId(e.target.value)}>
               <option value="">-- Select Branch --</option>
               <option value="hq">HQ / Global Website Settings</option>
               {franchises.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
             </select>
          </div>
        )}

        {(selectedBranchId || userFranchiseId !== 'all') ? (
          <div>
            <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem'}}>
              <h3 className="title-primary" style={{fontSize: '1.2rem'}}>Party Size Brackets</h3>
              <button className="btn btn-outline" onClick={addBracket}>+ Add Bracket</button>
            </div>
            
            <div style={{display: 'flex', flexDirection: 'column', gap: '1rem', marginBottom: '2rem'}}>
              {brackets.map((b, i) => (
                <div key={b.id} style={{display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr auto', gap: '1rem', alignItems: 'end', background: 'var(--color-surface)', padding: '1rem', borderRadius: '8px', border: '1px solid var(--color-border)'}}>
                  <div>
                    <label className="form-label" style={{fontSize: '0.8rem'}}>Bracket Name</label>
                    <input type="text" className="form-control" value={b.name} onChange={e => updateBracket(b.id, 'name', e.target.value)} />
                  </div>
                  <div>
                    <label className="form-label" style={{fontSize: '0.8rem'}}>Min Size</label>
                    <input type="number" className="form-control" value={b.minSize} onChange={e => updateBracket(b.id, 'minSize', e.target.value)} />
                  </div>
                  <div>
                    <label className="form-label" style={{fontSize: '0.8rem'}}>Max Size</label>
                    <input type="number" className="form-control" value={b.maxSize} onChange={e => updateBracket(b.id, 'maxSize', e.target.value)} />
                  </div>
                  <div>
                    <label className="form-label" style={{fontSize: '0.8rem'}}>Advance ($)</label>
                    <input type="number" className="form-control" value={b.advancePrice} onChange={e => updateBracket(b.id, 'advancePrice', e.target.value)} />
                  </div>
                  <button className="btn btn-outline" style={{borderColor: 'var(--color-error)', color: 'var(--color-error)'}} onClick={() => removeBracket(b.id)}>Remove</button>
                </div>
              ))}
              {brackets.length === 0 && <p style={{color: 'var(--color-text-muted)'}}>No brackets defined. Please add one.</p>}
            </div>
            <div style={{marginTop: '3rem'}}>
              <h3 className="title-primary" style={{fontSize: '1.2rem', marginBottom: '1rem'}}>Notification Settings</h3>
              <div style={{display: 'flex', gap: '2rem', marginBottom: '2rem'}}>
                <label style={{display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer'}}>
                  <input type="checkbox" checked={notifs.emailEnabled} onChange={e => setNotifs({...notifs, emailEnabled: e.target.checked})} style={{width: '1.2rem', height: '1.2rem', accentColor: 'var(--color-primary)'}} />
                  <span style={{color: 'var(--color-text)'}}>Email Notifications</span>
                </label>
                <label style={{display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer'}}>
                  <input type="checkbox" checked={notifs.smsEnabled} onChange={e => setNotifs({...notifs, smsEnabled: e.target.checked})} style={{width: '1.2rem', height: '1.2rem', accentColor: 'var(--color-primary)'}} />
                  <span style={{color: 'var(--color-text)'}}>SMS Notifications</span>
                </label>
              </div>
              
              <div className="form-group" style={{maxWidth: '600px', marginTop: '1.5rem'}}>
                <label className="form-label" style={{display: 'flex', justifyContent: 'space-between'}}>
                  <span>Custom Customer Message (Optional)</span>
                  <span style={{fontSize: '0.8rem', color: 'var(--color-text-muted)'}}>Added to Customer Confirmation Emails</span>
                </label>
                <textarea 
                  className="form-control" 
                  rows="4" 
                  placeholder="e.g. We look forward to hosting you! Please note parking is available at the rear..."
                  value={customMessage}
                  onChange={e => setCustomMessage(e.target.value)}
                  style={{resize: 'vertical'}}
                />
              </div>
            </div>

            {(userFranchiseId === 'all' && selectedBranchId === 'hq') && (
              <div style={{marginTop: '3rem', marginBottom: '3rem'}}>
                <h3 className="title-primary" style={{fontSize: '1.2rem', marginBottom: '1rem'}}>Global Legal Links</h3>
                <div style={{display: 'flex', flexDirection: 'column', gap: '1rem', maxWidth: '600px'}}>
                  <div className="form-group" style={{margin: 0}}>
                    <label className="form-label">Terms and Conditions URL</label>
                    <input type="url" className="form-control" value={globalLinks.terms} onChange={e => setGlobalLinks({...globalLinks, terms: e.target.value})} placeholder="https://..." />
                  </div>
                  <div className="form-group" style={{margin: 0}}>
                    <label className="form-label">Restaurant Policies URL</label>
                    <input type="url" className="form-control" value={globalLinks.policies} onChange={e => setGlobalLinks({...globalLinks, policies: e.target.value})} placeholder="https://..." />
                  </div>
                  <div className="form-group" style={{margin: 0}}>
                    <label className="form-label">Cancellation Policy URL</label>
                    <input type="url" className="form-control" value={globalLinks.cancel} onChange={e => setGlobalLinks({...globalLinks, cancel: e.target.value})} placeholder="https://..." />
                  </div>
                </div>
              </div>
            )}

            <button className="btn btn-primary" onClick={saveBrackets} style={{width: '100%', maxWidth: '200px'}}>Save Configuration</button>
          </div>
        ) : (
          <p style={{color: 'var(--color-text-muted)'}}>Please select a branch to configure brackets.</p>
        )}
      </div>
    </div>
  );
}

function PlaceholderTab({title, desc, icon}) {
  return (
    <div style={{display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', color: 'var(--color-text-muted)', paddingTop: '4rem'}}>
      {icon}
      <h2 style={{marginTop: '1rem', color: 'var(--color-text)'}}>{title}</h2>
      <p>{desc}</p>
      <div style={{marginTop: '2rem'}}>
        <span className="badge badge-warning">Under Construction</span>
      </div>
    </div>
  );
}
