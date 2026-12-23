"use client";
import React, { useState, useEffect } from 'react';
import { 
  signInWithEmailAndPassword, 
  onAuthStateChanged, 
  signOut,
  sendPasswordResetEmail,
  updatePassword,
  EmailAuthProvider,
  reauthenticateWithCredential
} from 'firebase/auth';
import { initializeApp, deleteApp } from 'firebase/app';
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
import { triggerReservationNotifications, triggerWaitlistNotifications, triggerThankYouReviewNotifications } from '../../lib/notifications';
import { formatPhoneNumber } from '../../lib/phoneUtils';
import { getTorontoDateStr, addDaysToTorontoDateStr, parseTorontoDateTimeMs, formatTorontoDate, getTorontoHour, formatTorontoClock, getTorontoTimeHHMM, addMinutesToHHMM } from '../../lib/timezone';
import { getAllTablesFromFloorPlan, getCombinableTablesForPrimary, evaluateTableCapacity, findTableConflict, formatTime12h, getReservationTableLabels, formatAssignedTables } from '../../lib/floorPlanPresets';
import { saveTableReservationBlock } from '../../lib/tableReservations';
import { getBracketEffectiveLanes, flattenWalkinLanes, matchWalkinLane, resolvePartyLaneId } from '../../lib/waitlistLanes';
import { resolveAdminBranchAccess } from '../../lib/adminAccess';
import { computeWalkinReportingMetrics } from '../../lib/reportingMetrics';
import { 
  Users, CalendarDays, Settings, BarChart3, List, Layers, LogOut, Clock, Star, Building, CreditCard, TrendingUp, Coins, Hourglass, Activity, Moon, Sun, Menu, X, Tv, ExternalLink, Map as MapIcon, ArrowUp, ArrowDown, GripVertical, ArrowUpDown, KeyRound, Mail, Trash2
} from 'lucide-react';
import ScheduleStudio from '../../components/admin/ScheduleStudio';
import FloorPlanBuilder from '../../components/admin/FloorPlanBuilder';
import ReservationWorkspace from '../../components/admin/ReservationWorkspace';
import AdminModal from '../../components/admin/AdminModal';

function TorontoDigitalClock() {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const clockStr = formatTorontoClock(nowMs, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true
  });
  const dateStr = formatTorontoDate(getTorontoDateStr(nowMs), {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });

  return (
    <div className="admin-clock-widget" aria-label="Toronto Restaurant Time">
      <span className="admin-clock-live-dot" />
      <Clock size={16} color="var(--color-primary)" />
      <span className="admin-clock-time">{clockStr}</span>
      <span className="admin-clock-date">{dateStr}</span>
      <span className="admin-clock-tz-badge">Toronto ET</span>
    </div>
  );
}

export default function AdminDashboard() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [activeTab, setActiveTab] = useState('reservations');
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isDark, setIsDark] = useState(true);

  // Logged-in User Password / Security Modal State
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [selfCurPw, setSelfCurPw] = useState('');
  const [selfNewPw, setSelfNewPw] = useState('');
  const [selfConfirmPw, setSelfConfirmPw] = useState('');
  const [selfPwMsg, setSelfPwMsg] = useState({ type: '', text: '' });
  const [savingSelfPw, setSavingSelfPw] = useState(false);

  useEffect(() => {
    const saved = localStorage.getItem('theme');
    setIsDark(saved !== 'light');
  }, []);

  const toggleTheme = () => {
    const nextMode = isDark ? 'light' : 'dark';
    setIsDark(!isDark);
    document.documentElement.setAttribute('data-theme', nextMode);
    localStorage.setItem('theme', nextMode);
  };

  // Stripe Connect Callback States
  const [connectingStripe, setConnectingStripe] = useState(false);
  const [callbackBranchId, setCallbackBranchId] = useState('');

  useEffect(() => {
    // Check if redirecting back from Stripe OAuth
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const state = params.get('state');
    
    if (code && state) {
      const handleCallback = async () => {
        setConnectingStripe(true);
        try {
          const [branchId, mode] = state.split('_');
          setCallbackBranchId(branchId);
          
          const res = await fetch('/api/stripe-connect/exchange', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code, branchId, mode })
          });
          
          const data = await res.json();
          if (!res.ok) {
            throw new Error(data.error || 'Failed to exchange Stripe token');
          }
          
          alert(`Stripe successfully connected for ${data.accountName || 'your branch'}!`);
          
          // Clear query params
          window.history.replaceState({}, document.title, window.location.pathname);
          
          // Set active tab to settings
          setActiveTab('settings');
        } catch (err) {
          console.error(err);
          alert('Error connecting Stripe: ' + err.message);
          window.history.replaceState({}, document.title, window.location.pathname);
        } finally {
          setConnectingStripe(false);
        }
      };
      
      handleCallback();
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      if (u) {
        try {
          const adminSnap = await getDoc(doc(db, 'admins', u.uid));
          if (adminSnap.exists()) {
            const data = adminSnap.data();
            setUser(Object.assign(u, {
              role: data.role || 'staff',
              franchiseId: data.franchiseId || '',
              franchiseIds: Array.isArray(data.franchiseIds)
                ? data.franchiseIds
                : (data.franchiseId && data.franchiseId !== 'all' ? [data.franchiseId] : [])
            }));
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
    setAuthNotice('');
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (err) {
      console.error(err);
      setAuthError(err.message.replace('Firebase:', ''));
    }
  };

  const handleAdminForgotPassword = async () => {
    setAuthError('');
    setAuthNotice('');
    if (!email || !email.includes('@')) {
      return setAuthError('Please enter your email address first to receive a password reset link.');
    }
    try {
      await sendPasswordResetEmail(auth, email.trim());
      setAuthNotice(`Password reset email sent to ${email.trim()}. Check your inbox.`);
    } catch (err) {
      console.error(err);
      setAuthError(err.message.replace('Firebase:', ''));
    }
  };

  const handleChangeOwnPassword = async (e) => {
    e.preventDefault();
    if (!user?.email || !auth.currentUser) return;
    setSelfPwMsg({ type: '', text: '' });
    if (selfNewPw.length < 6) {
      return setSelfPwMsg({ type: 'error', text: 'New password must be at least 6 characters.' });
    }
    if (selfNewPw !== selfConfirmPw) {
      return setSelfPwMsg({ type: 'error', text: 'New password and confirmation do not match.' });
    }
    setSavingSelfPw(true);
    try {
      const cred = EmailAuthProvider.credential(user.email, selfCurPw);
      await reauthenticateWithCredential(auth.currentUser, cred);
      await updatePassword(auth.currentUser, selfNewPw);
      setSelfCurPw('');
      setSelfNewPw('');
      setSelfConfirmPw('');
      setSelfPwMsg({ type: 'success', text: 'Your password has been updated successfully.' });
    } catch (err) {
      console.error(err);
      setSelfPwMsg({ type: 'error', text: err.message.replace('Firebase:', '').trim() });
    } finally {
      setSavingSelfPw(false);
    }
  };

  const handleSendOwnPasswordReset = async () => {
    if (!user?.email) return;
    setSelfPwMsg({ type: '', text: '' });
    try {
      await sendPasswordResetEmail(auth, user.email);
      setSelfPwMsg({ type: 'success', text: `Password reset email sent to ${user.email}.` });
    } catch (err) {
      console.error(err);
      setSelfPwMsg({ type: 'error', text: err.message.replace('Firebase:', '').trim() });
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

  if (connectingStripe) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100vh', background: 'var(--color-background)', color: 'var(--color-text)' }}>
        <Clock size={48} style={{ color: 'var(--color-primary)', marginBottom: '1.5rem', animation: 'spin 1.5s linear infinite' }} />
        <h2 style={{ fontSize: '1.5rem', fontWeight: 600 }}>Connecting Stripe Account...</h2>
        <p style={{ color: 'var(--color-text-muted)', marginTop: '0.5rem' }}>Please do not close or refresh this page.</p>
      </div>
    );
  }

  if (loading) return <div>Loading...</div>;

  if (!user) {
    return (
      <div className="login-wrapper">
        <div className="login-card animate-fade-in">
          <h2 className="title-primary" style={{textAlign: 'center', marginBottom: '2rem'}}>Staff Login</h2>
          {authError && <div style={{color: 'var(--color-error)', marginBottom:'1rem', fontSize:'0.85rem', textAlign:'center'}}>{authError}</div>}
          {authNotice && <div style={{color: 'var(--color-success)', marginBottom:'1rem', fontSize:'0.85rem', textAlign:'center'}}>{authNotice}</div>}
          <form onSubmit={handleLogin}>
            <div className="form-group">
              <label className="form-label">Email Address</label>
              <input type="email" required className="form-control" value={email} onChange={e=>setEmail(e.target.value)} placeholder="admin@karachixpress.com"/>
            </div>
            <div className="form-group">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                <label className="form-label" style={{ marginBottom: 0 }}>Password</label>
                <button
                  type="button"
                  onClick={handleAdminForgotPassword}
                  style={{ background: 'none', border: 'none', color: 'var(--color-primary)', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer', padding: 0 }}
                >
                  Forgot Password?
                </button>
              </div>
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

  const userAccess = resolveAdminBranchAccess(user || {});

  const renderContent = () => {
    const fId = userAccess.primaryBranchId || user?.franchiseId || 'all';
    const fIds = userAccess.allowedBranchIds;
    const uRole = user?.role || 'staff';
    switch (activeTab) {
      case 'franchises': return <FranchisesTab currentUser={user} />;
      case 'customers': return user?.role === 'super_admin' ? <CustomersTab /> : null;
      case 'ramadan': return <RamadanTab userFranchiseId={fId} userFranchiseIds={fIds} userRole={uRole} isSuperAdmin={user?.role === 'super_admin'} />;
      case 'waitlist': return <WaitlistTab userFranchiseId={fId} userFranchiseIds={fIds} userRole={uRole} />;
      case 'reservations': return <ReservationsTab userFranchiseId={fId} userFranchiseIds={fIds} userRole={uRole} />;
      case 'slots': return <SlotsTab userFranchiseId={fId} userFranchiseIds={fIds} userRole={uRole} />;
      case 'reporting': return <ReportingTab userFranchiseId={fId} userFranchiseIds={fIds} userRole={uRole} />;
      case 'settings': return <SettingsTab userFranchiseId={fId} userFranchiseIds={fIds} userRole={uRole} callbackBranchId={callbackBranchId} onOpenPasswordModal={() => { setSelfPwMsg({ type: '', text: '' }); setShowAccountModal(true); }} />;
      default: return null;
    }
  };

  return (
    <div className="admin-container animate-fade-in">
      {/* Mobile Header Bar */}
      <header className="admin-mobile-header">
        <button 
          onClick={() => setSidebarOpen(!sidebarOpen)} 
          className="btn-outline" 
          style={{ padding: '0.45rem', border: '1px solid var(--color-border)', borderRadius: '6px', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--color-surface)', color: 'var(--color-text)', cursor: 'pointer' }}
          aria-label="Toggle Navigation Menu"
        >
          {sidebarOpen ? <X size={20} /> : <Menu size={20} />}
        </button>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
          <img src="/logo.webp" alt="Logo" style={{ height: '26px' }} />
          <span style={{ fontWeight: 700, fontSize: '1.05rem', color: 'var(--color-primary)' }}>KX Admin</span>
          <span className="badge badge-warning" style={{ fontSize: '0.65rem' }}>{user.role?.toUpperCase()}</span>
        </div>
        <button 
          onClick={toggleTheme} 
          className="btn-outline" 
          style={{ padding: '0.45rem', border: '1px solid var(--color-border)', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--color-surface)', color: 'var(--color-text)', cursor: 'pointer' }}
          aria-label="Toggle Theme"
        >
          {isDark ? <Sun size={18} /> : <Moon size={18} />}
        </button>
      </header>

      {/* Drawer Overlay for Mobile */}
      <div 
        className={`admin-drawer-overlay ${sidebarOpen ? 'active' : ''}`} 
        onClick={() => setSidebarOpen(false)} 
      />

      <aside className={`admin-sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="admin-brand" style={{flexDirection: 'column', alignItems: 'flex-start', gap: '0.25rem', position: 'relative'}}>
          <div style={{display:'flex', alignItems:'center', justifyContent: 'space-between', width: '100%'}}>
            <div style={{display:'flex', alignItems:'center', gap:'0.75rem'}}>
              <img src="/logo.webp" alt="Logo" style={{height: '32px'}} />
              <span style={{fontWeight: 700, fontSize: '1.2rem', color: 'var(--color-primary)'}}>KX Admin</span>
            </div>
            <button 
              onClick={() => setSidebarOpen(false)} 
              className="btn-outline"
              style={{ display: 'none', padding: '0.25rem', border: 'none', background: 'transparent', color: 'var(--color-text-muted)', cursor: 'pointer' }}
              id="mobile-sidebar-close"
            >
              <X size={20} />
            </button>
          </div>
          <span className="badge badge-warning" style={{marginTop: '0.5rem'}}>{user.role?.toUpperCase()}</span>
        </div>
        <nav className="admin-nav">
          {(user.role === 'super_admin' || user.role === 'franchise_owner') && (
            <button className={`admin-nav-item ${activeTab==='franchises'?'active':''}`} onClick={()=>{setActiveTab('franchises'); setSidebarOpen(false);}}>
              <Building size={20}/> {user.role === 'super_admin' ? 'Franchises & Staff' : 'Branch Staff'}
            </button>
          )}
          {user.role === 'super_admin' && (
            <button className={`admin-nav-item ${activeTab==='customers'?'active':''}`} onClick={()=>{setActiveTab('customers'); setSidebarOpen(false);}}>
              <Users size={20}/> Customers
            </button>
          )}
          <button className={`admin-nav-item ${activeTab==='ramadan'?'active':''}`} onClick={()=>{setActiveTab('ramadan'); setSidebarOpen(false);}} style={{color: '#f59e0b'}}><Moon size={20}/> 🌙 Ramadan Buffet</button>
          <button className={`admin-nav-item ${activeTab==='reservations'?'active':''}`} onClick={()=>{setActiveTab('reservations'); setSidebarOpen(false);}}><CalendarDays size={20}/> Reservations</button>
          <button className={`admin-nav-item ${activeTab==='waitlist'?'active':''}`} onClick={()=>{setActiveTab('waitlist'); setSidebarOpen(false);}}><List size={20}/> Waitlist Overview</button>
          <button className={`admin-nav-item ${activeTab==='slots'?'active':''}`} onClick={()=>{setActiveTab('slots'); setSidebarOpen(false);}}><Layers size={20}/> Timing & Floor Plan</button>
          <button className={`admin-nav-item ${activeTab==='reporting'?'active':''}`} onClick={()=>{setActiveTab('reporting'); setSidebarOpen(false);}}><BarChart3 size={20}/> Reporting</button>
          <button className={`admin-nav-item ${activeTab==='settings'?'active':''}`} onClick={()=>{setActiveTab('settings'); setSidebarOpen(false);}}><Settings size={20}/> Settings</button>

          {/* Kiosk Display Link */}
          <a 
            href={!userAccess.isMultiBranch && userAccess.primaryBranchId ? `/kiosk?branch=${userAccess.primaryBranchId}` : (userAccess.allowedBranchIds.length > 0 ? `/kiosk?branch=${userAccess.allowedBranchIds[0]}` : '/kiosk')} 
            target="_blank" 
            rel="noopener noreferrer" 
            className="admin-nav-item"
            onClick={()=>setSidebarOpen(false)}
            style={{ textDecoration: 'none', marginTop: '0.5rem', borderTop: '1px solid var(--color-border)', paddingTop: '0.85rem' }}
          >
            <Tv size={20}/> <span>Live Kiosk</span> <ExternalLink size={14} style={{ marginLeft: 'auto', opacity: 0.6 }} />
          </a>

          {/* Customer Pass Live Demo Link */}
          <a 
            href={!userAccess.isMultiBranch && userAccess.primaryBranchId ? `/queue?demo=1&branch=${userAccess.primaryBranchId}` : (userAccess.allowedBranchIds.length > 0 ? `/queue?demo=1&branch=${userAccess.allowedBranchIds[0]}` : '/queue?demo=1')} 
            target="_blank" 
            rel="noopener noreferrer" 
            className="admin-nav-item"
            onClick={()=>setSidebarOpen(false)}
            style={{ textDecoration: 'none' }}
          >
            <Users size={20}/> <span>Customer Pass Demo</span> <ExternalLink size={14} style={{ marginLeft: 'auto', opacity: 0.6 }} />
          </a>
        </nav>
        <div style={{marginTop: 'auto', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.5rem'}}>
          <button className="admin-nav-item" onClick={toggleTheme}>
            {isDark ? <Sun size={20}/> : <Moon size={20}/>} {isDark ? 'Light Theme' : 'Dark Theme'}
          </button>
          <button className="admin-nav-item" onClick={handleLogout} style={{color: 'var(--color-error)'}}>
            <LogOut size={20}/> Logout
          </button>
        </div>
      </aside>
      <main className="admin-content">
        <div className="admin-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: 'var(--color-text-muted)' }}>
              Operations Desk
            </span>
            <span style={{ color: 'var(--color-border)' }}>•</span>
            <span style={{ fontSize: '0.84rem', fontWeight: 600, color: 'var(--color-text)' }}>
              {user.email}
            </span>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => { setSelfPwMsg({ type: '', text: '' }); setShowAccountModal(true); }}
              style={{ padding: '0.28rem 0.65rem', fontSize: '0.75rem', borderRadius: '999px', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
            >
              <KeyRound size={12} /> My Password
            </button>
          </div>
          <TorontoDigitalClock />
        </div>
        <div className="animate-fade-in" key={activeTab}>
          {renderContent()}
        </div>

        <AdminModal
          open={showAccountModal}
          onClose={() => setShowAccountModal(false)}
          title="My Account & Password"
          subtitle={`Signed in as ${user.email} (${(user.role || 'staff').replace('_', ' ').toUpperCase()})`}
          maxWidth="440px"
        >
          <form onSubmit={handleChangeOwnPassword} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
            {selfPwMsg.text && (
              <div style={{
                color: selfPwMsg.type === 'success' ? 'var(--color-success)' : 'var(--color-error)',
                background: selfPwMsg.type === 'success' ? 'rgba(43, 138, 62, 0.12)' : 'rgba(239, 68, 68, 0.1)',
                border: `1px solid ${selfPwMsg.type === 'success' ? 'rgba(43, 138, 62, 0.35)' : 'rgba(239, 68, 68, 0.3)'}`,
                borderRadius: '8px',
                padding: '0.6rem 0.8rem',
                fontSize: '0.84rem'
              }}>
                {selfPwMsg.text}
              </div>
            )}

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Current Password</label>
              <input
                type="password"
                required
                className="form-control"
                value={selfCurPw}
                onChange={e => setSelfCurPw(e.target.value)}
                placeholder="Enter current password"
              />
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">New Password</label>
              <input
                type="password"
                required
                minLength={6}
                className="form-control"
                value={selfNewPw}
                onChange={e => setSelfNewPw(e.target.value)}
                placeholder="Minimum 6 characters"
              />
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Confirm New Password</label>
              <input
                type="password"
                required
                minLength={6}
                className="form-control"
                value={selfConfirmPw}
                onChange={e => setSelfConfirmPw(e.target.value)}
                placeholder="Re-enter new password"
              />
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem', marginTop: '0.25rem' }}>
              <button type="submit" disabled={savingSelfPw} className="btn btn-primary" style={{ width: '100%' }}>
                {savingSelfPw ? 'Updating Password...' : 'Update My Password'}
              </button>
              <button
                type="button"
                onClick={handleSendOwnPasswordReset}
                className="btn btn-outline"
                style={{ width: '100%', fontSize: '0.85rem' }}
              >
                <Mail size={14} /> Send Password Reset Email Instead
              </button>
            </div>
          </form>
        </AdminModal>
      </main>
    </div>
  );
}

function WaitlistTab({ userFranchiseId, userFranchiseIds, userRole }) {
  const access = React.useMemo(
    () => resolveAdminBranchAccess({ role: userRole, franchiseId: userFranchiseId, franchiseIds: userFranchiseIds }),
    [userRole, userFranchiseId, JSON.stringify(userFranchiseIds)]
  );
  const [rawActiveWaitlist, setRawActiveWaitlist] = useState([]);
  const [historyList, setHistoryList] = useState([]);
  const [franchises, setFranchises] = useState([]);
  const [waitlistView, setWaitlistView] = useState('queue'); // 'queue' | 'today_seated' | 'history'
  const [seatedBannerMsg, setSeatedBannerMsg] = useState('');
  const [branchFilter, setBranchFilter] = useState(access.isMultiBranch ? 'all' : access.primaryBranchId);
  const [searchTerm, setSearchTerm] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [todayReservations, setTodayReservations] = useState([]);
  const [walkinTableModal, setWalkinTableModal] = useState(null);
  const [savingWalkinTable, setSavingWalkinTable] = useState(false);
  const [newParty, setNewParty] = useState({
    name: '',
    phone: '',
    email: '',
    bracket: 'small',
    adultsCount: 2,
    kidsCount: 0,
    infantsCount: 0,
    estWaitTimeMins: 15,
    franchiseId: access.isMultiBranch ? (access.allowedBranchIds[0] || '') : access.primaryBranchId
  });
  const [activeBrackets, setActiveBrackets] = useState([]);

  const accessibleFranchises = React.useMemo(
    () => access.filterAccessibleBranches(franchises),
    [franchises, access]
  );

  useEffect(() => {
    const tick = setInterval(() => setNowMs(Date.now()), 15000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    const unsubF = onSnapshot(collection(db, 'franchises'), snap => {
      const list = snap.docs
        .map(d => {
          const dt = d.data();
          return {
            id: d.id,
            name: dt.name,
            slug: dt.slug || '',
            location: dt.location || '',
            phone: dt.phone || '',
            reviewLink: dt.reviewLink || dt.googleReviewLink || '',
            kioskBrackets: dt.kioskBrackets || [],
            partyBrackets: dt.partyBrackets || [],
            floorPlan: dt.floorPlan || null
          };
        })
        .filter(f => f.id !== 'hq');
      setFranchises(list);
      const allowed = access.filterAccessibleBranches(list);
      setNewParty(prev => {
        if (prev.franchiseId && access.canAccessBranch(prev.franchiseId)) return prev;
        return { ...prev, franchiseId: allowed[0]?.id || '' };
      });
    });

    const todayResDate = getTorontoDateStr();
    const unsubTodayRes = onSnapshot(
      query(collection(db, 'reservations'), where('date', '==', todayResDate)),
      snap => {
        const resArr = [];
        snap.forEach(d => {
          const r = { id: d.id, ...d.data() };
          if (access.canAccessBranch(r.franchiseId)) resArr.push(r);
        });
        setTodayReservations(resArr);
      }
    );

    const q = query(collection(db, 'waitlist'));
    const unsub = onSnapshot(q, (snap) => {
      const activeArr = [];
      const historyArr = [];
      snap.forEach(doc => {
        const d = { id: doc.id, ...doc.data() };
        if (!access.canAccessBranch(d.franchiseId)) return;

        if (['waiting', 'ready'].includes(d.status)) {
          activeArr.push(d);
        } else {
          historyArr.push(d);
        }
      });

      historyArr.sort((a, b) => (b.timestamp?.toMillis ? b.timestamp.toMillis() : 0) - (a.timestamp?.toMillis ? a.timestamp.toMillis() : 0));
      setRawActiveWaitlist(activeArr);
      setHistoryList(historyArr);
    });
    return () => {
      unsub();
      unsubF();
      unsubTodayRes();
    };
  }, [access.primaryBranchId, access.isMultiBranch, JSON.stringify(access.allowedBranchIds)]);

  useEffect(() => {
    const targetFid = access.isMultiBranch ? newParty.franchiseId : access.primaryBranchId;
    if (!targetFid) {
      setActiveBrackets([
        { id: 'small', name: 'Small Groups', minSize: 2, maxSize: 5 },
        { id: 'large', name: 'Large Groups', minSize: 5, maxSize: 10 }
      ]);
      return;
    }
    const unsub = onSnapshot(doc(db, 'franchises', targetFid), docSnap => {
      if (docSnap.exists()) {
        const d = docSnap.data();
        const brackets = (d.kioskBrackets && d.kioskBrackets.length > 0)
          ? d.kioskBrackets
          : (d.partyBrackets && d.partyBrackets.length > 0
            ? d.partyBrackets
            : [
                { id: 'small', name: 'Small Groups', minSize: 2, maxSize: 5 },
                { id: 'large', name: 'Large Groups', minSize: 5, maxSize: 10 }
              ]);
        setActiveBrackets(brackets);
      }
    });
    return () => unsub();
  }, [newParty.franchiseId, access.isMultiBranch, access.primaryBranchId]);

  const getPartyEffectiveLane = React.useCallback((party) => {
    const fDoc = franchises.find(f => f.id === party.franchiseId);
    const brks = (fDoc?.kioskBrackets && fDoc.kioskBrackets.length > 0)
      ? fDoc.kioskBrackets
      : activeBrackets;
    return resolvePartyLaneId(party, brks);
  }, [franchises, activeBrackets]);

  const waitlist = React.useMemo(() => {
    const grouped = {};
    rawActiveWaitlist.forEach(d => {
      const laneId = getPartyEffectiveLane(d);
      if (!grouped[laneId]) grouped[laneId] = [];
      grouped[laneId].push(d);
    });
    for (const key in grouped) {
      grouped[key].sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0));
    }
    return grouped;
  }, [rawActiveWaitlist, getPartyEffectiveLane]);

  const adultsNum = Math.max(0, parseInt(newParty.adultsCount, 10) || 0);
  const kidsNum = Math.max(0, parseInt(newParty.kidsCount, 10) || 0);
  const infantsNum = Math.max(0, parseInt(newParty.infantsCount, 10) || 0);
  // Total party size includes all guests: Adults + Kids + Infants
  const totalSeatedCount = adultsNum + kidsNum + infantsNum;

  const activeLanes = React.useMemo(
    () => flattenWalkinLanes(activeBrackets),
    [activeBrackets]
  );

  const autoMatchedBracket = React.useMemo(() => {
    return matchWalkinLane({ partySize: totalSeatedCount, brackets: activeBrackets });
  }, [activeBrackets, totalSeatedCount]);

  // Resolve effective lane (respecting explicit sub-lane click on overlapping boundaries, else auto-matched)
  const effectiveBracket = React.useMemo(() => {
    return matchWalkinLane({
      partySize: totalSeatedCount,
      preferredLaneId: newParty.bracket,
      brackets: activeBrackets
    });
  }, [activeBrackets, newParty.bracket, totalSeatedCount]);

  // Keep bracket auto-assigned whenever Adults/Kids/Infants or activeBrackets change
  useEffect(() => {
    const nextBracketId = effectiveBracket ? effectiveBracket.id : '';
    setNewParty(prev => (prev.bracket === nextBracketId ? prev : { ...prev, bracket: nextBracketId }));
  }, [effectiveBracket]);

  const handleCountChange = (field, rawVal) => {
    const cleanVal = rawVal === '' ? '' : Math.max(0, parseInt(rawVal, 10) || 0);
    setNewParty(prev => {
      const next = { ...prev, [field]: cleanVal };
      const nextAdults = Math.max(0, parseInt(next.adultsCount, 10) || 0);
      const nextKids = Math.max(0, parseInt(next.kidsCount, 10) || 0);
      const nextInfants = Math.max(0, parseInt(next.infantsCount, 10) || 0);
      const nextTotal = nextAdults + nextKids + nextInfants;
      const autoL = matchWalkinLane({ partySize: nextTotal, brackets: activeBrackets });
      return {
        ...next,
        bracket: autoL ? autoL.id : ''
      };
    });
  };

  const handleSelectBracket = (lane) => {
    const min = Math.max(1, Number(lane.minSize) || 1);
    const max = Math.max(min, Number(lane.maxSize) || min);
    const inRange = totalSeatedCount >= min && totalSeatedCount <= max && adultsNum >= 1;
    setNewParty(prev => ({
      ...prev,
      bracket: lane.id,
      adultsCount: inRange ? prev.adultsCount : min,
      kidsCount: inRange ? prev.kidsCount : 0,
      infantsCount: inRange ? prev.infantsCount : 0
    }));
  };

  const handleAdd = async (e) => {
    e.preventDefault();
    const targetFid = access.isMultiBranch ? newParty.franchiseId : access.primaryBranchId;
    if (!targetFid || !access.canAccessBranch(targetFid)) return alert('Select target branch');

    if (adultsNum < 1) {
      return alert('At least 1 adult is required for a walk-in party.');
    }
    if (totalSeatedCount < 1) {
      return alert('Total walk-in people (Adults + Kids + Infants) must be at least 1.');
    }

    const matchingLane = effectiveBracket;
    if (!matchingLane) {
      return alert(`Total walk-in count of ${totalSeatedCount} (Adults + Kids + Infants) does not match any configured waitlist lane for this branch.`);
    }

    const targetBracketId = matchingLane.id;
    const branchQueueCount = (waitlist[targetBracketId] || []).filter(p => p.franchiseId === targetFid).length;
    const position = branchQueueCount + 1;
    const formattedPhone = formatPhoneNumber(newParty.phone);

    try {
      const partyPayload = {
        name: newParty.name,
        phone: formattedPhone,
        email: newParty.email || '',
        estWaitTimeMins: newParty.estWaitTimeMins,
        partySize: totalSeatedCount,
        adultsCount: adultsNum,
        kidsCount: kidsNum,
        infantsCount: infantsNum,
        bracket: targetBracketId,
        parentBracketId: matchingLane.parentId || targetBracketId,
        position,
        status: 'waiting',
        franchiseId: targetFid,
        timestamp: serverTimestamp()
      };

      const docRef = await addDoc(collection(db, 'waitlist'), partyPayload);

      // Trigger notifications for walk-in customer (Email + SMS)
      const fDoc = franchises.find(f => f.id === targetFid);
      triggerWaitlistNotifications({
        id: docRef.id,
        ...partyPayload
      }, fDoc);

      const defaultLane = activeLanes[0];
      const defaultMin = Math.max(1, Number(defaultLane?.minSize) || 2);
      const defaultBracket = matchWalkinLane({ partySize: defaultMin, brackets: activeBrackets }) || defaultLane;
      setNewParty({
        name: '',
        phone: '',
        email: '',
        bracket: defaultBracket ? defaultBracket.id : targetBracketId,
        adultsCount: defaultMin,
        kidsCount: 0,
        infantsCount: 0,
        estWaitTimeMins: 15,
        franchiseId: newParty.franchiseId
      });
    } catch (err) {
      console.error(err);
      alert('Error adding to waitlist. Setup Firebase correctly.');
    }
  };

  const updateStatus = async (party, newStatus) => {
    try {
      const batch = writeBatch(db);
      const partyRef = doc(db, 'waitlist', party.id);
      const statusUpdate = { status: newStatus, statusUpdatedAt: serverTimestamp() };
      const fObj = franchises.find(f => f.id === party.franchiseId) || { id: party.franchiseId, name: 'KarachiXpress' };

      if (newStatus === 'seated') {
        statusUpdate.seatedAt = serverTimestamp();
        statusUpdate.tableCleared = false;
        if (!party.linkedReservationId) {
          const nowHHMM = getTorontoTimeHHMM();
          const savedRes = await saveTableReservationBlock({
            db,
            franchise: fObj,
            reservations: todayReservations,
            name: party.name || 'Walk-in Guest',
            phone: party.phone || '',
            email: party.email || '',
            partySize: Number(party.partySize) || 2,
            date: getTorontoDateStr(),
            fromTime: nowHHMM,
            toTime: addMinutesToHHMM(nowHHMM, 90),
            tablesToBook: Array.isArray(party.tables) ? party.tables : [],
            bracketId: party.bracket || 'small',
            source: 'walkin',
            status: 'seated',
            blockCustomerSlots: false,
            waitlistId: party.id
          });
          statusUpdate.linkedReservationId = savedRes.id;
        }
      }
      if (newStatus === 'ready') statusUpdate.readyAt = serverTimestamp();
      batch.update(partyRef, statusUpdate);

      // Auto-bump logic: Only decrement positions within the SAME franchise & sub-lane.
      const partyLaneId = getPartyEffectiveLane(party);
      if (['seated', 'no-show', 'cancelled'].includes(newStatus) && ['waiting', 'ready'].includes(party.status)) {
        const qBehind = query(
          collection(db, 'waitlist'),
          where('franchiseId', '==', party.franchiseId)
        );
        const behindSnap = await getDocs(qBehind);
        behindSnap.forEach(d => {
          const data = d.data();
          if (['waiting', 'ready'].includes(data.status) && getPartyEffectiveLane({ ...data, id: d.id }) === partyLaneId && data.position > party.position) {
            batch.update(d.ref, { position: data.position - 1 });
          }
        });
      }

      await batch.commit();

      if (newStatus === 'seated') {
        setSeatedBannerMsg(`${party.name} marked Seated — moved to "Today's Seated Walk-ins" to mark Order Placed.`);
      }

      // Trigger notification for walk-in customer status change (Email + SMS)
      const targetFid = party.franchiseId;
      const fDoc = franchises.find(f => f.id === targetFid);
      triggerWaitlistNotifications({
        ...party,
        status: newStatus
      }, fDoc);
    } catch (err) {
      console.error(err);
    }
  };

  // Internal branch-only marker ("Order Placed") — does NOT send SMS/Email to customer
  const toggleOrderPlaced = async (party) => {
    try {
      const nextVal = !party.orderPlaced;
      await updateDoc(doc(db, 'waitlist', party.id), {
        orderPlaced: nextVal,
        orderPlacedAt: nextVal ? serverTimestamp() : null
      });
    } catch (err) {
      console.error('Error toggling orderPlaced:', err);
    }
  };

  const moveQueuePosition = async (party, delta) => {
    const laneId = getPartyEffectiveLane(party);
    const sameBranchQueue = (waitlist[laneId] || [])
      .filter(item => item.franchiseId === party.franchiseId)
      .sort((a, b) => a.position - b.position);
    const idx = sameBranchQueue.findIndex(item => item.id === party.id);
    const targetIdx = idx + delta;
    if (idx < 0 || targetIdx < 0 || targetIdx >= sameBranchQueue.length) return;

    const neighbor = sameBranchQueue[targetIdx];
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'waitlist', party.id), { position: neighbor.position });
      batch.update(doc(db, 'waitlist', neighbor.id), { position: party.position });
      await batch.commit();
    } catch (err) {
      console.error('Error reordering waitlist position:', err);
    }
  };

  const openWalkinTableModal = (party) => {
    const fObj = franchises.find(f => f.id === party.franchiseId);
    const branchTables = getAllTablesFromFloorPlan(fObj?.floorPlan);
    if (branchTables.length === 0) {
      alert('No floor plan tables configured for this branch yet. Configure tables under Schedule & Floor Plans first.');
      return;
    }
    const existingTbls = getReservationTableLabels(party);
    const nowHHMM = getTorontoTimeHHMM();
    setWalkinTableModal({
      party,
      table1: existingTbls[0] || '',
      extraTables: existingTbls.slice(1),
      combine: existingTbls.length > 1,
      fromTime: nowHHMM,
      toTime: addMinutesToHHMM(nowHHMM, 90),
      durationMins: 90,
      blockCustomerSlots: false
    });
  };

  const confirmWalkinTableBlock = async (e) => {
    e.preventDefault();
    if (!walkinTableModal || !walkinTableModal.table1 || savingWalkinTable) return;
    const { party, table1, extraTables, combine, fromTime, toTime, blockCustomerSlots } = walkinTableModal;
    const cleanExtras = combine
      ? (Array.isArray(extraTables) ? extraTables : []).filter(lbl => lbl && lbl !== table1)
      : [];
    const chosenTables = [table1, ...cleanExtras];
    const targetDate = getTorontoDateStr();
    const fObj = franchises.find(f => f.id === party.franchiseId) || { id: party.franchiseId, name: 'KarachiXpress' };

    setSavingWalkinTable(true);
    try {
      const wasActiveQueue = ['waiting', 'ready'].includes(party.status);
      const savedRes = await saveTableReservationBlock({
        db,
        franchise: fObj,
        reservations: todayReservations,
        name: party.name || 'Walk-in Guest',
        phone: party.phone || '',
        email: party.email || '',
        partySize: Number(party.partySize) || 2,
        date: targetDate,
        fromTime: fromTime || getTorontoTimeHHMM(),
        toTime: toTime || addMinutesToHHMM(fromTime || getTorontoTimeHHMM(), 90),
        tablesToBook: chosenTables,
        bracketId: party.bracket || 'small',
        source: 'walkin',
        status: 'seated',
        blockCustomerSlots: Boolean(blockCustomerSlots),
        waitlistId: party.id,
        existingReservationId: party.linkedReservationId || null
      });

      const batch = writeBatch(db);
      const partyRef = doc(db, 'waitlist', party.id);
      const waitUpdate = {
        table: chosenTables.join(' + '),
        tables: chosenTables,
        linkedReservationId: savedRes.id,
        tableCleared: false
      };

      if (party.status !== 'seated') {
        waitUpdate.status = 'seated';
        waitUpdate.statusUpdatedAt = serverTimestamp();
        waitUpdate.seatedAt = serverTimestamp();
      }
      batch.update(partyRef, waitUpdate);

      if (wasActiveQueue) {
        const partyLaneId = getPartyEffectiveLane(party);
        const qBehind = query(
          collection(db, 'waitlist'),
          where('franchiseId', '==', party.franchiseId)
        );
        const behindSnap = await getDocs(qBehind);
        behindSnap.forEach(d => {
          const data = d.data();
          if (['waiting', 'ready'].includes(data.status) && getPartyEffectiveLane({ ...data, id: d.id }) === partyLaneId && data.position > party.position) {
            batch.update(d.ref, { position: data.position - 1 });
          }
        });
      }

      await batch.commit();

      if (wasActiveQueue) {
        triggerWaitlistNotifications({
          ...party,
          status: 'seated'
        }, fObj);
      }

      setSeatedBannerMsg(`${party.name} seated & ${formatAssignedTables(chosenTables)} booked under Reservations Floor Plan as Walk-in.`);
      setWalkinTableModal(null);
    } catch (err) {
      console.error('Error blocking table for walk-in:', err);
      alert(err.message || 'Failed to block table.');
    } finally {
      setSavingWalkinTable(false);
    }
  };

  const clearWalkinTable = async (party) => {
    if (!party) return;
    try {
      const shouldSendReview = !party.reviewNotificationSent;

      if (party.linkedReservationId) {
        await updateDoc(doc(db, 'reservations', party.linkedReservationId), {
          status: 'completed',
          completedAt: serverTimestamp(),
          clearedEarly: true,
          reviewNotificationSent: true,
          previousStatus: 'seated',
          previousTable: party.table || '',
          previousTables: Array.isArray(party.tables) ? party.tables : [],
          previousIsCombined: Boolean(party.tables && party.tables.length > 1)
        });
      }
      await updateDoc(doc(db, 'waitlist', party.id), {
        tableCleared: true,
        tableClearedAt: serverTimestamp(),
        completedAt: serverTimestamp(),
        reviewNotificationSent: true
      });

      if (shouldSendReview && (party.email || party.phone)) {
        const fObj = franchises.find(f => f.id === party.franchiseId);
        triggerThankYouReviewNotifications({ guest: party, franchise: fObj });
      }

      const tblLabel = formatAssignedTables(party);
      const reviewNote = shouldSendReview && (party.email || party.phone) ? ' Thank-you & Google review link sent!' : '';
      setSeatedBannerMsg(
        tblLabel
          ? `${tblLabel} cleared (${party.name} done billing) — now available!${reviewNote}`
          : `${party.name} done billing & completed!${reviewNote}`
      );
    } catch (err) {
      console.error('Error clearing walk-in table:', err);
      alert('Failed to complete billing: ' + err.message);
    }
  };

  const revertWalkinToQueue = async (party) => {
    if (!window.confirm(`Revert ${party.name} back to Active Waiting Queue?`)) return;
    try {
      const bId = party.bracket || 'small';
      const activeCount = (waitlist[bId] || []).filter(item => item.franchiseId === party.franchiseId).length;
      if (party.linkedReservationId) {
        try {
          await updateDoc(doc(db, 'reservations', party.linkedReservationId), {
            status: 'cancelled',
            table: '',
            tables: [],
            isCombined: false
          });
        } catch (resErr) {
          console.warn('Could not release linked reservation block:', resErr);
        }
      }
      await updateDoc(doc(db, 'waitlist', party.id), {
        status: 'waiting',
        position: activeCount + 1,
        statusUpdatedAt: null,
        table: '',
        tables: [],
        linkedReservationId: '',
        tableCleared: false
      });
    } catch (err) {
      console.error('Error reverting walk-in party:', err);
      alert('Failed to revert walk-in party.');
    }
  };

  const filterQueueItem = (p) => {
    if (!access.canAccessBranch(p.franchiseId)) return false;
    if (access.isMultiBranch && branchFilter !== 'all' && p.franchiseId !== branchFilter) return false;
    if (!searchTerm.trim()) return true;
    const q = searchTerm.trim().toLowerCase();
    return (p.name || '').toLowerCase().includes(q) || (p.phone || '').toLowerCase().includes(q);
  };

  const todayTorontoStr = getTorontoDateStr(nowMs);
  const allActiveFlat = Object.values(waitlist).flat().filter(filterQueueItem);
  const waitingPartiesCount = allActiveFlat.filter(p => p.status === 'waiting').length;
  const readyPartiesCount = allActiveFlat.filter(p => p.status === 'ready').length;
  const totalQueuedGuests = allActiveFlat.reduce((sum, p) => sum + (Number(p.partySize) || 0), 0);
  const overdueCount = allActiveFlat.filter(p => {
    if (p.status !== 'waiting' || !p.timestamp?.toMillis) return false;
    const elapsed = Math.floor((nowMs - p.timestamp.toMillis()) / 60000);
    return elapsed > (Number(p.estWaitTimeMins) || 15);
  }).length;

  const filteredHistoryAll = historyList.filter(filterQueueItem);
  const todaySeatedWalkins = filteredHistoryAll
    .filter(h => {
      if (h.status !== 'seated') return false;
      const seatedMs = h.statusUpdatedAt?.toMillis
        ? h.statusUpdatedAt.toMillis()
        : (h.timestamp?.toMillis ? h.timestamp.toMillis() : 0);
      return seatedMs ? getTorontoDateStr(seatedMs) === todayTorontoStr : true;
    })
    .sort((a, b) => {
      if (Boolean(a.orderPlaced) !== Boolean(b.orderPlaced)) return a.orderPlaced ? 1 : -1;
      const am = a.statusUpdatedAt?.toMillis ? a.statusUpdatedAt.toMillis() : 0;
      const bm = b.statusUpdatedAt?.toMillis ? b.statusUpdatedAt.toMillis() : 0;
      return bm - am;
    });
  const pendingOrderWalkinsCount = todaySeatedWalkins.filter(w => !w.orderPlaced).length;

  const renderTable = (items) => {
    const filteredItems = items.filter(filterQueueItem);
    return (
      <div className="data-table-container">
        <table className="data-table">
          <thead>
            <tr>
              <th>Pos</th>
              <th>Guest</th>
              <th>Party</th>
              <th>Wait Timer</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredItems.map(p => {
              const createdMs = p.timestamp?.toMillis ? p.timestamp.toMillis() : null;
              const elapsedMins = createdMs ? Math.max(0, Math.floor((nowMs - createdMs) / 60000)) : null;
              const quotedMins = Number(p.estWaitTimeMins) || 15;
              const isOverdue = p.status === 'waiting' && elapsedMins !== null && elapsedMins > quotedMins;
              const branchQueue = (waitlist[getPartyEffectiveLane(p)] || []).filter(item => item.franchiseId === p.franchiseId);
              const qIdx = branchQueue.findIndex(item => item.id === p.id);

              return (
                <tr key={p.id}>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                      <strong style={{ fontSize: '1.1rem', color: 'var(--color-primary)' }}>#{p.position}</strong>
                      <div style={{ display: 'inline-flex', flexDirection: 'column', gap: '0.15rem' }}>
                        <button
                          type="button"
                          className="btn btn-outline"
                          disabled={qIdx <= 0}
                          onClick={() => moveQueuePosition(p, -1)}
                          title="Move party up in queue"
                          aria-label="Move up"
                          style={{ padding: '0.1rem 0.25rem', lineHeight: 1, opacity: qIdx <= 0 ? 0.35 : 1 }}
                        >
                          <ArrowUp size={11} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline"
                          disabled={qIdx < 0 || qIdx >= branchQueue.length - 1}
                          onClick={() => moveQueuePosition(p, 1)}
                          title="Move party down in queue"
                          aria-label="Move down"
                          style={{ padding: '0.1rem 0.25rem', lineHeight: 1, opacity: (qIdx < 0 || qIdx >= branchQueue.length - 1) ? 0.35 : 1 }}
                        >
                          <ArrowDown size={11} />
                        </button>
                      </div>
                    </div>
                  </td>
                  <td style={{ fontWeight: 600 }}>
                    <div>{p.name}</div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)', fontWeight: 400 }}>{p.phone}</div>
                    {access.isMultiBranch && (
                      <div style={{ fontSize: '0.74rem', color: 'var(--color-primary)', marginTop: '0.15rem' }}>
                        📍 {franchises.find(f => f.id === p.franchiseId)?.name || (p.franchiseId === 'hq' ? 'All Branches' : 'HQ')}
                      </div>
                    )}
                  </td>
                  <td style={{ fontWeight: 600 }}>
                    <div>{p.partySize} Guests</div>
                    {(p.adultsCount !== undefined || p.kidsCount !== undefined || p.infantsCount > 0) && (
                      <div style={{ fontSize: '0.73rem', color: 'var(--color-text-muted)', fontWeight: 500, marginTop: '0.15rem' }}>
                        {p.adultsCount || 0}A · {p.kidsCount || 0}K{p.infantsCount > 0 ? ` · ${p.infantsCount} Baby` : ''}
                      </div>
                    )}
                  </td>
                  <td>
                    <div style={{ fontSize: '0.84rem', fontWeight: 600, color: isOverdue ? 'var(--color-error)' : 'var(--color-text)' }}>
                      {elapsedMins !== null ? `${elapsedMins}m waiting` : 'Just added'}
                    </div>
                    <div style={{ fontSize: '0.74rem', color: isOverdue ? 'var(--color-error)' : 'var(--color-text-muted)' }}>
                      {quotedMins}m quoted{isOverdue ? ` (+${elapsedMins - quotedMins}m overdue)` : ''}
                    </div>
                  </td>
                  <td>
                    <span className={`badge ${p.status === 'ready' ? 'badge-success' : 'badge-warning'}`}>
                      {p.status === 'ready' ? 'ready to be seated' : p.status}
                    </span>
                  </td>
                  <td style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', alignItems: 'center' }}>
                    {p.status === 'waiting' && (
                      <button className="action-btn action-seat" style={{ background: 'var(--color-primary)' }} onClick={() => updateStatus(p, 'ready')}>
                        Ready
                      </button>
                    )}
                    {p.status === 'ready' && (
                      <>
                        {getAllTablesFromFloorPlan(franchises.find(f => f.id === p.franchiseId)?.floorPlan).length > 0 && (
                          <button
                            type="button"
                            className="action-btn action-seat"
                            style={{ background: '#0284c7', color: '#fff' }}
                            onClick={() => openWalkinTableModal(p)}
                            title="Seat walk-in and block a table on the Floor Plan"
                          >
                            🪑 Seat + Block Table
                          </button>
                        )}
                        <button className="action-btn action-seat" onClick={() => updateStatus(p, 'seated')}>Seated</button>
                        <button className="btn btn-outline" style={{ padding: '0.28rem 0.55rem', fontSize: '0.74rem' }} onClick={() => updateStatus(p, 'waiting')}>
                          Wait
                        </button>
                      </>
                    )}
                    <button className="action-btn action-cancel" onClick={() => updateStatus(p, 'no-show')}>No Show</button>
                    <a
                      href={`/queue?party=${p.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-outline"
                      style={{ padding: '0.28rem 0.55rem', fontSize: '0.74rem', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                      title="Open this guest's live SMS queue pass"
                    >
                      Pass <ExternalLink size={11} />
                    </a>
                  </td>
                </tr>
              );
            })}
            {filteredItems.length === 0 && (
              <tr>
                <td colSpan="6" style={{ textAlign: 'center', color: 'var(--color-text-muted)' }}>
                  No parties matching filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <div className="animate-fade-in">
      <div className="dashboard-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          <h1 className="dashboard-title">Waitlist Management</h1>
          <a
            href={!access.isMultiBranch && access.primaryBranchId ? `/kiosk?branch=${access.primaryBranchId}` : (newParty.franchiseId ? `/kiosk?branch=${newParty.franchiseId}` : '/kiosk')}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-outline"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', textDecoration: 'none', padding: '0.45rem 0.85rem', fontSize: '0.85rem' }}
          >
            <Tv size={16} /> Open Kiosk Display ↗
          </a>
          <a
            href={!access.isMultiBranch && access.primaryBranchId ? `/queue?demo=1&branch=${access.primaryBranchId}` : (newParty.franchiseId ? `/queue?demo=1&branch=${newParty.franchiseId}` : '/queue?demo=1')}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-outline"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', textDecoration: 'none', padding: '0.45rem 0.85rem', fontSize: '0.85rem', borderColor: 'var(--color-primary)', color: 'var(--color-primary)' }}
          >
            <ExternalLink size={15} /> Customer Pass Demo ↗
          </a>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
          <input
            type="search"
            className="form-control"
            style={{ width: '190px', padding: '0.42rem 0.7rem', fontSize: '0.85rem' }}
            placeholder="Search guest or phone..."
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
          />
          {access.isMultiBranch && (
            <select
              className="form-control"
              style={{ width: 'auto', padding: '0.42rem 0.7rem', fontSize: '0.85rem' }}
              value={branchFilter}
              onChange={e => {
                const val = e.target.value;
                setBranchFilter(val);
                if (val !== 'all') setNewParty(prev => ({ ...prev, franchiseId: val }));
              }}
            >
              <option value="all">{access.isGlobalAll ? 'All Branches' : 'All Assigned Branches'}</option>
              {accessibleFranchises.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          )}
        </div>
      </div>

      {/* Big Easy-to-Navigate Mode Switcher */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))',
        gap: '0.75rem',
        marginBottom: '1.25rem'
      }}>
        <button
          type="button"
          onClick={() => setWaitlistView('queue')}
          className={`btn ${waitlistView === 'queue' ? 'btn-primary' : 'btn-outline'}`}
          style={{
            padding: '0.85rem 1rem',
            fontSize: '1rem',
            fontWeight: 700,
            borderRadius: '12px',
            justifyContent: 'space-between'
          }}
        >
          <span>1. Waiting Queue</span>
          <span className="badge" style={{
            background: waitlistView === 'queue' ? 'rgba(255,255,255,0.22)' : 'var(--subtle-bg)',
            color: waitlistView === 'queue' ? '#fff' : 'var(--color-text)',
            fontSize: '0.85rem'
          }}>
            {allActiveFlat.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => { setWaitlistView('today_seated'); setSeatedBannerMsg(''); }}
          className={`btn ${waitlistView === 'today_seated' ? 'btn-primary' : 'btn-outline'}`}
          style={{
            padding: '0.85rem 1rem',
            fontSize: '1rem',
            fontWeight: 700,
            borderRadius: '12px',
            justifyContent: 'space-between',
            borderColor: waitlistView === 'today_seated' ? 'transparent' : (pendingOrderWalkinsCount > 0 ? '#f59e0b' : undefined)
          }}
        >
          <span>2. Today&apos;s Seated Walk-ins</span>
          <span className="badge" style={{
            background: pendingOrderWalkinsCount > 0 ? '#f59e0b' : 'rgba(52,199,89,0.2)',
            color: pendingOrderWalkinsCount > 0 ? '#000' : 'var(--color-success)',
            fontSize: '0.82rem',
            fontWeight: 800
          }}>
            {pendingOrderWalkinsCount > 0 ? `${pendingOrderWalkinsCount} Need Order` : `${todaySeatedWalkins.length} Seated`}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setWaitlistView('history')}
          className={`btn ${waitlistView === 'history' ? 'btn-primary' : 'btn-outline'}`}
          style={{
            padding: '0.85rem 1rem',
            fontSize: '1rem',
            fontWeight: 700,
            borderRadius: '12px',
            justifyContent: 'space-between'
          }}
        >
          <span>3. Past History</span>
          <span className="badge" style={{
            background: waitlistView === 'history' ? 'rgba(255,255,255,0.22)' : 'var(--subtle-bg)',
            color: waitlistView === 'history' ? '#fff' : 'var(--color-text)',
            fontSize: '0.85rem'
          }}>
            {filteredHistoryAll.length}
          </span>
        </button>
      </div>

      {seatedBannerMsg && waitlistView === 'queue' && (
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '0.75rem',
          padding: '0.85rem 1.1rem',
          marginBottom: '1.1rem',
          borderRadius: '12px',
          background: 'rgba(52, 199, 89, 0.14)',
          border: '1px solid rgba(52, 199, 89, 0.45)',
          color: 'var(--color-text)',
          fontSize: '0.95rem',
          fontWeight: 600
        }}>
          <span>✅ {seatedBannerMsg}</span>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button
              type="button"
              className="btn btn-primary"
              style={{ padding: '0.45rem 0.9rem', fontSize: '0.88rem' }}
              onClick={() => { setWaitlistView('today_seated'); setSeatedBannerMsg(''); }}
            >
              Open Today&apos;s Seated →
            </button>
            <button type="button" className="btn btn-outline" style={{ padding: '0.45rem 0.65rem', fontSize: '0.82rem' }} onClick={() => setSeatedBannerMsg('')}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Waitlist Live KPI Strip */}
      <div className="waitlist-kpi-grid">
        <div className="waitlist-kpi-card">
          <span className="waitlist-kpi-label">Waiting Parties</span>
          <span className="waitlist-kpi-value">{waitingPartiesCount}</span>
        </div>
        <div className="waitlist-kpi-card">
          <span className="waitlist-kpi-label">Queued Guests</span>
          <span className="waitlist-kpi-value">{totalQueuedGuests}</span>
        </div>
        <div className="waitlist-kpi-card">
          <span className="waitlist-kpi-label">Ready to be Seated</span>
          <span className="waitlist-kpi-value" style={{ color: 'var(--color-success)' }}>{readyPartiesCount}</span>
        </div>
        <div className="waitlist-kpi-card">
          <span className="waitlist-kpi-label">Overdue Parties</span>
          <span className="waitlist-kpi-value" style={{ color: overdueCount > 0 ? 'var(--color-error)' : 'var(--color-text)' }}>{overdueCount}</span>
        </div>
      </div>

      {waitlistView === 'queue' && (
        <>
          <form className="add-panel" onSubmit={handleAdd} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
            <div>
              <div style={{ fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--color-text-muted)', marginBottom: '0.45rem' }}>
                Target Queue Bracket (Configured Walk-in Sizes)
              </div>
              <div className="waitlist-bracket-chips">
                {activeBrackets.map(b => {
                  const subLanes = getBracketEffectiveLanes(b);
                  if (subLanes.length === 1 && !subLanes[0].isSubLane) {
                    const lane = subLanes[0];
                    const isActive = newParty.bracket === lane.id;
                    const countInLane = (waitlist[lane.id] || []).filter(filterQueueItem).length;
                    return (
                      <button
                        type="button"
                        key={lane.id}
                        className={`waitlist-bracket-chip ${isActive ? 'active' : ''}`}
                        onClick={() => handleSelectBracket(lane)}
                      >
                        <span>{b.name} ({lane.minSize}-{lane.maxSize} guests)</span>
                        <span className="badge badge-primary" style={{ fontSize: '0.7rem', padding: '0.12rem 0.45rem' }}>{countInLane}</span>
                      </button>
                    );
                  }
                  return (
                    <div
                      key={b.id}
                      style={{
                        display: 'inline-flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        gap: '0.35rem',
                        padding: '0.28rem 0.45rem',
                        borderRadius: '10px',
                        border: '1px solid var(--color-border)',
                        background: 'var(--subtle-bg)'
                      }}
                    >
                      <span style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--color-text-muted)', paddingRight: '0.25rem' }}>
                        {b.name}:
                      </span>
                      {subLanes.map(lane => {
                        const isActive = newParty.bracket === lane.id;
                        const countInLane = (waitlist[lane.id] || []).filter(filterQueueItem).length;
                        return (
                          <button
                            type="button"
                            key={lane.id}
                            className={`waitlist-bracket-chip ${isActive ? 'active' : ''}`}
                            style={{ padding: '0.25rem 0.55rem', fontSize: '0.78rem' }}
                            onClick={() => handleSelectBracket(lane)}
                          >
                            <span>{lane.name} ({lane.minSize}-{lane.maxSize})</span>
                            <span className="badge badge-primary" style={{ fontSize: '0.68rem', padding: '0.08rem 0.4rem' }}>{countInLane}</span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.9rem', alignItems: 'end', width: '100%' }}>
              <div className="form-group" style={{ margin: 0, flex: '1 1 175px' }}>
                <label className="form-label">Customer Name</label>
                <input type="text" required className="form-control" value={newParty.name} onChange={e => setNewParty({ ...newParty, name: e.target.value })} placeholder="Walk-in Name" />
              </div>
              <div className="form-group" style={{ margin: 0, flex: '1 1 175px' }}>
                <label className="form-label">Phone Num</label>
                <input
                  type="tel"
                  required
                  className="form-control"
                  value={newParty.phone}
                  onChange={e => setNewParty({ ...newParty, phone: e.target.value })}
                  onBlur={e => setNewParty({ ...newParty, phone: formatPhoneNumber(e.target.value) })}
                  placeholder="+1 (416) 123-4567"
                />
              </div>
              <div className="form-group" style={{ margin: 0, flex: '1 1 175px' }}>
                <label className="form-label">Email (Optional)</label>
                <input
                  type="email"
                  className="form-control"
                  value={newParty.email || ''}
                  onChange={e => setNewParty({ ...newParty, email: e.target.value })}
                  placeholder="customer@email.com"
                />
              </div>

              {access.isMultiBranch && (
                <div className="form-group" style={{ margin: 0, flex: '1 1 165px' }}>
                  <label className="form-label">Branch Assign</label>
                  <select className="form-control" value={newParty.franchiseId} onChange={e => setNewParty({ ...newParty, franchiseId: e.target.value })}>
                    <option value="">Select Branch...</option>
                    {accessibleFranchises.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
                  </select>
                </div>
              )}

              <div className="form-group" style={{ margin: 0, flex: '1 1 140px' }}>
                <label className="form-label">Wait Time</label>
                <select className="form-control" value={newParty.estWaitTimeMins} onChange={e => setNewParty({ ...newParty, estWaitTimeMins: parseInt(e.target.value, 10) })}>
                  <option value={10}>10 mins</option>
                  <option value={15}>15 mins</option>
                  <option value={30}>30 mins</option>
                  <option value={45}>45 mins</option>
                  <option value={60}>60 mins</option>
                  <option value={90}>1 hr 30m</option>
                  <option value={120}>2 hours</option>
                </select>
              </div>

              <div className="form-group" style={{ margin: 0, flex: '1 1 90px' }}>
                <label className="form-label">Adults</label>
                <input
                  type="number"
                  min="0"
                  required
                  className="form-control"
                  value={newParty.adultsCount}
                  onChange={e => handleCountChange('adultsCount', e.target.value)}
                  placeholder="2"
                />
              </div>
              <div className="form-group" style={{ margin: 0, flex: '1 1 85px' }}>
                <label className="form-label">Kids</label>
                <input
                  type="number"
                  min="0"
                  className="form-control"
                  value={newParty.kidsCount}
                  onChange={e => handleCountChange('kidsCount', e.target.value)}
                  placeholder="0"
                />
              </div>
              <div className="form-group" style={{ margin: 0, flex: '1 1 95px' }}>
                <label className="form-label">Infants / Babies</label>
                <input
                  type="number"
                  min="0"
                  className="form-control"
                  value={newParty.infantsCount}
                  onChange={e => handleCountChange('infantsCount', e.target.value)}
                  placeholder="0"
                />
              </div>

              <button
                type="submit"
                className="btn btn-primary"
                disabled={adultsNum < 1 || !effectiveBracket}
                style={{ height: 'fit-content' }}
              >
                Add Walk-in
              </button>
            </div>

            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '0.6rem',
              padding: '0.65rem 0.9rem',
              borderRadius: '10px',
              background: 'var(--subtle-bg)',
              border: effectiveBracket ? '1px solid var(--color-border)' : '1px solid rgba(239, 68, 68, 0.45)',
              fontSize: '0.84rem'
            }}>
              <div>
                <strong style={{ color: 'var(--color-text)' }}>Auto Total (Adults + Kids + Infants): {totalSeatedCount} {totalSeatedCount === 1 ? 'Person' : 'People'}</strong>
                {infantsNum > 0 && (
                  <span style={{ color: 'var(--color-text-muted)', marginLeft: '0.5rem' }}>
                    (Includes {infantsNum} {infantsNum === 1 ? 'Infant' : 'Infants'})
                  </span>
                )}
              </div>
              <div>
                {adultsNum < 1 ? (
                  <span style={{ color: 'var(--color-error)', fontWeight: 600 }}>At least 1 adult required</span>
                ) : effectiveBracket ? (
                  <span className="badge badge-success" style={{ fontWeight: 700 }}>
                    Assigned Lane: {effectiveBracket.isSubLane ? `${effectiveBracket.parentName} — ${effectiveBracket.name}` : effectiveBracket.name} ({effectiveBracket.minSize}-{effectiveBracket.maxSize})
                  </span>
                ) : (
                  <span style={{ color: 'var(--color-error)', fontWeight: 600 }}>
                    Outside branch waitlist bracket limits ({activeLanes.map(l => `${l.minSize}-${l.maxSize}`).join(', ')})
                  </span>
                )}
              </div>
            </div>
          </form>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 400px), 1fr))', gap: '1rem' }}>
            {activeBrackets.map(b => {
              const subLanes = getBracketEffectiveLanes(b);
              const totalBracketQueueCount = subLanes.reduce(
                (sum, lane) => sum + (waitlist[lane.id] || []).filter(filterQueueItem).length,
                0
              );

              return (
                <div
                  key={b.id}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.85rem',
                    background: subLanes.length > 1 ? 'var(--subtle-card-bg)' : 'transparent',
                    border: subLanes.length > 1 ? '1px solid var(--color-border)' : 'none',
                    borderRadius: '14px',
                    padding: subLanes.length > 1 ? '0.9rem' : 0
                  }}
                >
                  <h3 style={{ fontSize: '1.1rem', fontWeight: 700, color: 'var(--color-text)', margin: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.4rem' }}>
                    <span>{b.name} ({b.minSize}-{b.maxSize} Guests)</span>
                    <span className="badge badge-warning">{totalBracketQueueCount} in queue</span>
                  </h3>

                  {subLanes.map(lane => {
                    const laneItems = waitlist[lane.id] || [];
                    const filteredLaneCount = laneItems.filter(filterQueueItem).length;
                    return (
                      <div key={lane.id} style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                        {lane.isSubLane && (
                          <div style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            padding: '0.35rem 0.65rem',
                            borderRadius: '8px',
                            background: 'var(--subtle-bg)',
                            borderLeft: '3px solid var(--color-primary)',
                            fontSize: '0.86rem',
                            fontWeight: 700,
                            color: 'var(--color-text)'
                          }}>
                            <span>↳ {lane.name} ({lane.minSize}–{lane.maxSize} People)</span>
                            <span className="badge badge-primary" style={{ fontSize: '0.72rem' }}>{filteredLaneCount} in lane</span>
                          </div>
                        )}
                        {renderTable(laneItems)}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </>
      )}

      {waitlistView === 'today_seated' && (
        <div className="animate-fade-in">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}>
            <div>
              <h2 style={{ fontSize: '1.35rem', fontWeight: 700, margin: 0, color: 'var(--color-text)' }}>
                Today&apos;s Seated Walk-ins ({todayTorontoStr})
              </h2>
              <p style={{ margin: '0.25rem 0 0', fontSize: '0.95rem', color: 'var(--color-text-muted)' }}>
                Tap the big button on any seated guest once their food order has been placed.
              </p>
            </div>
          </div>

          {todaySeatedWalkins.length === 0 ? (
            <div style={{
              padding: '3rem 1.5rem',
              textAlign: 'center',
              borderRadius: '16px',
              background: 'var(--color-surface)',
              border: '1px dashed var(--color-border)',
              color: 'var(--color-text-muted)',
              fontSize: '1.05rem'
            }}>
              No walk-in guests have been seated today yet. Seat someone from <strong>1. Waiting Queue</strong> first.
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 330px), 1fr))', gap: '1rem' }}>
              {todaySeatedWalkins.map(w => {
                const seatedMs = w.statusUpdatedAt?.toMillis
                  ? w.statusUpdatedAt.toMillis()
                  : (w.timestamp?.toMillis ? w.timestamp.toMillis() : null);
                const seatedTimeText = seatedMs
                  ? formatTorontoClock(seatedMs, { hour: '2-digit', minute: '2-digit', hour12: true })
                  : 'Just now';

                return (
                  <div
                    key={w.id}
                    style={{
                      background: 'var(--color-surface)',
                      border: w.orderPlaced ? '2px solid rgba(52, 199, 89, 0.55)' : '2px solid rgba(245, 158, 11, 0.65)',
                      borderRadius: '16px',
                      padding: '1.25rem',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.9rem',
                      boxShadow: 'var(--shadow-sm)'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ fontSize: '1.3rem', fontWeight: 700, color: 'var(--color-text)', lineHeight: 1.2 }}>{w.name}</div>
                        <div style={{ fontSize: '0.92rem', color: 'var(--color-text-muted)', marginTop: '0.2rem' }}>{w.phone}</div>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', alignItems: 'flex-end' }}>
                        <span
                          className="badge"
                          style={{
                            fontSize: '0.78rem',
                            fontWeight: 700,
                            padding: '0.35rem 0.65rem',
                            background: w.orderPlaced ? 'rgba(52, 199, 89, 0.16)' : 'rgba(245, 158, 11, 0.16)',
                            color: w.orderPlaced ? 'var(--color-success)' : '#f59e0b'
                          }}
                        >
                          {w.orderPlaced ? 'ORDER PLACED' : 'NEEDS ORDER'}
                        </span>
                        {w.table && !w.tableCleared && (
                          <span
                            className="badge"
                            style={{
                              fontSize: '0.74rem',
                              fontWeight: 700,
                              background: 'rgba(2, 132, 199, 0.15)',
                              color: '#0284c7'
                            }}
                          >
                            🪑 {formatAssignedTables(w)} Blocked
                          </span>
                        )}
                        {w.tableCleared && (
                          <span
                            className="badge badge-success"
                            style={{ fontSize: '0.72rem', fontWeight: 700 }}
                          >
                            ✓ {w.table ? `${formatAssignedTables(w)} Cleared • ` : ''}Thank You Sent
                          </span>
                        )}
                      </div>
                    </div>

                    <div style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 1fr',
                      gap: '0.6rem',
                      background: 'var(--subtle-bg)',
                      borderRadius: '10px',
                      padding: '0.75rem 0.9rem',
                      fontSize: '0.92rem'
                    }}>
                      <div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>Party</div>
                        <div style={{ fontWeight: 700 }}>{w.partySize} Guests</div>
                        {(w.adultsCount !== undefined || w.kidsCount !== undefined || w.infantsCount > 0) && (
                          <div style={{ fontSize: '0.76rem', color: 'var(--color-text-muted)' }}>
                            {w.adultsCount || 0}A · {w.kidsCount || 0}K{w.infantsCount > 0 ? ` · ${w.infantsCount} Baby` : ''}
                          </div>
                        )}
                      </div>
                      <div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>Seated At</div>
                        <div style={{ fontWeight: 700 }}>{seatedTimeText}</div>
                        {access.isMultiBranch && (
                          <div style={{ fontSize: '0.76rem', color: 'var(--color-primary)', fontWeight: 600 }}>
                            {franchises.find(f => f.id === w.franchiseId)?.name || 'Branch'}
                          </div>
                        )}
                      </div>
                    </div>

                    {!w.tableCleared && (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => clearWalkinTable(w)}
                        style={{
                          width: '100%',
                          padding: '0.85rem 1rem',
                          fontSize: '1rem',
                          fontWeight: 800,
                          borderRadius: '12px',
                          background: '#16a34a',
                          color: '#ffffff',
                          border: 'none',
                          cursor: 'pointer'
                        }}
                      >
                        {w.table
                          ? `✓ Done Billing — Clear ${formatAssignedTables(w)} (Make Available)`
                          : '✓ Done Billing — Send Thank You & Review Link'}
                      </button>
                    )}

                    {getAllTablesFromFloorPlan(franchises.find(f => f.id === w.franchiseId)?.floorPlan).length > 0 && !w.tableCleared && (
                      <button
                        type="button"
                        className="btn btn-outline"
                        onClick={() => openWalkinTableModal(w)}
                        style={{
                          width: '100%',
                          padding: '0.6rem 0.9rem',
                          fontSize: '0.88rem',
                          fontWeight: 700,
                          borderRadius: '10px',
                          borderColor: 'rgba(2, 132, 199, 0.45)',
                          color: '#0284c7'
                        }}
                      >
                        🪑 {w.table ? `Change Blocked Table (${formatAssignedTables(w)})` : 'Block Table on Floor Plan'}
                      </button>
                    )}

                    {!w.tableCleared && (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => toggleOrderPlaced(w)}
                        style={{
                          width: '100%',
                          padding: '0.9rem 1rem',
                          fontSize: '1.05rem',
                          fontWeight: 800,
                          borderRadius: '12px',
                          background: w.orderPlaced ? 'var(--color-success)' : 'var(--color-primary)',
                          color: '#ffffff',
                          border: 'none',
                          cursor: 'pointer'
                        }}
                      >
                        {w.orderPlaced ? '✓ Order Placed (Tap to Undo)' : 'Mark Order Placed'}
                      </button>
                    )}

                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={() => revertWalkinToQueue(w)}
                      style={{ width: '100%', padding: '0.5rem', fontSize: '0.84rem', color: 'var(--color-text-muted)' }}
                    >
                      ↺ Back to Waiting Queue
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {waitlistView === 'history' && (
        <div>
          <h3 style={{ fontSize: '1.15rem', fontWeight: 600, color: 'var(--color-text)', marginBottom: '1rem' }}>Historical Metrics</h3>
          <div className="data-table-container">
            <table className="data-table">
              <thead><tr><th>Name</th><th>Party</th><th>Committed Wait</th><th>Actual Duration</th><th>Final Status</th><th>Actions</th></tr></thead>
              <tbody>
                {filteredHistoryAll.map(h => {
                  let start = h.timestamp?.toMillis ? h.timestamp.toMillis() : Date.now();
                  let end = h.statusUpdatedAt?.toMillis ? h.statusUpdatedAt.toMillis() : Date.now();
                  let diffMins = Math.max(0, Math.floor((end - start) / 60000));
                  return (
                    <tr key={h.id}>
                      <td style={{ fontWeight: 600 }}>
                        {h.name}
                        {access.isMultiBranch && <div style={{ fontSize: '0.75rem', color: 'var(--color-primary)' }}>{franchises.find(f => f.id === h.franchiseId)?.name || (h.franchiseId === 'hq' ? 'All Branches' : 'HQ')}</div>}
                      </td>
                      <td>{h.partySize}</td>
                      <td>{h.estWaitTimeMins || 15} mins</td>
                      <td><strong>{diffMins} mins</strong></td>
                      <td>
                        <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', alignItems: 'center' }}>
                          <span className={`badge ${h.status === 'seated' ? 'badge-success' : 'badge-error'}`}>{h.status}</span>
                          {h.orderPlaced && <span className="badge" style={{ background: 'rgba(139, 92, 246, 0.16)', color: '#a78bfa', fontSize: '0.68rem' }}>ORDER PLACED</span>}
                        </div>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-outline"
                          onClick={() => revertWalkinToQueue(h)}
                          style={{ padding: '0.26rem 0.6rem', fontSize: '0.75rem', color: '#f59e0b', borderColor: 'rgba(245, 158, 11, 0.45)', fontWeight: 600 }}
                        >
                          ↺ Revert to Queue
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Walk-in Table Block Picker Modal */}
      {walkinTableModal && (() => {
        const party = walkinTableModal.party;
        const fObj = franchises.find(f => f.id === party.franchiseId);
        const branchTables = getAllTablesFromFloorPlan(fObj?.floorPlan);
        const branchZones = Array.isArray(fObj?.floorPlan?.zones) ? fObj.floorPlan.zones : [];
        const nowHHMM = walkinTableModal.fromTime || getTorontoTimeHHMM();
        const previewEndHHMM = walkinTableModal.toTime || addMinutesToHHMM(nowHHMM, walkinTableModal.durationMins || 90);
        const selectedExtras = Array.isArray(walkinTableModal.extraTables) ? walkinTableModal.extraTables : [];
        const chosenArr = walkinTableModal.table1
          ? (walkinTableModal.combine
              ? [walkinTableModal.table1, ...selectedExtras.filter(l => l && l !== walkinTableModal.table1)]
              : [walkinTableModal.table1])
          : [];
        const primaryObj = branchTables.find(t => t.label === walkinTableModal.table1);
        const combinableZoneTables = getCombinableTablesForPrimary({
          primaryTableLabel: walkinTableModal.table1,
          branchTables
        });
        const capEval = evaluateTableCapacity({
          selectedLabels: chosenArr,
          branchTables,
          partySize: party.partySize
        });

        return (
          <AdminModal
            open={true}
            onClose={() => setWalkinTableModal(null)}
            title="Book Table Manually for Walk-In"
            subtitle={`${party.name} • ${party.partySize} Guests • ${formatTime12h(nowHHMM)} – ${formatTime12h(previewEndHHMM)}`}
            maxWidth="540px"
          >
            <form onSubmit={confirmWalkinTableBlock} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label" style={{ fontSize: '0.78rem' }}>From Time</label>
                  <input
                    type="time"
                    required
                    className="form-control"
                    value={nowHHMM}
                    onChange={(e) => {
                      const nextFrom = e.target.value;
                      setWalkinTableModal(prev => ({
                        ...prev,
                        fromTime: nextFrom,
                        toTime: addMinutesToHHMM(nextFrom, prev.durationMins || 90)
                      }));
                    }}
                  />
                </div>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label" style={{ fontSize: '0.78rem' }}>To Time</label>
                  <input
                    type="time"
                    required
                    className="form-control"
                    value={previewEndHHMM}
                    onChange={(e) => setWalkinTableModal(prev => ({ ...prev, toTime: e.target.value, durationMins: 0 }))}
                  />
                </div>
              </div>
              <div>
                <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--color-text-muted)', marginBottom: '0.45rem', textTransform: 'uppercase' }}>
                  Select Primary Table
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem', maxHeight: '220px', overflowY: 'auto', padding: '2px' }}>
                  {(branchZones.length > 0 ? branchZones : [{ id: '_all', name: 'Tables' }]).map(z => {
                    const zTables = branchZones.length > 0
                      ? branchTables.filter(t => t.zoneId === z.id)
                      : branchTables;
                    if (zTables.length === 0) return null;
                    return (
                      <div key={z.id}>
                        {branchZones.length > 1 && (
                          <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--color-primary)', marginBottom: '0.35rem' }}>
                            {z.name}
                          </div>
                        )}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: '0.45rem' }}>
                          {zTables.map(t => {
                            const conflict = findTableConflict({
                              tableLabel: t.label,
                              date: getTorontoDateStr(),
                              time: nowHHMM,
                              endTime: previewEndHHMM,
                              franchiseId: party.franchiseId,
                              reservations: todayReservations,
                              ignoreReservationId: party.linkedReservationId || null
                            });
                            const isSelected = walkinTableModal.table1 === t.label;
                            return (
                              <button
                                key={t.id}
                                type="button"
                                disabled={Boolean(conflict)}
                                onClick={() => {
                                  const sameZoneAllowed = new Set(
                                    getCombinableTablesForPrimary({
                                      primaryTableLabel: t.label,
                                      branchTables
                                    }).map(x => x.label)
                                  );
                                  setWalkinTableModal(prev => ({
                                    ...prev,
                                    table1: t.label,
                                    extraTables: (prev.extraTables || []).filter(lbl => sameZoneAllowed.has(lbl))
                                  }));
                                }}
                                style={{
                                  padding: '0.55rem 0.5rem',
                                  borderRadius: '10px',
                                  border: isSelected
                                    ? '2px solid #0284c7'
                                    : conflict
                                      ? '1px solid rgba(255, 59, 48, 0.3)'
                                      : '1px solid var(--color-border)',
                                  background: isSelected
                                    ? 'rgba(2, 132, 199, 0.14)'
                                    : conflict
                                      ? 'rgba(255, 59, 48, 0.06)'
                                      : 'var(--color-surface)',
                                  color: conflict ? 'var(--color-text-muted)' : 'var(--color-text)',
                                  cursor: conflict ? 'not-allowed' : 'pointer',
                                  opacity: conflict ? 0.55 : 1,
                                  textAlign: 'left',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: '2px'
                                }}
                              >
                                <div style={{ fontWeight: 800, fontSize: '0.88rem' }}>T-{t.label} ({t.seats}p)</div>
                                <div style={{ fontSize: '0.68rem', color: conflict ? 'var(--color-error)' : '#16a34a', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  {conflict ? `Busy: ${conflict.name.split(' ')[0]}` : 'Free Now'}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.86rem', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={walkinTableModal.combine}
                  onChange={(e) => setWalkinTableModal(prev => ({
                    ...prev,
                    combine: e.target.checked,
                    extraTables: e.target.checked ? (prev.extraTables || []) : []
                  }))}
                />
                <span>
                  Combine with other tables{primaryObj?.zoneName ? ` (${primaryObj.zoneName} only)` : ''}
                </span>
              </label>

              {walkinTableModal.combine && (
                <div>
                  <label className="form-label" style={{ fontSize: '0.82rem', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.3rem' }}>
                    <span>Additional Tables to Combine {primaryObj?.zoneName ? `— ${primaryObj.zoneName}` : ''}</span>
                    <span style={{ fontSize: '0.74rem', color: 'var(--color-text-muted)', fontWeight: 500 }}>Tap 1 or more free tables</span>
                  </label>
                  {combinableZoneTables.length === 0 ? (
                    <div style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>No other tables in this dining area.</div>
                  ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: '0.4rem', maxHeight: '165px', overflowY: 'auto', padding: '2px' }}>
                      {combinableZoneTables.map(t => {
                        const conflict = findTableConflict({
                          tableLabel: t.label,
                          date: getTorontoDateStr(),
                          time: nowHHMM,
                          endTime: previewEndHHMM,
                          franchiseId: party.franchiseId,
                          reservations: todayReservations,
                          ignoreReservationId: party.linkedReservationId || null
                        });
                        const isAdded = selectedExtras.includes(t.label);
                        return (
                          <button
                            key={t.id}
                            type="button"
                            disabled={Boolean(conflict)}
                            onClick={() => setWalkinTableModal(prev => {
                              const cur = Array.isArray(prev.extraTables) ? prev.extraTables : [];
                              const next = cur.includes(t.label) ? cur.filter(x => x !== t.label) : [...cur, t.label];
                              return { ...prev, extraTables: next };
                            })}
                            style={{
                              padding: '0.45rem 0.5rem',
                              borderRadius: '9px',
                              border: isAdded
                                ? '2px solid #f59e0b'
                                : conflict
                                  ? '1px solid rgba(255, 59, 48, 0.3)'
                                  : '1px solid var(--color-border)',
                              background: isAdded
                                ? 'rgba(245, 158, 11, 0.15)'
                                : conflict
                                  ? 'rgba(255, 59, 48, 0.06)'
                                  : 'var(--color-surface)',
                              color: conflict ? 'var(--color-text-muted)' : 'var(--color-text)',
                              cursor: conflict ? 'not-allowed' : 'pointer',
                              opacity: conflict ? 0.52 : 1,
                              textAlign: 'left',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '2px'
                            }}
                          >
                            <div style={{ fontWeight: 700, fontSize: '0.84rem' }}>{isAdded ? '✓ ' : ''}T-{t.label} ({t.seats}p)</div>
                            <div style={{ fontSize: '0.66rem', color: conflict ? 'var(--color-error)' : isAdded ? '#d97706' : '#16a34a', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {conflict ? `Busy: ${conflict.name.split(' ')[0]}` : isAdded ? 'Combined' : 'Free'}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {chosenArr.length > 0 && (
                <div style={{ fontSize: '0.82rem', color: '#0284c7', fontWeight: 700 }}>
                  Selected: {formatAssignedTables(chosenArr)}{chosenArr.length > 1 ? ` (${chosenArr.length} Combined)` : ''} • {capEval.totalSeats} seats total
                </div>
              )}

              {capEval.isUnderCapacity && (
                <div style={{
                  background: 'rgba(245, 158, 11, 0.12)',
                  border: '1px solid rgba(245, 158, 11, 0.4)',
                  borderRadius: '10px',
                  padding: '0.6rem 0.8rem',
                  fontSize: '0.8rem',
                  color: '#d97706',
                  fontWeight: 600
                }}>
                  {capEval.warningText}
                </div>
              )}

              <div>
                <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--color-text-muted)', marginBottom: '0.35rem', textTransform: 'uppercase' }}>
                  Hold Duration (can clear anytime early after billing)
                </div>
                <div style={{ display: 'flex', gap: '0.45rem' }}>
                  {[60, 90, 120].map(mins => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => setWalkinTableModal(prev => ({
                        ...prev,
                        durationMins: mins,
                        toTime: addMinutesToHHMM(prev.fromTime || getTorontoTimeHHMM(), mins)
                      }))}
                      style={{
                        flex: 1,
                        padding: '0.45rem',
                        borderRadius: '8px',
                        border: walkinTableModal.durationMins === mins ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                        background: walkinTableModal.durationMins === mins ? 'rgba(255, 65, 6, 0.1)' : 'var(--color-surface)',
                        color: 'var(--color-text)',
                        fontWeight: 700,
                        fontSize: '0.82rem',
                        cursor: 'pointer'
                      }}
                    >
                      {mins} mins
                    </button>
                  ))}
                </div>
              </div>

              <label style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem',
                padding: '0.55rem 0.75rem',
                borderRadius: '8px',
                border: '1px solid var(--color-border)',
                background: 'var(--subtle-card-bg)',
                fontSize: '0.82rem',
                cursor: 'pointer'
              }}>
                <input
                  type="checkbox"
                  checked={Boolean(walkinTableModal.blockCustomerSlots)}
                  onChange={(e) => setWalkinTableModal(prev => ({ ...prev, blockCustomerSlots: e.target.checked }))}
                />
                <span>Lock overlapping online time-slots (block online reservations for this window)</span>
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem', marginTop: '0.4rem' }}>
                <button type="button" className="btn btn-outline" onClick={() => setWalkinTableModal(null)}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={!walkinTableModal.table1 || savingWalkinTable}
                  style={{ background: '#0284c7', borderColor: '#0284c7' }}
                >
                  {savingWalkinTable
                    ? 'Blocking...'
                    : party.status === 'seated'
                      ? 'Update Blocked Table'
                      : 'Seat Guest & Block Table'}
                </button>
              </div>
            </form>
          </AdminModal>
        );
      })()}
    </div>
  );
}

function ReservationsTab({ userFranchiseId, userFranchiseIds, userRole }) {
  return <ReservationWorkspace userFranchiseId={userFranchiseId} userFranchiseIds={userFranchiseIds} userRole={userRole} />;
}

function SlotsTab({ userFranchiseId, userFranchiseIds, userRole }) {
  const access = React.useMemo(
    () => resolveAdminBranchAccess({ role: userRole, franchiseId: userFranchiseId, franchiseIds: userFranchiseIds }),
    [userRole, userFranchiseId, JSON.stringify(userFranchiseIds)]
  );
  const [slots, setSlots] = useState([]);
  const [reservations, setReservations] = useState([]);
  const [franchises, setFranchises] = useState([]);
  const [selectedBranchId, setSelectedBranchId] = useState(
    access.isMultiBranch ? (access.allowedBranchIds[0] || '') : access.primaryBranchId
  );
  const [studioMode, setStudioMode] = useState('schedule'); // 'schedule' | 'floorplan'

  const accessibleFranchises = React.useMemo(
    () => access.filterAccessibleBranches(franchises),
    [franchises, access]
  );

  useEffect(() => {
    const unsubF = onSnapshot(collection(db, 'franchises'), snap => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      setFranchises(list);
      const allowed = access.filterAccessibleBranches(list);
      if (access.isMultiBranch && allowed.length > 0) {
        setSelectedBranchId(prev => (prev && access.canAccessBranch(prev) ? prev : allowed[0].id));
      } else if (!access.isMultiBranch) {
        setSelectedBranchId(access.primaryBranchId);
      }
    });

    const unsubSlots = onSnapshot(collection(db, 'slots'), snap => {
      const arr = [];
      snap.forEach(docSnap => {
        const d = docSnap.data();
        if (access.canAccessBranch(d.franchiseId)) {
          arr.push({ id: docSnap.id, ...d });
        }
      });
      setSlots(arr);
    });

    const unsubRes = onSnapshot(collection(db, 'reservations'), snap => {
      const arr = [];
      snap.forEach(docSnap => {
        const d = docSnap.data();
        if (access.canAccessBranch(d.franchiseId)) {
          arr.push({ id: docSnap.id, ...d });
        }
      });
      setReservations(arr);
    });

    return () => {
      unsubF();
      unsubSlots();
      unsubRes();
    };
  }, [access.primaryBranchId, access.isMultiBranch, JSON.stringify(access.allowedBranchIds)]);

  const activeBranchId = access.isMultiBranch ? selectedBranchId : access.primaryBranchId;
  const activeFranchiseDoc = franchises.find(f => f.id === activeBranchId) || null;
  const branchSlots = slots.filter(s => s.franchiseId === activeBranchId);
  const branchReservations = reservations.filter(r => r.franchiseId === activeBranchId);

  return (
    <div className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <div className="dashboard-header" style={{ marginBottom: '0.25rem' }}>
        <div>
          <h1 className="dashboard-title" style={{ marginBottom: '0.2rem' }}>Table & Timing Studio</h1>
          <div style={{ fontSize: '0.84rem', color: 'var(--color-text-muted)' }}>
            Configure daily time shifts on the calendar or design your dining room floor plan.
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
          {access.isMultiBranch && (
            <select
              className="form-control"
              style={{ width: 'auto', padding: '0.42rem 0.75rem', fontSize: '0.85rem' }}
              value={selectedBranchId}
              onChange={e => setSelectedBranchId(e.target.value)}
            >
              {accessibleFranchises.map(f => (
                <option key={f.id} value={f.id}>{f.name}</option>
              ))}
            </select>
          )}

          {/* Segmented Apple-style Switcher */}
          <div style={{ display: 'inline-flex', padding: '3px', borderRadius: '10px', background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <button
              type="button"
              onClick={() => setStudioMode('schedule')}
              className={`btn ${studioMode === 'schedule' ? 'btn-primary' : ''}`}
              style={{
                padding: '0.38rem 0.85rem',
                fontSize: '0.82rem',
                background: studioMode === 'schedule' ? 'var(--color-primary)' : 'transparent',
                color: studioMode === 'schedule' ? 'white' : 'var(--color-text-muted)'
              }}
            >
              <CalendarDays size={15} /> Timing Calendar
            </button>
            <button
              type="button"
              onClick={() => setStudioMode('floorplan')}
              className={`btn ${studioMode === 'floorplan' ? 'btn-primary' : ''}`}
              style={{
                padding: '0.38rem 0.85rem',
                fontSize: '0.82rem',
                background: studioMode === 'floorplan' ? 'var(--color-primary)' : 'transparent',
                color: studioMode === 'floorplan' ? 'white' : 'var(--color-text-muted)'
              }}
            >
              <MapIcon size={15} /> Floor Plan Builder
            </button>
          </div>
        </div>
      </div>

      {!activeBranchId ? (
        <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--color-text-muted)', background: 'var(--color-surface)', borderRadius: '14px', border: '1px solid var(--color-border)' }}>
          Please select a franchise branch to configure timing and floor plans.
        </div>
      ) : studioMode === 'schedule' ? (
        <ScheduleStudio
          branchId={activeBranchId}
          franchiseDoc={activeFranchiseDoc}
          slots={branchSlots}
          reservations={branchReservations}
        />
      ) : (
        <FloorPlanBuilder
          branchId={activeBranchId}
          franchiseDoc={activeFranchiseDoc}
        />
      )}
    </div>
  );
}

function FranchisesTab({ currentUser }) {
  const isSuperAdmin = currentUser?.role === 'super_admin';
  const isFranchiseAdmin = currentUser?.role === 'franchise_owner';
  const ownerAccess = React.useMemo(
    () => resolveAdminBranchAccess(currentUser || {}),
    [currentUser?.role, currentUser?.franchiseId, JSON.stringify(currentUser?.franchiseIds || [])]
  );

  const [franchises, setFranchises] = useState([]);
  const [staff, setStaff] = useState([]);
  const [loading, setLoading] = useState(true);
  
  const [showAddFranchise, setShowAddFranchise] = useState(false);
  const [newFranchise, setNewFranchise] = useState({ name: '', location: '', phone: '', email: '', disabled: false });
  
  const defaultStaffDraft = React.useCallback(() => ({
    email: '',
    password: '',
    role: isSuperAdmin ? 'franchise_owner' : 'staff',
    franchiseIds: isSuperAdmin ? [] : ownerAccess.allowedBranchIds,
    globalAccess: false
  }), [isSuperAdmin, JSON.stringify(ownerAccess.allowedBranchIds)]);

  const [showAddStaff, setShowAddStaff] = useState(false);
  const [newStaff, setNewStaff] = useState(() => defaultStaffDraft());

  const assignableBranches = React.useMemo(
    () => franchises.filter(f => f.id !== 'hq'),
    [franchises]
  );

  const ownerBranchNames = React.useMemo(() => {
    if (isSuperAdmin) return 'Global / Selected';
    const names = ownerAccess.allowedBranchIds
      .map(id => franchises.find(f => f.id === id)?.name || id)
      .filter(Boolean);
    return names.length > 0 ? names.join(', ') : 'Assigned Branch';
  }, [isSuperAdmin, franchises, JSON.stringify(ownerAccess.allowedBranchIds)]);

  const visibleStaff = React.useMemo(() => {
    if (isSuperAdmin) return staff;
    if (!isFranchiseAdmin) return [];
    return staff.filter(s => {
      if (s.role !== 'staff') return false;
      const sAccess = resolveAdminBranchAccess(s);
      if (sAccess.isGlobalAll) return false;
      return ownerAccess.allowedBranchIds.some(bid => sAccess.allowedBranchIds.includes(bid));
    });
  }, [staff, isSuperAdmin, isFranchiseAdmin, JSON.stringify(ownerAccess.allowedBranchIds)]);

  const toggleStaffBranch = (branchId) => {
    setNewStaff(prev => {
      if (prev.role === 'staff') {
        // Branch staff can only ever have 1 branch assigned
        return { ...prev, franchiseIds: [branchId], globalAccess: false };
      }
      const exists = prev.franchiseIds.includes(branchId);
      const next = exists ? prev.franchiseIds.filter(id => id !== branchId) : [...prev.franchiseIds, branchId];
      return { ...prev, franchiseIds: next, globalAccess: false };
    });
  };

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
          email: newFranchise.email || '',
          disabled: Boolean(newFranchise.disabled)
        });
        alert(`Branch "${newFranchise.name}" updated successfully.`);
      } else {
        await addDoc(collection(db, 'franchises'), {
          ...newFranchise,
          disabled: Boolean(newFranchise.disabled),
          createdAt: serverTimestamp()
        });
        alert(`Branch "${newFranchise.name}" added successfully.`);
      }
      setNewFranchise({name: '', location: '', phone: '', email: '', disabled: false});
      setShowAddFranchise(false);
    } catch(err) {
      console.error(err);
      alert('Failed to save franchise: ' + err.message);
    }
  };

  const handleToggleFranchiseDisabled = async (franchise) => {
    if (!franchise || franchise.id === 'hq') return;
    const nextDisabled = !Boolean(franchise.disabled);
    const actionWord = nextDisabled ? 'disable' : 'enable';
    if (!window.confirm(`${nextDisabled ? 'Disable' : 'Enable'} "${franchise.name}" on customer reservation pages?`)) {
      return;
    }
    try {
      await updateDoc(doc(db, 'franchises', franchise.id), {
        disabled: nextDisabled
      });
    } catch (err) {
      console.error(err);
      alert(`Failed to ${actionWord} branch: ` + err.message);
    }
  };

  const handleDeleteFranchise = async (franchise) => {
    if (!window.confirm(`Are you sure you want to delete the franchise "${franchise.name}"? This action cannot be undone.`)) {
      return;
    }
    try {
      await deleteDoc(doc(db, 'franchises', franchise.id));
      if (newFranchise.id === franchise.id) {
        setNewFranchise({ name: '', location: '', phone: '', email: '', disabled: false });
        setShowAddFranchise(false);
      }
      alert(`Branch "${franchise.name}" has been deleted.`);
    } catch(err) {
      console.error(err);
      alert('Failed to delete franchise: ' + err.message);
    }
  };

  const handleSaveStaff = async (e) => {
    e.preventDefault();
    const effectiveRole = isSuperAdmin ? newStaff.role : 'staff';
    const isGlobal = isSuperAdmin && effectiveRole === 'super_admin';
    let cleanBranchIds = isSuperAdmin
      ? (isGlobal ? ['all'] : (newStaff.franchiseIds || []).filter(id => id && id !== 'all'))
      : ownerAccess.allowedBranchIds.filter(id => id && id !== 'all');

    // Enforce single-branch-only restriction for Branch Staff
    if (effectiveRole === 'staff' && cleanBranchIds.length > 1) {
      cleanBranchIds = cleanBranchIds.slice(0, 1);
    }

    if (!newStaff.email || (!isGlobal && cleanBranchIds.length === 0)) {
      return alert(
        isSuperAdmin
          ? (effectiveRole === 'staff' ? 'Please enter an email and select 1 branch.' : 'Please enter an email and select at least one branch.')
          : 'Your Franchise Admin account has no branch assigned. Contact a Super Admin first.'
      );
    }

    const primaryBranchId = isGlobal ? 'all' : cleanBranchIds[0];

    // Update existing staff role / multi-branch permissions
    if (newStaff.id) {
      if (!isSuperAdmin && newStaff.role !== 'staff') {
        return alert('Franchise Admins can only manage Branch Staff accounts.');
      }
      try {
        await updateDoc(doc(db, 'admins', newStaff.id), {
          role: effectiveRole,
          franchiseId: primaryBranchId,
          franchiseIds: cleanBranchIds
        });
        setNewStaff(defaultStaffDraft());
        setShowAddStaff(false);
        alert('Staff permissions updated successfully.');
      } catch (err) {
        console.error(err);
        alert('Failed to update staff: ' + err.message);
      }
      return;
    }

    // Create new staff
    if (!newStaff.password) return alert('Password is required for new staff accounts.');
    if (newStaff.password.length < 6) return alert('Temporary password must be at least 6 characters.');
    let secondaryApp = null;
    try {
      // Create a secondary app to avoid logging out the currently signed-in admin
      secondaryApp = initializeApp(firebaseConfig, "SecondaryApp_" + Date.now());
      const secondaryAuth = getSecondaryAuth(secondaryApp);

      const userCred = await createSecondaryUser(secondaryAuth, newStaff.email.trim(), newStaff.password);

      await setDoc(doc(db, 'admins', userCred.user.uid), {
        email: newStaff.email.trim(),
        role: effectiveRole,
        franchiseId: primaryBranchId,
        franchiseIds: cleanBranchIds,
        createdBy: currentUser?.uid || '',
        createdAt: serverTimestamp()
      });

      await secondaryAuth.signOut();

      setNewStaff(defaultStaffDraft());
      setShowAddStaff(false);
      alert(`${effectiveRole === 'staff' ? 'Branch Staff' : 'Account'} created successfully.`);
    } catch (err) {
      console.error(err);
      alert('Failed to add staff: ' + err.message);
    } finally {
      if (secondaryApp) {
        try { await deleteApp(secondaryApp); } catch {}
      }
    }
  };

  const handleSendStaffPasswordReset = async (staffMember) => {
    if (!staffMember?.email) return;
    if (!isSuperAdmin) {
      const sAccess = resolveAdminBranchAccess(staffMember);
      const inOwnBranch = staffMember.role === 'staff' && ownerAccess.allowedBranchIds.some(bid => sAccess.allowedBranchIds.includes(bid));
      if (!inOwnBranch) {
        return alert('You can only reset passwords for staff assigned to your branch.');
      }
    }
    if (!window.confirm(`Send a password reset email to "${staffMember.email}"?`)) {
      return;
    }
    try {
      await sendPasswordResetEmail(auth, staffMember.email);
      alert(`Password reset link sent to ${staffMember.email}. They can set their new password from the link.`);
    } catch (err) {
      console.error(err);
      alert('Failed to send reset email: ' + err.message);
    }
  };

  const handleDeleteStaff = async (staffMember) => {
    if (currentUser && staffMember.id === currentUser.uid) {
      return alert("You cannot delete your own currently logged-in admin account.");
    }
    if (!isSuperAdmin && staffMember.role !== 'staff') {
      return alert("Franchise Admins can only delete Branch Staff accounts.");
    }
    if (!window.confirm(`Are you sure you want to remove staff account "${staffMember.email}"?`)) {
      return;
    }
    try {
      await deleteDoc(doc(db, 'admins', staffMember.id));
      if (newStaff.id === staffMember.id) {
        setNewStaff(defaultStaffDraft());
        setShowAddStaff(false);
      }
      alert(`Staff account "${staffMember.email}" has been removed.`);
    } catch (err) {
      console.error(err);
      alert('Failed to delete staff: ' + err.message);
    }
  };

  if (loading) return <div>Loading...</div>;

  return (
    <div className="animate-fade-in">
      <div className="dashboard-header">
        <div style={{display:'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap'}}>
          <h2 className="dashboard-title">
            {isSuperAdmin ? 'System Franchises & Staff' : 'Branch Staff Management'}
          </h2>
          {!isSuperAdmin && (
            <span className="badge badge-warning" style={{ fontSize: '0.8rem' }}>
              {ownerBranchNames}
            </span>
          )}
        </div>
        <div style={{display:'flex', gap:'0.75rem', flexWrap: 'wrap'}}>
          <button 
            className={`btn ${showAddStaff ? 'btn-primary' : 'btn-outline'}`} 
            onClick={() => {
              if (!showAddStaff || newStaff.id) {
                setNewStaff(defaultStaffDraft());
              }
              setShowAddStaff(!showAddStaff);
              if (!showAddStaff) setShowAddFranchise(false);
            }}
            style={{display: 'inline-flex', alignItems: 'center', gap: '0.4rem'}}
          >
            {showAddStaff ? <X size={16} /> : '+'} {isSuperAdmin ? 'Add Staff' : 'Add Branch Staff'}
          </button>
          {isSuperAdmin && (
            <button 
              className={`btn ${showAddFranchise ? 'btn-primary' : 'btn-outline'}`} 
              onClick={() => {
                setNewFranchise({name: '', location: '', phone: '', email: ''});
                setShowAddFranchise(!showAddFranchise);
                if (!showAddFranchise) setShowAddStaff(false);
              }}
              style={{display: 'inline-flex', alignItems: 'center', gap: '0.4rem'}}
            >
              {showAddFranchise ? <X size={16} /> : '+'} Add Franchise
            </button>
          )}
        </div>
      </div>

      {isSuperAdmin && showAddFranchise && (
        <form onSubmit={handleSaveFranchise} className="add-panel" style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: '1rem', alignItems: 'end'}}>
          <div style={{ gridColumn: '1 / -1', marginBottom: '0.25rem' }}>
            <strong style={{ color: 'var(--color-primary)', fontSize: '1rem' }}>
              {newFranchise.id ? `Editing Branch: ${newFranchise.name}` : 'Add New Branch'}
            </strong>
          </div>
          <div className="form-group" style={{marginBottom: 0}}>
            <label className="form-label">Branch Name</label>
            <input type="text" required className="form-control" placeholder="e.g. Clifton Branch" value={newFranchise.name} onChange={e=>setNewFranchise({...newFranchise, name: e.target.value})}/>
          </div>
          <div className="form-group" style={{marginBottom: 0}}>
            <label className="form-label">Location/Address</label>
            <input type="text" required className="form-control" placeholder="e.g. Block 4, Clifton" value={newFranchise.location} onChange={e=>setNewFranchise({...newFranchise, location: e.target.value})}/>
          </div>
          <div className="form-group" style={{marginBottom: 0}}>
            <label className="form-label">Contact Phone</label>
            <input 
              type="text" 
              className="form-control" 
              placeholder="e.g. +1 (416) 123-4567" 
              value={newFranchise.phone} 
              onChange={e=>setNewFranchise({...newFranchise, phone: e.target.value})}
              onBlur={e=>setNewFranchise({...newFranchise, phone: formatPhoneNumber(e.target.value)})}
            />
          </div>
          <div className="form-group" style={{marginBottom: 0}}>
            <label className="form-label">Contact Email</label>
            <input type="email" className="form-control" placeholder="e.g. info@kx.com" value={newFranchise.email} onChange={e=>setNewFranchise({...newFranchise, email: e.target.value})}/>
          </div>
          <label style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            padding: '0.62rem 0.75rem',
            borderRadius: '8px',
            border: '1px solid var(--color-border)',
            background: newFranchise.disabled ? 'rgba(239, 68, 68, 0.08)' : 'var(--subtle-bg)',
            fontSize: '0.84rem',
            fontWeight: 600,
            cursor: 'pointer'
          }}>
            <input
              type="checkbox"
              checked={Boolean(newFranchise.disabled)}
              onChange={e => setNewFranchise({ ...newFranchise, disabled: e.target.checked })}
              style={{ accentColor: 'var(--color-error)' }}
            />
            <span>Disable on Customer Site</span>
          </label>
          <div style={{display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center'}}>
            <button type="submit" className="btn btn-primary" style={{flex: '1 1 120px'}}>
              {newFranchise.id ? 'Update Branch' : 'Save Branch'}
            </button>
            <button 
              type="button" 
              className="btn btn-outline" 
              onClick={() => {
                setNewFranchise({name: '', location: '', phone: '', email: '', disabled: false});
                setShowAddFranchise(false);
              }}
              style={{flex: '1 1 80px'}}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {showAddStaff && (
        <form onSubmit={handleSaveStaff} className="add-panel" style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: '1rem', alignItems: 'end'}}>
          <div style={{ gridColumn: '1 / -1', marginBottom: '0.25rem' }}>
            <strong style={{ color: 'var(--color-primary)', fontSize: '1rem' }}>
              {newStaff.id ? `Editing Staff: ${newStaff.email}` : 'Create Staff Auth'}
            </strong>
          </div>
          <div className="form-group" style={{marginBottom: 0}}>
            <label className="form-label">Staff Email</label>
            <input 
              type="email" 
              required 
              disabled={Boolean(newStaff.id)}
              className="form-control" 
              placeholder="staff@karachixpress.com" 
              value={newStaff.email} 
              onChange={e=>setNewStaff({...newStaff, email: e.target.value})}
              style={newStaff.id ? { opacity: 0.7, cursor: 'not-allowed' } : {}}
            />
          </div>
          {!newStaff.id && (
            <div className="form-group" style={{marginBottom: 0}}>
              <label className="form-label">Temp Password</label>
              <input type="password" required className="form-control" placeholder="••••••••" value={newStaff.password} onChange={e=>setNewStaff({...newStaff, password: e.target.value})}/>
            </div>
          )}
          {isSuperAdmin ? (
            <>
              <div className="form-group" style={{marginBottom: 0}}>
                <label className="form-label">Role</label>
                <select
                  className="form-control"
                  value={newStaff.role}
                  onChange={e => {
                    const nextRole = e.target.value;
                    setNewStaff(prev => {
                      const cleanPrev = (prev.franchiseIds || []).filter(id => id && id !== 'all');
                      return {
                        ...prev,
                        role: nextRole,
                        globalAccess: nextRole === 'super_admin',
                        franchiseIds: nextRole === 'staff' ? cleanPrev.slice(0, 1) : (nextRole === 'super_admin' ? [] : cleanPrev)
                      };
                    });
                  }}
                >
                  <option value="staff">Branch Staff (1 Branch Only)</option>
                  <option value="franchise_owner">Franchise Owner / Multi-Branch Admin</option>
                  <option value="super_admin">Super Admin (Global)</option>
                </select>
              </div>
              {newStaff.role === 'super_admin' ? (
                <div style={{ gridColumn: '1 / -1', padding: '0.65rem 0.9rem', borderRadius: '10px', background: 'rgba(255, 65, 6, 0.1)', border: '1px solid rgba(255, 65, 6, 0.3)', fontSize: '0.84rem', fontWeight: 600 }}>
                  🌐 Super Admin automatically has Global access across all franchise locations.
                </div>
              ) : (
                <div className="form-group" style={{ gridColumn: '1 / -1', marginBottom: 0 }}>
                  <label className="form-label">
                    {newStaff.role === 'staff'
                      ? 'Assign Branch (Select 1 Branch Only)'
                      : 'Assign Branch Access (Select One or Multiple)'}
                  </label>
                  <div style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '0.6rem',
                    padding: '0.75rem 0.9rem',
                    borderRadius: '10px',
                    background: 'var(--color-surface)',
                    border: '1px solid var(--color-border)'
                  }}>
                    {assignableBranches.map(f => {
                      const checked = (newStaff.franchiseIds || []).includes(f.id);
                      return (
                        <label
                          key={f.id}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.45rem',
                            padding: '0.35rem 0.7rem',
                            borderRadius: '999px',
                            border: checked ? '1px solid var(--color-primary)' : '1px solid var(--color-border)',
                            background: checked ? 'rgba(255, 65, 6, 0.14)' : 'var(--subtle-bg)',
                            cursor: 'pointer',
                            fontSize: '0.84rem',
                            fontWeight: 600
                          }}
                        >
                          <input
                            type={newStaff.role === 'staff' ? 'radio' : 'checkbox'}
                            name={newStaff.role === 'staff' ? 'staffSingleBranch' : undefined}
                            checked={checked}
                            onChange={() => toggleStaffBranch(f.id)}
                            style={{ accentColor: 'var(--color-primary)' }}
                          />
                          <span>{f.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div style={{ gridColumn: '1 / -1', display: 'flex', flexWrap: 'wrap', gap: '0.65rem', alignItems: 'center', padding: '0.65rem 0.85rem', borderRadius: '8px', background: 'var(--color-surface)', border: '1px solid var(--color-border)', fontSize: '0.84rem' }}>
              <span className="badge badge-warning">Role: Branch Staff</span>
              <span style={{ color: 'var(--color-text-muted)' }}>
                Auto-assigned to: <strong style={{ color: 'var(--color-text)' }}>{ownerBranchNames}</strong>
              </span>
            </div>
          )}
          <div style={{display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center'}}>
            <button type="submit" className="btn btn-primary" style={{flex: '1 1 120px'}}>
              {newStaff.id ? 'Update Staff' : 'Create Auth'}
            </button>
            {newStaff.id && (
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => handleSendStaffPasswordReset(newStaff)}
                style={{ flex: '1 1 140px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.35rem' }}
              >
                <Mail size={14} /> Send Reset Email
              </button>
            )}
            <button 
              type="button" 
              className="btn btn-outline" 
              onClick={() => {
                setNewStaff(defaultStaffDraft());
                setShowAddStaff(false);
              }}
              style={{flex: '1 1 80px'}}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div style={{display:'grid', gridTemplateColumns: isSuperAdmin ? 'repeat(auto-fit, minmax(min(100%, 460px), 1fr))' : '1fr', gap:'2rem'}}>
        {/* Branches List (Super Admin Only) */}
        {isSuperAdmin && (
        <div>
           <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem'}}>
             <h3 style={{ fontSize: '1.15rem', fontWeight: 600, color: 'var(--color-text)', margin: 0 }}>
               Branches ({franchises.filter(f => f.id !== 'hq' && !f.disabled).length} active / {franchises.length} total)
             </h3>
           </div>
           <div className="data-table-container">
             <table className="data-table" style={{whiteSpace: 'nowrap'}}>
               <thead>
                 <tr>
                   <th>Branch</th>
                   <th>Location</th>
                   <th>Phone</th>
                   <th>Email</th>
                   <th>Actions</th>
                 </tr>
               </thead>
               <tbody>
                 {franchises.map(f => (
                   <tr key={f.id} style={{ opacity: f.disabled ? 0.68 : 1 }}>
                     <td style={{fontWeight: 600}}>
                       <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                         <span>{f.name}</span>
                         {f.id !== 'hq' && (
                           <span
                             className={`badge ${f.disabled ? 'badge-error' : 'badge-success'}`}
                             style={{ fontSize: '0.68rem' }}
                           >
                             {f.disabled ? 'DISABLED' : 'LIVE'}
                           </span>
                         )}
                       </div>
                     </td>
                     <td>{f.location}</td>
                     <td>{f.phone || '-'}</td>
                     <td>{f.email || '-'}</td>
                     <td>
                       <div style={{display: 'flex', gap: '0.4rem', alignItems: 'center'}}>
                         {f.id !== 'hq' && (
                           <button
                             type="button"
                             className="action-btn"
                             style={{
                               background: f.disabled ? 'rgba(52, 199, 89, 0.14)' : 'rgba(245, 158, 11, 0.14)',
                               color: f.disabled ? '#15803d' : '#b45309',
                               border: f.disabled ? '1px solid rgba(52, 199, 89, 0.45)' : '1px solid rgba(245, 158, 11, 0.45)',
                               fontWeight: 700
                             }}
                             onClick={() => handleToggleFranchiseDisabled(f)}
                             title={f.disabled ? 'Make branch visible to customers' : 'Hide branch from customer booking pages'}
                           >
                             {f.disabled ? 'Enable' : 'Disable'}
                           </button>
                         )}
                         <button className="action-btn action-seat" style={{background: 'var(--color-primary)'}} onClick={() => {
                            setNewFranchise({ ...f, disabled: Boolean(f.disabled) });
                            setShowAddFranchise(true);
                            setShowAddStaff(false);
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                         }}>Edit</button>
                         <button 
                           className="action-btn action-cancel" 
                           onClick={() => handleDeleteFranchise(f)}
                         >
                           Delete
                         </button>
                         <a 
                           href={`/kiosk?branch=${f.id}`} 
                           target="_blank" 
                           rel="noopener noreferrer" 
                           className="action-btn"
                           style={{background: 'var(--subtle-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '0.3rem'}}
                         >
                           <Tv size={12} /> Kiosk ↗
                         </a>
                         <a 
                           href={`/queue?demo=1&branch=${f.id}`} 
                           target="_blank" 
                           rel="noopener noreferrer" 
                           className="action-btn"
                           style={{background: 'var(--subtle-bg)', color: 'var(--color-primary)', border: '1px solid rgba(255, 65, 6, 0.35)', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '0.3rem'}}
                         >
                           Pass Demo ↗
                         </a>
                       </div>
                     </td>
                   </tr>
                 ))}
                 {franchises.length === 0 && (
                   <tr>
                     <td colSpan="5" style={{textAlign: 'center', color: 'var(--color-text-muted)', padding: '2rem'}}>No franchises added yet.</td>
                   </tr>
                 )}
               </tbody>
             </table>
           </div>
        </div>
        )}

        {/* Staff List */}
        <div>
           <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem'}}>
             <h3 style={{ fontSize: '1.15rem', fontWeight: 600, color: 'var(--color-text)', margin: 0 }}>
               {isSuperAdmin ? `System Access Directory (${visibleStaff.length})` : `Your Branch Staff (${visibleStaff.length})`}
             </h3>
           </div>
           <div className="data-table-container">
             <table className="data-table" style={{whiteSpace: 'nowrap'}}>
               <thead>
                 <tr>
                   <th>Account</th>
                   <th>Role</th>
                   <th>Branch Access</th>
                   <th>Actions</th>
                 </tr>
               </thead>
               <tbody>
                 {visibleStaff.map(s => {
                   const memberAccess = resolveAdminBranchAccess(s);
                   const branchBadges = memberAccess.isGlobalAll
                     ? []
                     : memberAccess.allowedBranchIds.map(bid => franchises.find(f => f.id === bid)?.name || bid);
                   return (
                     <tr key={s.id}>
                       <td style={{fontWeight: 500}}>{s.email}</td>
                       <td><span className={`badge ${s.role === 'super_admin' ? 'badge-primary' : (s.role === 'franchise_owner' ? 'badge-success' : 'badge-warning')}`}>{s.role?.replace('_', ' ')}</span></td>
                       <td>
                         {memberAccess.isGlobalAll ? (
                           <span className="badge badge-primary">Global (All)</span>
                         ) : branchBadges.length > 0 ? (
                           <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                             {branchBadges.map(bName => (
                               <span key={bName} className="badge badge-warning" style={{ fontSize: '0.75rem' }}>{bName}</span>
                             ))}
                           </div>
                         ) : (
                           <span style={{ color: 'var(--color-text-muted)' }}>Unassigned</span>
                         )}
                       </td>
                       <td>
                         <div style={{display: 'flex', gap: '0.4rem', alignItems: 'center'}}>
                           {isSuperAdmin && (
                             <button 
                               className="action-btn action-seat" 
                               style={{background: 'var(--color-primary)'}} 
                               onClick={() => {
                                 setNewStaff({
                                   id: s.id,
                                   email: s.email,
                                   role: s.role || 'staff',
                                   franchiseIds: memberAccess.allowedBranchIds,
                                   globalAccess: memberAccess.isGlobalAll,
                                   password: ''
                                 });
                                 setShowAddStaff(true);
                                 setShowAddFranchise(false);
                                 window.scrollTo({ top: 0, behavior: 'smooth' });
                               }}
                             >
                               Edit
                             </button>
                           )}
                           <button
                             type="button"
                             className="action-btn"
                             style={{ background: 'var(--subtle-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
                             onClick={() => handleSendStaffPasswordReset(s)}
                             title={`Send password reset email to ${s.email}`}
                           >
                             Reset Pass
                           </button>
                           <button 
                             className="action-btn action-cancel" 
                             onClick={() => handleDeleteStaff(s)}
                           >
                             Delete
                           </button>
                         </div>
                       </td>
                     </tr>
                   );
                 })}
                 {visibleStaff.length === 0 && (
                   <tr>
                     <td colSpan="4" style={{textAlign: 'center', color: 'var(--color-text-muted)', padding: '2rem'}}>No staff accounts created yet.</td>
                   </tr>
                 )}
               </tbody>
             </table>
           </div>
        </div>
      </div>
    </div>
  );
}

function SettingsTab({ userFranchiseId, userFranchiseIds, userRole, callbackBranchId, onOpenPasswordModal }) {
  const access = React.useMemo(
    () => resolveAdminBranchAccess({ role: userRole, franchiseId: userFranchiseId, franchiseIds: userFranchiseIds }),
    [userRole, userFranchiseId, JSON.stringify(userFranchiseIds)]
  );
  const [franchises, setFranchises] = useState([]);
  const [selectedBranchId, setSelectedBranchId] = useState(
    access.isGlobalAll ? '' : (access.allowedBranchIds[0] || access.primaryBranchId || '')
  );
  const [brackets, setBrackets] = useState([]);
  const [kioskBrackets, setKioskBrackets] = useState([]);
  const [notifs, setNotifs] = useState({ emailEnabled: true, smsEnabled: true });
  const [customMessage, setCustomMessage] = useState("");
  const [reviewLink, setReviewLink] = useState("");
  const [branchDisabled, setBranchDisabled] = useState(false);
  const [cancellationWindowHours, setCancellationWindowHours] = useState(4);
  const [manualPaymentTimeoutHours, setManualPaymentTimeoutHours] = useState(24);
  const [stripeMode, setStripeMode] = useState("test"); // 'test' | 'live'
  
  // Connection type: 'connect' (OAuth) vs 'manual' (Custom API keys)
  const [stripeConnectionType, setStripeConnectionType] = useState("manual");
  const [stripePublishableKeyLive, setStripePublishableKeyLive] = useState("");
  const [stripePublishableKeyTest, setStripePublishableKeyTest] = useState("");
  const [stripeSecretKeyLive, setStripeSecretKeyLive] = useState("");
  const [stripeSecretKeyTest, setStripeSecretKeyTest] = useState("");
  const [hasSecretKeyLive, setHasSecretKeyLive] = useState(false);
  const [hasSecretKeyTest, setHasSecretKeyTest] = useState(false);

  // Stripe Connected Account details
  const [stripeAccountId, setStripeAccountId] = useState("");
  const [stripeAccountName, setStripeAccountName] = useState("");
  const [stripeAccountEmail, setStripeAccountEmail] = useState("");
  const [hqConfig, setHqConfig] = useState(null);

  // Platform credentials for HQ (Stripe Connect OAuth settings)
  const [stripeClientIdLive, setStripeClientIdLive] = useState("");
  const [stripeClientIdTest, setStripeClientIdTest] = useState("");
  const [stripePlatformSecretKeyLive, setStripePlatformSecretKeyLive] = useState("");
  const [stripePlatformSecretKeyTest, setStripePlatformSecretKeyTest] = useState("");
  const [hasPlatformSecretKeyLive, setHasPlatformSecretKeyLive] = useState(false);
  const [hasPlatformSecretKeyTest, setHasPlatformSecretKeyTest] = useState(false);
  const [globalLinks, setGlobalLinks] = useState({ terms: '', policies: '', cancel: '' });
  const [adminPasscodeInput, setAdminPasscodeInput] = useState("");
  const [hasAdminPasscode, setHasAdminPasscode] = useState(false);
  
  const accessibleFranchises = React.useMemo(
    () => access.filterAccessibleBranches(franchises),
    [franchises, access]
  );

  useEffect(() => {
    if (access.isMultiBranch) {
      const unsub = onSnapshot(collection(db, 'franchises'), snap => {
        const list = snap.docs.map(d => ({id: d.id, ...d.data()}));
        setFranchises(list);
        const allowed = access.filterAccessibleBranches(list);
        if (!access.isGlobalAll && allowed.length > 0) {
          setSelectedBranchId(prev => (prev && access.canAccessBranch(prev) ? prev : allowed[0].id));
        }
      });
      return () => unsub();
    }
  }, [access.isMultiBranch, access.isGlobalAll, JSON.stringify(access.allowedBranchIds)]);

  useEffect(() => {
    const branchToFetch = access.isMultiBranch ? selectedBranchId : access.primaryBranchId;
    if (!branchToFetch) {
      setBrackets([]);
      setKioskBrackets([]);
      return;
    }
    const unsub = onSnapshot(doc(db, 'franchises', branchToFetch), async (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        setBrackets(data.partyBrackets || []);
        setKioskBrackets(
          (data.kioskBrackets && data.kioskBrackets.length > 0)
            ? data.kioskBrackets
            : [
                { id: 'small', name: 'Small Groups', minSize: 2, maxSize: 4 },
                { id: 'large', name: 'Large Groups', minSize: 5, maxSize: 10 }
              ]
        );
        if (data.notificationSettings) setNotifs(data.notificationSettings);
        else setNotifs({ emailEnabled: true, smsEnabled: true });
        setCustomMessage(data.customMessage || "");
        setReviewLink(data.reviewLink || data.googleReviewLink || "");
        setBranchDisabled(Boolean(data.disabled));
        setCancellationWindowHours(
          data.cancellationWindowHours !== undefined && data.cancellationWindowHours !== '' && Number.isFinite(Number(data.cancellationWindowHours))
            ? Number(data.cancellationWindowHours)
            : 4
        );
        setManualPaymentTimeoutHours(
          data.manualPaymentTimeoutHours !== undefined && data.manualPaymentTimeoutHours !== '' && Number.isFinite(Number(data.manualPaymentTimeoutHours))
            ? Number(data.manualPaymentTimeoutHours)
            : 24
        );
        setStripeMode(data.stripeMode || "test");
        setStripeConnectionType(data.stripeConnectionType || "manual");
        setStripePublishableKeyLive(data.stripePublishableKeyLive || "");
        setStripePublishableKeyTest(data.stripePublishableKeyTest || "");
        setStripeAccountId(data.stripeAccountId || "");
        setStripeAccountName(data.stripeAccountName || "");
        setStripeAccountEmail(data.stripeAccountEmail || "");

        if (branchToFetch === 'hq') {
          setGlobalLinks(data.globalLinks || { terms: '', policies: '', cancel: '' });
          setStripeClientIdLive(data.stripeClientIdLive || "");
          setStripeClientIdTest(data.stripeClientIdTest || "");
          
          try {
            const hqSecretSnap = await getDoc(doc(db, 'franchiseSecrets', 'hq'));
            if (hqSecretSnap.exists()) {
              const hqSecData = hqSecretSnap.data();
              setHasPlatformSecretKeyLive(!!hqSecData.stripePlatformSecretKeyLive);
              setHasPlatformSecretKeyTest(!!hqSecData.stripePlatformSecretKeyTest);
            } else {
              setHasPlatformSecretKeyLive(false);
              setHasPlatformSecretKeyTest(false);
            }
          } catch(err) {
            console.error("Error loading HQ secrets:", err);
          }
        }
        
        // Fetch private/secret keys securely
        try {
          const secretSnap = await getDoc(doc(db, 'franchiseSecrets', branchToFetch));
          if (secretSnap.exists()) {
            const secData = secretSnap.data();
            setHasSecretKeyLive(!!secData.stripeSecretKeyLive);
            setHasSecretKeyTest(!!secData.stripeSecretKeyTest);
            setHasAdminPasscode(!!secData.adminPasscode);
          } else {
            setHasSecretKeyLive(false);
            setHasSecretKeyTest(false);
            setHasAdminPasscode(false);
          }
          setStripeSecretKeyLive("");
          setStripeSecretKeyTest("");
          setAdminPasscodeInput("");
        } catch (err) {
          console.error("Error loading secret config:", err);
        }
      }
    });
    return () => unsub();
  }, [selectedBranchId, userFranchiseId]);

  const saveBrackets = async () => {
    try {
      const target = access.isMultiBranch ? selectedBranchId : access.primaryBranchId;
      if (!target) return alert('Select a branch first.');
      const cleanKioskBrackets = kioskBrackets.map(b => {
        const cleanObj = {
          id: String(b.id),
          name: String(b.name || 'Bracket'),
          minSize: Number(b.minSize) || 1,
          maxSize: Number(b.maxSize) || Number(b.minSize) || 1
        };
        if (Array.isArray(b.lanes) && b.lanes.length > 0) {
          cleanObj.lanes = b.lanes.map((lane, lIdx) => ({
            id: String(lane.id || `${cleanObj.id}_lane_${lIdx + 1}`),
            name: String(lane.name || `${lane.minSize || 1}-${lane.maxSize || 4} People`),
            minSize: Number(lane.minSize) || 1,
            maxSize: Number(lane.maxSize) || Number(lane.minSize) || 1
          }));
          cleanObj.minSize = Math.min(...cleanObj.lanes.map(l => l.minSize));
          cleanObj.maxSize = Math.max(...cleanObj.lanes.map(l => l.maxSize));
        }
        return cleanObj;
      });

      const updateData = {
        partyBrackets: brackets,
        kioskBrackets: cleanKioskBrackets,
        notificationSettings: notifs,
        customMessage: customMessage,
        reviewLink: reviewLink.trim()
      };

      if (userRole === 'super_admin' || userRole === 'franchise_owner') {
        updateData.cancellationWindowHours = Math.max(0, Number(cancellationWindowHours) || 0);
        updateData.manualPaymentTimeoutHours = Math.max(1, Number(manualPaymentTimeoutHours) || 24);
      }

      if (target === 'hq') {
        updateData.globalLinks = globalLinks;
        updateData.stripeClientIdLive = stripeClientIdLive;
        updateData.stripeClientIdTest = stripeClientIdTest;
        
        // Save HQ platform secrets
        const hqSecretsUpdate = {};
        if (stripePlatformSecretKeyLive) hqSecretsUpdate.stripePlatformSecretKeyLive = stripePlatformSecretKeyLive;
        if (stripePlatformSecretKeyTest) hqSecretsUpdate.stripePlatformSecretKeyTest = stripePlatformSecretKeyTest;
        
        if (Object.keys(hqSecretsUpdate).length > 0) {
          await setDoc(doc(db, 'franchiseSecrets', 'hq'), hqSecretsUpdate, { merge: true });
          setStripePlatformSecretKeyLive("");
          setStripePlatformSecretKeyTest("");
          setHasPlatformSecretKeyLive(true);
          setHasPlatformSecretKeyTest(true);
        }
      } else {
        updateData.disabled = Boolean(branchDisabled);
        updateData.stripeMode = stripeMode;
        updateData.stripeConnectionType = stripeConnectionType;

        if (stripeConnectionType === 'manual') {
          const activePub = stripeMode === 'live' ? stripePublishableKeyLive : stripePublishableKeyTest;
          updateData.stripePublishableKeyLive = stripePublishableKeyLive;
          updateData.stripePublishableKeyTest = stripePublishableKeyTest;
          updateData.stripePublishableKey = activePub;

          // Save manual secret keys in franchiseSecrets
          const secretRef = doc(db, 'franchiseSecrets', target);
          const secretSnap = await getDoc(secretRef);
          const existingSecrets = secretSnap.exists() ? secretSnap.data() : {};

          const secretsUpdate = {};
          if (stripeSecretKeyLive) secretsUpdate.stripeSecretKeyLive = stripeSecretKeyLive;
          if (stripeSecretKeyTest) secretsUpdate.stripeSecretKeyTest = stripeSecretKeyTest;

          const newSecretLive = stripeSecretKeyLive || existingSecrets.stripeSecretKeyLive || "";
          const newSecretTest = stripeSecretKeyTest || existingSecrets.stripeSecretKeyTest || "";
          const activeSec = stripeMode === 'live' ? newSecretLive : newSecretTest;

          secretsUpdate.stripeSecretKey = activeSec;

          await setDoc(secretRef, secretsUpdate, { merge: true });

          setHasSecretKeyLive(!!newSecretLive);
          setHasSecretKeyTest(!!newSecretTest);
          setStripeSecretKeyLive("");
          setStripeSecretKeyTest("");
        } else {
          // Stripe Connect mode: Sync active publishable/secret keys from what was returned by OAuth Connect
          const targetFranchise = franchises.find(f => f.id === target) || {};
          const activePub = stripeMode === 'live' 
            ? targetFranchise.stripePublishableKeyLive 
            : targetFranchise.stripePublishableKeyTest;
          updateData.stripePublishableKey = activePub || "";

          // Sync secret key
          const secretRef = doc(db, 'franchiseSecrets', target);
          const secretSnap = await getDoc(secretRef);
          if (secretSnap.exists()) {
            const secData = secretSnap.data();
            const activeSec = stripeMode === 'live' 
              ? secData.stripeSecretKeyLive 
              : secData.stripeSecretKeyTest;
            await setDoc(secretRef, {
              stripeSecretKey: activeSec || ""
            }, { merge: true });
          }
        }
      }

      if (adminPasscodeInput.trim() && (userRole === 'super_admin' || userRole === 'franchise_owner')) {
        await setDoc(doc(db, 'franchiseSecrets', target), {
          adminPasscode: adminPasscodeInput.trim()
        }, { merge: true });
        setHasAdminPasscode(true);
        setAdminPasscodeInput("");
      }

      await updateDoc(doc(db, 'franchises', target), updateData);
      alert('Settings saved successfully!');
    } catch(err) {
      console.error(err);
      alert('Error saving configuration');
    }
  };

  const handleStripeConnect = () => {
    const activeClientId = stripeMode === 'live' ? hqConfig?.stripeClientIdLive : hqConfig?.stripeClientIdTest;
    if (!activeClientId) {
      return alert("Stripe Client ID is not configured by the platform HQ. Please contact Super Admin.");
    }
    
    const target = userFranchiseId === 'all' ? selectedBranchId : userFranchiseId;
    const redirectUri = window.location.origin + '/admin';
    const state = `${target}_${stripeMode}`;
    
    const oauthUrl = `https://connect.stripe.com/oauth/authorize?response_type=code&client_id=${activeClientId}&scope=read_write&redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}`;
    window.location.href = oauthUrl;
  };

  const handleStripeDisconnect = async () => {
    if (!confirm("Are you sure you want to disconnect this branch from Stripe? Customers will not be able to book slots online for this branch.")) {
      return;
    }
    
    const target = userFranchiseId === 'all' ? selectedBranchId : userFranchiseId;
    try {
      await updateDoc(doc(db, 'franchises', target), {
        stripeAccountId: null,
        stripeAccountName: null,
        stripeAccountEmail: null,
        stripePublishableKey: null,
        stripePublishableKeyLive: null,
        stripePublishableKeyTest: null,
        stripeMode: null
      });
      
      await setDoc(doc(db, 'franchiseSecrets', target), {
        stripeSecretKey: null,
        stripeSecretKeyLive: null,
        stripeSecretKeyTest: null,
        stripeAccessToken: null,
        stripeRefreshToken: null
      }, { merge: true });
      
      setStripeAccountId("");
      setStripeAccountName("");
      setStripeAccountEmail("");
      
      alert("Stripe disconnected successfully.");
    } catch (err) {
      console.error(err);
      alert("Error disconnecting Stripe: " + err.message);
    }
  };

  const [dragResIdx, setDragResIdx] = useState(null);
  const [dragWalkIdx, setDragWalkIdx] = useState(null);

  const moveArrayItem = (list, fromIndex, toIndex) => {
    if (toIndex < 0 || toIndex >= list.length || fromIndex === toIndex) return list;
    const next = [...list];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    return next;
  };

  const sortByMinMaxSize = (list) =>
    [...list].sort((a, b) => (Number(a.minSize) || 0) - (Number(b.minSize) || 0) || (Number(a.maxSize) || 0) - (Number(b.maxSize) || 0));

  const addBracket = () => {
    setBrackets([...brackets, { id: 'br_' + Date.now(), name: 'New Bracket', minSize: 1, maxSize: 5, advancePrice: 50 }]);
  };

  const updateBracket = (id, key, val) => {
    setBrackets(brackets.map(b => b.id === id ? { ...b, [key]: key === 'name' ? val : Number(val) } : b));
  };
  
  const removeBracket = (id) => {
    setBrackets(brackets.filter(b => b.id !== id));
  };

  const addKioskBracket = () => {
    setKioskBrackets([...kioskBrackets, { id: 'kb_' + Date.now(), name: 'New Walk-in Bracket', minSize: 1, maxSize: 4, lanes: [] }]);
  };

  const updateKioskBracket = (id, key, val) => {
    setKioskBrackets(kioskBrackets.map(b => b.id === id ? { ...b, [key]: key === 'name' ? val : Number(val) } : b));
  };

  const removeKioskBracket = (id) => {
    setKioskBrackets(kioskBrackets.filter(b => b.id !== id));
  };

  const addKioskSubLane = (bracketId) => {
    setKioskBrackets(prev => prev.map(b => {
      if (b.id !== bracketId) return b;
      const existing = Array.isArray(b.lanes) ? b.lanes : [];
      if (existing.length === 0) {
        const min = Math.max(1, Number(b.minSize) || 1);
        const max = Math.max(min, Number(b.maxSize) || min);
        if (max - min >= 1) {
          const mid = Math.floor((min + max) / 2);
          return {
            ...b,
            lanes: [
              { id: `${b.id}_l1_${Date.now()}`, name: `${min}-${mid} People`, minSize: min, maxSize: mid },
              { id: `${b.id}_l2_${Date.now() + 1}`, name: `${mid + 1}-${max} People`, minSize: mid + 1, maxSize: max }
            ]
          };
        }
        return {
          ...b,
          lanes: [{ id: `${b.id}_l1_${Date.now()}`, name: `${min}-${max} People`, minSize: min, maxSize: max }]
        };
      }
      const last = existing[existing.length - 1];
      const nextMin = (Number(last?.maxSize) || 1) + 1;
      const nextMax = nextMin + 1;
      const nextLanes = [
        ...existing,
        { id: `${b.id}_l_${Date.now()}`, name: `${nextMin}-${nextMax} People`, minSize: nextMin, maxSize: nextMax }
      ];
      return {
        ...b,
        minSize: Math.min(...nextLanes.map(l => Number(l.minSize) || 1)),
        maxSize: Math.max(...nextLanes.map(l => Number(l.maxSize) || 1)),
        lanes: nextLanes
      };
    }));
  };

  const updateKioskSubLane = (bracketId, laneId, key, val) => {
    setKioskBrackets(prev => prev.map(b => {
      if (b.id !== bracketId) return b;
      const nextLanes = (b.lanes || []).map(l => l.id === laneId ? { ...l, [key]: key === 'name' ? val : Number(val) } : l);
      return {
        ...b,
        minSize: nextLanes.length > 0 ? Math.min(...nextLanes.map(l => Number(l.minSize) || 1)) : b.minSize,
        maxSize: nextLanes.length > 0 ? Math.max(...nextLanes.map(l => Number(l.maxSize) || 1)) : b.maxSize,
        lanes: nextLanes
      };
    }));
  };

  const removeKioskSubLane = (bracketId, laneId) => {
    setKioskBrackets(prev => prev.map(b => {
      if (b.id !== bracketId) return b;
      const nextLanes = (b.lanes || []).filter(l => l.id !== laneId);
      return {
        ...b,
        lanes: nextLanes,
        minSize: nextLanes.length > 0 ? Math.min(...nextLanes.map(l => Number(l.minSize) || 1)) : b.minSize,
        maxSize: nextLanes.length > 0 ? Math.max(...nextLanes.map(l => Number(l.maxSize) || 1)) : b.maxSize
      };
    }));
  };

  const moveKioskSubLane = (bracketId, fromIdx, toIdx) => {
    setKioskBrackets(prev => prev.map(b => {
      if (b.id !== bracketId) return b;
      return { ...b, lanes: moveArrayItem(b.lanes || [], fromIdx, toIdx) };
    }));
  };

  const copyFromReservationBrackets = () => {
    if (brackets.length === 0) return;
    setKioskBrackets(brackets.map((b, i) => ({
      id: b.id || ('kb_' + Date.now() + '_' + i),
      name: b.name,
      minSize: Number(b.minSize) || 1,
      maxSize: Number(b.maxSize) || 4
    })));
  };

  return (
    <div className="animate-fade-in">
      <div className="dashboard-header" style={{ flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h1 className="dashboard-title">System Settings</h1>
          <p style={{color: 'var(--color-text-muted)'}}>Manage Franchise Party Brackets, Notifications, Stripe &amp; Account Security.</p>
        </div>
        {onOpenPasswordModal && (
          <button type="button" className="btn btn-outline" onClick={onOpenPasswordModal} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
            <KeyRound size={16} /> Change My Password
          </button>
        )}
      </div>

      <div className="data-table-container relative" style={{padding: '2rem'}}>
        {access.isMultiBranch && (
          <div style={{marginBottom: '2rem', maxWidth: '400px'}}>
             <label className="form-label">Select Branch to Configure</label>
             <select className="form-control" value={selectedBranchId} onChange={(e) => setSelectedBranchId(e.target.value)}>
               <option value="">-- Select Branch --</option>
               {access.isGlobalAll && <option value="hq">HQ / Global Website Settings</option>}
               {accessibleFranchises.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
             </select>
          </div>
        )}

        {(selectedBranchId || !access.isMultiBranch) ? (
          <div>
            {(access.isMultiBranch ? selectedBranchId : access.primaryBranchId) !== 'hq' && (
              <div style={{
                marginBottom: '1.5rem',
                padding: '1rem 1.2rem',
                borderRadius: '12px',
                border: branchDisabled ? '1px solid rgba(239, 68, 68, 0.45)' : '1px solid var(--color-border)',
                background: branchDisabled ? 'rgba(239, 68, 68, 0.08)' : 'var(--subtle-bg)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '0.85rem'
              }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.96rem', color: 'var(--color-text)', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <span>Customer Online Booking Visibility</span>
                    <span className={`badge ${branchDisabled ? 'badge-error' : 'badge-success'}`} style={{ fontSize: '0.68rem' }}>
                      {branchDisabled ? 'DISABLED (HIDDEN)' : 'LIVE ON FRONTEND'}
                    </span>
                  </div>
                  <p style={{ margin: '0.2rem 0 0', fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>
                    When disabled, customers will not see or be able to reserve this branch on the frontend booking pages.
                  </p>
                </div>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', fontWeight: 600, fontSize: '0.85rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={branchDisabled}
                    onChange={e => setBranchDisabled(e.target.checked)}
                    style={{ accentColor: 'var(--color-error)', width: '16px', height: '16px' }}
                  />
                  Disable Branch for Customers
                </label>
              </div>
            )}

            {/* Section 1: Reservation Party Size Brackets */}
            <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem', flexWrap: 'wrap', gap: '0.5rem'}}>
              <div>
                <h3 style={{ fontSize: '1.05rem', fontWeight: 600, color: 'var(--color-text)', margin: 0 }}>Reservation Party Size Brackets</h3>
                <p style={{ margin: '0.1rem 0 0', fontSize: '0.76rem', color: 'var(--color-text-muted)' }}>Drag or use arrows to set display order.</p>
              </div>
              <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                {brackets.length > 1 && (
                  <button type="button" className="btn btn-outline" style={{ fontSize: '0.78rem', padding: '0.35rem 0.65rem' }} onClick={() => setBrackets(sortByMinMaxSize(brackets))}>
                    <ArrowUpDown size={13} /> Sort by Size
                  </button>
                )}
                <button type="button" className="btn btn-outline" style={{ fontSize: '0.78rem', padding: '0.35rem 0.7rem' }} onClick={addBracket}>+ Add Bracket</button>
              </div>
            </div>

            {brackets.length > 0 && (
              <div className="bracket-compact-header bracket-cols-res">
                <span>Order</span>
                <span>Bracket Name</span>
                <span>Min</span>
                <span>Max</span>
                <span>Advance ($)</span>
                <span></span>
              </div>
            )}
            <div className="bracket-compact-list" style={{ marginBottom: '1.5rem' }}>
              {brackets.map((b, i) => (
                <div
                  key={b.id}
                  draggable
                  onDragStart={() => setDragResIdx(i)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragResIdx !== null && dragResIdx !== i) {
                      setBrackets(moveArrayItem(brackets, dragResIdx, i));
                    }
                    setDragResIdx(null);
                  }}
                  onDragEnd={() => setDragResIdx(null)}
                  className={`bracket-compact-row bracket-cols-res ${dragResIdx === i ? 'is-dragging' : ''}`}
                >
                  <div className="bracket-order-cell">
                    <span title="Drag to reorder" style={{ cursor: 'grab', color: 'var(--color-text-muted)', display: 'inline-flex', alignItems: 'center' }}>
                      <GripVertical size={14} />
                    </span>
                    <span className="badge badge-warning" style={{ fontSize: '0.68rem', padding: '0.12rem 0.35rem' }}>#{i + 1}</span>
                    <button
                      type="button"
                      className="btn btn-outline bracket-order-btn"
                      disabled={i === 0}
                      onClick={() => setBrackets(moveArrayItem(brackets, i, i - 1))}
                      title="Move up"
                      aria-label={`Move ${b.name} up`}
                      style={{ opacity: i === 0 ? 0.35 : 1 }}
                    >
                      <ArrowUp size={12} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline bracket-order-btn"
                      disabled={i === brackets.length - 1}
                      onClick={() => setBrackets(moveArrayItem(brackets, i, i + 1))}
                      title="Move down"
                      aria-label={`Move ${b.name} down`}
                      style={{ opacity: i === brackets.length - 1 ? 0.35 : 1 }}
                    >
                      <ArrowDown size={12} />
                    </button>
                  </div>
                  <div>
                    <span className="bracket-mobile-label">Bracket Name</span>
                    <input type="text" className="form-control bracket-compact-input" value={b.name} onChange={e => updateBracket(b.id, 'name', e.target.value)} />
                  </div>
                  <div>
                    <span className="bracket-mobile-label">Min</span>
                    <input type="number" className="form-control bracket-compact-input" value={b.minSize} onChange={e => updateBracket(b.id, 'minSize', e.target.value)} />
                  </div>
                  <div>
                    <span className="bracket-mobile-label">Max</span>
                    <input type="number" className="form-control bracket-compact-input" value={b.maxSize} onChange={e => updateBracket(b.id, 'maxSize', e.target.value)} />
                  </div>
                  <div>
                    <span className="bracket-mobile-label">Advance ($)</span>
                    <input type="number" className="form-control bracket-compact-input" value={b.advancePrice} onChange={e => updateBracket(b.id, 'advancePrice', e.target.value)} />
                  </div>
                  <button type="button" className="btn btn-outline bracket-remove-btn" title="Remove bracket" aria-label={`Remove ${b.name}`} onClick={() => removeBracket(b.id)}>
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
              {brackets.length === 0 && <p style={{color: 'var(--color-text-muted)', fontSize: '0.85rem'}}>No reservation brackets defined. Click + Add Bracket.</p>}
            </div>

            {/* Section 2: Kiosk & Walk-in Party Size Brackets (Separated per Franchise) */}
            <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: '1.25rem', marginBottom: '1.5rem' }}>
              <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem', flexWrap: 'wrap', gap: '0.5rem'}}>
                <div>
                  <h3 style={{ fontSize: '1.05rem', fontWeight: 600, color: 'var(--color-text)', margin: 0 }}>Kiosk &amp; Walk-in Waitlist Brackets</h3>
                  <p style={{ margin: '0.1rem 0 0', fontSize: '0.76rem', color: 'var(--color-text-muted)' }}>Column order shown on Waitlist Console &amp; Live Kiosk.</p>
                </div>
                <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                  {kioskBrackets.length > 1 && (
                    <button type="button" className="btn btn-outline" style={{ fontSize: '0.78rem', padding: '0.35rem 0.65rem' }} onClick={() => setKioskBrackets(sortByMinMaxSize(kioskBrackets))}>
                      <ArrowUpDown size={13} /> Sort by Size
                    </button>
                  )}
                  {brackets.length > 0 && (
                    <button type="button" className="btn btn-outline" style={{ fontSize: '0.78rem', padding: '0.35rem 0.65rem' }} onClick={copyFromReservationBrackets}>
                      Copy Reservation
                    </button>
                  )}
                  <button type="button" className="btn btn-outline" style={{ fontSize: '0.78rem', padding: '0.35rem 0.7rem' }} onClick={addKioskBracket}>+ Add Kiosk Bracket</button>
                </div>
              </div>

              {kioskBrackets.length > 0 && (
                <div className="bracket-compact-header bracket-cols-kiosk">
                  <span>Order</span>
                  <span>Walk-in Bracket Name</span>
                  <span>Min</span>
                  <span>Max</span>
                  <span>Sub-Lanes</span>
                  <span></span>
                </div>
              )}
              <div className="bracket-compact-list">
                {kioskBrackets.map((b, i) => {
                  const subLanes = Array.isArray(b.lanes) ? b.lanes : [];
                  return (
                    <div key={b.id}>
                      <div
                        draggable
                        onDragStart={() => setDragWalkIdx(i)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => {
                          if (dragWalkIdx !== null && dragWalkIdx !== i) {
                            setKioskBrackets(moveArrayItem(kioskBrackets, dragWalkIdx, i));
                          }
                          setDragWalkIdx(null);
                        }}
                        onDragEnd={() => setDragWalkIdx(null)}
                        className={`bracket-compact-row bracket-cols-kiosk ${dragWalkIdx === i ? 'is-dragging' : ''}`}
                      >
                        <div className="bracket-order-cell">
                          <span title="Drag to reorder" style={{ cursor: 'grab', color: 'var(--color-text-muted)', display: 'inline-flex', alignItems: 'center' }}>
                            <GripVertical size={14} />
                          </span>
                          <span className="badge badge-warning" style={{ fontSize: '0.68rem', padding: '0.12rem 0.35rem' }}>#{i + 1}</span>
                          <button
                            type="button"
                            className="btn btn-outline bracket-order-btn"
                            disabled={i === 0}
                            onClick={() => setKioskBrackets(moveArrayItem(kioskBrackets, i, i - 1))}
                            title="Move up"
                            aria-label={`Move ${b.name} up`}
                            style={{ opacity: i === 0 ? 0.35 : 1 }}
                          >
                            <ArrowUp size={12} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline bracket-order-btn"
                            disabled={i === kioskBrackets.length - 1}
                            onClick={() => setKioskBrackets(moveArrayItem(kioskBrackets, i, i + 1))}
                            title="Move down"
                            aria-label={`Move ${b.name} down`}
                            style={{ opacity: i === kioskBrackets.length - 1 ? 0.35 : 1 }}
                          >
                            <ArrowDown size={12} />
                          </button>
                        </div>
                        <div>
                          <span className="bracket-mobile-label">Walk-in Bracket Name</span>
                          <input type="text" className="form-control bracket-compact-input" value={b.name} onChange={e => updateKioskBracket(b.id, 'name', e.target.value)} />
                        </div>
                        <div>
                          <span className="bracket-mobile-label">Min</span>
                          <input type="number" className="form-control bracket-compact-input" value={b.minSize} disabled={subLanes.length > 0} title={subLanes.length > 0 ? 'Auto-calculated from sub-lanes below' : ''} onChange={e => updateKioskBracket(b.id, 'minSize', e.target.value)} />
                        </div>
                        <div>
                          <span className="bracket-mobile-label">Max</span>
                          <input type="number" className="form-control bracket-compact-input" value={b.maxSize} disabled={subLanes.length > 0} title={subLanes.length > 0 ? 'Auto-calculated from sub-lanes below' : ''} onChange={e => updateKioskBracket(b.id, 'maxSize', e.target.value)} />
                        </div>
                        <div>
                          <button
                            type="button"
                            className="btn btn-outline"
                            onClick={() => addKioskSubLane(b.id)}
                            title={subLanes.length === 0 ? 'Split this bracket into separate sub-lanes' : 'Add another sub-lane under this bracket'}
                            style={{ height: '34px', padding: '0 0.6rem', fontSize: '0.74rem', whiteSpace: 'nowrap', borderColor: 'rgba(255,65,6,0.45)', color: 'var(--color-primary)' }}
                          >
                            {subLanes.length === 0 ? '+ Split Lanes' : '+ Add Lane'}
                          </button>
                        </div>
                        <button type="button" className="btn btn-outline bracket-remove-btn" title="Remove bracket" aria-label={`Remove ${b.name}`} onClick={() => removeKioskBracket(b.id)}>
                          <Trash2 size={14} />
                        </button>
                      </div>

                      {subLanes.length > 0 && (
                        <div className="bracket-sublanes-wrap">
                          {subLanes.map((lane, lIdx) => (
                            <div key={lane.id} className="bracket-compact-row bracket-cols-kiosk-lane">
                              <div className="bracket-order-cell">
                                <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--color-primary)' }}>↳ L{lIdx + 1}</span>
                                <button
                                  type="button"
                                  className="btn btn-outline bracket-order-btn"
                                  disabled={lIdx === 0}
                                  onClick={() => moveKioskSubLane(b.id, lIdx, lIdx - 1)}
                                  title="Move lane up"
                                  style={{ opacity: lIdx === 0 ? 0.35 : 1 }}
                                >
                                  <ArrowUp size={11} />
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-outline bracket-order-btn"
                                  disabled={lIdx === subLanes.length - 1}
                                  onClick={() => moveKioskSubLane(b.id, lIdx, lIdx + 1)}
                                  title="Move lane down"
                                  style={{ opacity: lIdx === subLanes.length - 1 ? 0.35 : 1 }}
                                >
                                  <ArrowDown size={11} />
                                </button>
                              </div>
                              <div>
                                <span className="bracket-mobile-label">Sub-Lane Label</span>
                                <input type="text" className="form-control bracket-compact-input" value={lane.name} onChange={e => updateKioskSubLane(b.id, lane.id, 'name', e.target.value)} placeholder="e.g. 5-6 People" />
                              </div>
                              <div>
                                <span className="bracket-mobile-label">Min</span>
                                <input type="number" className="form-control bracket-compact-input" value={lane.minSize} onChange={e => updateKioskSubLane(b.id, lane.id, 'minSize', e.target.value)} />
                              </div>
                              <div>
                                <span className="bracket-mobile-label">Max</span>
                                <input type="number" className="form-control bracket-compact-input" value={lane.maxSize} onChange={e => updateKioskSubLane(b.id, lane.id, 'maxSize', e.target.value)} />
                              </div>
                              <button type="button" className="btn btn-outline bracket-remove-btn" title="Remove sub-lane" aria-label={`Remove ${lane.name}`} onClick={() => removeKioskSubLane(b.id, lane.id)}>
                                <Trash2 size={13} />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
                {kioskBrackets.length === 0 && <p style={{color: 'var(--color-text-muted)', fontSize: '0.85rem'}}>No kiosk brackets defined. Click + Add Kiosk Bracket.</p>}
              </div>
            </div>
            <div style={{marginTop: '3rem'}}>
              <h3 style={{ fontSize: '1.15rem', fontWeight: 600, color: 'var(--color-text)', marginBottom: '1rem' }}>Notification Settings</h3>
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

              <div className="form-group" style={{maxWidth: '600px', marginTop: '1.25rem'}}>
                <label className="form-label" style={{display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.3rem'}}>
                  <span>⭐ Google 5-Star Review Link (Per Branch)</span>
                  <span style={{fontSize: '0.8rem', color: 'var(--color-text-muted)'}}>Sent via SMS &amp; Email on Done Billing</span>
                </label>
                <input
                  type="url"
                  className="form-control"
                  placeholder="https://g.page/r/your-branch-id/review"
                  value={reviewLink}
                  onChange={e => setReviewLink(e.target.value)}
                />
                <p style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)', margin: '0.4rem 0 0' }}>
                  When staff marks a walk-in or reservation as Done Billing / Clear Table, guests automatically receive a Thank You message with this branch review link.
                </p>
              </div>

              {(selectedBranchId === 'hq' || userFranchiseId === 'hq') ? (
                <div style={{marginTop: '2.5rem', borderTop: '1px solid var(--color-border)', paddingTop: '2rem'}}>
                  <h3 style={{ fontSize: '1.15rem', fontWeight: 600, color: 'var(--color-text)', marginBottom: '0.5rem' }}>Platform Stripe Connect (HQ)</h3>
                  <p style={{color: 'var(--color-text-muted)', fontSize: '0.85rem', marginBottom: '1.5rem'}}>
                    Set up Stripe Connect Standard OAuth. These credentials authorize branches to link their own Stripe accounts.
                  </p>
                  <div style={{display: 'flex', flexDirection: 'column', gap: '1.25rem', maxWidth: '600px'}}>
                    <div style={{ border: '1px solid var(--color-border)', padding: '1rem', borderRadius: '8px', background: 'rgba(255,255,255,0.02)' }}>
                      <h4 style={{ fontSize: '1rem', color: 'var(--color-primary)', marginBottom: '1rem' }}>Test Mode Settings</h4>
                      <div className="form-group" style={{marginBottom: '1rem'}}>
                        <label className="form-label">Platform Test Client ID</label>
                        <input 
                          type="text" 
                          className="form-control" 
                          value={stripeClientIdTest} 
                          onChange={e => setStripeClientIdTest(e.target.value)} 
                          placeholder="ca_..." 
                        />
                      </div>
                      <div className="form-group" style={{margin: 0}}>
                        <label className="form-label">
                          Platform Test Secret Key {hasPlatformSecretKeyTest && <span style={{color: 'var(--color-success)', fontWeight: 'normal', fontSize: '0.8rem'}}>(✓ Configured)</span>}
                        </label>
                        <input 
                          type="password" 
                          className="form-control" 
                          value={stripePlatformSecretKeyTest} 
                          onChange={e => setStripePlatformSecretKeyTest(e.target.value)} 
                          placeholder={hasPlatformSecretKeyTest ? "•••••••••••••••••••••••• (Type to overwrite)" : "sk_test_..."} 
                        />
                      </div>
                    </div>

                    <div style={{ border: '1px solid var(--color-border)', padding: '1rem', borderRadius: '8px', background: 'rgba(255,255,255,0.02)' }}>
                      <h4 style={{ fontSize: '1rem', color: 'var(--color-primary)', marginBottom: '1rem' }}>Live Mode Settings</h4>
                      <div className="form-group" style={{marginBottom: '1rem'}}>
                        <label className="form-label">Platform Live Client ID</label>
                        <input 
                          type="text" 
                          className="form-control" 
                          value={stripeClientIdLive} 
                          onChange={e => setStripeClientIdLive(e.target.value)} 
                          placeholder="ca_..." 
                        />
                      </div>
                      <div className="form-group" style={{margin: 0}}>
                        <label className="form-label">
                          Platform Live Secret Key {hasPlatformSecretKeyLive && <span style={{color: 'var(--color-success)', fontWeight: 'normal', fontSize: '0.8rem'}}>(✓ Configured)</span>}
                        </label>
                        <input 
                          type="password" 
                          className="form-control" 
                          value={stripePlatformSecretKeyLive} 
                          onChange={e => setStripePlatformSecretKeyLive(e.target.value)} 
                          placeholder={hasPlatformSecretKeyLive ? "•••••••••••••••••••••••• (Type to overwrite)" : "sk_live_..."} 
                        />
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div style={{marginTop: '2.5rem', borderTop: '1px solid var(--color-border)', paddingTop: '2rem'}}>
                  <h3 style={{ fontSize: '1.15rem', fontWeight: 600, color: 'var(--color-text)', marginBottom: '0.5rem' }}>Stripe Integration</h3>
                  <p style={{color: 'var(--color-text-muted)', fontSize: '0.85rem', marginBottom: '1.5rem'}}>
                    Link this branch to Stripe to accept customer card authorizations.
                  </p>
                  <div style={{display: 'flex', flexDirection: 'column', gap: '1.25rem', maxWidth: '600px'}}>
                    <div className="form-group" style={{margin: 0}}>
                      <label className="form-label">Connection Type</label>
                      <select 
                        className="form-control" 
                        value={stripeConnectionType} 
                        onChange={e => setStripeConnectionType(e.target.value)}
                        disabled={!!stripeAccountId}
                      >
                        <option value="manual">Enter API Keys Manually (No HQ Platform Required)</option>
                        <option value="connect">Connect via Stripe OAuth Button (Requires HQ Platform)</option>
                      </select>
                    </div>

                    <div className="form-group" style={{margin: 0}}>
                      <label className="form-label">Stripe Environment Mode</label>
                      <select 
                        className="form-control" 
                        value={stripeMode} 
                        onChange={e => setStripeMode(e.target.value)}
                        disabled={stripeConnectionType === 'connect' && !!stripeAccountId}
                      >
                        <option value="test">Test Mode (Sandbox Testing)</option>
                        <option value="live">Live Mode (Production Payments)</option>
                      </select>
                      {(stripeConnectionType === 'connect' && stripeAccountId) && (
                        <span style={{fontSize: '0.8rem', color: 'var(--color-text-muted)', marginTop: '0.25rem', display: 'block'}}>
                          Disconnect from Stripe to change environment mode.
                        </span>
                      )}
                    </div>

                    {stripeConnectionType === 'manual' ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                        <div style={{ border: '1px solid var(--color-border)', padding: '1rem', borderRadius: '8px', background: 'rgba(255,255,255,0.02)' }}>
                          <h4 style={{ fontSize: '1rem', color: 'var(--color-primary)', marginBottom: '1rem' }}>Test Credentials</h4>
                          <div className="form-group" style={{marginBottom: '1rem'}}>
                            <label className="form-label">Test Publishable Key</label>
                            <input 
                              type="text" 
                              className="form-control" 
                              value={stripePublishableKeyTest} 
                              onChange={e => setStripePublishableKeyTest(e.target.value)} 
                              placeholder="pk_test_..." 
                            />
                          </div>
                          <div className="form-group" style={{margin: 0}}>
                            <label className="form-label">
                              Test Secret Key {hasSecretKeyTest && <span style={{color: 'var(--color-success)', fontWeight: 'normal', fontSize: '0.8rem'}}>(✓ Configured)</span>}
                            </label>
                            <input 
                              type="password" 
                              className="form-control" 
                              value={stripeSecretKeyTest} 
                              onChange={e => setStripeSecretKeyTest(e.target.value)} 
                              placeholder={hasSecretKeyTest ? "•••••••••••••••••••••••• (Type to overwrite)" : "sk_test_..."} 
                            />
                          </div>
                        </div>

                        <div style={{ border: '1px solid var(--color-border)', padding: '1rem', borderRadius: '8px', background: 'rgba(255,255,255,0.02)' }}>
                          <h4 style={{ fontSize: '1rem', color: 'var(--color-primary)', marginBottom: '1rem' }}>Live Credentials</h4>
                          <div className="form-group" style={{marginBottom: '1rem'}}>
                            <label className="form-label">Live Publishable Key</label>
                            <input 
                              type="text" 
                              className="form-control" 
                              value={stripePublishableKeyLive} 
                              onChange={e => setStripePublishableKeyLive(e.target.value)} 
                              placeholder="pk_live_..." 
                            />
                          </div>
                          <div className="form-group" style={{margin: 0}}>
                            <label className="form-label">
                              Live Secret Key {hasSecretKeyLive && <span style={{color: 'var(--color-success)', fontWeight: 'normal', fontSize: '0.8rem'}}>(✓ Configured)</span>}
                            </label>
                            <input 
                              type="password" 
                              className="form-control" 
                              value={stripeSecretKeyLive} 
                              onChange={e => setStripeSecretKeyLive(e.target.value)} 
                              placeholder={hasSecretKeyLive ? "•••••••••••••••••••••••• (Type to overwrite)" : "sk_live_..."} 
                            />
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                        {stripeAccountId ? (
                          <div style={{ border: '1px solid var(--color-success)', padding: '1.5rem', borderRadius: '8px', background: 'rgba(43, 138, 62, 0.05)', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--color-success)', fontWeight: 'bold', fontSize: '1.1rem' }}>
                              <span style={{ display: 'inline-block', width: '10px', height: '10px', borderRadius: '50%', background: 'var(--color-success)' }}></span>
                              Stripe Connected Successfully
                            </div>
                            
                            <div style={{ fontSize: '0.9rem', color: 'var(--color-text)', display: 'grid', gridTemplateColumns: '120px 1fr', gap: '0.5rem', marginTop: '0.5rem' }}>
                              <span style={{ color: 'var(--color-text-muted)' }}>Account Name:</span>
                              <strong>{stripeAccountName}</strong>
                              
                              <span style={{ color: 'var(--color-text-muted)' }}>Account Email:</span>
                              <strong>{stripeAccountEmail || 'Not Provided'}</strong>
                              
                              <span style={{ color: 'var(--color-text-muted)' }}>Stripe Account ID:</span>
                              <code style={{ fontSize: '0.85rem', background: 'rgba(255,255,255,0.05)', padding: '0.1rem 0.3rem', borderRadius: '4px', width: 'fit-content' }}>{stripeAccountId}</code>
                              
                              <span style={{ color: 'var(--color-text-muted)' }}>Active Mode:</span>
                              <strong style={{ color: stripeMode === 'live' ? 'var(--color-warning)' : 'var(--color-primary)', textTransform: 'uppercase' }}>
                                {stripeMode} Mode
                              </strong>
                            </div>

                            <button 
                              type="button" 
                              className="btn btn-outline" 
                              onClick={handleStripeDisconnect}
                              style={{ marginTop: '1rem', alignSelf: 'flex-start', borderColor: 'var(--color-error)', color: 'var(--color-error)' }}
                            >
                              Disconnect Stripe Account
                            </button>
                          </div>
                        ) : (
                          <div style={{ border: '1px solid var(--color-border)', padding: '1.5rem', borderRadius: '8px', background: 'rgba(255,255,255,0.01)', textAlign: 'center' }}>
                            <p style={{ fontSize: '0.95rem', marginBottom: '1.25rem', color: 'var(--color-text)' }}>
                              Connecting your account will allow instant slot deposits directly to your branch.
                            </p>
                            <button 
                              type="button" 
                              className="btn btn-primary" 
                              onClick={handleStripeConnect}
                              style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', margin: '0 auto', padding: '0.6rem 2rem' }}
                            >
                              <CreditCard size={18} /> Connect with Stripe
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {(userFranchiseId === 'all' && selectedBranchId === 'hq') && (
              <div style={{marginTop: '3rem', marginBottom: '3rem'}}>
                <h3 style={{ fontSize: '1.15rem', fontWeight: 600, color: 'var(--color-text)', marginBottom: '1rem' }}>Global Legal Links</h3>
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

            {(userRole === 'super_admin' || userRole === 'franchise_owner') && (
              <div style={{ marginTop: '2.5rem', borderTop: '1px solid var(--color-border)', paddingTop: '2rem', maxWidth: '640px' }}>
                <h3 style={{ fontSize: '1.15rem', fontWeight: 600, color: 'var(--color-text)', marginBottom: '0.35rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <Clock size={18} color="var(--color-primary)" />
                  {selectedBranchId === 'hq' ? 'Global Booking & Payment Timeframes (Default)' : 'Booking & Payment Timeframes'}
                </h3>
                <p style={{ color: 'var(--color-text-muted)', fontSize: '0.84rem', marginBottom: '1rem', lineHeight: 1.5 }}>
                  Adjust how far in advance guests can cancel standard reservations and how long manual booking payment links stay active before auto-cancelling.
                </p>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem' }}>
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label">Reservation Cancellation Window (Hours)</label>
                    <input
                      type="number"
                      min="0"
                      max="168"
                      step="1"
                      className="form-control"
                      value={cancellationWindowHours}
                      onChange={e => setCancellationWindowHours(e.target.value)}
                    />
                    <span style={{ display: 'block', fontSize: '0.74rem', color: 'var(--color-text-muted)', marginTop: '0.25rem' }}>
                      Default: 4 hours before reservation time.
                    </span>
                  </div>
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label">Manual Payment Link Expiry (Hours)</label>
                    <input
                      type="number"
                      min="1"
                      max="336"
                      step="1"
                      className="form-control"
                      value={manualPaymentTimeoutHours}
                      onChange={e => setManualPaymentTimeoutHours(e.target.value)}
                    />
                    <span style={{ display: 'block', fontSize: '0.74rem', color: 'var(--color-text-muted)', marginTop: '0.25rem' }}>
                      Default: 24 hours. Unpaid holds auto-cancel &amp; notify guest when expired.
                    </span>
                  </div>
                </div>
              </div>
            )}

            {(userRole === 'super_admin' || userRole === 'franchise_owner') && (
              <div style={{ marginTop: '2.5rem', marginBottom: '2.25rem', borderTop: '1px solid var(--color-border)', paddingTop: '2rem', maxWidth: '600px' }}>
                <h3 style={{ fontSize: '1.15rem', fontWeight: 600, color: 'var(--color-text)', marginBottom: '0.35rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <KeyRound size={18} color="var(--color-primary)" />
                  {selectedBranchId === 'hq' ? 'Global Super Admin Override Passcode' : 'Branch Admin Override Passcode'}
                </h3>
                <p style={{ color: 'var(--color-text-muted)', fontSize: '0.84rem', marginBottom: '1rem', lineHeight: 1.5 }}>
                  {selectedBranchId === 'hq'
                    ? 'Not linked to any staff login. Unlocks cancelling any reservation at any time and Internal Staff ($0) manual bookings across ALL franchises.'
                    : 'Not linked to any staff login. Unlocks cancelling reservations and Internal Staff ($0) manual bookings for THIS franchise only.'}
                </p>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label">
                    Override Passcode {hasAdminPasscode && <span style={{ color: 'var(--color-success)', fontWeight: 600, fontSize: '0.8rem' }}>(✓ Configured)</span>}
                  </label>
                  <input
                    type="password"
                    className="form-control"
                    autoComplete="new-password"
                    value={adminPasscodeInput}
                    onChange={e => setAdminPasscodeInput(e.target.value)}
                    placeholder={hasAdminPasscode ? '•••••••• (Type new passcode to update)' : 'Enter a secret branch/admin passcode...'}
                  />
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

function SVGLineChart({ data }) {
  const [hoveredIndex, setHoveredIndex] = useState(null);
  
  const width = 500;
  const height = 200;
  const paddingLeft = 40;
  const paddingRight = 20;
  const paddingTop = 20;
  const paddingBottom = 30;

  const maxVal = Math.max(...data.map(d => d.covers), 5);
  const points = data.map((d, i) => {
    const x = paddingLeft + (i * (width - paddingLeft - paddingRight) / (data.length - 1 || 1));
    const y = height - paddingBottom - (d.covers * (height - paddingTop - paddingBottom) / maxVal);
    return { x, y, label: d.label, val: d.covers };
  });

  const linePath = points.reduce((acc, p, i) => {
    return i === 0 ? `M ${p.x} ${p.y}` : `${acc} L ${p.x} ${p.y}`;
  }, "");

  const areaPath = points.length > 0 
    ? `${linePath} L ${points[points.length - 1].x} ${height - paddingBottom} L ${points[0].x} ${height - paddingBottom} Z`
    : "";

  return (
    <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: '100%', background: 'transparent' }}>
      <defs>
        <linearGradient id="chartGradient" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--color-primary)" stopOpacity="0.4" />
          <stop offset="100%" stopColor="var(--color-primary)" stopOpacity="0.0" />
        </linearGradient>
      </defs>
      
      {/* Horizontal Gridlines */}
      {[0, 0.25, 0.5, 0.75, 1].map((ratio, i) => {
        const y = paddingTop + ratio * (height - paddingTop - paddingBottom);
        const gridVal = Math.round(maxVal * (1 - ratio));
        return (
          <g key={i}>
            <line 
              x1={paddingLeft} 
              y1={y} 
              x2={width - paddingRight} 
              y2={y} 
              stroke="rgba(255,255,255,0.06)" 
              strokeDasharray="4 4" 
            />
            <text 
              x={paddingLeft - 8} 
              y={y + 4} 
              fill="var(--color-text-muted)" 
              fontSize="10" 
              textAnchor="end"
            >
              {gridVal}
            </text>
          </g>
        );
      })}

      {/* Area Path under line */}
      {areaPath && <path d={areaPath} fill="url(#chartGradient)" />}

      {/* Path Line */}
      {linePath && (
        <path 
          d={linePath} 
          fill="none" 
          stroke="var(--color-primary)" 
          strokeWidth="3" 
          strokeLinecap="round"
        />
      )}

      {/* Data Dots & Tooltips */}
      {points.map((p, i) => (
        <g key={i}>
          <circle 
            cx={p.x} 
            cy={p.y} 
            r={hoveredIndex === i ? "6" : "4"} 
            fill="var(--color-background)" 
            stroke="var(--color-primary)" 
            strokeWidth="2" 
            style={{ transition: 'all 0.15s ease-out' }}
          />
          {/* Invisible larger hover trigger */}
          <circle 
            cx={p.x} 
            cy={p.y} 
            r="14" 
            fill="transparent" 
            style={{ cursor: 'pointer' }}
            onMouseEnter={() => setHoveredIndex(i)}
            onMouseLeave={() => setHoveredIndex(null)}
          />
          {/* Tooltip on top */}
          {hoveredIndex === i && (
            <g style={{ pointerEvents: 'none' }}>
              <rect 
                x={p.x - 25} 
                y={p.y - 32} 
                width="50" 
                height="22" 
                rx="4" 
                fill="var(--color-primary)" 
                stroke="var(--color-primary)" 
                strokeWidth="1"
              />
              <text 
                x={p.x} 
                y={p.y - 17} 
                fill="white" 
                fontSize="10" 
                textAnchor="middle" 
                fontWeight="bold"
              >
                {p.val}
              </text>
            </g>
          )}
        </g>
      ))}

      {/* X Axis Labels */}
      {points.filter((_, idx) => data.length < 10 || idx % Math.ceil(data.length / 6) === 0).map((p, i) => (
        <text 
          key={i}
          x={p.x} 
          y={height - 8} 
          fill="var(--color-text-muted)" 
          fontSize="9" 
          textAnchor="middle"
        >
          {p.label}
        </text>
      ))}
    </svg>
  );
}

const getReservationDateTime = (r) => {
  if (r.date) {
    try {
      const timeVal = r.time && String(r.time).includes(':') ? r.time : '12:00';
      const ms = parseTorontoDateTimeMs(r.date, timeVal);
      if (Number.isFinite(ms)) return new Date(ms);
    } catch (e) {}
  }
  if (r.createdAt) return r.createdAt.toDate ? r.createdAt.toDate() : new Date(r.createdAt);
  if (r.timestamp) return r.timestamp.toDate ? r.timestamp.toDate() : new Date(r.timestamp);
  return new Date();
};

const getWaitlistDateTime = (w) => {
  if (w.createdAt) return w.createdAt.toDate ? w.createdAt.toDate() : new Date(w.createdAt);
  if (w.timestamp) return w.timestamp.toDate ? w.timestamp.toDate() : new Date(w.timestamp);
  return new Date();
};

function ReportingTab({ userFranchiseId, userFranchiseIds, userRole }) {
  const access = React.useMemo(
    () => resolveAdminBranchAccess({ role: userRole, franchiseId: userFranchiseId, franchiseIds: userFranchiseIds }),
    [userRole, userFranchiseId, JSON.stringify(userFranchiseIds)]
  );
  const [franchises, setFranchises] = useState([]);
  const [selectedBranchId, setSelectedBranchId] = useState(access.isMultiBranch ? 'all' : access.primaryBranchId);
  const [timeRange, setTimeRange] = useState("7d"); // 'today' | '7d' | '30d' | 'custom'
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [reservationsData, setReservationsData] = useState([]);
  const [waitlistData, setWaitlistData] = useState([]);
  const [loading, setLoading] = useState(true);

  const accessibleFranchises = React.useMemo(
    () => access.filterAccessibleBranches(franchises),
    [franchises, access]
  );

  useEffect(() => {
    if (access.isMultiBranch) {
      const unsub = onSnapshot(collection(db, 'franchises'), snap => {
        setFranchises(snap.docs.map(d => ({id: d.id, ...d.data()})));
      });
      return () => unsub();
    }
  }, [access.isMultiBranch]);

  useEffect(() => {
    setLoading(true);
    const branchToQuery = access.isMultiBranch ? selectedBranchId : access.primaryBranchId;

    const buildScopedQuery = (colName) => {
      if (branchToQuery && branchToQuery !== 'all') {
        return query(collection(db, colName), where('franchiseId', '==', branchToQuery));
      }
      if (!access.isGlobalAll && access.allowedBranchIds.length > 0 && access.allowedBranchIds.length <= 30) {
        return query(collection(db, colName), where('franchiseId', 'in', access.allowedBranchIds));
      }
      return collection(db, colName);
    };

    const resQuery = buildScopedQuery('reservations');
    const waitQuery = buildScopedQuery('waitlist');

    const unsubRes = onSnapshot(resQuery, snap => {
      setReservationsData(
        snap.docs.map(d => ({id: d.id, ...d.data()})).filter(d => access.canAccessBranch(d.franchiseId))
      );
      setLoading(false);
    }, err => {
      console.error("Firestore Res Query Error:", err);
      setLoading(false);
    });

    const unsubWait = onSnapshot(waitQuery, snap => {
      setWaitlistData(
        snap.docs.map(d => ({id: d.id, ...d.data()})).filter(d => access.canAccessBranch(d.franchiseId))
      );
    }, err => {
      console.error("Firestore Wait Query Error:", err);
    });

    return () => {
      unsubRes();
      unsubWait();
    };
  }, [access.isMultiBranch, access.isGlobalAll, access.primaryBranchId, JSON.stringify(access.allowedBranchIds), selectedBranchId]);

  const filteredReservations = React.useMemo(() => {
    const todayTor = getTorontoDateStr();
    const todayStartMs = parseTorontoDateTimeMs(todayTor, '00:00');
    return reservationsData.filter(item => {
      if (item.isWalkinBlock) return false;
      const diningDate = getReservationDateTime(item);
      const itemTorDate = item.date && item.date.includes('-') ? item.date : getTorontoDateStr(diningDate);
      const itemStartMs = parseTorontoDateTimeMs(itemTorDate, '00:00');
      const diffDays = Math.round((todayStartMs - itemStartMs) / 86400000);

      if (timeRange === 'today') {
        return itemTorDate === todayTor;
      }
      if (timeRange === '7d') {
        return Math.abs(diffDays) <= 7;
      }
      if (timeRange === '30d') {
        return Math.abs(diffDays) <= 30;
      }
      if (timeRange === 'custom') {
        if (!startDate || !endDate) return true;
        return itemTorDate >= startDate && itemTorDate <= endDate;
      }
      return true;
    });
  }, [reservationsData, timeRange, startDate, endDate]);

  const filteredWaitlist = React.useMemo(() => {
    const todayTor = getTorontoDateStr();
    const todayStartMs = parseTorontoDateTimeMs(todayTor, '00:00');
    return waitlistData.filter(item => {
      const waitDate = getWaitlistDateTime(item);
      const itemTorDate = getTorontoDateStr(waitDate);
      const itemStartMs = parseTorontoDateTimeMs(itemTorDate, '00:00');
      const diffDays = Math.round((todayStartMs - itemStartMs) / 86400000);

      if (timeRange === 'today') {
        return itemTorDate === todayTor;
      }
      if (timeRange === '7d') {
        return Math.abs(diffDays) <= 7;
      }
      if (timeRange === '30d') {
        return Math.abs(diffDays) <= 30;
      }
      if (timeRange === 'custom') {
        if (!startDate || !endDate) return true;
        return itemTorDate >= startDate && itemTorDate <= endDate;
      }
      return true;
    });
  }, [waitlistData, timeRange, startDate, endDate]);

  const walkinMetrics = React.useMemo(
    () => computeWalkinReportingMetrics({ waitlist: filteredWaitlist, franchises }),
    [filteredWaitlist, franchises]
  );

  const stats = React.useMemo(() => {
    let totalCovers = 0;
    let totalReservationsCount = filteredReservations.length;
    let seatedReservationsCount = 0;
    let cancelledReservationsCount = 0;
    let pendingReservationsCount = 0;
    let totalRevenue = 0;
    
    filteredReservations.forEach(r => {
      if (r.status === 'seated' || r.status === 'completed') {
        seatedReservationsCount++;
        totalCovers += (r.partySize || 0);
      }
      if (r.status === 'accepted' || r.status === 'confirmed') {
        totalCovers += (r.partySize || 0);
      }
      if (r.status === 'cancelled' || r.status === 'declined') {
        cancelledReservationsCount++;
      }
      if (r.status === 'pending') {
        pendingReservationsCount++;
      }
      if (r.status === 'accepted' || r.status === 'seated' || r.status === 'confirmed' || r.status === 'completed') {
        totalRevenue += (r.advancePrice || 0);
      }
    });

    let totalWaitlistCount = filteredWaitlist.length;
    let seatedWaitlistCount = 0;
    let cancelledWaitlistCount = 0;

    filteredWaitlist.forEach(w => {
      if (w.status === 'seated') {
        seatedWaitlistCount++;
        totalCovers += (w.partySize || 0);
      }
      if (w.status === 'cancelled' || w.status === 'no-show') {
        cancelledWaitlistCount++;
      }
    });

    const averageWaitMins = walkinMetrics.averageActualWaitMins;
    const resSeatedRate = totalReservationsCount > pendingReservationsCount 
      ? Math.round((seatedReservationsCount / (totalReservationsCount - pendingReservationsCount)) * 100) 
      : 0;

    const waitSeatedRate = totalWaitlistCount > 0
      ? Math.round((seatedWaitlistCount / totalWaitlistCount) * 100)
      : 0;

    return {
      totalCovers,
      totalReservationsCount,
      seatedReservationsCount,
      cancelledReservationsCount,
      pendingReservationsCount,
      totalRevenue,
      totalWaitlistCount,
      seatedWaitlistCount,
      averageWaitMins,
      avgCommittedWaitMins: walkinMetrics.averageCommittedMins,
      exceededWaitCount: walkinMetrics.exceededCount,
      exceededWaitRate: walkinMetrics.exceededRate,
      onTimeWaitRate: walkinMetrics.onTimeRate,
      resSeatedRate,
      waitSeatedRate
    };
  }, [filteredReservations, filteredWaitlist, walkinMetrics]);

  const trendData = React.useMemo(() => {
    const dates = [];
    const counts = {};
    const revenue = {};
    
    let limit = 7;
    let isDaily = true;

    const todayTor = getTorontoDateStr();
    const formatTwoHourBucket = (h24) => {
      const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
      const ampm = h24 >= 12 ? 'PM' : 'AM';
      return `${String(h12).padStart(2, '0')}:00 ${ampm}`;
    };

    if (timeRange === 'today') {
      limit = 12;
      isDaily = false;
    } else if (timeRange === '7d') {
      limit = 7;
      isDaily = true;
    } else if (timeRange === '30d') {
      limit = 30;
      isDaily = true;
    } else if (timeRange === 'custom') {
      if (startDate && endDate) {
        const start = parseTorontoDateTimeMs(startDate, '00:00');
        const end = parseTorontoDateTimeMs(endDate, '23:59') + 59999;
        const diffMs = end - start;
        limit = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
        if (limit <= 0) limit = 1;
        if (limit > 90) limit = 90; // Cap trend points to 90 to prevent browser lag
        isDaily = true;
        
        for (let i = 0; i < limit; i++) {
          const dStr = addDaysToTorontoDateStr(startDate, i);
          const dateStr = formatTorontoDate(dStr, { month: 'short', day: 'numeric' });
          dates.push(dateStr);
          counts[dateStr] = 0;
          revenue[dateStr] = 0;
        }
      } else {
        limit = 7;
        isDaily = true;
      }
    }

    if (timeRange !== 'custom' || (!startDate || !endDate)) {
      if (!isDaily) {
        const curHour = getTorontoHour();
        for (let i = limit - 1; i >= 0; i--) {
          const targetHour = (Math.floor((curHour - (i * 2)) / 2) * 2 + 24) % 24;
          const hourStr = formatTwoHourBucket(targetHour);
          if (!dates.includes(hourStr)) {
            dates.push(hourStr);
            counts[hourStr] = 0;
            revenue[hourStr] = 0;
          }
        }
      } else {
        for (let i = limit - 1; i >= 0; i--) {
          const dStr = addDaysToTorontoDateStr(todayTor, -i);
          const dateStr = formatTorontoDate(dStr, { month: 'short', day: 'numeric' });
          dates.push(dateStr);
          counts[dateStr] = 0;
          revenue[dateStr] = 0;
        }
      }
    }

    filteredReservations.forEach(r => {
      if (r.status === 'seated' || r.status === 'accepted' || r.status === 'confirmed' || r.status === 'completed') {
        const diningDate = getReservationDateTime(r);
        let key = '';
        if (!isDaily) {
          const hour = getTorontoHour(diningDate);
          const targetHour = Math.floor(hour / 2) * 2;
          key = formatTwoHourBucket(targetHour);
        } else {
          const dStr = r.date && r.date.includes('-') ? r.date : getTorontoDateStr(diningDate);
          key = formatTorontoDate(dStr, { month: 'short', day: 'numeric' });
        }
        if (counts[key] !== undefined) {
          counts[key] += (r.partySize || 0);
          revenue[key] += (r.advancePrice || 0);
        }
      }
    });

    filteredWaitlist.forEach(w => {
      if (w.status === 'seated') {
        const waitDate = getWaitlistDateTime(w);
        let key = '';
        if (!isDaily) {
          const hour = getTorontoHour(waitDate);
          const targetHour = Math.floor(hour / 2) * 2;
          key = formatTwoHourBucket(targetHour);
        } else {
          key = formatTorontoDate(getTorontoDateStr(waitDate), { month: 'short', day: 'numeric' });
        }
        if (counts[key] !== undefined) {
          counts[key] += (w.partySize || 0);
        }
      }
    });

    return dates.map(label => ({
      label,
      covers: counts[label] || 0,
      revenue: revenue[label] || 0
    }));
  }, [filteredReservations, filteredWaitlist, timeRange, startDate, endDate]);

  // Group size distribution computation
  const partySizeDist = React.useMemo(() => {
    const groups = {
      '1 - 5 Guests': 0,
      '5 - 8 Guests': 0,
      '8 - 12 Guests': 0,
      '12+ Guests': 0
    };
    let totalCount = 0;
    
    const add = (size) => {
      if (size <= 5) groups['1 - 5 Guests']++;
      else if (size >= 6 && size <= 8) groups['5 - 8 Guests']++;
      else if (size >= 9 && size <= 12) groups['8 - 12 Guests']++;
      else if (size >= 13) groups['12+ Guests']++;
      totalCount++;
    };

    filteredReservations.forEach(r => {
      if (r.status === 'seated' || r.status === 'accepted' || r.status === 'completed') {
        add(r.partySize || 2);
      }
    });

    filteredWaitlist.forEach(w => {
      if (w.status === 'seated') {
        add(w.partySize || 2);
      }
    });

    return Object.entries(groups).map(([label, count]) => ({
      label,
      count,
      pct: totalCount > 0 ? Math.round((count / totalCount) * 100) : 0
    }));
  }, [filteredReservations, filteredWaitlist]);

  // Popular Dining hour brackets computation
  const popularTimes = React.useMemo(() => {
    const brackets = {
      'Lunch (11 AM - 3 PM)': 0,
      'Afternoon (3 PM - 6 PM)': 0,
      'Dinner Peak (6 PM - 9 PM)': 0,
      'Late Night (9 PM - Midnight)': 0,
      'Morning/Off-Peak': 0
    };
    let totalCovers = 0;

    const add = (hour, covers) => {
      if (hour >= 11 && hour < 15) brackets['Lunch (11 AM - 3 PM)'] += covers;
      else if (hour >= 15 && hour < 18) brackets['Afternoon (3 PM - 6 PM)'] += covers;
      else if (hour >= 18 && hour < 21) brackets['Dinner Peak (6 PM - 9 PM)'] += covers;
      else if (hour >= 21 || hour < 2) brackets['Late Night (9 PM - Midnight)'] += covers;
      else brackets['Morning/Off-Peak'] += covers;
      totalCovers += covers;
    };

    filteredReservations.forEach(r => {
      if (r.status === 'seated' || r.status === 'accepted' || r.status === 'completed') {
        const d = getReservationDateTime(r);
        add(d.getHours(), r.partySize || 2);
      }
    });

    filteredWaitlist.forEach(w => {
      if (w.status === 'seated') {
        const d = getWaitlistDateTime(w);
        add(d.getHours(), w.partySize || 2);
      }
    });

    return Object.entries(brackets).map(([label, covers]) => ({
      label,
      covers,
      pct: totalCovers > 0 ? Math.round((covers / totalCovers) * 100) : 0
    }));
  }, [filteredReservations, filteredWaitlist]);

  // Franchise performance breakdown computation (HQ & Multi-branch admins)
  const franchiseContribution = React.useMemo(() => {
    if (!access.isMultiBranch || selectedBranchId !== 'all') return [];

    const data = {};
    accessibleFranchises.forEach(f => {
      const waitStats = walkinMetrics.byFranchise[f.id] || {};
      data[f.id] = {
        name: f.name,
        reservations: 0,
        walkins: 0,
        covers: 0,
        revenue: 0,
        avgWaitMins: waitStats.avgActualWaitMins || 0,
        avgCommittedMins: waitStats.avgCommittedMins || 0,
        exceededCount: waitStats.exceededCount || 0,
        exceededRate: waitStats.exceededRate || 0,
        measuredWalkins: waitStats.measuredCount || 0,
        longestOverByMins: waitStats.longestOverByMins || 0
      };
    });

    if (access.isGlobalAll) {
      const waitStats = walkinMetrics.byFranchise['hq'] || {};
      data['hq'] = {
        name: 'HQ Default',
        reservations: 0,
        walkins: 0,
        covers: 0,
        revenue: 0,
        avgWaitMins: waitStats.avgActualWaitMins || 0,
        avgCommittedMins: waitStats.avgCommittedMins || 0,
        exceededCount: waitStats.exceededCount || 0,
        exceededRate: waitStats.exceededRate || 0,
        measuredWalkins: waitStats.measuredCount || 0,
        longestOverByMins: waitStats.longestOverByMins || 0
      };
    }

    filteredReservations.forEach(r => {
      const fId = r.franchiseId || 'hq';
      if (!data[fId]) {
        const waitStats = walkinMetrics.byFranchise[fId] || {};
        data[fId] = {
          name: `Branch (${fId})`,
          reservations: 0,
          walkins: 0,
          covers: 0,
          revenue: 0,
          avgWaitMins: waitStats.avgActualWaitMins || 0,
          avgCommittedMins: waitStats.avgCommittedMins || 0,
          exceededCount: waitStats.exceededCount || 0,
          exceededRate: waitStats.exceededRate || 0,
          measuredWalkins: waitStats.measuredCount || 0,
          longestOverByMins: waitStats.longestOverByMins || 0
        };
      }
      if (r.status === 'seated' || r.status === 'accepted' || r.status === 'completed') {
        data[fId].reservations++;
        data[fId].covers += (r.partySize || 0);
        data[fId].revenue += (r.advancePrice || 0);
      }
    });

    filteredWaitlist.forEach(w => {
      const fId = w.franchiseId || 'hq';
      if (!data[fId]) {
        const waitStats = walkinMetrics.byFranchise[fId] || {};
        data[fId] = {
          name: `Branch (${fId})`,
          reservations: 0,
          walkins: 0,
          covers: 0,
          revenue: 0,
          avgWaitMins: waitStats.avgActualWaitMins || 0,
          avgCommittedMins: waitStats.avgCommittedMins || 0,
          exceededCount: waitStats.exceededCount || 0,
          exceededRate: waitStats.exceededRate || 0,
          measuredWalkins: waitStats.measuredCount || 0,
          longestOverByMins: waitStats.longestOverByMins || 0
        };
      }
      if (w.status === 'seated') {
        data[fId].walkins++;
        data[fId].covers += (w.partySize || 0);
      }
    });

    return Object.values(data).filter(item => item.covers > 0 || item.revenue > 0 || item.measuredWalkins > 0 || franchises.some(f => f.name === item.name));
  }, [filteredReservations, filteredWaitlist, walkinMetrics, franchises, selectedBranchId]);

  // Cancellation and No-show loss computation
  const cancellationStats = React.useMemo(() => {
    let total = filteredReservations.length;
    let cancelled = 0;
    let noShow = 0;
    filteredReservations.forEach(r => {
      if (r.status === 'cancelled' || r.status === 'declined') cancelled++;
      if (r.status === 'no-show') noShow++;
    });
    return {
      cancelled,
      noShow,
      rate: total > 0 ? Math.round(((cancelled + noShow) / total) * 100) : 0
    };
  }, [filteredReservations]);

  const handleDownloadPDF = () => {
    const printWindow = window.open('', '_blank');
    const activeBranchName = selectedBranchId === 'all' 
      ? 'All Branches (HQ)' 
      : (franchises.find(f => f.id === selectedBranchId)?.name || 'Branch');
    
    const timeRangeLabel = timeRange === 'today' ? 'Today' 
      : timeRange === '7d' ? 'Last 7 Days' 
      : timeRange === '30d' ? 'Last 30 Days'
      : `Custom Range (${startDate || 'Start'} to ${endDate || 'End'})`;

    printWindow.document.write(`
      <html>
        <head>
          <title>KarachiXpress Analytics Report - ${activeBranchName}</title>
          <style>
            body {
              font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
              color: #1a1a1a;
              padding: 40px;
              line-height: 1.5;
              background: white;
            }
            .header {
              border-bottom: 2px solid #D32F2F;
              padding-bottom: 20px;
              margin-bottom: 30px;
              display: flex;
              justify-content: space-between;
              align-items: flex-end;
            }
            .header h1 {
              color: #D32F2F;
              margin: 0;
              font-size: 24px;
            }
            .header p {
              margin: 5px 0 0 0;
              color: #666;
              font-size: 14px;
            }
            .meta-info {
              text-align: right;
              font-size: 12px;
              color: #777;
            }
            .kpi-container {
              display: grid;
              grid-template-columns: repeat(4, 1fr);
              gap: 15px;
              margin-bottom: 40px;
            }
            .kpi-card {
              border: 1px solid #e0e0e0;
              border-radius: 8px;
              padding: 15px;
              background: #fafafa;
            }
            .kpi-card span {
              font-size: 11px;
              color: #666;
              text-transform: uppercase;
              display: block;
              margin-bottom: 5px;
            }
            .kpi-card strong {
              font-size: 20px;
              color: #111;
            }
            .section-title {
              font-size: 16px;
              color: #333;
              border-bottom: 1px solid #e0e0e0;
              padding-bottom: 8px;
              margin-bottom: 20px;
              margin-top: 30px;
            }
            .chart-container {
              border: 1px solid #e0e0e0;
              border-radius: 8px;
              padding: 20px;
              margin-bottom: 30px;
              background: #fafafa;
            }
            .chart-svg {
              width: 100%;
              height: 200px;
            }
            .distribution-grid {
              display: grid;
              grid-template-columns: 1fr 1fr;
              gap: 30px;
            }
            .dist-item {
              margin-bottom: 15px;
            }
            .dist-label {
              display: flex;
              justify-content: space-between;
              font-size: 13px;
              margin-bottom: 4px;
            }
            .progress-bar-bg {
              background: #e0e0e0;
              height: 10px;
              border-radius: 5px;
              overflow: hidden;
            }
            .progress-bar-fill {
              height: 100%;
              border-radius: 5px;
            }
            .footer {
              margin-top: 60px;
              border-top: 1px solid #e0e0e0;
              padding-top: 15px;
              font-size: 11px;
              color: #999;
              text-align: center;
            }
            @media print {
              body { padding: 0; }
              .no-print { display: none; }
            }
          </style>
        </head>
        <body>
          <div class="header">
            <div>
              <h1>KarachiXpress Analytics Report</h1>
              <p>Branch: ${activeBranchName} | Period: ${timeRangeLabel}</p>
            </div>
            <div class="meta-info">
              <p>Generated: ${new Date().toLocaleString()}</p>
              <p>Status: Production Audited</p>
            </div>
          </div>

          <div class="kpi-container">
            <div class="kpi-card">
              <span>Total Covers (Seated)</span>
              <strong>${stats.totalCovers}</strong>
            </div>
            <div class="kpi-card">
              <span>Avg Walk-in Wait</span>
              <strong>${stats.averageWaitMins} mins</strong>
            </div>
            <div class="kpi-card">
              <span>Reservation Seat %</span>
              <strong>${stats.resSeatedRate}%</strong>
            </div>
            <div class="kpi-card">
              <span>Deposit Revenue</span>
              <strong>$${stats.totalRevenue.toFixed(2)}</strong>
            </div>
          </div>

          <div class="section-title">Seated Guest Trends</div>
          <div class="chart-container">
            <svg viewBox="0 0 500 200" style="width: 100%; height: 200px; background: transparent;">
              <defs>
                <linearGradient id="chartGradientPrint" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#D32F2F" stop-opacity="0.2" />
                  <stop offset="100%" stop-color="#D32F2F" stop-opacity="0.0" />
                </linearGradient>
              </defs>
              
              ${[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                const y = 20 + ratio * 150;
                const gridVal = Math.round(Math.max(...trendData.map(d => d.covers), 5) * (1 - ratio));
                return `
                  <line x1="40" y1="${y}" x2="480" y2="${y}" stroke="#e0e0e0" stroke-dasharray="4 4" />
                  <text x="32" y="${y + 4}" fill="#666" font-size="10" text-anchor="end">${gridVal}</text>
                `;
              }).join('')}

              <path d="${
                trendData.map((d, i) => {
                  const x = 40 + (i * 440 / (trendData.length - 1 || 1));
                  const y = 170 - (d.covers * 150 / Math.max(...trendData.map(d => d.covers), 5));
                  return `${i === 0 ? 'M' : 'L'} ${x} ${y}`;
                }).join(' ') + ` L 480 170 L 40 170 Z`
              }" fill="url(#chartGradientPrint)" />
              
              <path d="${
                trendData.map((d, i) => {
                  const x = 40 + (i * 440 / (trendData.length - 1 || 1));
                  const y = 170 - (d.covers * 150 / Math.max(...trendData.map(d => d.covers), 5));
                  return `${i === 0 ? 'M' : 'L'} ${x} ${y}`;
                }).join(' ')
              }" fill="none" stroke="#D32F2F" stroke-width="3" stroke-linecap="round" />

              ${trendData.map((d, i) => {
                const x = 40 + (i * 440 / (trendData.length - 1 || 1));
                const y = 170 - (d.covers * 150 / Math.max(...trendData.map(d => d.covers), 5));
                return `<circle cx="${x}" cy="${y}" r="3.5" fill="white" stroke="#D32F2F" stroke-width="2" />`;
              }).join('')}

              ${trendData.filter((_, idx) => trendData.length < 10 || idx % Math.ceil(trendData.length / 6) === 0).map((d, i) => {
                const x = 40 + (trendData.indexOf(d) * 440 / (trendData.length - 1 || 1));
                return `<text x="${x}" y="192" fill="#666" font-size="9" text-anchor="middle">${d.label}</text>`;
              }).join('')}
            </svg>
          </div>

          <div class="distribution-grid">
            <div>
              <div class="section-title">Reservation Analysis</div>
              <div class="dist-item">
                <div class="dist-label">
                  <span>Seated Reservations</span>
                  <strong>${stats.seatedReservationsCount} (${stats.resSeatedRate}%)</strong>
                </div>
                <div class="progress-bar-bg">
                  <div class="progress-bar-fill" style="width: ${stats.resSeatedRate}%; background: #4caf50;"></div>
                </div>
              </div>

              <div class="dist-item">
                <div class="dist-label">
                  <span>Cancelled / Declined</span>
                  <strong>${stats.cancelledReservationsCount} (${stats.totalReservationsCount > 0 ? Math.round((stats.cancelledReservationsCount / stats.totalReservationsCount) * 100) : 0}%)</strong>
                </div>
                <div class="progress-bar-bg">
                  <div class="progress-bar-fill" style="width: ${stats.totalReservationsCount > 0 ? Math.round((stats.cancelledReservationsCount / stats.totalReservationsCount) * 100) : 0}%; background: #f44336;"></div>
                </div>
              </div>

              <div class="dist-item">
                <div class="dist-label">
                  <span>Pending Confirmation</span>
                  <strong>${stats.pendingReservationsCount} (${stats.totalReservationsCount > 0 ? Math.round((stats.pendingReservationsCount / stats.totalReservationsCount) * 100) : 0}%)</strong>
                </div>
                <div class="progress-bar-bg">
                  <div class="progress-bar-fill" style="width: ${stats.totalReservationsCount > 0 ? Math.round((stats.pendingReservationsCount / stats.totalReservationsCount) * 100) : 0}%; background: #ff9800;"></div>
                </div>
              </div>
            </div>

            <div>
              <div class="section-title">Waitlist / Walk-in Analysis</div>
              <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 20px; text-align: center; margin-top: 10px;">
                <div style="border: 1px solid #e0e0e0; border-radius: 6px; padding: 15px; background: #fafafa;">
                  <span style="font-size: 11px; color: #666; display: block; margin-bottom: 5px;">WALK-INS SEATED</span>
                  <strong style="font-size: 18px;">${stats.seatedWaitlistCount} / ${stats.totalWaitlistCount}</strong>
                </div>
                <div style="border: 1px solid #e0e0e0; border-radius: 6px; padding: 15px; background: #fafafa;">
                  <span style="font-size: 11px; color: #666; display: block; margin-bottom: 5px;">SEATED CONVERSIONS</span>
                  <strong style="font-size: 18px;">${stats.waitSeatedRate}%</strong>
                </div>
              </div>
            </div>
          </div>

          </div>

            <div style={{marginTop: '12px'}}>
              <div class="section-title">Walk-in Wait &amp; Committed Time Adherence</div>
              <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; text-align: center; margin-top: 8px;">
                <div style="border: 1px solid #e0e0e0; border-radius: 6px; padding: 10px; background: #fafafa;">
                  <span style="font-size: 10px; color: #666; display: block; margin-bottom: 4px;">AVG ACTUAL WAIT</span>
                  <strong style="font-size: 16px;">${stats.averageWaitMins} mins</strong>
                </div>
                <div style="border: 1px solid #e0e0e0; border-radius: 6px; padding: 10px; background: #fafafa;">
                  <span style="font-size: 10px; color: #666; display: block; margin-bottom: 4px;">AVG COMMITTED</span>
                  <strong style="font-size: 16px;">${stats.avgCommittedWaitMins} mins</strong>
                </div>
                <div style="border: 1px solid #e0e0e0; border-radius: 6px; padding: 10px; background: #fafafa;">
                  <span style="font-size: 10px; color: #666; display: block; margin-bottom: 4px;">WAITED &gt; COMMITTED</span>
                  <strong style="font-size: 16px; color: #D32F2F;">${stats.exceededWaitCount} (${stats.exceededWaitRate}%)</strong>
                </div>
                <div style="border: 1px solid #e0e0e0; border-radius: 6px; padding: 10px; background: #fafafa;">
                  <span style="font-size: 10px; color: #666; display: block; margin-bottom: 4px;">WITHIN COMMITTED SLA</span>
                  <strong style="font-size: 16px; color: #2b8a3e;">${stats.onTimeWaitRate}%</strong>
                </div>
              </div>
            </div>

          ${selectedBranchId === 'all' ? `
            <div class="section-title">Franchise Performance &amp; Walk-in Wait Breakdown</div>
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 30px; font-size: 12px; border: 1px solid #e0e0e0; border-radius: 8px;">
              <thead>
                <tr style="background: #fafafa; border-bottom: 2px solid #D32F2F; text-align: left;">
                  <th style="padding: 10px; border: 1px solid #e0e0e0;">Branch Name</th>
                  <th style="padding: 10px; border: 1px solid #e0e0e0; text-align: center;">Reservations</th>
                  <th style="padding: 10px; border: 1px solid #e0e0e0; text-align: center;">Walk-ins</th>
                  <th style="padding: 10px; border: 1px solid #e0e0e0; text-align: center; color: #D32F2F; font-weight: bold;">Seated Covers</th>
                  <th style="padding: 10px; border: 1px solid #e0e0e0; text-align: center;">Avg Walk-in Wait</th>
                  <th style="padding: 10px; border: 1px solid #e0e0e0; text-align: center;">Waited &gt; Committed</th>
                  <th style="padding: 10px; border: 1px solid #e0e0e0; text-align: right;">Captured Revenue</th>
                </tr>
              </thead>
              <tbody>
                ${franchiseContribution.map(item => `
                  <tr style="border-bottom: 1px solid #e0e0e0;">
                    <td style="padding: 10px; border: 1px solid #e0e0e0; font-weight: bold;">${item.name}</td>
                    <td style="padding: 10px; border: 1px solid #e0e0e0; text-align: center;">${item.reservations}</td>
                    <td style="padding: 10px; border: 1px solid #e0e0e0; text-align: center;">${item.walkins}</td>
                    <td style="padding: 10px; border: 1px solid #e0e0e0; text-align: center; color: #D32F2F; font-weight: bold;">${item.covers}</td>
                    <td style="padding: 10px; border: 1px solid #e0e0e0; text-align: center;">${item.avgWaitMins}m (quote ${item.avgCommittedMins}m)</td>
                    <td style="padding: 10px; border: 1px solid #e0e0e0; text-align: center; color: ${item.exceededCount > 0 ? '#D32F2F' : '#2b8a3e'}; font-weight: bold;">${item.exceededCount} (${item.exceededRate}%)</td>
                    <td style="padding: 10px; border: 1px solid #e0e0e0; text-align: right; font-weight: bold;">$${item.revenue.toFixed(2)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          ` : ''}

          ${walkinMetrics.exceededParties.length > 0 ? `
            <div class="section-title">Walk-in Guests Who Waited Longer Than Committed (${walkinMetrics.exceededParties.length})</div>
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 24px; font-size: 12px; border: 1px solid #e0e0e0;">
              <thead>
                <tr style="background: #fafafa; border-bottom: 1px solid #e0e0e0; text-align: left;">
                  <th style="padding: 8px;">Guest</th>
                  <th style="padding: 8px;">Branch</th>
                  <th style="padding: 8px; text-align: center;">Party</th>
                  <th style="padding: 8px; text-align: center;">Committed</th>
                  <th style="padding: 8px; text-align: center;">Actual Wait</th>
                  <th style="padding: 8px; text-align: center;">Over By</th>
                  <th style="padding: 8px; text-align: right;">Status</th>
                </tr>
              </thead>
              <tbody>
                ${walkinMetrics.exceededParties.slice(0, 25).map(p => `
                  <tr style="border-bottom: 1px solid #e0e0e0;">
                    <td style="padding: 8px; font-weight: bold;">${p.name}</td>
                    <td style="padding: 8px;">${p.branchName}</td>
                    <td style="padding: 8px; text-align: center;">${p.partySize}p</td>
                    <td style="padding: 8px; text-align: center;">${p.committedMins}m</td>
                    <td style="padding: 8px; text-align: center; font-weight: bold;">${p.actualWaitMins}m</td>
                    <td style="padding: 8px; text-align: center; color: #D32F2F; font-weight: bold;">+${p.overByMins}m</td>
                    <td style="padding: 8px; text-align: right; text-transform: uppercase;">${p.status}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          ` : ''}

          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 30px; margin-top: 30px;">
            <div>
              <div class="section-title">Party Size Distribution</div>
              <table style="width: 100%; border-collapse: collapse; font-size: 12px; border: 1px solid #e0e0e0;">
                <thead>
                  <tr style="background: #fafafa; border-bottom: 1px solid #e0e0e0; text-align: left;">
                    <th style="padding: 8px;">Party Size</th>
                    <th style="padding: 8px; text-align: center;">Parties</th>
                    <th style="padding: 8px; text-align: right;">Percentage</th>
                  </tr>
                </thead>
                <tbody>
                  ${partySizeDist.map(item => `
                    <tr style="border-bottom: 1px solid #e0e0e0;">
                      <td style="padding: 8px;">${item.label}</td>
                      <td style="padding: 8px; text-align: center; font-weight: bold;">${item.count}</td>
                      <td style="padding: 8px; text-align: right;">${item.pct}%</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>

            <div>
              <div class="section-title">Popular Dining Brackets</div>
              <table style="width: 100%; border-collapse: collapse; font-size: 12px; border: 1px solid #e0e0e0;">
                <thead>
                  <tr style="background: #fafafa; border-bottom: 1px solid #e0e0e0; text-align: left;">
                    <th style="padding: 8px;">Time Bracket</th>
                    <th style="padding: 8px; text-align: center;">Covers</th>
                    <th style="padding: 8px; text-align: right;">Percentage</th>
                  </tr>
                </thead>
                <tbody>
                  ${popularTimes.map(item => `
                    <tr style="border-bottom: 1px solid #e0e0e0;">
                      <td style="padding: 8px;">${item.label}</td>
                      <td style="padding: 8px; text-align: center; font-weight: bold;">${item.covers}</td>
                      <td style="padding: 8px; text-align: right;">${item.pct}%</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>

          <div style="margin-top: 30px; border: 1px solid #e0e0e0; border-radius: 6px; padding: 15px; background: #fafafa; font-size: 12px;">
            <strong style="color: #D32F2F;">Reservation Drop-out Summary:</strong> 
            Total cancellations/declined: <strong>${cancellationStats.cancelled}</strong> | No-shows: <strong>${cancellationStats.noShow}</strong> | Drop-out Rate: <strong>${cancellationStats.rate}%</strong>
          </div>

          <div class="footer">
            <p>© KarachiXpress Reserve. All rights reserved. Confidential and proprietary report document.</p>
          </div>
        </body>
      </html>
    `);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
      printWindow.print();
    }, 500);
  };

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%', color: 'var(--color-text-muted)' }}>
        <Clock className="animate-spin" size={32} style={{ color: 'var(--color-primary)', marginRight: '1rem' }} />
        <span>Loading report analytics...</span>
      </div>
    );
  }

  return (
    <div className="animate-fade-in">
      <div className="dashboard-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h1 className="dashboard-title">Reporting & Analytics</h1>
          <p style={{color: 'var(--color-text-muted)'}}>Review cover trends, seated ratios, average waitlist times, and deposit revenues.</p>
        </div>
        
        {/* Controls */}
        <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap' }}>
          {access.isMultiBranch && (
            <select 
              className="form-control" 
              value={selectedBranchId} 
              onChange={e => setSelectedBranchId(e.target.value)}
              style={{ width: '190px', margin: 0 }}
            >
              <option value="all">{access.isGlobalAll ? 'All Branches (HQ)' : 'All Assigned Branches'}</option>
              {accessibleFranchises.map(f => (
                <option key={f.id} value={f.id}>{f.name}</option>
              ))}
            </select>
          )}

          <div className="btn-group" style={{ display: 'flex', background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: '8px', padding: '0.2rem', margin: 0 }}>
            <button 
              className="btn" 
              onClick={() => setTimeRange('today')}
              style={{ 
                padding: '0.4rem 1rem', 
                fontSize: '0.85rem',
                background: timeRange === 'today' ? 'var(--color-primary)' : 'transparent',
                color: timeRange === 'today' ? 'white' : 'var(--color-text-muted)',
                borderRadius: '6px'
              }}
            >
              24 Hours
            </button>
            <button 
              className="btn" 
              onClick={() => setTimeRange('7d')}
              style={{ 
                padding: '0.4rem 1rem', 
                fontSize: '0.85rem',
                background: timeRange === '7d' ? 'var(--color-primary)' : 'transparent',
                color: timeRange === '7d' ? 'white' : 'var(--color-text-muted)',
                borderRadius: '6px'
              }}
            >
              7 Days
            </button>
            <button 
              className="btn" 
              onClick={() => setTimeRange('30d')}
              style={{ 
                padding: '0.4rem 1rem', 
                fontSize: '0.85rem',
                background: timeRange === '30d' ? 'var(--color-primary)' : 'transparent',
                color: timeRange === '30d' ? 'white' : 'var(--color-text-muted)',
                borderRadius: '6px'
              }}
            >
              30 Days
            </button>
            <button 
              className="btn" 
              onClick={() => setTimeRange('custom')}
              style={{ 
                padding: '0.4rem 1rem', 
                fontSize: '0.85rem',
                background: timeRange === 'custom' ? 'var(--color-primary)' : 'transparent',
                color: timeRange === 'custom' ? 'white' : 'var(--color-text-muted)',
                borderRadius: '6px'
              }}
            >
              Custom Range
            </button>
          </div>

          {timeRange === 'custom' && (
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
              <input 
                type="date" 
                className="form-control" 
                value={startDate} 
                onChange={e => setStartDate(e.target.value)}
                style={{ width: '130px', margin: 0, padding: '0.35rem 0.5rem', fontSize: '0.85rem' }} 
              />
              <span style={{ color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>to</span>
              <input 
                type="date" 
                className="form-control" 
                value={endDate} 
                onChange={e => setEndDate(e.target.value)}
                style={{ width: '130px', margin: 0, padding: '0.35rem 0.5rem', fontSize: '0.85rem' }} 
              />
            </div>
          )}

          <button 
            type="button" 
            className="btn btn-outline" 
            onClick={handleDownloadPDF}
            style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', margin: 0, padding: '0.55rem 1.25rem' }}
          >
            <BarChart3 size={16} /> Export PDF
          </button>
        </div>
      </div>

      {/* KPI Cards Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1.5rem', marginBottom: '2rem', marginTop: '1.5rem' }}>
        <div style={{ background: 'var(--color-surface)', padding: '1.5rem', borderRadius: '12px', border: '1px solid var(--color-border)', display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <div style={{ padding: '0.75rem', background: 'rgba(211, 47, 47, 0.1)', color: 'var(--color-primary)', borderRadius: '10px' }}>
            <Users size={24} />
          </div>
          <div>
            <span style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', display: 'block' }}>Total Covers (Seated)</span>
            <strong style={{ fontSize: '1.5rem', color: 'var(--color-text)' }}>{stats.totalCovers}</strong>
          </div>
        </div>

        <div style={{ background: 'var(--color-surface)', padding: '1.5rem', borderRadius: '12px', border: '1px solid var(--color-border)', display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <div style={{ padding: '0.75rem', background: 'rgba(255, 193, 7, 0.1)', color: 'var(--color-warning)', borderRadius: '10px' }}>
            <Clock size={24} />
          </div>
          <div>
            <span style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', display: 'block' }}>Avg Walk-in Wait</span>
            <strong style={{ fontSize: '1.5rem', color: 'var(--color-text)' }}>
              {stats.averageWaitMins} <span style={{fontSize: '0.85rem', fontWeight: 'normal', color: 'var(--color-text-muted)'}}>mins</span>
            </strong>
            <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', marginTop: '0.15rem' }}>
              Quoted avg: {stats.avgCommittedWaitMins} mins
            </div>
          </div>
        </div>

        <div style={{ background: 'var(--color-surface)', padding: '1.5rem', borderRadius: '12px', border: '1px solid var(--color-border)', display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <div style={{ padding: '0.75rem', background: stats.exceededWaitCount > 0 ? 'rgba(239, 68, 68, 0.12)' : 'rgba(43, 138, 62, 0.1)', color: stats.exceededWaitCount > 0 ? 'var(--color-error)' : 'var(--color-success)', borderRadius: '10px' }}>
            <Hourglass size={24} />
          </div>
          <div>
            <span style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', display: 'block' }}>Waited &gt; Committed</span>
            <strong style={{ fontSize: '1.5rem', color: stats.exceededWaitCount > 0 ? 'var(--color-error)' : 'var(--color-success)' }}>
              {stats.exceededWaitCount} <span style={{fontSize: '0.85rem', fontWeight: 'normal', color: 'var(--color-text-muted)'}}>({stats.exceededWaitRate}%)</span>
            </strong>
            <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', marginTop: '0.15rem' }}>
              {stats.onTimeWaitRate}% within quoted wait
            </div>
          </div>
        </div>

        <div style={{ background: 'var(--color-surface)', padding: '1.5rem', borderRadius: '12px', border: '1px solid var(--color-border)', display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <div style={{ padding: '0.75rem', background: 'rgba(43, 138, 62, 0.1)', color: 'var(--color-success)', borderRadius: '10px' }}>
            <Activity size={24} />
          </div>
          <div>
            <span style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', display: 'block' }}>Reservation Seat %</span>
            <strong style={{ fontSize: '1.5rem', color: 'var(--color-text)' }}>{stats.resSeatedRate}%</strong>
          </div>
        </div>

        <div style={{ background: 'var(--color-surface)', padding: '1.5rem', borderRadius: '12px', border: '1px solid var(--color-border)', display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <div style={{ padding: '0.75rem', background: 'rgba(33, 150, 243, 0.1)', color: '#2196F3', borderRadius: '10px' }}>
            <Coins size={24} />
          </div>
          <div>
            <span style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', display: 'block' }}>Deposit Revenue</span>
            <strong style={{ fontSize: '1.5rem', color: 'var(--color-text)' }}>${stats.totalRevenue.toFixed(2)}</strong>
          </div>
        </div>
      </div>

      {/* Main Charts Row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(400px, 1fr))', gap: '1.5rem', marginBottom: '2rem' }}>
        {/* Cover Trends Chart */}
        <div style={{ background: 'var(--color-surface)', padding: '1.5rem', borderRadius: '12px', border: '1px solid var(--color-border)', display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
            <h3 style={{ fontSize: '1.1rem', fontWeight: 600, color: 'var(--color-text)', margin: 0 }}>Seated Guests Trend</h3>
            <span className="badge badge-primary">Covers</span>
          </div>
          <div style={{ height: '220px', position: 'relative', width: '100%' }}>
            <SVGLineChart data={trendData} />
          </div>
        </div>

        {/* Funnel & Status Distribution */}
        <div style={{ background: 'var(--color-surface)', padding: '1.5rem', borderRadius: '12px', border: '1px solid var(--color-border)', display: 'flex', flexDirection: 'column' }}>
          <h3 style={{ fontSize: '1.1rem', fontWeight: 600, color: 'var(--color-text)', marginBottom: '1.5rem' }}>Booking Funnel & Distribution</h3>
          
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', justifyContent: 'center', height: '100%' }}>
            {/* Seated progress */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '0.4rem' }}>
                <span style={{ color: 'var(--color-text)' }}>Seated Reservations</span>
                <span style={{ fontWeight: 'bold' }}>{stats.seatedReservationsCount} ({stats.resSeatedRate}%)</span>
              </div>
              <div style={{ width: '100%', height: '8px', background: 'var(--color-border)', borderRadius: '4px', overflow: 'hidden' }}>
                <div style={{ width: `${stats.resSeatedRate}%`, height: '100%', background: 'var(--color-success)', borderRadius: '4px', transition: 'width 0.5s ease-out' }}></div>
              </div>
            </div>

            {/* Cancelled/Declined progress */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '0.4rem' }}>
                <span style={{ color: 'var(--color-text)' }}>Cancelled / Declined Bookings</span>
                <span style={{ fontWeight: 'bold' }}>{stats.cancelledReservationsCount} ({stats.totalReservationsCount > 0 ? Math.round((stats.cancelledReservationsCount / stats.totalReservationsCount) * 100) : 0}%)</span>
              </div>
              <div style={{ width: '100%', height: '8px', background: 'var(--color-border)', borderRadius: '4px', overflow: 'hidden' }}>
                <div style={{ 
                  width: `${stats.totalReservationsCount > 0 ? Math.round((stats.cancelledReservationsCount / stats.totalReservationsCount) * 100) : 0}%`, 
                  height: '100%', 
                  background: 'var(--color-error)', 
                  borderRadius: '4px',
                  transition: 'width 0.5s ease-out' 
                }}></div>
              </div>
            </div>

            {/* Pending reservations */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '0.4rem' }}>
                <span style={{ color: 'var(--color-text)' }}>Pending Confirmation</span>
                <span style={{ fontWeight: 'bold' }}>{stats.pendingReservationsCount} ({stats.totalReservationsCount > 0 ? Math.round((stats.pendingReservationsCount / stats.totalReservationsCount) * 100) : 0}%)</span>
              </div>
              <div style={{ width: '100%', height: '8px', background: 'var(--color-border)', borderRadius: '4px', overflow: 'hidden' }}>
                <div style={{ 
                  width: `${stats.totalReservationsCount > 0 ? Math.round((stats.pendingReservationsCount / stats.totalReservationsCount) * 100) : 0}%`, 
                  height: '100%', 
                  background: 'var(--color-warning)', 
                  borderRadius: '4px',
                  transition: 'width 0.5s ease-out' 
                }}></div>
              </div>
            </div>

            {/* Waitlist stats */}
            <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: '1.25rem', marginTop: '0.5rem', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', textAlign: 'center' }}>
              <div>
                <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)', display: 'block' }}>Walk-in Seated</span>
                <strong style={{ fontSize: '1.25rem', color: 'var(--color-text)' }}>{stats.seatedWaitlistCount} <span style={{fontSize: '0.8rem', color: 'var(--color-text-muted)'}}>/ {stats.totalWaitlistCount}</span></strong>
              </div>
              <div>
                <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)', display: 'block' }}>Walk-in Seated %</span>
                <strong style={{ fontSize: '1.25rem', color: 'var(--color-text)' }}>{stats.waitSeatedRate}%</strong>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* HQ Franchise Breakdown Section */}
      {selectedBranchId === 'all' && (
        <div style={{ background: 'var(--color-surface)', padding: '1.5rem', borderRadius: '12px', border: '1px solid var(--color-border)', marginBottom: '1.5rem', marginTop: '1.5rem' }}>
          <h3 style={{ fontSize: '1.1rem', fontWeight: 600, color: 'var(--color-text)', marginBottom: '1.25rem' }}>Franchise Contribution &amp; Walk-in Wait SLA</h3>
          <div className="data-table-container" style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ textAlign: 'left' }}>Branch Name</th>
                  <th style={{ textAlign: 'center' }}>Seated Reservations</th>
                  <th style={{ textAlign: 'center' }}>Seated Walk-ins</th>
                  <th style={{ textAlign: 'center' }}>Total Seated Covers</th>
                  <th style={{ textAlign: 'center' }}>Avg Walk-in Wait</th>
                  <th style={{ textAlign: 'center' }}>Avg Committed</th>
                  <th style={{ textAlign: 'center' }}>Waited &gt; Committed</th>
                  <th style={{ textAlign: 'right' }}>Deposit Revenues</th>
                </tr>
              </thead>
              <tbody>
                {franchiseContribution.map(item => (
                  <tr key={item.name}>
                    <td style={{ fontWeight: 'bold', color: 'var(--color-text)' }}>{item.name}</td>
                    <td style={{ textAlign: 'center', color: 'var(--color-text)' }}>{item.reservations}</td>
                    <td style={{ textAlign: 'center', color: 'var(--color-text)' }}>{item.walkins}</td>
                    <td style={{ textAlign: 'center', color: 'var(--color-primary)', fontWeight: 'bold' }}>{item.covers}</td>
                    <td style={{ textAlign: 'center', fontWeight: 600, color: item.avgWaitMins > item.avgCommittedMins ? 'var(--color-error)' : 'var(--color-text)' }}>
                      {item.measuredWalkins > 0 ? `${item.avgWaitMins} mins` : '-'}
                    </td>
                    <td style={{ textAlign: 'center', color: 'var(--color-text-muted)' }}>
                      {item.measuredWalkins > 0 ? `${item.avgCommittedMins} mins` : '-'}
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      {item.measuredWalkins > 0 ? (
                        <span className={`badge ${item.exceededCount > 0 ? 'badge-error' : 'badge-success'}`} style={{ fontSize: '0.75rem' }}>
                          {item.exceededCount} ({item.exceededRate}%)
                        </span>
                      ) : (
                        <span style={{ color: 'var(--color-text-muted)' }}>-</span>
                      )}
                    </td>
                    <td style={{ textAlign: 'right', color: 'var(--color-success)', fontWeight: 'bold' }}>${item.revenue.toFixed(2)}</td>
                  </tr>
                ))}
                {franchiseContribution.length === 0 && (
                  <tr>
                    <td colSpan="8" style={{ textAlign: 'center', color: 'var(--color-text-muted)' }}>No franchise activity recorded for this period.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Walk-in Wait Performance & Over-Committed Audit */}
      <div style={{ background: 'var(--color-surface)', padding: '1.5rem', borderRadius: '12px', border: '1px solid var(--color-border)', marginBottom: '1.5rem', marginTop: '1.5rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}>
          <div>
            <h3 style={{ fontSize: '1.1rem', fontWeight: 600, color: 'var(--color-text)', margin: 0 }}>
              Walk-in Guests Who Waited Longer Than Committed Time
            </h3>
            <p style={{ margin: '0.2rem 0 0', fontSize: '0.82rem', color: 'var(--color-text-muted)' }}>
              Compares actual wait time against quoted wait time across {walkinMetrics.measuredCount} walk-in visits (On-Time SLA: <strong>{stats.onTimeWaitRate}%</strong> • Longest Wait: <strong>{walkinMetrics.maxActualWaitMins}m</strong>).
            </p>
          </div>
          <span className={`badge ${walkinMetrics.exceededParties.length > 0 ? 'badge-error' : 'badge-success'}`} style={{ fontSize: '0.78rem' }}>
            {walkinMetrics.exceededParties.length} Exceeded Committed Wait
          </span>
        </div>

        {walkinMetrics.exceededParties.length === 0 ? (
          <div style={{ padding: '1.25rem', borderRadius: '10px', background: 'var(--subtle-bg)', border: '1px dashed var(--color-border)', textAlign: 'center', color: 'var(--color-text-muted)', fontSize: '0.88rem' }}>
            All measured walk-in guests in this period were served within their committed wait times.
          </div>
        ) : (
          <div className="data-table-container" style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Guest</th>
                  <th>Branch</th>
                  <th style={{ textAlign: 'center' }}>Party Size</th>
                  <th style={{ textAlign: 'center' }}>Committed Time</th>
                  <th style={{ textAlign: 'center' }}>Actual Wait</th>
                  <th style={{ textAlign: 'center' }}>Exceeded By</th>
                  <th style={{ textAlign: 'right' }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {walkinMetrics.exceededParties.map(item => (
                  <tr key={item.id}>
                    <td>
                      <div style={{ fontWeight: 600, color: 'var(--color-text)' }}>{item.name}</div>
                      {item.phone && <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)' }}>{item.phone}</div>}
                    </td>
                    <td style={{ color: 'var(--color-primary)', fontWeight: 600 }}>{item.branchName}</td>
                    <td style={{ textAlign: 'center' }}>{item.partySize} guests</td>
                    <td style={{ textAlign: 'center', color: 'var(--color-text-muted)' }}>{item.committedMins} mins</td>
                    <td style={{ textAlign: 'center', fontWeight: 700, color: 'var(--color-text)' }}>{item.actualWaitMins} mins</td>
                    <td style={{ textAlign: 'center' }}>
                      <span className="badge badge-error" style={{ fontSize: '0.75rem', fontWeight: 700 }}>
                        +{item.overByMins} mins over
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <span className={`badge ${item.status === 'seated' ? 'badge-success' : item.status === 'waiting' ? 'badge-warning' : 'badge-error'}`} style={{ textTransform: 'uppercase', fontSize: '0.72rem' }}>
                        {item.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Group Sizes & Timing Distribution Row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '1.5rem', marginBottom: '2rem', marginTop: '1.5rem' }}>
        {/* Party Size Distribution */}
        <div style={{ background: 'var(--color-surface)', padding: '1.5rem', borderRadius: '12px', border: '1px solid var(--color-border)', display: 'flex', flexDirection: 'column' }}>
          <h3 style={{ fontSize: '1.1rem', fontWeight: 600, color: 'var(--color-text)', marginBottom: '1.25rem' }}>Party Size Distribution</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', justifyContent: 'center', height: '100%' }}>
            {partySizeDist.map(item => (
              <div key={item.label}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '0.4rem' }}>
                  <span style={{ color: 'var(--color-text)' }}>{item.label}</span>
                  <span style={{ fontWeight: 'bold', color: 'var(--color-text)' }}>{item.count} parties ({item.pct}%)</span>
                </div>
                <div style={{ width: '100%', height: '6px', background: 'var(--color-border)', borderRadius: '3px', overflow: 'hidden' }}>
                  <div style={{ width: `${item.pct}%`, height: '100%', background: 'var(--color-primary)', borderRadius: '3px', transition: 'width 0.5s ease-out' }}></div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Popular Dining Hours */}
        <div style={{ background: 'var(--color-surface)', padding: '1.5rem', borderRadius: '12px', border: '1px solid var(--color-border)', display: 'flex', flexDirection: 'column' }}>
          <h3 style={{ fontSize: '1.1rem', fontWeight: 600, color: 'var(--color-text)', marginBottom: '1.25rem' }}>Popular Dining Brackets</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', justifyContent: 'center', height: '100%' }}>
            {popularTimes.map(item => (
              <div key={item.label}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '0.4rem' }}>
                  <span style={{ color: 'var(--color-text)' }}>{item.label}</span>
                  <span style={{ fontWeight: 'bold', color: 'var(--color-text)' }}>{item.covers} covers ({item.pct}%)</span>
                </div>
                <div style={{ width: '100%', height: '6px', background: 'var(--color-border)', borderRadius: '3px', overflow: 'hidden' }}>
                  <div style={{ width: `${item.pct}%`, height: '100%', background: 'var(--color-warning)', borderRadius: '3px', transition: 'width 0.5s ease-out' }}></div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Cancellation & No-Show Impact */}
        <div style={{ background: 'var(--color-surface)', padding: '1.5rem', borderRadius: '12px', border: '1px solid var(--color-border)', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div>
            <h3 style={{ fontSize: '1.1rem', fontWeight: 600, color: 'var(--color-text)', marginBottom: '1.25rem' }}>Cancellation & No-Show Impact</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--color-border)', paddingBottom: '0.75rem' }}>
                <span style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)' }}>Total No-Shows</span>
                <strong style={{ color: 'var(--color-error)', fontSize: '1.1rem' }}>{cancellationStats.noShow} bookings</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--color-border)', paddingBottom: '0.75rem' }}>
                <span style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)' }}>Cancellations / Declined</span>
                <strong style={{ color: 'var(--color-text)', fontSize: '1.1rem' }}>{cancellationStats.cancelled} bookings</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '0.25rem' }}>
                <span style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)' }}>Overall Drop-out Rate</span>
                <strong style={{ color: cancellationStats.rate > 20 ? 'var(--color-error)' : 'var(--color-success)', fontSize: '1.1rem' }}>{cancellationStats.rate}%</strong>
              </div>
            </div>
          </div>
          
          <div style={{ background: 'rgba(211, 47, 47, 0.05)', padding: '0.75rem', borderRadius: '8px', border: '1px solid rgba(211, 47, 47, 0.1)', fontSize: '0.8rem', color: 'var(--color-text-muted)', marginTop: '1rem' }}>
            💡 High drop-out rates lock slot availability. Adjust advance deposit configuration in Settings to increase customer booking commitment.
          </div>
        </div>
      </div>
    </div>
  );
}

function PlaceholderTab({title, desc, icon}) {
  return (
    <div className="animate-fade-in" style={{display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', color: 'var(--color-text-muted)', paddingTop: '4rem'}}>
      {icon}
      <h2 style={{marginTop: '1rem', color: 'var(--color-text)'}}>{title}</h2>
      <p>{desc}</p>
      <div style={{marginTop: '2rem'}}>
        <span className="badge badge-warning">Under Construction</span>
      </div>
    </div>
  );
}

function RamadanTab({ userFranchiseId, userFranchiseIds, userRole, isSuperAdmin }) {
  const access = React.useMemo(
    () => resolveAdminBranchAccess({ role: userRole, franchiseId: userFranchiseId, franchiseIds: userFranchiseIds }),
    [userRole, userFranchiseId, JSON.stringify(userFranchiseIds)]
  );
  const [activeSubTab, setActiveSubTab] = useState('reservations'); // 'reservations' | 'config'
  const [reservations, setReservations] = useState([]);
  const [franchises, setFranchises] = useState([]);
  const [selectedFranchise, setSelectedFranchise] = useState(access.isMultiBranch ? 'all' : access.primaryBranchId);
  const [selectedDate, setSelectedDate] = useState('');
  const [acceptTarget, setAcceptTarget] = useState(null);
  const [assignTableTarget, setAssignTableTarget] = useState(null);
  const [tableAssigned, setTableAssigned] = useState('');

  // Scope Switch: 'global' | 'franchise'
  const [configScope, setConfigScope] = useState(isSuperAdmin ? 'global' : 'franchise');
  const [configBranchId, setConfigBranchId] = useState(isSuperAdmin ? '' : (access.allowedBranchIds[0] || access.primaryBranchId || ''));

  const accessibleFranchises = React.useMemo(
    () => access.filterAccessibleBranches(franchises),
    [franchises, access]
  );

  const DEFAULT_RAMADAN = {
    enabled: true,
    useGlobal: false,
    startDate: getTorontoDateStr(),
    endDate: addDaysToTorontoDateStr(getTorontoDateStr(), 30),
    dailyCapacity: 60,
    weekendDays: [0, 5, 6], // Sun, Fri, Sat
    specialWeekendDates: [],
    ageBrackets: [
      { id: 'adults', name: 'Adults', minAge: 12, maxAge: 99, weekdayPrice: 10, weekendPrice: 14 },
      { id: 'kids', name: 'Kids', minAge: 4, maxAge: 11, weekdayPrice: 5, weekendPrice: 8 },
      { id: 'infants', name: 'Infants', minAge: 0, maxAge: 3, weekdayPrice: 0, weekendPrice: 0 }
    ]
  };

  // Ramadan Config State
  const [globalDefaults, setGlobalDefaults] = useState(DEFAULT_RAMADAN);
  const [ramadanConfig, setRamadanConfig] = useState(DEFAULT_RAMADAN);

  const [savingConfig, setSavingConfig] = useState(false);
  const [newBracket, setNewBracket] = useState({ name: '', minAge: 0, maxAge: 18, weekdayPrice: 10, weekendPrice: 12 });
  const [dragRamadanIdx, setDragRamadanIdx] = useState(null);
  const [customWeekendDate, setCustomWeekendDate] = useState('');

  useEffect(() => {
    const unsubF = onSnapshot(collection(db, 'franchises'), snap => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(f => f.id !== 'hq');
      setFranchises(list);
      const allowed = access.filterAccessibleBranches(list);
      if (allowed.length > 0) {
        setConfigBranchId(prev => (prev && access.canAccessBranch(prev) ? prev : allowed[0].id));
      }
    });

    const unsubGlobal = onSnapshot(doc(db, 'ramadanConfig', 'global'), docSnap => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        setGlobalDefaults(prev => ({
          ...prev,
          ...data,
          weekendDays: data.weekendDays || [0, 5, 6],
          specialWeekendDates: data.specialWeekendDates || [],
          ageBrackets: data.ageBrackets && data.ageBrackets.length > 0 ? data.ageBrackets : prev.ageBrackets
        }));
      }
    });

    return () => {
      unsubF();
      unsubGlobal();
    };
  }, []);

  const targetConfigDocId = configScope === 'global' && isSuperAdmin
    ? 'global'
    : configBranchId;

  useEffect(() => {
    if (!targetConfigDocId) return;
    if (targetConfigDocId === 'global') {
      setRamadanConfig(globalDefaults);
      return;
    }
    const unsubBranch = onSnapshot(doc(db, 'ramadanConfig', targetConfigDocId), docSnap => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        setRamadanConfig({
          ...globalDefaults,
          ...data,
          useGlobal: data.useGlobal !== undefined ? data.useGlobal : false,
          weekendDays: data.weekendDays || globalDefaults.weekendDays || [0, 5, 6],
          specialWeekendDates: data.specialWeekendDates || [],
          ageBrackets: data.ageBrackets && data.ageBrackets.length > 0 ? data.ageBrackets : globalDefaults.ageBrackets
        });
      } else {
        setRamadanConfig({
          ...globalDefaults,
          useGlobal: true
        });
      }
    });
    return () => unsubBranch();
  }, [targetConfigDocId, globalDefaults]);

  useEffect(() => {
    const q = query(
      collection(db, 'reservations'),
      where('type', '==', 'ramadan')
    );
    const unsub = onSnapshot(q, snap => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => (b.timestamp?.seconds || 0) - (a.timestamp?.seconds || 0));
      setReservations(list);
    });
    return () => unsub();
  }, []);

  const handleSaveConfig = async (e) => {
    if (e) e.preventDefault();
    if (!targetConfigDocId) return alert('Select a franchise first.');
    setSavingConfig(true);
    try {
      const normalizedBrackets = (ramadanConfig.ageBrackets || []).map((b, i) => ({
        ...b,
        id: b.id || (`rb_${Date.now()}_${i}`),
        name: String(b.name || '').trim() || `Group ${i + 1}`,
        minAge: Number(b.minAge) || 0,
        maxAge: Number(b.maxAge) || 0,
        weekdayPrice: Number(b.weekdayPrice) || 0,
        weekendPrice: Number(b.weekendPrice ?? b.weekdayPrice) || 0
      }));
      const payload = {
        ...ramadanConfig,
        ageBrackets: normalizedBrackets,
        updatedAt: serverTimestamp()
      };
      if (targetConfigDocId === 'global') {
        delete payload.useGlobal;
      }
      await setDoc(doc(db, 'ramadanConfig', targetConfigDocId), payload, { merge: true });
      setRamadanConfig(prev => ({ ...prev, ageBrackets: normalizedBrackets }));
      alert(
        targetConfigDocId === 'global'
          ? 'Global Ramadan Buffet configuration saved!'
          : `Franchise Ramadan configuration saved (${ramadanConfig.useGlobal ? 'Using Global Defaults' : 'Custom Branch Override'})!`
      );
    } catch (err) {
      console.error(err);
      alert('Failed to save Ramadan configuration: ' + err.message);
    } finally {
      setSavingConfig(false);
    }
  };

  const handleUpdateAgeBracket = (index, key, val) => {
    setRamadanConfig(prev => {
      const list = [...(prev.ageBrackets || [])];
      if (!list[index]) return prev;
      list[index] = {
        ...list[index],
        [key]: key === 'name' ? val : (val === '' ? '' : Number(val))
      };
      return { ...prev, ageBrackets: list };
    });
  };

  const moveRamadanBracket = (fromIndex, toIndex) => {
    setRamadanConfig(prev => {
      const list = [...(prev.ageBrackets || [])];
      if (fromIndex === toIndex || toIndex < 0 || toIndex >= list.length || fromIndex < 0 || fromIndex >= list.length) {
        return prev;
      }
      const [moved] = list.splice(fromIndex, 1);
      list.splice(toIndex, 0, moved);
      return { ...prev, ageBrackets: list };
    });
  };

  const handleAddAgeBracket = () => {
    if (!newBracket.name) return alert('Please enter a bracket name (e.g. Seniors, Teens).');
    const id = newBracket.name.toLowerCase().replace(/\s+/g, '_') + '_' + Date.now();
    const updated = [...(ramadanConfig.ageBrackets || []), { ...newBracket, id, minAge: Number(newBracket.minAge), maxAge: Number(newBracket.maxAge), weekdayPrice: Number(newBracket.weekdayPrice), weekendPrice: Number(newBracket.weekendPrice) }];
    setRamadanConfig(prev => ({ ...prev, ageBrackets: updated }));
    setNewBracket({ name: '', minAge: 0, maxAge: 18, weekdayPrice: 10, weekendPrice: 12 });
  };

  const handleRemoveAgeBracket = (id) => {
    const updated = (ramadanConfig.ageBrackets || []).filter(b => b.id !== id);
    setRamadanConfig(prev => ({ ...prev, ageBrackets: updated }));
  };

  const toggleWeekendDay = (dayIndex) => {
    const current = ramadanConfig.weekendDays || [];
    const updated = current.includes(dayIndex)
      ? current.filter(d => d !== dayIndex)
      : [...current, dayIndex];
    setRamadanConfig(prev => ({ ...prev, weekendDays: updated }));
  };

  const handleAddSpecialDate = () => {
    if (!customWeekendDate) return;
    const current = ramadanConfig.specialWeekendDates || [];
    if (current.includes(customWeekendDate)) return;
    setRamadanConfig(prev => ({ ...prev, specialWeekendDates: [...current, customWeekendDate] }));
    setCustomWeekendDate('');
  };

  const handleRemoveSpecialDate = (dateStr) => {
    const current = ramadanConfig.specialWeekendDates || [];
    setRamadanConfig(prev => ({ ...prev, specialWeekendDates: current.filter(d => d !== dateStr) }));
  };

  const confirmAcceptRamadan = async () => {
    const cleanTable = tableAssigned.trim();
    const tablesArray = cleanTable
      ? cleanTable.split(/\+|,/).map(t => t.trim()).filter(Boolean)
      : [];

    try {
      if (acceptTarget.paymentIntentId && acceptTarget.paymentStatus === 'authorized') {
        const capRes = await fetch('/api/capture-payment', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            paymentIntentId: acceptTarget.paymentIntentId,
            franchiseId: acceptTarget.franchiseId,
            reservationId: acceptTarget.id
          })
        });
        const capData = await capRes.json();
        if (!capRes.ok) {
          return alert('Stripe payment capture failed: ' + (capData.error || 'Stripe Error'));
        }
      }

      const nextPayStatus = acceptTarget.paymentIntentId ? 'paid' : (acceptTarget.paymentStatus || 'authorized');

      await updateDoc(doc(db, 'reservations', acceptTarget.id), {
        status: 'confirmed',
        table: cleanTable,
        tables: tablesArray,
        paymentStatus: nextPayStatus
      });

      try {
        const fDoc = franchises.find(f => f.id === acceptTarget.franchiseId);
        triggerReservationNotifications(
          { ...acceptTarget, status: 'confirmed', table: cleanTable, tables: tablesArray, paymentStatus: nextPayStatus },
          fDoc
        );
      } catch (e) {
        console.warn("Notification error:", e);
      }

      setAcceptTarget(null);
      setTableAssigned('');
      alert(cleanTable
        ? `Ramadan Buffet reservation confirmed (Table ${cleanTable}) & payment charged successfully!`
        : 'Ramadan Buffet reservation accepted & payment charged! You can assign a table anytime from the list.');
    } catch (err) {
      console.error(err);
      alert('Failed to accept reservation.');
    }
  };

  const handleAssignRamadanTable = async () => {
    if (!assignTableTarget) return;
    const cleanTable = tableAssigned.trim();
    const tablesArray = cleanTable
      ? cleanTable.split(/\+|,/).map(t => t.trim()).filter(Boolean)
      : [];

    try {
      await updateDoc(doc(db, 'reservations', assignTableTarget.id), {
        table: cleanTable,
        tables: tablesArray
      });
      setAssignTableTarget(null);
      setTableAssigned('');
    } catch (err) {
      console.error(err);
      alert('Failed to update assigned table.');
    }
  };

  const getBranchTablesForRes = (resObj) => {
    if (!resObj?.franchiseId) return [];
    const fDoc = franchises.find(f => f.id === resObj.franchiseId);
    return getAllTablesFromFloorPlan(fDoc?.floorPlan);
  };

  const handleRejectRamadan = async (resDoc) => {
    if (!confirm(`Are you sure you want to decline ${resDoc.name}'s Ramadan reservation? Card hold will be released immediately.`)) return;

    try {
      if (resDoc.paymentIntentId && resDoc.paymentStatus === 'authorized') {
        await fetch('/api/cancel-payment', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            paymentIntentId: resDoc.paymentIntentId,
            franchiseId: resDoc.franchiseId,
            reservationId: resDoc.id
          })
        });
      }

      await updateDoc(doc(db, 'reservations', resDoc.id), {
        status: 'cancelled',
        paymentStatus: 'void'
      });

      try {
        const fDoc = franchises.find(f => f.id === resDoc.franchiseId);
        triggerReservationNotifications(
          { ...resDoc, status: 'cancelled', paymentStatus: 'void' },
          fDoc
        );
      } catch (e) {
        console.warn("Notification error:", e);
      }

      alert('Reservation declined and card hold released.');
    } catch (err) {
      console.error(err);
      alert('Failed to reject reservation.');
    }
  };

  const filtered = reservations.filter(r => {
    if (!access.canAccessBranch(r.franchiseId)) return false;
    if (selectedFranchise !== 'all' && r.franchiseId !== selectedFranchise) return false;
    if (selectedDate && r.date !== selectedDate) return false;
    return true;
  });

  const weekDayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  return (
    <div className="animate-fade-in">
      <div className="dashboard-header" style={{ flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h2 className="dashboard-title" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <span>🌙</span> Ramadan Iftar Buffet Management
          </h2>
          <p style={{ color: 'var(--color-text-muted)', fontSize: '0.9rem', marginTop: '0.25rem' }}>
            Configure Ramadan dates, dynamic age brackets, weekend pricing calendar, and process daily bookings.
          </p>
        </div>

        {/* Modular Sub-Tab Switcher */}
        <div style={{ display: 'flex', gap: '0.5rem', background: 'var(--color-surface)', padding: '0.35rem', borderRadius: 'var(--radius-lg)', border: '1px solid var(--color-border)' }}>
          <button
            className={`btn ${activeSubTab === 'reservations' ? 'btn-primary' : 'btn-outline'}`}
            style={{ padding: '0.5rem 1.25rem', fontSize: '0.9rem', border: 'none' }}
            onClick={() => setActiveSubTab('reservations')}
          >
            📋 Bookings ({filtered.length})
          </button>
          <button
            className={`btn ${activeSubTab === 'config' ? 'btn-primary' : 'btn-outline'}`}
            style={{ padding: '0.5rem 1.25rem', fontSize: '0.9rem', border: 'none', background: activeSubTab === 'config' ? '#f59e0b' : 'transparent', color: activeSubTab === 'config' ? '#000' : 'var(--color-text)' }}
            onClick={() => setActiveSubTab('config')}
          >
            ⚙️ Ramadan &amp; Pricing Config
          </button>
        </div>
      </div>

      {/* SUB-TAB 1: RESERVATIONS OVERVIEW */}
      {activeSubTab === 'reservations' && (
        <div className="animate-fade-in">
          {/* Filters */}
          <div style={{ display: 'flex', gap: '1rem', marginBottom: '1.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
            {access.isMultiBranch && (
              <select className="form-control" style={{ maxWidth: '230px' }} value={selectedFranchise} onChange={e => setSelectedFranchise(e.target.value)}>
                <option value="all">{access.isGlobalAll ? 'All Branches' : 'All Assigned Branches'}</option>
                {accessibleFranchises.map(f => (
                  <option key={f.id} value={f.id}>{f.name}</option>
                ))}
              </select>
            )}
            <input type="date" className="form-control" style={{ maxWidth: '200px' }} value={selectedDate} onChange={e => setSelectedDate(e.target.value)} placeholder="Filter by date" />
            {selectedDate && (
              <button className="btn btn-outline" onClick={() => setSelectedDate('')}>Clear Date Filter</button>
            )}
          </div>

          <div className="data-table-container">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Ref & Customer</th>
                  <th>Branch</th>
                  <th>Date & Rate</th>
                  <th>Guest Breakdown</th>
                  <th>Total ($)</th>
                  <th>Status</th>
                  <th>Payment Hold</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan="8" style={{ textAlign: 'center', padding: '3rem', color: 'var(--color-text-muted)' }}>
                      No Ramadan Buffet reservations found.
                    </td>
                  </tr>
                ) : (
                  filtered.map(r => (
                    <tr key={r.id}>
                      <td>
                        <strong>{r.bookingRef}</strong><br />
                        <span style={{ fontSize: '0.9rem' }}>{r.name}</span><br />
                        <small style={{ color: 'var(--color-text-muted)' }}>{r.phone}</small>
                      </td>
                      <td>{r.franchiseName || 'KarachiXpress'}</td>
                      <td>
                        <strong>{r.date}</strong><br />
                        <span className="badge badge-warning" style={{ background: 'rgba(245, 158, 11, 0.15)', color: '#f59e0b' }}>
                          {r.isWeekendPricing ? 'Weekend Rate' : 'Weekday Rate'}
                        </span>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{r.partySize} Total Guests</div>
                        <small style={{ color: 'var(--color-text-muted)' }}>
                          {r.adultsCount || 0} Adults • {r.kidsCount || 0} Kids • {r.infantsCount || 0} Infants
                        </small>
                      </td>
                      <td>
                        <strong style={{ color: 'var(--color-primary)', fontSize: '1.05rem' }}>
                          ${(r.totalAmount || 0).toFixed(2)}
                        </strong>
                      </td>
                      <td>
                        <span className={`badge ${r.status === 'confirmed' ? 'badge-success' : r.status === 'cancelled' ? 'badge-error' : 'badge-warning'}`}>
                          {r.status.toUpperCase()}
                        </span>
                        {r.table ? (
                          <div style={{ fontSize: '0.82rem', marginTop: '0.3rem', color: 'var(--color-success)', fontWeight: 700 }}>
                            Table: {r.table}
                          </div>
                        ) : r.status === 'confirmed' ? (
                          <div style={{
                            fontSize: '0.74rem',
                            marginTop: '0.3rem',
                            color: '#f59e0b',
                            background: 'rgba(245, 158, 11, 0.12)',
                            border: '1px solid rgba(245, 158, 11, 0.35)',
                            borderRadius: '6px',
                            padding: '0.2rem 0.45rem',
                            display: 'inline-block',
                            fontWeight: 600
                          }}>
                            ⚠ Table Pending Assignment
                          </div>
                        ) : null}
                      </td>
                      <td>
                        <span className={`badge ${r.paymentStatus === 'paid' ? 'badge-success' : r.paymentStatus === 'authorized' ? 'badge-primary' : 'badge-warning'}`}>
                          {r.paymentStatus?.toUpperCase() || 'NONE'}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                          {r.status === 'pending' && (
                            <>
                              <button className="action-btn action-seat" onClick={() => { setAcceptTarget(r); setTableAssigned(r.table || ''); }}>
                                Accept & Charge
                              </button>
                              <button className="action-btn action-cancel" onClick={() => handleRejectRamadan(r)}>
                                Reject
                              </button>
                            </>
                          )}
                          {r.status === 'confirmed' && (
                            <>
                              <button
                                type="button"
                                className={`btn ${r.table ? 'btn-outline' : 'btn-primary'}`}
                                style={{
                                  padding: '0.32rem 0.65rem',
                                  fontSize: '0.78rem',
                                  background: r.table ? undefined : '#f59e0b',
                                  color: r.table ? undefined : '#000',
                                  fontWeight: 700
                                }}
                                onClick={() => { setAssignTableTarget(r); setTableAssigned(r.table || ''); }}
                              >
                                {r.table ? 'Edit Table' : 'Assign Table'}
                              </button>
                              <span style={{ fontSize: '0.78rem', color: 'var(--color-success)', fontWeight: 600 }}>Charged</span>
                            </>
                          )}
                          {r.status === 'cancelled' && (
                            <span style={{ fontSize: '0.85rem', color: 'var(--color-error)' }}>Hold Released</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: GLOBAL vs FRANCHISE-LEVEL RAMADAN CONFIGURATION */}
      {activeSubTab === 'config' && (
        <div className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>

          {/* Global vs Franchise-Level Switch Card */}
          <div style={{ background: 'var(--glass-bg)', padding: '1.5rem 1.75rem', borderRadius: 'var(--radius-xl)', border: '1px solid var(--glass-border)', boxShadow: 'var(--shadow-md)', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
              <div>
                <h3 style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--color-text)', margin: 0 }}>
                  Configuration Scope
                </h3>
                <p style={{ color: 'var(--color-text-muted)', fontSize: '0.84rem', margin: '0.2rem 0 0' }}>
                  Switch between Global Defaults (shared across branches) and Franchise-Level settings.
                </p>
              </div>

              {isSuperAdmin && (
                <div style={{ display: 'inline-flex', padding: '3px', borderRadius: '10px', background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                  <button
                    type="button"
                    className={`btn ${configScope === 'global' ? 'btn-primary' : ''}`}
                    style={{
                      padding: '0.4rem 0.9rem',
                      fontSize: '0.84rem',
                      background: configScope === 'global' ? '#f59e0b' : 'transparent',
                      color: configScope === 'global' ? '#000' : 'var(--color-text)'
                    }}
                    onClick={() => setConfigScope('global')}
                  >
                    🌐 Global Default
                  </button>
                  <button
                    type="button"
                    className={`btn ${configScope === 'franchise' ? 'btn-primary' : ''}`}
                    style={{
                      padding: '0.4rem 0.9rem',
                      fontSize: '0.84rem',
                      background: configScope === 'franchise' ? '#f59e0b' : 'transparent',
                      color: configScope === 'franchise' ? '#000' : 'var(--color-text)'
                    }}
                    onClick={() => setConfigScope('franchise')}
                  >
                    📍 Franchise Override
                  </button>
                </div>
              )}
            </div>

            {configScope === 'franchise' && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem', alignItems: 'center', borderTop: '1px solid var(--color-border)', paddingTop: '1rem' }}>
                {access.isMultiBranch && (
                  <div style={{ minWidth: '220px' }}>
                    <label className="form-label" style={{ fontSize: '0.78rem', marginBottom: '0.25rem' }}>Select Franchise</label>
                    <select
                      className="form-control"
                      value={configBranchId}
                      onChange={e => setConfigBranchId(e.target.value)}
                    >
                      {accessibleFranchises.map(f => (
                        <option key={f.id} value={f.id}>{f.name}</option>
                      ))}
                    </select>
                  </div>
                )}

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '0.88rem', fontWeight: 600 }}>Branch Mode:</span>
                  <div style={{ display: 'inline-flex', padding: '3px', borderRadius: '10px', background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                    <button
                      type="button"
                      className="btn"
                      style={{
                        padding: '0.35rem 0.85rem',
                        fontSize: '0.82rem',
                        background: ramadanConfig.useGlobal ? 'var(--color-primary)' : 'transparent',
                        color: ramadanConfig.useGlobal ? '#fff' : 'var(--color-text)'
                      }}
                      onClick={() => setRamadanConfig({ ...ramadanConfig, useGlobal: true })}
                    >
                      Use Global Settings
                    </button>
                    <button
                      type="button"
                      className="btn"
                      style={{
                        padding: '0.35rem 0.85rem',
                        fontSize: '0.82rem',
                        background: !ramadanConfig.useGlobal ? '#f59e0b' : 'transparent',
                        color: !ramadanConfig.useGlobal ? '#000' : 'var(--color-text)'
                      }}
                      onClick={() => setRamadanConfig({ ...ramadanConfig, useGlobal: false })}
                    >
                      Custom Franchise Settings
                    </button>
                  </div>

                  {!ramadanConfig.useGlobal && (
                    <button
                      type="button"
                      className="btn btn-outline"
                      style={{ fontSize: '0.8rem', padding: '0.35rem 0.75rem' }}
                      onClick={() => setRamadanConfig({ ...globalDefaults, useGlobal: false })}
                    >
                      Copy Global Defaults
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {configScope === 'franchise' && ramadanConfig.useGlobal ? (
            <div style={{ background: 'var(--color-surface)', padding: '2rem', borderRadius: 'var(--radius-xl)', border: '1px solid var(--color-border)', textAlign: 'center' }}>
              <p style={{ color: 'var(--color-text)', fontWeight: 600, marginBottom: '0.5rem' }}>
                This branch is currently inheriting Global Ramadan Settings.
              </p>
              <p style={{ color: 'var(--color-text-muted)', fontSize: '0.88rem', marginBottom: '1.25rem' }}>
                Click &ldquo;Save Configuration&rdquo; to apply, or switch to &ldquo;Custom Franchise Settings&rdquo; above to override dates, daily capacity, or bracket pricing for this location only.
              </p>
              <button className="btn btn-primary" onClick={handleSaveConfig} disabled={savingConfig}>
                {savingConfig ? 'Saving...' : 'Save Branch Mode (Use Global)'}
              </button>
            </div>
          ) : (
          <>
          
          {/* Main Date & Capacity Settings */}
          <div style={{ background: 'var(--glass-bg)', padding: '1.75rem', borderRadius: 'var(--radius-xl)', border: '1px solid var(--glass-border)', boxShadow: 'var(--shadow-md)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '1rem' }}>
              <div>
                <h3 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#f59e0b', margin: 0 }}>
                  📅 Ramadan Period & Seat Capacity
                </h3>
                <p style={{ color: 'var(--color-text-muted)', fontSize: '0.875rem', margin: 0 }}>
                  The Ramadan Buffet button is automatically visible on the website only during this active date range.
                </p>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                <label style={{ fontSize: '0.95rem', fontWeight: 600 }}>Enable Ramadan Buffet:</label>
                <input
                  type="checkbox"
                  style={{ width: '20px', height: '20px', accentColor: '#f59e0b', cursor: 'pointer' }}
                  checked={ramadanConfig.enabled !== false}
                  onChange={e => setRamadanConfig({ ...ramadanConfig, enabled: e.target.checked })}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1.25rem' }}>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label">Ramadan Start Date</label>
                <input type="date" required className="form-control" value={ramadanConfig.startDate || ''} onChange={e => setRamadanConfig({ ...ramadanConfig, startDate: e.target.value })} />
              </div>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label">Ramadan End Date</label>
                <input type="date" required className="form-control" value={ramadanConfig.endDate || ''} onChange={e => setRamadanConfig({ ...ramadanConfig, endDate: e.target.value })} />
              </div>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label">Daily Capacity (Seats / Day)</label>
                <input type="number" required min="1" className="form-control" value={ramadanConfig.dailyCapacity || 60} onChange={e => setRamadanConfig({ ...ramadanConfig, dailyCapacity: Number(e.target.value) })} />
              </div>
            </div>
          </div>

          {/* DYNAMIC AGE BRACKETS MANAGER (COMPACT) */}
          <div style={{ background: 'var(--glass-bg)', padding: '1.25rem', borderRadius: 'var(--radius-xl)', border: '1px solid var(--glass-border)', boxShadow: 'var(--shadow-md)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.65rem' }}>
              <div>
                <h3 style={{ fontSize: '1.1rem', fontWeight: 700, color: 'var(--color-primary)', margin: 0 }}>
                  👶 Dynamic Age Brackets &amp; Pricing
                </h3>
                <p style={{ color: 'var(--color-text-muted)', fontSize: '0.78rem', margin: '0.15rem 0 0' }}>
                  Edit age ranges &amp; rates or reorder display sequence (click Save below to apply).
                </p>
              </div>
              {(ramadanConfig.ageBrackets || []).length > 1 && (
                <button
                  type="button"
                  className="btn btn-outline"
                  style={{ fontSize: '0.78rem', padding: '0.35rem 0.65rem' }}
                  onClick={() =>
                    setRamadanConfig(prev => ({
                      ...prev,
                      ageBrackets: [...(prev.ageBrackets || [])].sort((a, b) => (Number(b.minAge) || 0) - (Number(a.minAge) || 0))
                    }))
                  }
                >
                  <ArrowUpDown size={13} /> Sort Older → Younger
                </button>
              )}
            </div>

            {(ramadanConfig.ageBrackets || []).length > 0 && (
              <div className="bracket-compact-header bracket-cols-ramadan">
                <span>Order</span>
                <span>Bracket Name</span>
                <span>From Age</span>
                <span>To Age</span>
                <span>Weekday ($)</span>
                <span>Weekend ($)</span>
                <span></span>
              </div>
            )}

            {/* Editable & Reorderable List of existing Age Brackets */}
            <div className="bracket-compact-list">
              {(ramadanConfig.ageBrackets || []).map((b, idx) => (
                <div
                  key={b.id || idx}
                  draggable
                  onDragStart={() => setDragRamadanIdx(idx)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragRamadanIdx !== null && dragRamadanIdx !== idx) {
                      moveRamadanBracket(dragRamadanIdx, idx);
                    }
                    setDragRamadanIdx(null);
                  }}
                  onDragEnd={() => setDragRamadanIdx(null)}
                  className={`bracket-compact-row bracket-cols-ramadan ${dragRamadanIdx === idx ? 'is-dragging' : ''}`}
                >
                  <div className="bracket-order-cell">
                    <span title="Drag to reorder" style={{ cursor: 'grab', color: 'var(--color-text-muted)', display: 'inline-flex', alignItems: 'center' }}>
                      <GripVertical size={14} />
                    </span>
                    <span className="badge badge-warning" style={{ fontSize: '0.68rem', padding: '0.12rem 0.35rem' }}>#{idx + 1}</span>
                    <button
                      type="button"
                      className="btn btn-outline bracket-order-btn"
                      disabled={idx === 0}
                      onClick={() => moveRamadanBracket(idx, idx - 1)}
                      title="Move up"
                      aria-label={`Move ${b.name} up`}
                      style={{ opacity: idx === 0 ? 0.35 : 1 }}
                    >
                      <ArrowUp size={12} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline bracket-order-btn"
                      disabled={idx === (ramadanConfig.ageBrackets || []).length - 1}
                      onClick={() => moveRamadanBracket(idx, idx + 1)}
                      title="Move down"
                      aria-label={`Move ${b.name} down`}
                      style={{ opacity: idx === (ramadanConfig.ageBrackets || []).length - 1 ? 0.35 : 1 }}
                    >
                      <ArrowDown size={12} />
                    </button>
                  </div>

                  <div>
                    <span className="bracket-mobile-label">Bracket Name</span>
                    <input
                      type="text"
                      className="form-control bracket-compact-input"
                      value={b.name}
                      onChange={e => handleUpdateAgeBracket(idx, 'name', e.target.value)}
                    />
                  </div>
                  <div>
                    <span className="bracket-mobile-label">From Age</span>
                    <input
                      type="number"
                      min="0"
                      className="form-control bracket-compact-input"
                      value={b.minAge}
                      onChange={e => handleUpdateAgeBracket(idx, 'minAge', e.target.value)}
                    />
                  </div>
                  <div>
                    <span className="bracket-mobile-label">To Age</span>
                    <input
                      type="number"
                      min="0"
                      className="form-control bracket-compact-input"
                      value={b.maxAge}
                      onChange={e => handleUpdateAgeBracket(idx, 'maxAge', e.target.value)}
                    />
                  </div>
                  <div>
                    <span className="bracket-mobile-label">Weekday ($)</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      className="form-control bracket-compact-input"
                      value={b.weekdayPrice}
                      onChange={e => handleUpdateAgeBracket(idx, 'weekdayPrice', e.target.value)}
                    />
                  </div>
                  <div>
                    <span className="bracket-mobile-label">Weekend ($)</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      className="form-control bracket-compact-input"
                      value={b.weekendPrice ?? b.weekdayPrice ?? 0}
                      onChange={e => handleUpdateAgeBracket(idx, 'weekendPrice', e.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn btn-outline bracket-remove-btn"
                    title="Remove bracket"
                    aria-label={`Remove ${b.name}`}
                    onClick={() => handleRemoveAgeBracket(b.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
              {(ramadanConfig.ageBrackets || []).length === 0 && (
                <p style={{ color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>No Ramadan age brackets configured yet. Add one below.</p>
              )}

              {/* Compact Inline Add New Bracket Row */}
              <div className="bracket-compact-row is-add-row bracket-cols-ramadan-add">
                <div>
                  <span className="bracket-mobile-label">New Bracket Name</span>
                  <input type="text" className="form-control bracket-compact-input" placeholder="+ Add Bracket (e.g. Seniors)" value={newBracket.name} onChange={e => setNewBracket({ ...newBracket, name: e.target.value })} />
                </div>
                <div>
                  <span className="bracket-mobile-label">From Age</span>
                  <input type="number" min="0" className="form-control bracket-compact-input" value={newBracket.minAge} onChange={e => setNewBracket({ ...newBracket, minAge: e.target.value })} />
                </div>
                <div>
                  <span className="bracket-mobile-label">To Age</span>
                  <input type="number" min="0" className="form-control bracket-compact-input" value={newBracket.maxAge} onChange={e => setNewBracket({ ...newBracket, maxAge: e.target.value })} />
                </div>
                <div>
                  <span className="bracket-mobile-label">Weekday ($)</span>
                  <input type="number" min="0" step="0.01" className="form-control bracket-compact-input" value={newBracket.weekdayPrice} onChange={e => setNewBracket({ ...newBracket, weekdayPrice: e.target.value })} />
                </div>
                <div>
                  <span className="bracket-mobile-label">Weekend ($)</span>
                  <input type="number" min="0" step="0.01" className="form-control bracket-compact-input" value={newBracket.weekendPrice} onChange={e => setNewBracket({ ...newBracket, weekendPrice: e.target.value })} />
                </div>
                <button type="button" className="btn btn-outline" style={{ height: '34px', padding: '0 0.85rem', fontSize: '0.8rem', borderColor: 'var(--color-primary)', color: 'var(--color-primary)', whiteSpace: 'nowrap' }} onClick={handleAddAgeBracket}>
                  + Add
                </button>
              </div>
            </div>
          </div>

          {/* WEEKEND CALENDAR & PEAK DAY SELECTOR */}
          <div style={{ background: 'var(--glass-bg)', padding: '1.75rem', borderRadius: 'var(--radius-xl)', border: '1px solid var(--glass-border)', boxShadow: 'var(--shadow-md)' }}>
            <h3 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#f59e0b', marginBottom: '0.5rem' }}>
              🗓️ Custom Weekend Calendar & Peak Pricing Days
            </h3>
            <p style={{ color: 'var(--color-text-muted)', fontSize: '0.9rem', marginBottom: '1.5rem' }}>
              Select which days of the week or specific dates are treated as weekends with custom weekend rates.
            </p>

            {/* Days of week checkboxes */}
            <div className="form-group">
              <label className="form-label" style={{ fontWeight: 600, marginBottom: '0.75rem' }}>Weekend Days of Week</label>
              <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                {weekDayNames.map((dayName, idx) => {
                  const isChecked = (ramadanConfig.weekendDays || [0, 5, 6]).includes(idx);
                  return (
                    <label
                      key={dayName}
                      style={{
                        padding: '0.6rem 1rem',
                        borderRadius: 'var(--radius-md)',
                        border: '1.5px solid ' + (isChecked ? '#f59e0b' : 'var(--color-border)'),
                        background: isChecked ? 'rgba(245, 158, 11, 0.12)' : 'var(--color-surface)',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.5rem',
                        fontWeight: isChecked ? 700 : 500,
                        color: isChecked ? '#f59e0b' : 'var(--color-text)'
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleWeekendDay(idx)}
                        style={{ accentColor: '#f59e0b' }}
                      />
                      {dayName}
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Special Weekend Dates Overrides */}
            <div className="form-group" style={{ marginTop: '1.5rem' }}>
              <label className="form-label" style={{ fontWeight: 600 }}>Specific Peak Dates (Custom Overrides)</label>
              <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', maxWidth: '380px' }}>
                <input type="date" className="form-control" value={customWeekendDate} onChange={e => setCustomWeekendDate(e.target.value)} />
                <button type="button" className="btn btn-outline" style={{ whiteSpace: 'nowrap' }} onClick={handleAddSpecialDate}>+ Add Date</button>
              </div>

              {(ramadanConfig.specialWeekendDates || []).length > 0 && (
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '1rem' }}>
                  {(ramadanConfig.specialWeekendDates || []).map(dStr => (
                    <span key={dStr} className="badge badge-warning" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', padding: '0.4rem 0.8rem', background: 'rgba(245, 158, 11, 0.15)', color: '#f59e0b' }}>
                      📅 {dStr}
                      <button type="button" style={{ background: 'none', border: 'none', color: '#f59e0b', cursor: 'pointer', fontWeight: 'bold' }} onClick={() => handleRemoveSpecialDate(dStr)}>×</button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* SAVE BUTTON */}
          <div>
            <button
              className="btn btn-primary"
              style={{ width: '100%', padding: '1rem', fontSize: '1.1rem', background: 'linear-gradient(135deg, #f59e0b, #d97706)', color: '#000', fontWeight: 700 }}
              onClick={handleSaveConfig}
              disabled={savingConfig}
            >
              {savingConfig ? 'Saving All Configurations...' : '💾 Save All Ramadan & Weekend Settings'}
            </button>
          </div>
          </>
          )}

        </div>
      )}

      {/* Accept / Optional Assign Table Modal */}
      <AdminModal
        open={Boolean(acceptTarget)}
        onClose={() => setAcceptTarget(null)}
        title="Confirm & Charge Ramadan Reservation"
        subtitle={acceptTarget ? `${acceptTarget.name} (${acceptTarget.partySize} guests) — Table assignment is optional and can be added later.` : ''}
        maxWidth="450px"
      >
        {acceptTarget && (() => {
          const branchTables = getBranchTablesForRes(acceptTarget);
          return (
            <div>
              {branchTables.length > 0 && (
                <div className="form-group">
                  <label className="form-label">Quick Select Floor Table (Optional)</label>
                  <select
                    className="form-control"
                    value={branchTables.some(t => t.label === tableAssigned) ? tableAssigned : ''}
                    onChange={e => { if (e.target.value) setTableAssigned(e.target.value); }}
                  >
                    <option value="">-- Choose a table or enter manually below --</option>
                    {branchTables.map(t => (
                      <option key={t.id} value={t.label}>
                        Table {t.label} ({t.seats} seats • {t.zoneName})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="form-group">
                <label className="form-label">Table Number / Section (Optional)</label>
                <input
                  type="text"
                  className="form-control"
                  placeholder="Leave blank to assign later, or type e.g. T-5"
                  value={tableAssigned}
                  onChange={e => setTableAssigned(e.target.value)}
                  autoFocus
                />
              </div>

              {(() => {
                const chosenLabels = tableAssigned.split(/\+|,/).map(s => s.trim()).filter(Boolean);
                const capCheck = evaluateTableCapacity({
                  selectedLabels: chosenLabels,
                  branchTables,
                  partySize: acceptTarget.partySize,
                });
                if (!capCheck.isUnderCapacity) return null;
                return (
                  <div role="alert" style={{ background: 'rgba(245, 158, 11, 0.14)', border: '1px solid rgba(245, 158, 11, 0.45)', color: '#f59e0b', borderRadius: '10px', padding: '0.68rem 0.85rem', fontSize: '0.82rem', fontWeight: 600, marginBottom: '1rem', lineHeight: 1.45 }}>
                    ⚠️ {capCheck.warningText}
                  </div>
                );
              })()}

              <div className="payment-box" style={{ padding: '1rem', marginBottom: '1.5rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}>
                  <span>Stripe Charge Amount:</span>
                  <span style={{ color: 'var(--color-primary)' }}>${(acceptTarget.totalAmount || 0).toFixed(2)}</span>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                <button className="btn btn-outline" onClick={() => setAcceptTarget(null)}>Cancel</button>
                <button className="btn btn-primary" style={{ background: '#f59e0b', color: '#000', fontWeight: 700 }} onClick={confirmAcceptRamadan}>
                  {tableAssigned.trim() ? 'Confirm Table & Capture Payment' : 'Accept Now & Capture Payment'}
                </button>
              </div>
            </div>
          );
        })()}
      </AdminModal>

      {/* Simple Post-Acceptance Assign / Update Table Modal */}
      <AdminModal
        open={Boolean(assignTableTarget)}
        onClose={() => setAssignTableTarget(null)}
        title="Assign Ramadan Table"
        subtitle={assignTableTarget ? `${assignTableTarget.name} (${assignTableTarget.partySize} guests • ${assignTableTarget.date})` : ''}
        maxWidth="440px"
      >
        {assignTableTarget && (() => {
          const branchTables = getBranchTablesForRes(assignTableTarget);
          return (
            <div>
              {branchTables.length > 0 && (
                <div className="form-group">
                  <label className="form-label">Select Table from Branch</label>
                  <select
                    className="form-control"
                    value={branchTables.some(t => t.label === tableAssigned) ? tableAssigned : ''}
                    onChange={e => setTableAssigned(e.target.value)}
                  >
                    <option value="">-- Unassigned / Custom Entry --</option>
                    {branchTables.map(t => (
                      <option key={t.id} value={t.label}>
                        Table {t.label} ({t.seats} seats • {t.zoneName})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="form-group">
                <label className="form-label">Table Number / Section</label>
                <input
                  type="text"
                  className="form-control"
                  placeholder="e.g. 5, 5 + 6, or Patio A"
                  value={tableAssigned}
                  onChange={e => setTableAssigned(e.target.value)}
                  autoFocus
                />
              </div>

              {(() => {
                const chosenLabels = tableAssigned.split(/\+|,/).map(s => s.trim()).filter(Boolean);
                const capCheck = evaluateTableCapacity({
                  selectedLabels: chosenLabels,
                  branchTables,
                  partySize: assignTableTarget.partySize,
                });
                if (!capCheck.isUnderCapacity) return null;
                return (
                  <div role="alert" style={{ background: 'rgba(245, 158, 11, 0.14)', border: '1px solid rgba(245, 158, 11, 0.45)', color: '#f59e0b', borderRadius: '10px', padding: '0.68rem 0.85rem', fontSize: '0.82rem', fontWeight: 600, marginBottom: '1rem', lineHeight: 1.45 }}>
                    ⚠️ {capCheck.warningText}
                  </div>
                );
              })()}

              <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                <button className="btn btn-outline" onClick={() => setAssignTableTarget(null)}>Cancel</button>
                {assignTableTarget.table && (
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ color: 'var(--color-error)', borderColor: 'rgba(239, 68, 68, 0.4)' }}
                    onClick={() => setTableAssigned('')}
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ background: '#f59e0b', color: '#000', fontWeight: 700 }}
                  onClick={handleAssignRamadanTable}
                >
                  Save Table
                </button>
              </div>
            </div>
          );
        })()}
      </AdminModal>
    </div>
  );
}

function CustomersTab() {
  const [customers, setCustomers] = useState([]);
  const [reservations, setReservations] = useState([]);
  const [waitlist, setWaitlist] = useState([]);
  const [franchises, setFranchises] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [activityFilter, setActivityFilter] = useState('all'); // 'all' | 'with_bookings' | 'repeat' | 'no_bookings'
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [resetNotice, setResetNotice] = useState('');

  useEffect(() => {
    const unsubUsers = onSnapshot(collection(db, 'users'), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => {
        const am = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
        const bm = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
        return bm - am;
      });
      setCustomers(list);
      setLoading(false);
    });
    const unsubRes = onSnapshot(collection(db, 'reservations'), (snap) => {
      setReservations(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    const unsubWait = onSnapshot(collection(db, 'waitlist'), (snap) => {
      setWaitlist(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    const unsubF = onSnapshot(collection(db, 'franchises'), (snap) => {
      setFranchises(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    return () => {
      unsubUsers();
      unsubRes();
      unsubWait();
      unsubF();
    };
  }, []);

  const enrichedCustomers = React.useMemo(() => {
    return customers.map((c) => {
      const cEmail = String(c.emailLower || c.email || '').trim().toLowerCase();
      const matchedRes = reservations.filter((r) => {
        if (r.isWalkinBlock) return false;
        const rEmail = String(r.emailLower || r.email || '').trim().toLowerCase();
        return r.userId === c.id || (cEmail && rEmail === cEmail);
      });
      const matchedWait = waitlist.filter((w) => {
        const wEmail = String(w.email || '').trim().toLowerCase();
        return (cEmail && wEmail === cEmail);
      });
      const branchSet = new Set();
      let totalCovers = 0;
      let totalSpent = 0;
      let lastDate = '';

      matchedRes.forEach((r) => {
        if (r.franchiseId) branchSet.add(r.franchiseId);
        if (!['cancelled', 'declined'].includes((r.status || '').toLowerCase())) {
          totalCovers += Number(r.partySize) || 0;
        }
        if (['confirmed', 'seated', 'completed', 'paid'].includes((r.status || '').toLowerCase()) || r.paymentStatus === 'paid') {
          totalSpent += Number(r.advancePrice) || 0;
        }
        if (r.date && r.date > lastDate) lastDate = r.date;
      });

      matchedWait.forEach((w) => {
        if (w.franchiseId) branchSet.add(w.franchiseId);
        if (w.status === 'seated') totalCovers += Number(w.partySize) || 0;
      });

      return {
        ...c,
        matchedRes,
        matchedWait,
        resCount: matchedRes.length,
        waitCount: matchedWait.length,
        totalVisits: matchedRes.length + matchedWait.length,
        totalCovers,
        totalSpent,
        lastDate,
        branches: Array.from(branchSet)
      };
    });
  }, [customers, reservations, waitlist]);

  const filteredCustomers = React.useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return enrichedCustomers.filter((c) => {
      if (activityFilter === 'with_bookings' && c.totalVisits === 0) return false;
      if (activityFilter === 'repeat' && c.totalVisits < 2) return false;
      if (activityFilter === 'no_bookings' && c.totalVisits > 0) return false;
      if (!q) return true;
      return (
        (c.name || '').toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q)
      );
    });
  }, [enrichedCustomers, searchTerm, activityFilter]);

  const totalCustomers = enrichedCustomers.length;
  const activeBookers = enrichedCustomers.filter((c) => c.totalVisits > 0).length;
  const repeatCustomers = enrichedCustomers.filter((c) => c.totalVisits >= 2).length;
  const totalCustomerRevenue = enrichedCustomers.reduce((s, c) => s + c.totalSpent, 0);

  const handleSendResetEmail = async (customer) => {
    if (!customer?.email) return;
    try {
      await sendPasswordResetEmail(auth, customer.email.trim());
      setResetNotice(`Password reset email sent to ${customer.email}.`);
      setTimeout(() => setResetNotice(''), 4000);
    } catch (err) {
      alert('Failed to send reset email: ' + (err.message || err));
    }
  };

  return (
    <div className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem' }}>
      <div className="dashboard-header" style={{ flexWrap: 'wrap', gap: '0.85rem' }}>
        <div>
          <h1 className="dashboard-title">Registered Customers</h1>
          <p style={{ color: 'var(--color-text-muted)', margin: 0 }}>
            All customer accounts, linked reservations, walk-in history, and account controls (Super Admin).
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            type="search"
            className="form-control"
            style={{ width: '240px', padding: '0.45rem 0.75rem', fontSize: '0.85rem' }}
            placeholder="Search name, email, phone..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
          <select
            className="form-control"
            style={{ width: 'auto', padding: '0.45rem 0.75rem', fontSize: '0.85rem' }}
            value={activityFilter}
            onChange={(e) => setActivityFilter(e.target.value)}
          >
            <option value="all">All Customers ({totalCustomers})</option>
            <option value="with_bookings">With Bookings ({activeBookers})</option>
            <option value="repeat">Repeat Guests 2+ ({repeatCustomers})</option>
            <option value="no_bookings">No Bookings Yet ({totalCustomers - activeBookers})</option>
          </select>
        </div>
      </div>

      {resetNotice && (
        <div style={{ background: 'rgba(52, 199, 89, 0.14)', border: '1px solid rgba(52, 199, 89, 0.45)', borderRadius: '10px', padding: '0.7rem 1rem', fontSize: '0.88rem', fontWeight: 600 }}>
          ✓ {resetNotice}
        </div>
      )}

      <div className="waitlist-kpi-grid">
        <div className="waitlist-kpi-card">
          <span className="waitlist-kpi-label">Total Accounts</span>
          <span className="waitlist-kpi-value">{totalCustomers}</span>
        </div>
        <div className="waitlist-kpi-card">
          <span className="waitlist-kpi-label">Active Bookers</span>
          <span className="waitlist-kpi-value" style={{ color: 'var(--color-primary)' }}>{activeBookers}</span>
        </div>
        <div className="waitlist-kpi-card">
          <span className="waitlist-kpi-label">Repeat Customers</span>
          <span className="waitlist-kpi-value" style={{ color: 'var(--color-success)' }}>{repeatCustomers}</span>
        </div>
        <div className="waitlist-kpi-card">
          <span className="waitlist-kpi-label">Linked Deposits</span>
          <span className="waitlist-kpi-value">${totalCustomerRevenue.toLocaleString()}</span>
        </div>
      </div>

      <div className="data-table-container">
        <table className="data-table">
          <thead>
            <tr>
              <th>Customer</th>
              <th>Phone</th>
              <th>Joined</th>
              <th>Reservations</th>
              <th>Walk-ins</th>
              <th>Total Covers</th>
              <th>Branches</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan="8" style={{ textAlign: 'center', padding: '2rem' }}>Loading customer directory...</td></tr>
            ) : filteredCustomers.length === 0 ? (
              <tr><td colSpan="8" style={{ textAlign: 'center', padding: '2rem', color: 'var(--color-text-muted)' }}>No registered customers match this filter.</td></tr>
            ) : (
              filteredCustomers.map((c) => {
                const joinedStr = c.createdAt?.toMillis
                  ? formatTorontoDate(getTorontoDateStr(c.createdAt.toMillis()), { month: 'short', day: 'numeric', year: 'numeric' })
                  : '—';
                return (
                  <tr key={c.id}>
                    <td>
                      <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                        <span>{c.name || 'Guest'}</span>
                        {c.totalVisits >= 2 && <Star size={13} color="#ff9500" fill="#ff9500" title="Repeat Guest" />}
                      </div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>{c.email}</div>
                    </td>
                    <td style={{ fontSize: '0.84rem' }}>{c.phone || '—'}</td>
                    <td style={{ fontSize: '0.82rem', color: 'var(--color-text-muted)' }}>{joinedStr}</td>
                    <td><strong>{c.resCount}</strong></td>
                    <td><strong>{c.waitCount}</strong></td>
                    <td>{c.totalCovers}</td>
                    <td>
                      {c.branches.length > 0 ? (
                        <div style={{ display: 'flex', gap: '0.25rem', flexWrap: 'wrap' }}>
                          {c.branches.map((bid) => (
                            <span key={bid} className="badge badge-warning" style={{ fontSize: '0.7rem' }}>
                              {franchises.find((f) => f.id === bid)?.name?.replace('KarachiXpress ', '') || bid}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span style={{ color: 'var(--color-text-muted)' }}>—</span>
                      )}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="action-btn action-seat"
                          style={{ background: 'var(--color-primary)' }}
                          onClick={() => setSelectedCustomer(c)}
                        >
                          History ({c.totalVisits})
                        </button>
                        {c.email && (
                          <button
                            type="button"
                            className="action-btn"
                            style={{ background: 'var(--subtle-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
                            onClick={() => handleSendResetEmail(c)}
                            title="Send password reset link"
                          >
                            Reset PW
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <AdminModal
        open={Boolean(selectedCustomer)}
        onClose={() => setSelectedCustomer(null)}
        title={selectedCustomer ? `${selectedCustomer.name || 'Customer'} — Booking History` : ''}
        subtitle={selectedCustomer ? `${selectedCustomer.email}${selectedCustomer.phone ? ` • ${selectedCustomer.phone}` : ''}` : ''}
        maxWidth="620px"
      >
        {selectedCustomer && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', maxHeight: '65vh', overflowY: 'auto' }}>
            <div>
              <h4 style={{ margin: '0 0 0.5rem', fontSize: '0.92rem' }}>Reservations ({selectedCustomer.matchedRes.length})</h4>
              {selectedCustomer.matchedRes.length === 0 ? (
                <p style={{ fontSize: '0.84rem', color: 'var(--color-text-muted)', margin: 0 }}>No reservations linked.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  {selectedCustomer.matchedRes.map((r) => (
                    <div key={r.id} style={{ padding: '0.7rem 0.85rem', borderRadius: '10px', border: '1px solid var(--color-border)', background: 'var(--subtle-bg)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>
                          {r.date} • {r.time} {r.endTime ? `– ${r.endTime}` : ''} ({r.partySize} Guests)
                        </div>
                        <div style={{ fontSize: '0.76rem', color: 'var(--color-text-muted)' }}>
                          {franchises.find((f) => f.id === r.franchiseId)?.name || r.franchiseId} • Ref: {r.bookingRef || r.id}
                          {r.table ? ` • T-${r.table}` : ''}
                        </div>
                      </div>
                      <span className={`badge ${['confirmed', 'seated', 'completed'].includes(r.status) ? 'badge-success' : r.status === 'cancelled' || r.status === 'declined' ? 'badge-error' : 'badge-warning'}`}>
                        {r.status === 'awaiting_payment' ? 'PAYMENT WAITING' : String(r.status || '').toUpperCase()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {selectedCustomer.matchedWait.length > 0 && (
              <div>
                <h4 style={{ margin: '0 0 0.5rem', fontSize: '0.92rem' }}>Walk-in Visits ({selectedCustomer.matchedWait.length})</h4>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  {selectedCustomer.matchedWait.map((w) => (
                    <div key={w.id} style={{ padding: '0.65rem 0.85rem', borderRadius: '10px', border: '1px solid var(--color-border)', background: 'var(--subtle-bg)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.4rem' }}>
                      <div style={{ fontSize: '0.84rem' }}>
                        <strong>{w.partySize} Guests</strong> — {franchises.find((f) => f.id === w.franchiseId)?.name || w.franchiseId}
                      </div>
                      <span className={`badge ${w.status === 'seated' ? 'badge-success' : 'badge-warning'}`}>{String(w.status || '').toUpperCase()}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </AdminModal>
    </div>
  );
}


