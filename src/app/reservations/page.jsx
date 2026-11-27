"use client";
import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { db, auth } from '../../firebase';
import { collection, query, where, onSnapshot, updateDoc, doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { onAuthStateChanged, signOut, signInWithEmailAndPassword, createUserWithEmailAndPassword } from 'firebase/auth';
import { triggerReservationNotifications } from '../../lib/notifications';
import { Users, LogOut, Clock, CalendarDays, MapPin } from 'lucide-react';

export default function ReservationsPage() {
  const router = useRouter();
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);

  // Auth form states
  const [isLogin, setIsLogin] = useState(true);
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authName, setAuthName] = useState('');
  const [authError, setAuthError] = useState('');

  // Data states
  const [franchises, setFranchises] = useState([]);
  const [activeWaitlist, setActiveWaitlist] = useState(null);
  const [userReservations, setUserReservations] = useState([]);
  const [userHistory, setUserHistory] = useState([]);
  const [showHistoryTab, setShowHistoryTab] = useState(false);

  useEffect(() => {
    const unsubF = onSnapshot(collection(db, 'franchises'), snap => {
      setFranchises(snap.docs.map(d => ({id: d.id, ...d.data()})));
    });
    return () => unsubF();
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthLoading(false);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!user) {
      setActiveWaitlist(null);
      setUserReservations([]);
      setUserHistory([]);
      return;
    }

    const q1 = query(collection(db, 'waitlist'), where('email', '==', user.email));
    const unsub1 = onSnapshot(q1, (snap) => {
      let active = null;
      snap.forEach(doc => {
        const d = { id: doc.id, ...doc.data() };
        if (['waiting', 'ready'].includes(d.status)) active = d;
      });
      setActiveWaitlist(active);
    });

    const q2 = query(collection(db, 'reservations'), where('userId', '==', user.uid));
    const unsub2 = onSnapshot(q2, (snap) => {
      const active = [];
      const past = [];
      snap.forEach(doc => {
        const d = { id: doc.id, ...doc.data() };
        if (['pending', 'confirmed'].includes(d.status)) {
          active.push(d);
        } else {
          past.push(d);
        }
      });
      active.sort((a, b) => a.timestamp - b.timestamp);
      past.sort((a, b) => b.timestamp - a.timestamp);
      setUserReservations(active);
      setUserHistory(past);
    });

    return () => { unsub1(); unsub2(); };
  }, [user]);

  const handleCancelReservation = async (id, targetDate, targetTime) => {
    const targetMs = new Date(`${targetDate}T${targetTime}:00`).getTime();
    const diffHours = (targetMs - Date.now()) / (1000 * 60 * 60);
    
    if (diffHours < 4) {
      return alert("Sorry! Cancellations must occur at least 4 hours before the reserved time block.");
    }

    if (confirm('Are you sure you want to cancel this reservation request?')) {
      try {
        const resDoc = userReservations.find(r => r.id === id) || userHistory.find(r => r.id === id);
        if (resDoc?.paymentIntentId && resDoc?.paymentStatus === 'authorized') {
          await fetch('/api/cancel-payment', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              paymentIntentId: resDoc.paymentIntentId,
              franchiseId: resDoc.franchiseId,
              reservationId: id
            })
          });
        }
        await updateDoc(doc(db, 'reservations', id), { 
          status: 'cancelled',
          paymentStatus: resDoc?.paymentStatus === 'authorized' ? 'void' : (resDoc?.paymentStatus || 'authorized')
        });

        // Trigger notification update
        const updatedResDoc = {
          ...resDoc,
          status: 'cancelled',
          paymentStatus: resDoc?.paymentStatus === 'authorized' ? 'void' : (resDoc?.paymentStatus || 'authorized')
        };
        const fDoc = franchises.find(f => f.id === resDoc.franchiseId);
        triggerReservationNotifications(updatedResDoc, fDoc);
      } catch (err) {
        console.error(err);
        alert('Failed to cancel');
      }
    }
  };

  const handleAuth = async (e) => {
    e.preventDefault();
    setAuthError('');
    try {
      if (isLogin) {
        await signInWithEmailAndPassword(auth, authEmail, authPassword);
      } else {
        const userCred = await createUserWithEmailAndPassword(auth, authEmail, authPassword);
        if (userCred.user) {
          await setDoc(doc(db, 'users', userCred.user.uid), {
            name: authName || authEmail.split('@')[0],
            email: authEmail,
            createdAt: serverTimestamp()
          });
        }
      }
    } catch (err) {
      console.error(err);
      setAuthError(err.message.replace('Firebase:', ''));
    }
  };

  if (authLoading) return <div style={{ padding: '4rem', textAlign: 'center', color: 'var(--color-text)' }}>Loading...</div>;

  const LeftHero = (
    <div style={{ flex: '1 1 50%', minWidth: '320px', position: 'relative', display: 'flex', flexDirection: 'column', borderRight: '1px solid var(--color-border)' }}>
      <div className="hero-section" style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: '4rem 3rem', margin: 0, minHeight: 'calc(100vh - 80px)' }}>
        {user && (
          <div style={{ position: 'absolute', top: '1.5rem', right: '1.5rem', zIndex: 50 }}>
            <button onClick={() => signOut(auth)} className="btn btn-outline" style={{ borderColor: 'white', color: 'white', padding: '0.4rem 1rem', background: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(4px)' }}>
              <LogOut size={16} /> Sign Out
            </button>
          </div>
        )}
        <h2 className="hero-title" style={{ textAlign: 'left', fontSize: '4.5rem', lineHeight: 1.1, margin: 0 }}>My Karachi Feast</h2>
        <p className="hero-subtitle" style={{ textAlign: 'left', margin: 0, fontSize: '1.4rem', maxWidth: '400px', marginTop: '1rem' }}>Track & Manage Your Reservations</p>

        <div style={{ marginTop: '3.5rem', textAlign: 'left', background: 'rgba(0,0,0,0.6)', padding: '2rem', borderRadius: '1rem', backdropFilter: 'blur(10px)', border: '1px solid rgba(255,255,255,0.1)', maxWidth: '500px' }}>
          <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '2rem', fontWeight: 300, color: 'var(--color-primary)', marginBottom: '1rem', letterSpacing: '1.2px' }}>Flavors Await You</h3>
          <p style={{ fontSize: '1.05rem', color: '#e0e0e0', lineHeight: 1.6, marginBottom: 0 }}>
            We're preparing your table with premium hospitality. Review active requests, check live waitlist spots, or browse your past reservation history.
          </p>
        </div>
      </div>
    </div>
  );

  if (!user) {
    return (
      <div className="home-wrapper" style={{ display: 'flex', flexWrap: 'wrap' }}>
        {LeftHero}
        <div style={{ flex: '1 1 50%', minWidth: '320px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '4rem 1rem', background: 'var(--color-background)' }}>
          <div className="mobile-container" style={{ margin: 0, width: '100%', maxWidth: '500px' }}>
            <div className="booking-card animate-fade-in" style={{ margin: 0 }}>
              <h3 className="title-primary" style={{ fontSize: '1.5rem', marginBottom: '1.5rem', textAlign: 'center' }}>
                Sign In to View Bookings
              </h3>
              {authError && <div style={{ color: 'var(--color-error)', marginBottom: '1rem', fontSize: '0.85rem', textAlign: 'center' }}>{authError}</div>}
              <form onSubmit={handleAuth}>
                {!isLogin && (
                  <div className="form-group">
                    <label className="form-label">Full Name</label>
                    <input type="text" required className="form-control" value={authName} onChange={e => setAuthName(e.target.value)} />
                  </div>
                )}
                <div className="form-group">
                  <label className="form-label">Email Address</label>
                  <input type="email" required className="form-control" value={authEmail} onChange={e => setAuthEmail(e.target.value)} />
                </div>
                <div className="form-group">
                  <label className="form-label">Password</label>
                  <input type="password" required className="form-control" value={authPassword} onChange={e => setAuthPassword(e.target.value)} />
                </div>
                <button type="submit" className="btn btn-primary" style={{ width: '100%', marginTop: '0.5rem' }}>
                  {isLogin ? 'Sign In' : 'Create Account'}
                </button>
              </form>
              <div style={{ textAlign: 'center', marginTop: '1.5rem' }}>
                <button onClick={() => setIsLogin(!isLogin)} style={{ background: 'none', border: 'none', color: 'var(--color-primary)', cursor: 'pointer', fontSize: '0.9rem', textDecoration: 'underline' }}>
                  {isLogin ? "Don't have an account? Sign up" : "Already have an account? Sign in"}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const noBookings = userReservations.length === 0 && userHistory.length === 0 && !activeWaitlist;

  return (
    <div className="home-wrapper" style={{ display: 'flex', flexWrap: 'wrap' }}>
      {LeftHero}
      <div style={{ flex: '1 1 50%', minWidth: '320px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-start', padding: '4rem 1rem', background: 'var(--color-background)', height: 'calc(100vh - 80px)', overflowY: 'auto' }}>
        <div className="mobile-container" style={{ margin: 0, width: '100%', maxWidth: '500px' }}>
          
          {activeWaitlist && (
            <div className="booking-card animate-fade-in" style={{ marginBottom: '2rem', border: '2px solid var(--color-primary)' }}>
              <h3 className="title-primary" style={{ fontSize: '1.5rem', marginBottom: '1rem', textAlign: 'center' }}>Live Waitlist Tracker</h3>
              {activeWaitlist.status === 'ready' ? (
                <div style={{ background: 'rgba(43, 138, 62, 0.1)', color: 'var(--color-success)', padding: '1rem', borderRadius: '8px', textAlign: 'center', fontWeight: 'bold', fontSize: '1.2rem' }}>
                  Your table is ready! Please proceed to the host stand.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '1rem', borderBottom: '1px solid var(--color-border)' }}>
                    <div>
                      <div style={{ fontSize: '1.1rem', fontWeight: 600 }}>Your Position</div>
                      <div style={{ fontSize: '0.85rem', color: 'var(--color-primary)', marginTop: '0.2rem' }}>📍 {franchises.find(f => f.id === activeWaitlist.franchiseId)?.name || (activeWaitlist.franchiseId === 'hq' ? 'All Branches' : 'HQ')}</div>
                    </div>
                    <span style={{ fontSize: '2rem', fontWeight: 700, color: 'var(--color-primary)' }}>#{activeWaitlist.position}</span>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', textAlign: 'center' }}>
                    <div style={{ background: 'var(--color-surface)', padding: '1rem', borderRadius: '8px' }}>
                      <div style={{ fontSize: '2rem', fontWeight: 700 }}>{Math.max(0, activeWaitlist.position - 1)}</div>
                      <div style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', fontWeight: 600 }}>Parties Ahead</div>
                    </div>
                    <div style={{ background: 'var(--color-surface)', padding: '1rem', borderRadius: '8px' }}>
                      <div style={{ fontSize: '2rem', fontWeight: 700 }}>{Math.max(0, (activeWaitlist.position - 1) * 15)}</div>
                      <div style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', fontWeight: 600 }}>Est. Mins Left</div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {noBookings ? (
            <div className="booking-card animate-fade-in" style={{ textAlign: 'center', padding: '3rem 2rem' }}>
              <CalendarDays size={48} color="var(--color-primary)" style={{ marginBottom: '1.5rem' }} />
              <h3 className="title-primary" style={{ fontSize: '1.5rem', marginBottom: '1rem' }}>No Bookings Yet</h3>
              <p style={{ color: 'var(--color-text-muted)', fontSize: '0.95rem', marginBottom: '2rem', lineHeight: 1.6 }}>
                You have no active reservation requests, waitlist positions, or past dining history logged under this account.
              </p>
              <Link href="/" className="btn btn-primary" style={{ display: 'inline-block', width: '100%', textDecoration: 'none', textAlign: 'center' }}>
                Book a Table Now
              </Link>
            </div>
          ) : (
            <div className="booking-card animate-fade-in">
              <h3 className="title-primary" style={{ fontSize: '1.5rem', marginBottom: '1.5rem', textAlign: 'center' }}>My Reservations</h3>
              
              <div style={{ display: 'flex', borderBottom: '1px solid var(--color-border)', marginBottom: '1.5rem' }}>
                <button 
                  onClick={() => setShowHistoryTab(false)} 
                  style={{ 
                    flex: 1, 
                    padding: '0.75rem', 
                    background: 'none', 
                    border: 'none', 
                    borderBottom: !showHistoryTab ? '2px solid var(--color-primary)' : '2px solid transparent', 
                    color: !showHistoryTab ? 'var(--color-primary)' : 'var(--color-text-muted)', 
                    fontWeight: 600, 
                    cursor: 'pointer' 
                  }}
                >
                  Active ({userReservations.length})
                </button>
                <button 
                  onClick={() => setShowHistoryTab(true)} 
                  style={{ 
                    flex: 1, 
                    padding: '0.75rem', 
                    background: 'none', 
                    border: 'none', 
                    borderBottom: showHistoryTab ? '2px solid var(--color-primary)' : '2px solid transparent', 
                    color: showHistoryTab ? 'var(--color-primary)' : 'var(--color-text-muted)', 
                    fontWeight: 600, 
                    cursor: 'pointer' 
                  }}
                >
                  History ({userHistory.length})
                </button>
              </div>

              {!showHistoryTab ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  {userReservations.map(r => (
                    <div key={r.id} style={{ padding: '1rem', background: 'var(--color-surface)', borderRadius: '8px', borderLeft: r.type === 'ramadan' ? '4px solid #f59e0b' : r.status === 'confirmed' ? '4px solid var(--color-success)' : '4px solid var(--color-warning)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                          <strong style={{ fontFamily: 'monospace' }}>{r.bookingRef}</strong>
                          {r.type === 'ramadan' && (
                            <span className="badge" style={{ background: 'rgba(245, 158, 11, 0.15)', color: '#f59e0b', fontWeight: 700 }}>🌙 RAMADAN BUFFET</span>
                          )}
                        </div>
                        <span className={`badge ${r.status === 'confirmed' ? 'badge-success' : 'badge-warning'}`}>{r.status.toUpperCase()}</span>
                      </div>
                      <div style={{ fontSize: '0.9rem', marginBottom: '1rem' }}>
                        <strong>{r.date}</strong> at <strong>{r.time}</strong> • <strong>{r.partySize} Guests</strong>
                        {r.table && (
                          <span style={{ marginLeft: '0.45rem', color: 'var(--color-success)', fontWeight: 700 }}>
                            • {String(r.table).split('+').map(t => `T-${t.trim()}`).join(' + ')}
                          </span>
                        )}
                        {r.type === 'ramadan' && (
                          <div style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', marginTop: '0.2rem' }}>
                            ({r.adultsCount || 0} Adults, {r.kidsCount || 0} Kids, {r.infantsCount || 0} Infants) — Total ${ (r.totalAmount || 0).toFixed(2) }
                          </div>
                        )}
                        <div style={{ color: 'var(--color-primary)', fontWeight: 600, marginTop: '0.25rem' }}>📍 {franchises.find(f => f.id === r.franchiseId)?.name || (r.franchiseId === 'hq' ? 'All Branches' : 'HQ')}</div>
                        {r.type === 'ramadan' && (
                          <div style={{ fontSize: '0.8rem', color: '#f59e0b', background: 'rgba(245, 158, 11, 0.08)', padding: '0.5rem', borderRadius: '6px', marginTop: '0.5rem' }}>
                            ⏰ Please arrive 30 mins before Iftar. Note: No prayer area available on-site.
                          </div>
                        )}
                      </div>
                      <button className="btn btn-outline" style={{ width: '100%', borderColor: 'var(--color-error)', color: 'var(--color-error)' }} onClick={() => handleCancelReservation(r.id, r.date, r.time)}>
                        Cancel Reservation
                      </button>
                    </div>
                  ))}
                  {userReservations.length === 0 && (
                    <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--color-text-muted)', fontStyle: 'italic' }}>
                      No active reservations.
                    </div>
                  )}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', maxHeight: '350px', overflowY: 'auto', paddingRight: '0.25rem' }}>
                  {userHistory.map(r => (
                    <div key={r.id} style={{ padding: '1rem', background: 'var(--color-surface)', borderRadius: '8px', borderLeft: r.type === 'ramadan' ? '4px solid #f59e0b' : r.status === 'seated' ? '4px solid var(--color-success)' : '4px solid var(--color-text-muted)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                          <strong style={{ fontFamily: 'monospace' }}>{r.bookingRef}</strong>
                          {r.type === 'ramadan' && (
                            <span className="badge" style={{ background: 'rgba(245, 158, 11, 0.15)', color: '#f59e0b', fontWeight: 700 }}>🌙 RAMADAN BUFFET</span>
                          )}
                        </div>
                        <span className={`badge ${r.status === 'seated' ? 'badge-success' : r.status === 'cancelled' || r.status === 'declined' ? 'badge-error' : 'badge-warning'}`}>{r.status.toUpperCase()}</span>
                      </div>
                      <div style={{ fontSize: '0.9rem' }}>
                        {r.date} at {r.time} • {r.partySize} Guests<br/>
                        {r.type === 'ramadan' && (
                          <div style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', marginTop: '0.2rem' }}>
                            ({r.adultsCount || 0} Adults, {r.kidsCount || 0} Kids, {r.infantsCount || 0} Infants) — Total ${ (r.totalAmount || 0).toFixed(2) }
                          </div>
                        )}
                        <div style={{ color: 'var(--color-primary)', fontWeight: 600, marginTop: '0.25rem' }}>📍 {franchises.find(f => f.id === r.franchiseId)?.name || (r.franchiseId === 'hq' ? 'All Branches' : 'HQ')}</div>
                      </div>
                    </div>
                  ))}
                  {userHistory.length === 0 && (
                    <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--color-text-muted)', fontStyle: 'italic' }}>
                      No past history.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

        </div>
      </div>
    </div>
  );
}
