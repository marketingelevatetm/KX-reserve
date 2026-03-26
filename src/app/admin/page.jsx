"use client";
import React, { useState, useEffect } from 'react';
import { 
  signInWithEmailAndPassword, 
  onAuthStateChanged, 
  signOut 
} from 'firebase/auth';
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
  deleteDoc
} from 'firebase/firestore';
import { auth, db } from '../../firebase';
import { 
  Users, CalendarDays, Settings, BarChart3, List, Layers, LogOut, Clock, Star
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
            setUser(Object.assign(u, { role: data.role || 'staff' }));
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
    switch (activeTab) {
      case 'waitlist': return <WaitlistTab />;
      case 'reservations': return <ReservationsTab />;
      case 'slots': return <SlotsTab />;
      case 'reporting': return <PlaceholderTab title="Reporting & Analytics" desc="View daily summaries and returning guest ratio." icon={<BarChart3 size={48} opacity={0.2}/>} />;
      case 'settings': return <PlaceholderTab title="System Settings" desc="Configure SMS templates, Twilio hooks and Stripe." icon={<Settings size={48} opacity={0.2}/>} />;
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

function WaitlistTab() {
  const [waitlist, setWaitlist] = useState({ small: [], large: [] });
  const [newParty, setNewParty] = useState({ name: '', phone: '', email: '', bracket: 'small', partySize: 2 });

  useEffect(() => {
    const q = query(collection(db, 'waitlist'));
    const unsub = onSnapshot(q, (snap) => {
      const small = [];
      const large = [];
      snap.forEach(doc => {
        const d = { id: doc.id, ...doc.data() };
        if (['waiting', 'ready'].includes(d.status)) {
          if (d.bracket === 'small') small.push(d);
          else large.push(d);
        }
      });
      small.sort((a,b) => a.position - b.position);
      large.sort((a,b) => a.position - b.position);
      setWaitlist({ small, large });
    });
    return () => unsub();
  }, []);

  const handleAdd = async (e) => {
    e.preventDefault();
    const position = waitlist[newParty.bracket].length + 1;
    try {
      await addDoc(collection(db, 'waitlist'), {
        ...newParty,
        position,
        status: 'waiting',
        timestamp: serverTimestamp()
      });
      setNewParty({ name: '', phone: '', email: '', bracket: 'small', partySize: 2 });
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
              <td style={{fontWeight: 600}}>{p.name}</td>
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
        <div style={{display:'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--color-text-muted)'}}><Clock size={20}/> Live Updates Active</div>
      </div>
      
      <form className="add-panel" onSubmit={handleAdd} style={{gridTemplateColumns: '1fr 1fr 1fr 1fr auto'}}>
        <div className="form-group" style={{margin: 0}}>
          <label className="form-label">Customer Name</label>
          <input type="text" required className="form-control" value={newParty.name} onChange={e=>setNewParty({...newParty, name:e.target.value})} placeholder="Walk-in Name" />
        </div>
        <div className="form-group" style={{margin: 0}}>
          <label className="form-label">Phone Num</label>
          <input type="tel" required className="form-control" value={newParty.phone} onChange={e=>setNewParty({...newParty, phone:e.target.value})} placeholder="+1..." />
        </div>
        <div className="form-group" style={{margin: 0}}>
          <label className="form-label">Email (Optional)</label>
          <input type="email" className="form-control" value={newParty.email} onChange={e=>setNewParty({...newParty, email:e.target.value})} placeholder="For Tracking" />
        </div>
        <div className="form-group" style={{margin: 0}}>
          <label className="form-label">Group Size</label>
          <select className="form-control" value={newParty.partySize} onChange={e=>{
            const s = parseInt(e.target.value);
            setNewParty({...newParty, partySize: s, bracket: s <= 5 ? 'small' : 'large'});
          }}>
            {[2,3,4,5,6,7,8,9,10].map(s=><option key={s} value={s}>{s} People</option>)}
          </select>
        </div>
        <button type="submit" className="btn btn-primary">Add Walk-in</button>
      </form>

      <div style={{display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2rem'}}>
        <div>
          <h3 className="title-primary" style={{fontSize: '1.25rem', marginBottom: '1rem'}}>Small Group Queue (2-5)</h3>
          {renderTable(waitlist.small)}
        </div>
        <div>
          <h3 className="title-primary" style={{fontSize: '1.25rem', marginBottom: '1rem'}}>Large Group Queue (5-10)</h3>
          {renderTable(waitlist.large)}
        </div>
      </div>
    </div>
  );
}

function ReservationsTab() {
  const [reservations, setReservations] = useState([]);
  const [returningIds, setReturningIds] = useState(new Set());
  
  // Modal state
  const [acceptTarget, setAcceptTarget] = useState(null);
  const [tableAssigned, setTableAssigned] = useState('');

  useEffect(() => {
    // 1. Snapshot reservations sorted by timestamp
    const q = query(collection(db, 'reservations'), orderBy('timestamp', 'desc'));
    const unsub = onSnapshot(q, (snap) => {
      const arr = [];
      snap.forEach(doc => arr.push({ id: doc.id, ...doc.data() }));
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
           let uid = d.data().userId;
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

  return (
    <div>
      <div className="dashboard-header">
        <h1 className="dashboard-title">Reservation Requests</h1>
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

function SlotsTab() {
  const [slots, setSlots] = useState([]);
  const [newSlot, setNewSlot] = useState({ date: new Date().toISOString().split('T')[0], time: '17:00', capSmall: 5, capLarge: 5 });

  useEffect(() => {
    const q = query(collection(db, 'slots'));
    const unsub = onSnapshot(q, (snap) => {
      const arr = [];
      snap.forEach(doc => arr.push({ id: doc.id, ...doc.data() }));
      // Sort locally: date then time
      arr.sort((a,b) => {
        if(a.date !== b.date) return a.date > b.date ? 1 : -1;
        return a.time > b.time ? 1 : -1;
      });
      setSlots(arr);
    });
    return () => unsub();
  }, []);

  const handleAdd = async (e) => {
    e.preventDefault();
    try {
      await addDoc(collection(db, 'slots'), {
        date: newSlot.date,
        time: newSlot.time,
        capSmall: parseInt(newSlot.capSmall),
        capLarge: parseInt(newSlot.capLarge)
      });
    } catch(err) {
      console.error(err);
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
      
      <form className="add-panel" onSubmit={handleAdd} style={{gridTemplateColumns: '1fr 1fr 1fr 1fr auto'}}>
        <div className="form-group" style={{margin: 0}}>
          <label className="form-label">Date</label>
          <input type="date" required className="form-control" value={newSlot.date} onChange={e=>setNewSlot({...newSlot, date:e.target.value})} />
        </div>
        <div className="form-group" style={{margin: 0}}>
          <label className="form-label">Time</label>
          <input type="time" required className="form-control" value={newSlot.time} onChange={e=>setNewSlot({...newSlot, time:e.target.value})} />
        </div>
        <div className="form-group" style={{margin: 0}}>
          <label className="form-label">Small Group Cap (2-5)</label>
          <input type="number" min="0" required className="form-control" value={newSlot.capSmall} onChange={e=>setNewSlot({...newSlot, capSmall:e.target.value})} />
        </div>
        <div className="form-group" style={{margin: 0}}>
          <label className="form-label">Large Group Cap (5-10)</label>
          <input type="number" min="0" required className="form-control" value={newSlot.capLarge} onChange={e=>setNewSlot({...newSlot, capLarge:e.target.value})} />
        </div>
        <button type="submit" className="btn btn-primary">Create Slot</button>
      </form>

      <div className="data-table-container">
        <table className="data-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Time</th>
              <th>Small Tables (2-5)</th>
              <th>Large Tables (5-10)</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {slots.map(s => (
              <tr key={s.id}>
                <td><strong>{s.date}</strong></td>
                <td>{s.time}</td>
                <td>{s.capSmall} Tables</td>
                <td>{s.capLarge} Tables</td>
                <td>
                  <button className="action-btn action-cancel" onClick={()=>removeSlot(s.id)}>Remove</button>
                </td>
              </tr>
            ))}
            {slots.length === 0 && <tr><td colSpan="5" style={{textAlign: 'center', color: 'var(--color-text-muted)'}}>No slots generated. Customers will have no booking options.</td></tr>}
          </tbody>
        </table>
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
