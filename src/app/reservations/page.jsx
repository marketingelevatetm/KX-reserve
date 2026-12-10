"use client";
import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { db, auth } from '../../firebase';
import { collection, query, where, onSnapshot, updateDoc, doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { onAuthStateChanged, signOut, signInWithEmailAndPassword, createUserWithEmailAndPassword } from 'firebase/auth';
import { triggerReservationNotifications } from '../../lib/notifications';
import { parseTorontoDateTimeMs } from '../../lib/timezone';
import { Users, LogOut, Clock, CalendarDays, MapPin, ShieldCheck, ChevronRight, Sparkles } from 'lucide-react';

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
    const targetMs = parseTorontoDateTimeMs(targetDate, targetTime);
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

  const formatTime12h = (timeStr) => {
    if (!timeStr || typeof timeStr !== 'string' || !timeStr.includes(':')) return timeStr;
    const [hStr, mStr] = timeStr.split(':');
    const h = parseInt(hStr, 10);
    if (Number.isNaN(h)) return timeStr;
    const period = h >= 12 ? 'PM' : 'AM';
    const hour12 = h % 12 === 0 ? 12 : h % 12;
    return `${hour12}:${mStr} ${period}`;
  };

  const LeftHero = (
    <div className="reserve-showcase">
      <div className="reserve-showcase-inner">
        <div className="reserve-topbar">
          <div className="reserve-eyebrow-pill">
            <span className="reserve-eyebrow-dot" />
            <span>Guest Concierge Portal</span>
          </div>
          {user && (
            <button onClick={() => signOut(auth)} className="reserve-signout-btn" type="button">
              <LogOut size={15} /> Sign Out
            </button>
          )}
        </div>

        <div>
          <div className="reserve-hero-copy">
            <h2 className="reserve-display-title">My Karachi Feast</h2>
            <p className="reserve-hero-subtitle">
              Track your upcoming table reservations, monitor live walk-in waitlist status, or review your dining history.
            </p>
            <div className="reserve-pillars">
              <span className="reserve-pillar-chip"><Clock size={13} /> Live Waitlist Tracker</span>
              <span className="reserve-pillar-chip"><CalendarDays size={13} /> Active & Past Bookings</span>
              <span className="reserve-pillar-chip"><ShieldCheck size={13} /> 4-Hour Hold Voiding</span>
            </div>
          </div>
        </div>

        <div className="reserve-story-card">
          <h3 className="reserve-story-title">Flavors Await You</h3>
          <p style={{ fontSize: '0.94rem', color: 'rgba(249, 247, 242, 0.82)', lineHeight: 1.6, margin: 0 }}>
            We prepare every table with attentive hospitality. Cancellations made 4+ hours prior automatically void any authorized card hold.
          </p>
          <div className="reserve-metrics">
            <div>
              <div className="reserve-metric-value">{userReservations.length}</div>
              <div className="reserve-metric-label">Active Requests</div>
            </div>
            <div>
              <div className="reserve-metric-value">{userHistory.length}</div>
              <div className="reserve-metric-label">Past Visits</div>
            </div>
            <div>
              <div className="reserve-metric-value">4h</div>
              <div className="reserve-metric-label">Free Cancel</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  if (!user) {
    return (
      <div className="reserve-shell">
        {LeftHero}
        <div className="reserve-panel">
          <div className="concierge-container animate-fade-in">
            <div className="concierge-bezel">
              <div className="concierge-card">
                <div style={{ marginBottom: '1.25rem', textAlign: 'center' }}>
                  <h3 className="reserve-step-heading">
                    {isLogin ? 'View Your Bookings' : 'Create Guest Account'}
                  </h3>
                  <p className="reserve-step-caption" style={{ marginBottom: 0 }}>
                    Sign in with the email used on your reservation or walk-in waitlist entry.
                  </p>
                </div>

                <div className="auth-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isLogin}
                    className={`auth-tab ${isLogin ? 'active' : ''}`}
                    onClick={() => { setIsLogin(true); setAuthError(''); }}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={!isLogin}
                    className={`auth-tab ${!isLogin ? 'active' : ''}`}
                    onClick={() => { setIsLogin(false); setAuthError(''); }}
                  >
                    Create Account
                  </button>
                </div>

                {authError && (
                  <div style={{
                    color: 'var(--color-error)',
                    background: 'rgba(239, 68, 68, 0.1)',
                    border: '1px solid rgba(239, 68, 68, 0.3)',
                    borderRadius: '10px',
                    padding: '0.65rem 0.85rem',
                    marginBottom: '1rem',
                    fontSize: '0.84rem',
                    textAlign: 'center'
                  }}>
                    {authError}
                  </div>
                )}

                <form onSubmit={handleAuth}>
                  {!isLogin && (
                    <div className="form-group">
                      <label className="form-label">Full Name</label>
                      <input type="text" required className="form-control" placeholder="e.g. Ayesha Khan" value={authName} onChange={e => setAuthName(e.target.value)} />
                    </div>
                  )}
                  <div className="form-group">
                    <label className="form-label">Email Address</label>
                    <input type="email" required className="form-control" placeholder="guest@example.com" value={authEmail} onChange={e => setAuthEmail(e.target.value)} />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Password</label>
                    <input type="password" required className="form-control" placeholder="••••••••" value={authPassword} onChange={e => setAuthPassword(e.target.value)} />
                  </div>
                  <button type="submit" className="btn btn-primary" style={{ width: '100%', marginTop: '0.5rem', borderRadius: '12px', padding: '0.9rem 1.25rem' }}>
                    <span>{isLogin ? 'Sign In' : 'Create Account'}</span>
                    <ChevronRight size={17} />
                  </button>
                </form>

                <div className="reserve-security-note">
                  <ShieldCheck size={14} color="var(--color-primary)" />
                  <span>Real-time updates synced with our restaurant host desk</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const noBookings = userReservations.length === 0 && userHistory.length === 0 && !activeWaitlist;

  return (
    <div className="reserve-shell">
      {LeftHero}
      <div className="reserve-panel">
        <div className="concierge-container animate-fade-in">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>

            {activeWaitlist && (
              <div className="concierge-bezel">
                <div className="concierge-card" style={{ borderColor: 'rgba(255, 65, 6, 0.45)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem' }}>
                    <h3 className="reserve-step-heading" style={{ margin: 0 }}>Live Waitlist Tracker</h3>
                    <span className="summary-chip" style={{ borderColor: 'rgba(255, 65, 6, 0.35)', color: 'var(--color-primary)' }}>
                      <Sparkles size={12} /> Live
                    </span>
                  </div>

                  {activeWaitlist.status === 'ready' ? (
                    <div style={{
                      background: 'rgba(43, 138, 62, 0.12)',
                      border: '1px solid rgba(43, 138, 62, 0.4)',
                      color: 'var(--color-success)',
                      padding: '1.1rem',
                      borderRadius: '12px',
                      textAlign: 'center',
                      fontWeight: 700,
                      fontSize: '1.05rem'
                    }}>
                      Your table is ready! Please proceed to the host stand.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '0.85rem', borderBottom: '1px solid var(--color-border)' }}>
                        <div>
                          <div style={{ fontSize: '0.98rem', fontWeight: 700, color: 'var(--color-text)' }}>Queue Position</div>
                          <div style={{ fontSize: '0.82rem', color: 'var(--color-primary)', marginTop: '0.2rem', display: 'flex', alignItems: 'center', gap: '0.35rem', fontWeight: 600 }}>
                            <MapPin size={13} />
                            <span>{franchises.find(f => f.id === activeWaitlist.franchiseId)?.name || (activeWaitlist.franchiseId === 'hq' ? 'All Branches' : 'HQ')}</span>
                          </div>
                        </div>
                        <span style={{ fontSize: '2rem', fontWeight: 700, color: 'var(--color-primary)', fontVariantNumeric: 'tabular-nums' }}>
                          #{activeWaitlist.position}
                        </span>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                        <div className="waitlist-stat-tile">
                          <div style={{ fontSize: '1.7rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{Math.max(0, activeWaitlist.position - 1)}</div>
                          <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)', fontWeight: 600 }}>Parties Ahead</div>
                        </div>
                        <div className="waitlist-stat-tile">
                          <div style={{ fontSize: '1.7rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{Math.max(0, (activeWaitlist.position - 1) * 15)}</div>
                          <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)', fontWeight: 600 }}>Est. Mins Left</div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="concierge-bezel">
              <div className="concierge-card">
                {noBookings ? (
                  <div style={{ textAlign: 'center', padding: '1.5rem 0.5rem' }}>
                    <div style={{
                      width: '56px',
                      height: '56px',
                      borderRadius: '16px',
                      background: 'rgba(255, 65, 6, 0.12)',
                      border: '1px solid rgba(255, 65, 6, 0.28)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      marginBottom: '1rem'
                    }}>
                      <CalendarDays size={26} color="var(--color-primary)" />
                    </div>
                    <h3 className="reserve-step-heading">No Bookings Yet</h3>
                    <p className="reserve-step-caption" style={{ maxWidth: '360px', margin: '0.35rem auto 1.5rem' }}>
                      You have no active reservation requests, waitlist spots, or past visits logged under this account.
                    </p>
                    <Link href="/" className="btn btn-primary" style={{ display: 'inline-flex', width: '100%', textDecoration: 'none', borderRadius: '12px' }}>
                      <span>Book a Table Now</span>
                      <ChevronRight size={17} />
                    </Link>
                  </div>
                ) : (
                  <div>
                    <div style={{ marginBottom: '1.1rem' }}>
                      <h3 className="reserve-step-heading">My Reservations</h3>
                      <p className="reserve-step-caption" style={{ marginBottom: 0 }}>
                        Manage active seating requests or review past visits.
                      </p>
                    </div>

                    <div className="auth-tabs" role="tablist">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={!showHistoryTab}
                        className={`auth-tab ${!showHistoryTab ? 'active' : ''}`}
                        onClick={() => setShowHistoryTab(false)}
                      >
                        Active ({userReservations.length})
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={showHistoryTab}
                        className={`auth-tab ${showHistoryTab ? 'active' : ''}`}
                        onClick={() => setShowHistoryTab(true)}
                      >
                        History ({userHistory.length})
                      </button>
                    </div>

                    {!showHistoryTab ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                        {userReservations.map(r => (
                          <div
                            key={r.id}
                            className="reservation-item-card"
                            style={{
                              borderLeftColor: r.type === 'ramadan' ? '#f59e0b' : r.status === 'confirmed' ? 'var(--color-success)' : 'var(--color-warning)'
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.55rem', flexWrap: 'wrap', gap: '0.45rem' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                                <strong style={{ fontFamily: 'monospace', fontSize: '0.92rem' }}>{r.bookingRef}</strong>
                                {r.type === 'ramadan' && (
                                  <span className="badge" style={{ background: 'rgba(245, 158, 11, 0.16)', color: '#f59e0b', fontWeight: 700 }}>
                                    🌙 RAMADAN BUFFET
                                  </span>
                                )}
                              </div>
                              <span className={`badge ${r.status === 'confirmed' ? 'badge-success' : 'badge-warning'}`}>
                                {r.status.toUpperCase()}
                              </span>
                            </div>

                            <div style={{ fontSize: '0.9rem', marginBottom: '0.9rem', lineHeight: 1.5 }}>
                              <div>
                                <strong>{r.date}</strong> at <strong>{formatTime12h(r.time)}</strong> • <strong>{r.partySize} Guests</strong>
                                {r.table && (
                                  <span style={{ marginLeft: '0.45rem', color: 'var(--color-success)', fontWeight: 700 }}>
                                    • {String(r.table).split('+').map(t => `T-${t.trim()}`).join(' + ')}
                                  </span>
                                )}
                              </div>

                              {r.type === 'ramadan' && (
                                <div style={{ fontSize: '0.82rem', color: 'var(--color-text-muted)', marginTop: '0.25rem' }}>
                                  ({r.adultsCount || 0} Adults, {r.kidsCount || 0} Kids, {r.infantsCount || 0} Infants) — Total ${(r.totalAmount || 0).toFixed(2)}
                                </div>
                              )}

                              <div style={{ color: 'var(--color-primary)', fontWeight: 600, marginTop: '0.3rem', display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.84rem' }}>
                                <MapPin size={13} />
                                <span>{franchises.find(f => f.id === r.franchiseId)?.name || (r.franchiseId === 'hq' ? 'All Branches' : 'HQ')}</span>
                              </div>

                              {r.type === 'ramadan' && (
                                <div style={{ fontSize: '0.78rem', color: '#f59e0b', background: 'rgba(245, 158, 11, 0.08)', border: '1px solid rgba(245, 158, 11, 0.25)', padding: '0.5rem 0.65rem', borderRadius: '8px', marginTop: '0.55rem' }}>
                                  ⏰ Please arrive 30 mins before Iftar. Note: No prayer area available on-site.
                                </div>
                              )}
                            </div>

                            <button
                              type="button"
                              className="btn btn-outline"
                              style={{ width: '100%', borderColor: 'rgba(239, 68, 68, 0.5)', color: 'var(--color-error)', borderRadius: '10px', fontSize: '0.88rem' }}
                              onClick={() => handleCancelReservation(r.id, r.date, r.time)}
                            >
                              Cancel Reservation
                            </button>
                          </div>
                        ))}
                        {userReservations.length === 0 && (
                          <div style={{ textAlign: 'center', padding: '1.75rem', color: 'var(--color-text-muted)', fontSize: '0.9rem' }}>
                            No active reservations.
                          </div>
                        )}
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', maxHeight: '390px', overflowY: 'auto', paddingRight: '0.2rem' }}>
                        {userHistory.map(r => (
                          <div
                            key={r.id}
                            className="reservation-item-card"
                            style={{
                              borderLeftColor: r.type === 'ramadan' ? '#f59e0b' : r.status === 'seated' ? 'var(--color-success)' : 'var(--color-text-muted)'
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem', flexWrap: 'wrap', gap: '0.45rem' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                                <strong style={{ fontFamily: 'monospace', fontSize: '0.92rem' }}>{r.bookingRef}</strong>
                                {r.type === 'ramadan' && (
                                  <span className="badge" style={{ background: 'rgba(245, 158, 11, 0.16)', color: '#f59e0b', fontWeight: 700 }}>
                                    🌙 RAMADAN BUFFET
                                  </span>
                                )}
                              </div>
                              <span className={`badge ${r.status === 'seated' ? 'badge-success' : r.status === 'cancelled' || r.status === 'declined' ? 'badge-error' : 'badge-warning'}`}>
                                {r.status.toUpperCase()}
                              </span>
                            </div>

                            <div style={{ fontSize: '0.88rem', lineHeight: 1.5 }}>
                              <div>{r.date} at {formatTime12h(r.time)} • {r.partySize} Guests</div>
                              {r.type === 'ramadan' && (
                                <div style={{ fontSize: '0.82rem', color: 'var(--color-text-muted)', marginTop: '0.2rem' }}>
                                  ({r.adultsCount || 0} Adults, {r.kidsCount || 0} Kids, {r.infantsCount || 0} Infants) — Total ${(r.totalAmount || 0).toFixed(2)}
                                </div>
                              )}
                              <div style={{ color: 'var(--color-primary)', fontWeight: 600, marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.84rem' }}>
                                <MapPin size={13} />
                                <span>{franchises.find(f => f.id === r.franchiseId)?.name || (r.franchiseId === 'hq' ? 'All Branches' : 'HQ')}</span>
                              </div>
                            </div>
                          </div>
                        ))}
                        {userHistory.length === 0 && (
                          <div style={{ textAlign: 'center', padding: '1.75rem', color: 'var(--color-text-muted)', fontSize: '0.9rem' }}>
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
        </div>
      </div>
    </div>
  );
}
