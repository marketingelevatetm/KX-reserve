"use client";
import React, { useState, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { db, auth } from '../../firebase';
import { collection, query, where, onSnapshot, updateDoc, doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import {
  onAuthStateChanged,
  signOut,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  updatePassword,
  EmailAuthProvider,
  reauthenticateWithCredential
} from 'firebase/auth';
import { triggerReservationNotifications } from '../../lib/notifications';
import { claimUnlinkedReservationsForUser } from '../../lib/customerAccounts';
import { formatPhoneNumber } from '../../lib/phoneUtils';
import { parseTorontoDateTimeMs } from '../../lib/timezone';
import { resolveBranchTimingPolicies } from '../../lib/reservationPolicies';
import { Users, LogOut, Clock, CalendarDays, MapPin, ShieldCheck, ChevronRight, Sparkles, Settings, KeyRound, Phone, Mail, Check } from 'lucide-react';

function ReservationsPortalContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);

  const setupModeParam = searchParams.get('setup') === '1';
  const setupEmailParam = searchParams.get('email') || '';
  const setupNameParam = searchParams.get('name') || '';
  const setupPhoneParam = searchParams.get('phone') || '';

  // Auth form states
  const [isLogin, setIsLogin] = useState(!setupModeParam);
  const [authEmail, setAuthEmail] = useState(setupEmailParam);
  const [authPassword, setAuthPassword] = useState('');
  const [authName, setAuthName] = useState(setupNameParam);
  const [authPhone, setAuthPhone] = useState(setupPhoneParam);
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');

  // Customer Account Settings states
  const [profileName, setProfileName] = useState('');
  const [profilePhone, setProfilePhone] = useState('');
  const [profileMsg, setProfileMsg] = useState({ type: '', text: '' });
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordMsg, setPasswordMsg] = useState({ type: '', text: '' });
  const [changingPassword, setChangingPassword] = useState(false);

  // Data states
  const [franchises, setFranchises] = useState([]);
  const [activeWaitlist, setActiveWaitlist] = useState(null);
  const [userReservations, setUserReservations] = useState([]);
  const [userHistory, setUserHistory] = useState([]);
  const [portalTab, setPortalTab] = useState('active'); // 'active' | 'history' | 'settings'

  useEffect(() => {
    const unsubF = onSnapshot(collection(db, 'franchises'), snap => {
      setFranchises(snap.docs.map(d => ({id: d.id, ...d.data()})));
    });
    fetch('/api/expire-manual-bookings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});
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
      setProfileName('');
      setProfilePhone('');
      return;
    }

    getDoc(doc(db, 'users', user.uid))
      .then((userSnap) => {
        if (userSnap.exists()) {
          const data = userSnap.data();
          setProfileName(data.name || user.displayName || user.email?.split('@')[0] || '');
          setProfilePhone(data.phone || '');
        } else {
          setProfileName(user.displayName || user.email?.split('@')[0] || '');
          setProfilePhone('');
        }
      })
      .catch((err) => console.warn('Could not load customer profile:', err));

    // Automatically claim any unlinked manual bookings matching customer's email onto their account
    if (user.email) {
      claimUnlinkedReservationsForUser(db, user.uid, user.email);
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
        if (['pending', 'confirmed', 'awaiting_payment'].includes(d.status)) {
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
    const resDoc = userReservations.find(r => r.id === id) || userHistory.find(r => r.id === id);
    const fDocForPolicy = franchises.find(f => f.id === resDoc?.franchiseId);
    const hqDocForPolicy = franchises.find(f => f.id === 'hq');
    const { cancellationWindowHours } = resolveBranchTimingPolicies(fDocForPolicy, hqDocForPolicy);

    const targetMs = parseTorontoDateTimeMs(targetDate, targetTime);
    const diffHours = (targetMs - Date.now()) / (1000 * 60 * 60);
    
    if (diffHours < cancellationWindowHours) {
      return alert(`Sorry! Cancellations must occur at least ${cancellationWindowHours} hour(s) before the reserved time block.`);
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
    setAuthNotice('');
    try {
      if (isLogin) {
        const signInCred = await signInWithEmailAndPassword(auth, authEmail.trim(), authPassword);
        if (signInCred.user) {
          await claimUnlinkedReservationsForUser(db, signInCred.user.uid, signInCred.user.email || authEmail.trim());
        }
      } else {
        const cleanPhone = authPhone ? formatPhoneNumber(authPhone) : '';
        const cleanEmail = authEmail.trim();
        const userCred = await createUserWithEmailAndPassword(auth, cleanEmail, authPassword);
        if (userCred.user) {
          await setDoc(doc(db, 'users', userCred.user.uid), {
            name: authName || cleanEmail.split('@')[0],
            email: cleanEmail,
            emailLower: cleanEmail.toLowerCase(),
            phone: cleanPhone,
            createdAt: serverTimestamp()
          });
          await claimUnlinkedReservationsForUser(db, userCred.user.uid, cleanEmail);
        }
      }
    } catch (err) {
      console.error(err);
      setAuthError(err.message.replace('Firebase:', ''));
    }
  };

  const handleForgotPassword = async () => {
    setAuthError('');
    setAuthNotice('');
    if (!authEmail || !authEmail.includes('@')) {
      return setAuthError('Please enter your email address first so we can send a password reset link.');
    }
    try {
      await sendPasswordResetEmail(auth, authEmail.trim());
      setAuthNotice(`Password reset email sent to ${authEmail.trim()}. Please check your inbox.`);
    } catch (err) {
      console.error(err);
      setAuthError(err.message.replace('Firebase:', ''));
    }
  };

  const handleSaveCustomerProfile = async (e) => {
    e.preventDefault();
    if (!user) return;
    setProfileMsg({ type: '', text: '' });
    setSavingProfile(true);
    try {
      const formattedPhone = profilePhone ? formatPhoneNumber(profilePhone) : '';
      await setDoc(doc(db, 'users', user.uid), {
        name: profileName.trim() || user.email?.split('@')[0] || '',
        email: user.email || '',
        emailLower: String(user.email || '').trim().toLowerCase(),
        phone: formattedPhone,
        updatedAt: serverTimestamp()
      }, { merge: true });
      setProfilePhone(formattedPhone);
      setProfileMsg({ type: 'success', text: 'Profile and phone number updated successfully.' });
    } catch (err) {
      console.error(err);
      setProfileMsg({ type: 'error', text: err.message || 'Failed to update profile.' });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangeCustomerPassword = async (e) => {
    e.preventDefault();
    if (!user || !user.email) return;
    setPasswordMsg({ type: '', text: '' });
    if (newPassword.length < 6) {
      return setPasswordMsg({ type: 'error', text: 'New password must be at least 6 characters.' });
    }
    if (newPassword !== confirmPassword) {
      return setPasswordMsg({ type: 'error', text: 'New password and confirmation do not match.' });
    }
    setChangingPassword(true);
    try {
      const credential = EmailAuthProvider.credential(user.email, currentPassword);
      await reauthenticateWithCredential(auth.currentUser, credential);
      await updatePassword(auth.currentUser, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordMsg({ type: 'success', text: 'Password updated successfully.' });
    } catch (err) {
      console.error(err);
      setPasswordMsg({ type: 'error', text: err.message.replace('Firebase:', '').trim() });
    } finally {
      setChangingPassword(false);
    }
  };

  const handleSendSelfResetEmail = async () => {
    if (!user?.email) return;
    setPasswordMsg({ type: '', text: '' });
    try {
      await sendPasswordResetEmail(auth, user.email);
      setPasswordMsg({ type: 'success', text: `Password reset email sent to ${user.email}.` });
    } catch (err) {
      console.error(err);
      setPasswordMsg({ type: 'error', text: err.message.replace('Firebase:', '').trim() });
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
              <span className="reserve-pillar-chip"><CalendarDays size={13} /> Active &amp; Past Bookings</span>
              <span className="reserve-pillar-chip"><ShieldCheck size={13} /> Flexible Hold Voiding</span>
            </div>
          </div>
        </div>

        <div className="reserve-story-card">
          <h3 className="reserve-story-title">Flavors Await You</h3>
          <p style={{ fontSize: '0.94rem', color: 'rgba(249, 247, 242, 0.82)', lineHeight: 1.6, margin: 0 }}>
            We prepare every table with attentive hospitality. Cancellations made within the branch cancellation window automatically void authorized card holds.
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
              <div className="reserve-metric-value">{resolveBranchTimingPolicies(franchises.find(f => f.id === userReservations[0]?.franchiseId), franchises.find(f => f.id === 'hq')).cancellationWindowHours}h</div>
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
                    onClick={() => { setIsLogin(true); setAuthError(''); setAuthNotice(''); }}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={!isLogin}
                    className={`auth-tab ${!isLogin ? 'active' : ''}`}
                    onClick={() => { setIsLogin(false); setAuthError(''); setAuthNotice(''); }}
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

                {authNotice && (
                  <div style={{
                    color: 'var(--color-success)',
                    background: 'rgba(43, 138, 62, 0.12)',
                    border: '1px solid rgba(43, 138, 62, 0.35)',
                    borderRadius: '10px',
                    padding: '0.65rem 0.85rem',
                    marginBottom: '1rem',
                    fontSize: '0.84rem',
                    textAlign: 'center'
                  }}>
                    {authNotice}
                  </div>
                )}

                <form onSubmit={handleAuth}>
                  {!isLogin && (
                    <>
                      <div className="form-group">
                        <label className="form-label">Full Name</label>
                        <input type="text" required className="form-control" placeholder="e.g. Ayesha Khan" value={authName} onChange={e => setAuthName(e.target.value)} />
                      </div>
                      <div className="form-group">
                        <label className="form-label">Phone Number (SMS Updates)</label>
                        <input
                          type="tel"
                          className="form-control"
                          placeholder="+1 (416) 555-0199"
                          value={authPhone}
                          onChange={e => setAuthPhone(e.target.value)}
                          onBlur={e => setAuthPhone(formatPhoneNumber(e.target.value))}
                        />
                      </div>
                    </>
                  )}
                  <div className="form-group">
                    <label className="form-label">Email Address</label>
                    <input type="email" required className="form-control" placeholder="guest@example.com" value={authEmail} onChange={e => setAuthEmail(e.target.value)} />
                  </div>
                  <div className="form-group">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                      <label className="form-label" style={{ marginBottom: 0 }}>Password</label>
                      {isLogin && (
                        <button
                          type="button"
                          onClick={handleForgotPassword}
                          style={{ background: 'none', border: 'none', color: 'var(--color-primary)', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer', padding: 0 }}
                        >
                          Forgot Password?
                        </button>
                      )}
                    </div>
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
                <div>
                  <div style={{ marginBottom: '1.1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <div>
                      <h3 className="reserve-step-heading" style={{ marginBottom: '0.2rem' }}>
                        {portalTab === 'settings' ? 'Account Settings' : 'My Reservations'}
                      </h3>
                      <p className="reserve-step-caption" style={{ marginBottom: 0 }}>
                        {portalTab === 'settings'
                          ? `Manage phone number and password for ${user.email}`
                          : 'Manage active seating requests or review past visits.'}
                      </p>
                    </div>
                  </div>

                  <div className="auth-tabs" role="tablist">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={portalTab === 'active'}
                      className={`auth-tab ${portalTab === 'active' ? 'active' : ''}`}
                      onClick={() => setPortalTab('active')}
                    >
                      Active ({userReservations.length})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={portalTab === 'history'}
                      className={`auth-tab ${portalTab === 'history' ? 'active' : ''}`}
                      onClick={() => setPortalTab('history')}
                    >
                      History ({userHistory.length})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={portalTab === 'settings'}
                      className={`auth-tab ${portalTab === 'settings' ? 'active' : ''}`}
                      onClick={() => setPortalTab('settings')}
                      style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.35rem' }}
                    >
                      <Settings size={14} /> Settings
                    </button>
                  </div>

                  {portalTab === 'active' && (
                    noBookings ? (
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
                              <span className={`badge ${r.status === 'confirmed' ? 'badge-success' : r.status === 'awaiting_payment' ? 'badge-warning' : 'badge-warning'}`}>
                                {r.status === 'awaiting_payment' ? 'PAYMENT WAITING' : r.status.toUpperCase()}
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

                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                              {r.status === 'awaiting_payment' && r.paymentToken && (
                                <Link
                                  href={`/pay?res=${encodeURIComponent(r.id)}&token=${encodeURIComponent(r.paymentToken)}`}
                                  className="btn btn-primary"
                                  style={{ width: '100%', textDecoration: 'none', borderRadius: '10px', fontSize: '0.88rem', textAlign: 'center' }}
                                >
                                  Complete Deposit Payment (${Number(r.advancePrice || 0).toFixed(2)} CAD) →
                                </Link>
                              )}
                              <button
                                type="button"
                                className="btn btn-outline"
                                style={{ width: '100%', borderColor: 'rgba(239, 68, 68, 0.5)', color: 'var(--color-error)', borderRadius: '10px', fontSize: '0.88rem' }}
                                onClick={() => handleCancelReservation(r.id, r.date, r.time)}
                              >
                                Cancel Reservation
                              </button>
                            </div>
                          </div>
                        ))}
                        {userReservations.length === 0 && (
                          <div style={{ textAlign: 'center', padding: '1.75rem', color: 'var(--color-text-muted)', fontSize: '0.9rem' }}>
                            No active reservations.
                          </div>
                        )}
                      </div>
                    )
                  )}

                  {portalTab === 'history' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', maxHeight: '390px', overflowY: 'auto', paddingRight: '0.2rem' }}>
                      {userHistory.map(r => (
                        <div
                          key={r.id}
                          className="reservation-item-card"
                          style={{
                            borderLeftColor: r.type === 'ramadan' ? '#f59e0b' : ['seated', 'completed'].includes(r.status) ? 'var(--color-success)' : 'var(--color-text-muted)'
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
                            <span className={`badge ${['seated', 'completed'].includes(r.status) ? 'badge-success' : r.status === 'cancelled' || r.status === 'declined' ? 'badge-error' : 'badge-warning'}`}>
                              {r.status === 'completed' ? 'COMPLETED' : r.status.toUpperCase()}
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

                  {portalTab === 'settings' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                      {/* Profile & Phone Number Section */}
                      <form
                        onSubmit={handleSaveCustomerProfile}
                        style={{
                          padding: '1.15rem',
                          borderRadius: '12px',
                          background: 'var(--subtle-bg)',
                          border: '1px solid var(--color-border)'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.85rem' }}>
                          <Phone size={16} color="var(--color-primary)" />
                          <strong style={{ fontSize: '0.98rem' }}>Profile &amp; Contact Phone</strong>
                        </div>

                        {profileMsg.text && (
                          <div style={{
                            color: profileMsg.type === 'success' ? 'var(--color-success)' : 'var(--color-error)',
                            background: profileMsg.type === 'success' ? 'rgba(43, 138, 62, 0.12)' : 'rgba(239, 68, 68, 0.1)',
                            border: `1px solid ${profileMsg.type === 'success' ? 'rgba(43, 138, 62, 0.35)' : 'rgba(239, 68, 68, 0.3)'}`,
                            borderRadius: '8px',
                            padding: '0.55rem 0.75rem',
                            marginBottom: '0.85rem',
                            fontSize: '0.82rem'
                          }}>
                            {profileMsg.text}
                          </div>
                        )}

                        <div className="form-group">
                          <label className="form-label">Account Email</label>
                          <input type="email" className="form-control" value={user.email || ''} disabled style={{ opacity: 0.7, cursor: 'not-allowed' }} />
                        </div>

                        <div className="form-group">
                          <label className="form-label">Full Name</label>
                          <input
                            type="text"
                            required
                            className="form-control"
                            value={profileName}
                            onChange={e => setProfileName(e.target.value)}
                            placeholder="Your full name"
                          />
                        </div>

                        <div className="form-group">
                          <label className="form-label">Phone Number</label>
                          <input
                            type="tel"
                            className="form-control"
                            value={profilePhone}
                            onChange={e => setProfilePhone(e.target.value)}
                            onBlur={e => setProfilePhone(formatPhoneNumber(e.target.value))}
                            placeholder="+1 (416) 555-0199"
                          />
                        </div>

                        <button type="submit" disabled={savingProfile} className="btn btn-primary" style={{ width: '100%', borderRadius: '10px' }}>
                          <Check size={16} /> {savingProfile ? 'Saving...' : 'Save Contact Details'}
                        </button>
                      </form>

                      {/* Password Change & Email Reset Section */}
                      <form
                        onSubmit={handleChangeCustomerPassword}
                        style={{
                          padding: '1.15rem',
                          borderRadius: '12px',
                          background: 'var(--subtle-bg)',
                          border: '1px solid var(--color-border)'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.85rem' }}>
                          <KeyRound size={16} color="var(--color-primary)" />
                          <strong style={{ fontSize: '0.98rem' }}>Change Password</strong>
                        </div>

                        {passwordMsg.text && (
                          <div style={{
                            color: passwordMsg.type === 'success' ? 'var(--color-success)' : 'var(--color-error)',
                            background: passwordMsg.type === 'success' ? 'rgba(43, 138, 62, 0.12)' : 'rgba(239, 68, 68, 0.1)',
                            border: `1px solid ${passwordMsg.type === 'success' ? 'rgba(43, 138, 62, 0.35)' : 'rgba(239, 68, 68, 0.3)'}`,
                            borderRadius: '8px',
                            padding: '0.55rem 0.75rem',
                            marginBottom: '0.85rem',
                            fontSize: '0.82rem'
                          }}>
                            {passwordMsg.text}
                          </div>
                        )}

                        <div className="form-group">
                          <label className="form-label">Current Password</label>
                          <input
                            type="password"
                            required
                            className="form-control"
                            value={currentPassword}
                            onChange={e => setCurrentPassword(e.target.value)}
                            placeholder="••••••••"
                          />
                        </div>

                        <div className="form-group">
                          <label className="form-label">New Password</label>
                          <input
                            type="password"
                            required
                            minLength={6}
                            className="form-control"
                            value={newPassword}
                            onChange={e => setNewPassword(e.target.value)}
                            placeholder="Minimum 6 characters"
                          />
                        </div>

                        <div className="form-group">
                          <label className="form-label">Confirm New Password</label>
                          <input
                            type="password"
                            required
                            minLength={6}
                            className="form-control"
                            value={confirmPassword}
                            onChange={e => setConfirmPassword(e.target.value)}
                            placeholder="Re-enter new password"
                          />
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                          <button type="submit" disabled={changingPassword} className="btn btn-primary" style={{ width: '100%', borderRadius: '10px' }}>
                            {changingPassword ? 'Updating Password...' : 'Update Password'}
                          </button>
                          <button
                            type="button"
                            onClick={handleSendSelfResetEmail}
                            className="btn btn-outline"
                            style={{ width: '100%', borderRadius: '10px', fontSize: '0.85rem' }}
                          >
                            <Mail size={15} /> Send Password Reset Email Instead
                          </button>
                        </div>
                      </form>
                    </div>
                  )}
                </div>
              </div>
            </div>

          </div>
        </div>
      </div>
    </div>
  );
}

export default function ReservationsPage() {
  return (
    <Suspense fallback={<div style={{ padding: '4rem', textAlign: 'center' }}>Loading Reservations Portal...</div>}>
      <ReservationsPortalContent />
    </Suspense>
  );
}
