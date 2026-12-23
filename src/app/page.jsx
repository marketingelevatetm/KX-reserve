"use client";
import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { db, auth } from '../firebase';
import { collection, addDoc, serverTimestamp, query, where, getDocs, onSnapshot, updateDoc, doc, getDoc, setDoc } from 'firebase/firestore';
import { triggerReservationNotifications } from '../lib/notifications';
import { formatPhoneNumber } from '../lib/phoneUtils';
import { claimUnlinkedReservationsForUser } from '../lib/customerAccounts';
import { getTorontoDateStr, parseTorontoDateTimeMs, formatTorontoDate } from '../lib/timezone';
import { getRemainingSlotCapacity, doesReservationMatchFranchise } from '../lib/slotAvailability';
import { resolveBranchTimingPolicies } from '../lib/reservationPolicies';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  onAuthStateChanged,
  signOut
} from 'firebase/auth';
import Link from 'next/link';
import { Users, CreditCard, Clock, LogOut, MapPin, Calendar, ShieldCheck, Check, ChevronRight, Sparkles } from 'lucide-react';
import { loadStripe } from '@stripe/stripe-js';



export default function Home() {
  const router = useRouter();
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);

  // Auth Form State
  const [isLogin, setIsLogin] = useState(true);
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authName, setAuthName] = useState('');
  const [authPhone, setAuthPhone] = useState('');
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  const [policiesAccepted, setPoliciesAccepted] = useState(false);

  // Stripe Integration States
  const [stripeInstance, setStripeInstance] = useState(null);
  const [cardElement, setCardElement] = useState(null);
  const [stripeError, setStripeError] = useState('');
  const [clientSecret, setClientSecret] = useState('');

  // Booking Flow State
  const [step, setStep] = useState(0);
  const [loading, setLoading] = useState(false);
  const [showNoticeModal, setShowNoticeModal] = useState(false);
  const [activeWaitlist, setActiveWaitlist] = useState(null);
  const [availableSlots, setAvailableSlots] = useState([]);
  const [franchises, setFranchises] = useState([]);
  const [showRamadanBanner, setShowRamadanBanner] = useState(false);
  const [formData, setFormData] = useState({
    franchiseId: '',
    date: getTorontoDateStr(),
    bracket: '',
    partySize: 2,
    time: '',
    phone: '',
  });

  useEffect(() => {
    const unsubF = onSnapshot(collection(db, 'franchises'), snap => {
      const list = snap.docs.map(d => ({id: d.id, ...d.data()}));
      setFranchises(list);
      setFormData(prev => {
        if (!prev.franchiseId) return prev;
        const sel = list.find(f => f.id === prev.franchiseId);
        if (!sel || sel.disabled || sel.id === 'hq') {
          setStep(0);
          return { ...prev, franchiseId: '' };
        }
        return prev;
      });
    });

    const unsubC = onSnapshot(doc(db, 'ramadanConfig', 'global'), docSnap => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        const today = getTorontoDateStr();
        const isEnabled = data.enabled !== false;
        const inDateWindow = data.startDate && data.endDate && today >= data.startDate && today <= data.endDate;
        setShowRamadanBanner(Boolean(isEnabled && inDateWindow));
      } else {
        setShowRamadanBanner(true);
      }
    });

    return () => {
      unsubF();
      unsubC();
    };
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      if (u) {
        try {
          const userSnap = await getDoc(doc(db, 'users', u.uid));
          if (userSnap.exists() && userSnap.data().phone) {
            setFormData(prev => ({ ...prev, phone: userSnap.data().phone }));
          }
        } catch (e) {
          console.warn("Could not fetch user phone number:", e);
        }
      }
      setAuthLoading(false);
    });
    return () => unsub();
  }, []);



  useEffect(() => {
    if (!formData.bracket) return;
    const fetchSlots = async () => {
      const todayStr = getTorontoDateStr();
      const slotSnap = await getDocs(query(collection(db, 'slots'), where('date', '>=', todayStr)));
      const resSnap = await getDocs(query(collection(db, 'reservations'), where('date', '>=', todayStr)));

      const targetFranchise = franchises.find(f => f.id === formData.franchiseId);
      const activeBrackets = targetFranchise?.partyBrackets || [];

      const daySlots = [];
      slotSnap.forEach(docSnap => {
        const d = docSnap.data();
        if (doesReservationMatchFranchise(d, formData.franchiseId)) daySlots.push({ id: docSnap.id, ...d });
      });

      const dayRes = [];
      resSnap.forEach(docSnap => {
        const d = docSnap.data();
        if (doesReservationMatchFranchise(d, formData.franchiseId)) dayRes.push(d);
      });

      const groupedOptions = {};
      const nowMs = Date.now();
      
      daySlots.forEach(s => {
        const availability = getRemainingSlotCapacity({
          slot: s,
          reservations: dayRes,
          franchiseId: formData.franchiseId,
          bracketId: formData.bracket,
          brackets: activeBrackets
        });

        // Evaluate slot availability strictly in restaurant Toronto timezone (America/Toronto)
        const targetMs = parseTorontoDateTimeMs(s.date, s.time);
        const diffHours = (targetMs - nowMs) / (1000 * 60 * 60);

        if (diffHours >= 0) {
          if (!groupedOptions[s.date]) groupedOptions[s.date] = { available: [], blocked: [] };
          if (!availability.isBlockedByAdmin && availability.remaining > 0) {
            if (!groupedOptions[s.date].available.includes(s.time)) {
              groupedOptions[s.date].available.push(s.time);
            }
          } else {
            if (!groupedOptions[s.date].blocked.includes(s.time)) {
              groupedOptions[s.date].blocked.push(s.time);
            }
          }
        }
      });

      // Sort dates
      const sortedDates = Object.keys(groupedOptions).sort();
      const finalOptions = sortedDates.map(date => {
         const avail = groupedOptions[date].available.sort();
         const blocked = groupedOptions[date].blocked.filter(t => !avail.includes(t)).sort();
         return {
            date,
            times: avail,
            blockedTimes: blocked
         };
      });
      
      setAvailableSlots(finalOptions);
    };
    if (formData.franchiseId) fetchSlots();
  }, [formData.date, formData.bracket, formData.franchiseId, franchises]);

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

    if (confirm('Are you sure you want to cancel this request?')) {
      try {
        const resDoc = userReservations.find(r => r.id === id) || userHistory.find(r => r.id === id);
        if (resDoc?.paymentIntentId && resDoc?.paymentStatus === 'authorized') {
          // Release hold via API route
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
        await signInWithEmailAndPassword(auth, authEmail, authPassword);
      } else {
        const cleanPhone = authPhone ? formatPhoneNumber(authPhone) : '';
        const userCred = await createUserWithEmailAndPassword(auth, authEmail, authPassword);
        if (userCred.user) {
          await setDoc(doc(db, 'users', userCred.user.uid), {
            name: authName || authEmail.split('@')[0],
            email: authEmail.trim(),
            emailLower: authEmail.trim().toLowerCase(),
            phone: cleanPhone,
            createdAt: serverTimestamp()
          });
          await claimUnlinkedReservationsForUser(db, userCred.user.uid, authEmail.trim());
          if (cleanPhone) {
            setFormData(prev => ({ ...prev, phone: cleanPhone }));
          }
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
      setAuthNotice(`Password reset link sent to ${authEmail.trim()}. Please check your inbox and spam folder.`);
    } catch (err) {
      console.error(err);
      setAuthError(err.message.replace('Firebase:', ''));
    }
  };

  const handleNext = () => setStep(s => Math.min(4, s + 1));
  const handleBack = () => setStep(s => Math.max(0, s - 1));

  useEffect(() => {
    if (step !== 4) {
      if (cardElement) {
        cardElement.destroy();
        setCardElement(null);
      }
      return;
    }

    const initStripe = async () => {
      setStripeError('');
      const targetFranchise = franchises.find(f => f.id === formData.franchiseId);
      const pubKey = targetFranchise?.stripePublishableKey;
      if (!pubKey) {
        setStripeError('Online payment is not configured for this branch. Please contact support.');
        return;
      }

      try {
        const stripe = await loadStripe(pubKey);
        setStripeInstance(stripe);

        // Fetch client secret from our API route
        const activeBracketObj = (targetFranchise?.partyBrackets || []).find(b => b.id === formData.bracket);
        const price = activeBracketObj && activeBracketObj.advancePrice 
          ? activeBracketObj.advancePrice 
          : formData.partySize * 10;
        
        const res = await fetch('/api/create-payment-intent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            franchiseId: formData.franchiseId,
            amount: price * 100 // in cents
          })
        });
        
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Failed to initialize payment');
        }

        setClientSecret(data.clientSecret);

        const elements = stripe.elements();
        const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
        const card = elements.create('card', {
          hidePostalCode: true,
          style: {
            base: {
              color: isDark ? '#ffffff' : '#212529',
              fontFamily: 'Inter, system-ui, sans-serif',
              fontSmoothing: 'antialiased',
              fontSize: '16px',
              '::placeholder': { color: isDark ? '#aab7c4' : '#6c757d' }
            },
            invalid: { color: '#fa755a', iconColor: '#fa755a' }
          }
        });

        card.mount('#stripe-card-element');
        setCardElement(card);
      } catch (err) {
        console.error(err);
        setStripeError(err.message || 'Error initializing payment gateway');
      }
    };

    const timer = setTimeout(initStripe, 150);
    return () => {
      clearTimeout(timer);
      if (cardElement) {
        cardElement.destroy();
        setCardElement(null);
      }
    };
  }, [step, formData.franchiseId]);

  useEffect(() => {
    if (!cardElement) return;
    
    const updateCardStyle = () => {
      const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
      cardElement.update({
        style: {
          base: {
            color: isDark ? '#ffffff' : '#212529',
            '::placeholder': { color: isDark ? '#aab7c4' : '#6c757d' }
          }
        }
      });
    };

    // Update initially on mount
    updateCardStyle();

    const observer = new MutationObserver(updateCardStyle);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    return () => observer.disconnect();
  }, [cardElement]);

  const handleBook = async () => {
    if (loading) return;
    if (!policiesAccepted) return;
    if (!stripeInstance || !cardElement || !clientSecret) {
      alert("Payment gateway is not fully loaded. Please wait.");
      return;
    }

    setLoading(true);
    setStripeError('');

    try {
      const selectedTarget = franchises.find(f => f.id === formData.franchiseId);
      if (!selectedTarget || selectedTarget.disabled) {
        alert("This branch is currently disabled and not accepting online reservations. Please choose another branch.");
        setFormData(prev => ({ ...prev, franchiseId: '' }));
        setStep(0);
        setLoading(false);
        return;
      }

      // Live re-verification right before Stripe payment so simultaneous or edited full slots cannot overbook
      const liveSlotsSnap = await getDocs(query(collection(db, 'slots'), where('date', '==', formData.date)));
      const liveResSnap = await getDocs(query(collection(db, 'reservations'), where('date', '==', formData.date)));
      const liveDayRes = [];
      liveResSnap.forEach(dSnap => {
        const d = dSnap.data();
        if (doesReservationMatchFranchise(d, formData.franchiseId)) liveDayRes.push(d);
      });
      let matchingLiveSlot = null;
      liveSlotsSnap.forEach(sSnap => {
        const sd = { id: sSnap.id, ...sSnap.data() };
        if (sd.time === formData.time && doesReservationMatchFranchise(sd, formData.franchiseId)) {
          matchingLiveSlot = sd;
        }
      });
      const liveAvailability = getRemainingSlotCapacity({
        slot: matchingLiveSlot,
        reservations: liveDayRes,
        franchiseId: formData.franchiseId,
        bracketId: formData.bracket,
        brackets: selectedTarget?.partyBrackets || []
      });
      if (!matchingLiveSlot || liveAvailability.isBlockedByAdmin || liveAvailability.remaining <= 0) {
        alert("Sorry, this time slot just filled up or was updated by the restaurant. Please choose another available time.");
        setFormData(prev => ({ ...prev, time: '' }));
        setStep(2);
        setLoading(false);
        return;
      }

      const formattedPhone = formatPhoneNumber(formData.phone);

      // Confirm the card payment (creates authorization only)
      const result = await stripeInstance.confirmCardPayment(clientSecret, {
        payment_method: {
          card: cardElement,
          billing_details: {
            email: user.email,
            phone: formattedPhone,
            name: user.email.split('@')[0]
          }
        }
      });

      if (result.error) {
        setStripeError(result.error.message);
        setLoading(false);
        return;
      }

      if (result.paymentIntent && result.paymentIntent.status === 'requires_capture') {
        const bookingRef = `KX-${Math.random().toString(36).substr(2, 6).toUpperCase()}`;

        const targetFranchise = franchises.find(f => f.id === formData.franchiseId);
        const isAutoAccept = targetFranchise?.autoAcceptReservations || false;

        const resData = {
          ...formData,
          phone: formattedPhone,
          userId: user.uid,
          name: isLogin ? (user.displayName || user.email.split('@')[0]) : authName || user.email.split('@')[0],
          email: user.email,
          bookingRef,
          status: isAutoAccept ? 'confirmed' : 'pending',
          paymentStatus: 'authorized',
          paymentIntentId: result.paymentIntent.id,
          timestamp: serverTimestamp(),
        };

        // Write reservation to Firestore
        await addDoc(collection(db, 'reservations'), resData);
        
        // Save phone number to user doc in background
        setDoc(doc(db, 'users', user.uid), {
          name: isLogin ? (user.displayName || user.email.split('@')[0]) : authName || user.email.split('@')[0],
          email: user.email,
          phone: formattedPhone,
          updatedAt: serverTimestamp()
        }, { merge: true }).catch(err => console.warn("Failed updating user phone:", err));
        
        // Trigger Notifications non-blocking in background
        triggerReservationNotifications(resData, targetFranchise);

        // If auto-accept, trigger Stripe capture in background (do not block user redirect)
        if (isAutoAccept) {
          fetch('/api/capture-payment', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              paymentIntentId: result.paymentIntent.id,
              franchiseId: formData.franchiseId
            })
          }).catch(e => console.error("Auto-capture background failed: ", e));
        }

        const queryParams = new URLSearchParams({
          ref: bookingRef,
          date: formData.date,
          time: formData.time,
          partySize: formData.partySize.toString(),
          name: user.email.split('@')[0]
        }).toString();

        // Redirect immediately to confirmation page
        router.push(`/confirmation?${queryParams}&pending=${!isAutoAccept}`);
      } else {
        throw new Error("Payment was not authorized correctly. Status: " + result.paymentIntent?.status);
      }
    } catch (error) {
      console.error("Error booking reservation: ", error);
      alert("Error submitting request: " + error.message);
      setLoading(false);
    }
  };

  if (authLoading) return <div style={{ padding: '4rem', textAlign: 'center' }}>Loading...</div>;

  const formatTime12h = (timeStr) => {
    if (!timeStr || typeof timeStr !== 'string' || !timeStr.includes(':')) return timeStr;
    const [hStr, mStr] = timeStr.split(':');
    const h = parseInt(hStr, 10);
    if (Number.isNaN(h)) return timeStr;
    const period = h >= 12 ? 'PM' : 'AM';
    const hour12 = h % 12 === 0 ? 12 : h % 12;
    return `${hour12}:${mStr} ${period}`;
  };

  const enabledFranchises = franchises.filter(f => f.id !== 'hq' && !f.disabled);
  const selectedBranchObj = enabledFranchises.find(f => f.id === formData.franchiseId);

  const LeftHero = (
    <div className="reserve-showcase">
      <div className="reserve-showcase-inner">
        <div className="reserve-topbar">
          <div className="reserve-eyebrow-pill">
            <span className="reserve-eyebrow-dot" />
            <span>KarachiXpress Hospitality</span>
          </div>
          {user && (
            <button onClick={() => signOut(auth)} className="reserve-signout-btn" type="button">
              <LogOut size={15} /> Sign Out
            </button>
          )}
        </div>

        <div>
          <div className="reserve-hero-copy">
            <h2 className="reserve-display-title">The Karachi Table</h2>
            <p className="reserve-hero-subtitle">
              Reserve your evening of smoky charcoal grill, hand-ground spices, and warm hospitality at KarachiXpress.
            </p>
            <div className="reserve-pillars">
              <span className="reserve-pillar-chip"><Clock size={13} /> 90-Min Reserved Table</span>
              <span className="reserve-pillar-chip"><ShieldCheck size={13} /> Card Hold Security</span>
              <span className="reserve-pillar-chip"><Sparkles size={13} /> Real-Time Confirmation</span>
            </div>
          </div>

          {showRamadanBanner && (
            <div className="reserve-ramadan-card" style={{ marginTop: '1.75rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#fbbf24', fontWeight: 700, fontSize: '0.78rem', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                <span>🌙</span> Ramadan Special 2026
              </div>
              <h3 className="reserve-ramadan-title">Ramadan Iftar Buffet</h3>
              <p style={{ fontSize: '0.9rem', color: 'rgba(249,247,242,0.86)', lineHeight: 1.55, margin: '0 0 1rem' }}>
                Celebrate Ramadan with your family. Daily lavish Iftar buffet served fresh at sunset.
              </p>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.9rem', flexWrap: 'wrap' }}>
                <Link
                  href="/ramadan"
                  className="btn btn-primary"
                  style={{ background: 'linear-gradient(135deg, #f59e0b, #d97706)', color: 'white', fontWeight: 700, padding: '0.65rem 1.2rem', borderRadius: '10px', textDecoration: 'none', fontSize: '0.88rem' }}
                >
                  Reserve For Ramadan Buffet →
                </Link>
                <span style={{ fontSize: '0.8rem', color: '#fbbf24', fontWeight: 600 }}>Limited Seats • Iftar Buffet</span>
              </div>
            </div>
          )}
        </div>

        <div className="reserve-story-card">
          <h3 className="reserve-story-title">Experience Authentic Spice</h3>
          <p style={{ fontSize: '0.94rem', color: 'rgba(249, 247, 242, 0.82)', lineHeight: 1.6, margin: 0 }}>
            Join us at the table where tradition meets culinary craft — sizzling seekh kababs, slow-simmered nihari, and aromatic biryanis prepared fresh to order.
          </p>
          <div className="reserve-metrics">
            <div>
              <div className="reserve-metric-value">100+</div>
              <div className="reserve-metric-label">Signature Dishes</div>
            </div>
            <div>
              <div className="reserve-metric-value">5★</div>
              <div className="reserve-metric-label">Guest Rating</div>
            </div>
            <div>
              <div className="reserve-metric-value">{enabledFranchises.length}</div>
              <div className="reserve-metric-label">Locations</div>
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
                    {isLogin ? 'Welcome Back' : 'Create Guest Account'}
                  </h3>
                  <p className="reserve-step-caption" style={{ marginBottom: 0 }}>
                    Sign in to select your branch, time slot, and secure your table hold.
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
                    <span>{isLogin ? 'Sign In & Continue' : 'Create Account & Continue'}</span>
                    <ChevronRight size={17} />
                  </button>
                </form>

                <div className="reserve-security-note">
                  <ShieldCheck size={14} color="var(--color-primary)" />
                  <span>Protected hold authorization • Deposit applied to final bill</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const renderStep = () => {
    switch (step) {
      case 0:
        return (
          <div className="animate-fade-in">
            <h3 className="reserve-step-heading">Choose Your Branch</h3>
            <p className="reserve-step-caption">Select the KarachiXpress dining room you would like to visit.</p>
            {franchises.length === 0 ? (
              <p style={{ color: 'var(--color-text-muted)', fontSize: '0.9rem' }}>Loading branches...</p>
            ) : enabledFranchises.length === 0 ? (
              <div style={{ padding: '1.25rem', borderRadius: '12px', border: '1px dashed var(--color-border)', color: 'var(--color-text-muted)', fontSize: '0.9rem', textAlign: 'center' }}>
                No branches are currently accepting online reservations. Please check back shortly.
              </div>
            ) : (
              <div className="branch-grid">
                {enabledFranchises.map(f => {
                  const isSelected = formData.franchiseId === f.id;
                  return (
                    <button
                      type="button"
                      key={f.id}
                      className={`branch-option ${isSelected ? 'selected' : ''}`}
                      onClick={() => setFormData({ ...formData, franchiseId: f.id })}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', minWidth: 0 }}>
                        <div className="branch-icon-badge">
                          <MapPin size={18} />
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 700, fontSize: '1rem', color: 'var(--color-text)' }}>{f.name}</div>
                          <div style={{ fontSize: '0.82rem', color: 'var(--color-text-muted)', marginTop: '0.15rem' }}>{f.location}</div>
                        </div>
                      </div>
                      <div className="branch-check-badge">
                        {isSelected ? <Check size={14} /> : <ChevronRight size={14} />}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      case 1: {
        const targetFranchise = franchises.find(f => f.id === formData.franchiseId);
        const activeBrackets = targetFranchise?.partyBrackets || [
          { id: 'small', name: 'Small Group', minSize: 2, maxSize: 5, advancePrice: null },
          { id: 'large', name: 'Large Group', minSize: 5, maxSize: 10, advancePrice: null }
        ];

        const activeBracketObj = activeBrackets.find(b => b.id === formData.bracket) || activeBrackets[0];
        const optionsArray = [];
        if (activeBracketObj) {
          for (let i = Number(activeBracketObj.minSize); i <= Number(activeBracketObj.maxSize); i++) {
            optionsArray.push(i);
          }
        }

        return (
          <div className="animate-fade-in">
            <h3 className="reserve-step-heading">Party Size</h3>
            <p className="reserve-step-caption">Select a seating group so we can allocate the right table setup.</p>
            <div className="bracket-selector" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '0.85rem' }}>
              {activeBrackets.map(b => {
                const isSelected = formData.bracket === b.id;
                return (
                  <div
                    key={b.id}
                    className={`bracket-card ${isSelected ? 'selected' : ''}`}
                    onClick={() => setFormData({ ...formData, bracket: b.id, partySize: Number(b.minSize) })}
                    style={{ margin: 0, padding: '1.2rem 1rem', borderRadius: '14px' }}
                  >
                    <Users size={26} color={isSelected ? 'var(--color-primary)' : 'var(--color-text-muted)'} />
                    <div className="bracket-title" style={{ fontSize: '1.05rem', marginTop: '0.5rem' }}>{b.name}</div>
                    <div className="bracket-desc">{b.minSize} - {b.maxSize} guests</div>
                    <div style={{ fontSize: '0.74rem', color: isSelected ? 'var(--color-primary)' : 'var(--color-text-muted)', marginTop: '0.35rem', fontWeight: 600 }}>
                      {b.advancePrice ? `$${b.advancePrice} CAD hold` : '$10 CAD / guest hold'}
                    </div>
                  </div>
                );
              })}
            </div>

            {formData.bracket && activeBracketObj && (
              <div className="form-group" style={{ marginTop: '1.35rem', marginBottom: 0 }}>
                <label className="form-label">Exact Guest Count (Include Children Above 3 Years)</label>
                <select
                  className="form-control"
                  value={formData.partySize}
                  onChange={(e) => setFormData({ ...formData, partySize: parseInt(e.target.value, 10) })}
                >
                  {optionsArray.map(n => <option key={n} value={n}>{n} Guests</option>)}
                </select>
                <p style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)', marginTop: '0.45rem', marginBottom: 0, lineHeight: 1.45 }}>
                  Please count children above 3 years old as guests so we allocate accurate seating and table space for your entire party.
                </p>
              </div>
            )}
          </div>
        );
      }
      case 2: {
        const activeDateGroup = availableSlots.find(s => s.date === formData.date) || availableSlots[0];
        return (
          <div className="animate-fade-in">
            <h3 className="reserve-step-heading">Date & Time</h3>
            <p className="reserve-step-caption">Requests are reviewed by our host desk. All times are in Toronto time (ET) and reserve your table for 90 minutes.</p>

            {availableSlots.length > 0 ? (
              <>
                <div className="date-strip">
                  {availableSlots.map(slotGroup => {
                    const isDateActive = activeDateGroup?.date === slotGroup.date;
                    return (
                      <button
                        type="button"
                        key={slotGroup.date}
                        className={`date-chip ${isDateActive ? 'selected' : ''}`}
                        onClick={() => setFormData({
                          ...formData,
                          date: slotGroup.date,
                          time: slotGroup.times.includes(formData.time) ? formData.time : ''
                        })}
                      >
                        <span className="date-chip-day">{formatTorontoDate(slotGroup.date, { weekday: 'short' })}</span>
                        <span className="date-chip-num">{formatTorontoDate(slotGroup.date, { day: 'numeric' })}</span>
                        <span className="date-chip-month">{formatTorontoDate(slotGroup.date, { month: 'short' })}</span>
                      </button>
                    );
                  })}
                </div>

                {activeDateGroup && (
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                      <span style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                        Available Times ({activeDateGroup.times.length})
                      </span>
                      <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>
                        {formatTorontoDate(activeDateGroup.date, { weekday: 'long', month: 'short', day: 'numeric' })}
                      </span>
                    </div>
                    <div className="time-slot-grid">
                      {[...activeDateGroup.times, ...(activeDateGroup.blockedTimes || [])].sort().map(t => {
                        const isBlocked = (activeDateGroup.blockedTimes || []).includes(t);
                        const isSelected = !isBlocked && formData.date === activeDateGroup.date && formData.time === t;
                        return (
                          <button
                            type="button"
                            key={t}
                            disabled={isBlocked}
                            aria-disabled={isBlocked}
                            title={isBlocked ? 'This timeslot is currently unavailable' : `Select ${formatTime12h(t)}`}
                            className={`time-slot-pill ${isSelected ? 'selected' : ''}`}
                            style={isBlocked ? { opacity: 0.38, cursor: 'not-allowed', textDecoration: 'line-through' } : undefined}
                            onClick={() => {
                              if (!isBlocked) setFormData({ ...formData, date: activeDateGroup.date, time: t });
                            }}
                          >
                            {formatTime12h(t)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div style={{ color: 'var(--color-text-muted)', padding: '1.25rem', borderRadius: '12px', border: '1px dashed var(--color-border)', textAlign: 'center', fontSize: '0.9rem' }}>
                No upcoming slots available for this branch right now.
              </div>
            )}
          </div>
        );
      }
      case 3:
        return (
          <div className="animate-fade-in">
            <h3 className="reserve-step-heading">Contact Details</h3>
            <p className="reserve-step-caption">We will send live table approval updates via email and SMS.</p>
            <div className="form-group">
              <label className="form-label">Account Email</label>
              <input type="email" className="form-control" disabled value={user.email} style={{ opacity: 0.72 }} />
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Mobile Number (Required for SMS Updates)</label>
              <input
                type="tel"
                className="form-control"
                placeholder="+1 (416) 123-4567"
                value={formData.phone}
                onChange={e => setFormData({ ...formData, phone: e.target.value })}
                onBlur={e => setFormData({ ...formData, phone: formatPhoneNumber(e.target.value) })}
              />
            </div>
          </div>
        );
      case 4: {
        const targetFranchise = franchises.find(f => f.id === formData.franchiseId);
        const activeBrackets = targetFranchise?.partyBrackets || [];
        const activeBracketObj = activeBrackets.find(b => b.id === formData.bracket) || null;
        const showCustomAdvance = activeBracketObj && activeBracketObj.advancePrice;

        const hqData = franchises.find(f => f.id === 'hq');
        const globalLinks = hqData?.globalLinks || { terms: '#', policies: '#', cancel: '#' };

        return (
          <div className="animate-fade-in">
            <h3 className="reserve-step-heading">Review & Authorize</h3>
            <p className="reserve-step-caption">Verify your booking summary and authorize the refundable deposit hold.</p>

            <div className="payment-box" style={{ borderRadius: '14px', padding: '1.15rem 1.25rem', marginBottom: '1rem' }}>
              <h4 style={{ margin: '0 0 0.85rem', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.95rem', fontWeight: 700 }}>
                <Clock size={17} color="var(--color-primary)" /> Reservation Summary
              </h4>
              {targetFranchise && (
                <div className="payment-row"><span>Branch</span> <strong>{targetFranchise.name}</strong></div>
              )}
              <div className="payment-row">
                <span>Date & Time</span>
                <strong>{formData.date} at {formatTime12h(formData.time)}</strong>
              </div>
              <div className="payment-row"><span>Party Size</span> <strong>{formData.partySize} Guests</strong></div>
              <div className="payment-row"><span>Guest Account</span> <strong style={{ wordBreak: 'break-all' }}>{user.email}</strong></div>

              <div className="payment-total" style={{ marginTop: '0.85rem', paddingTop: '0.85rem' }}>
                <span>Hold Deposit {showCustomAdvance ? `(${activeBracketObj.name})` : '($10/person)'}</span>
                <span>${showCustomAdvance ? activeBracketObj.advancePrice : formData.partySize * 10} CAD</span>
              </div>
            </div>

            <div className="payment-box" style={{ background: 'rgba(212, 175, 55, 0.08)', borderColor: 'rgba(212, 175, 55, 0.45)', borderRadius: '14px', padding: '1.15rem 1.25rem', marginBottom: '0.5rem' }}>
              <h4 style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', margin: '0 0 0.4rem', color: 'var(--color-text)', fontSize: '0.95rem', fontWeight: 700 }}>
                <CreditCard size={17} color="#d4af37" /> Credit Card Authorization
              </h4>
              <p style={{ fontSize: '0.82rem', color: 'var(--color-text-muted)', margin: '0 0 0.9rem', lineHeight: 1.5 }}>
                Your card is pre-authorized now. The hold only captures once staff confirms and assigns your table.
              </p>

              <div className="form-group" style={{ marginBottom: '0.5rem' }}>
                <div id="stripe-card-element" className="stripe-frame"></div>
                {stripeError && <div style={{ color: 'var(--color-error)', fontSize: '0.84rem', marginTop: '0.5rem' }}>{stripeError}</div>}
              </div>

              <div className="policy-check-card" style={{ marginBottom: 0 }}>
                <input
                  type="checkbox"
                  checked={policiesAccepted}
                  onChange={e => setPoliciesAccepted(e.target.checked)}
                  style={{ marginTop: '0.2rem', width: '1.15rem', height: '1.15rem', accentColor: 'var(--color-primary)', cursor: 'pointer', flexShrink: 0 }}
                  id="policy-checkbox"
                />
                <label htmlFor="policy-checkbox" style={{ fontSize: '0.82rem', color: 'var(--color-text)', lineHeight: 1.5, cursor: 'pointer' }}>
                  I understand that my credit card will be charged upon submitting the reservation request and agree to the <a href={globalLinks.terms || '#'} target="_blank" rel="noreferrer" style={{ color: 'var(--color-primary)', textDecoration: 'underline' }}>Terms and Conditions</a>, <a href={globalLinks.policies || '#'} target="_blank" rel="noreferrer" style={{ color: 'var(--color-primary)', textDecoration: 'underline' }}>Restaurant Policies</a>, and <a href={globalLinks.cancel || '#'} target="_blank" rel="noreferrer" style={{ color: 'var(--color-primary)', textDecoration: 'underline' }}>Cancellation Policy</a>.
                </label>
              </div>
            </div>
          </div>
        );
      }
    }
  };

  const isNextDisabled = () => {
    if (step === 0) return !formData.franchiseId;
    if (step === 1) return !formData.bracket;
    if (step === 2) return !formData.time;
    if (step === 3) return !formData.phone;
    return false;
  };

  const stepLabels = ['Branch', 'Guests', 'Schedule', 'Contact', 'Confirm'];

  return (
    <div className="reserve-shell">
      {LeftHero}
      <div className="reserve-panel">
        <div className="concierge-container animate-fade-in">
          <div className="concierge-bezel">
            <div className="concierge-card">
              <div className="step-rail" role="navigation" aria-label="Reservation steps">
                {stepLabels.map((label, s) => {
                  const isActive = s === step;
                  const isCompleted = s < step;
                  return (
                    <button
                      type="button"
                      key={label}
                      disabled={!isCompleted || loading}
                      onClick={() => { if (isCompleted && !loading) setStep(s); }}
                      className={`step-pill ${isActive ? 'active' : ''} ${isCompleted ? 'completed clickable' : ''}`}
                    >
                      <span className="step-pill-num">
                        {isCompleted ? <Check size={12} /> : s + 1}
                      </span>
                      <span className="step-pill-label">{label}</span>
                    </button>
                  );
                })}
              </div>

              {(step > 0 && (selectedBranchObj || formData.time || step > 1)) && (
                <div className="summary-pill-bar">
                  {selectedBranchObj && (
                    <span className="summary-chip">
                      <MapPin size={12} color="var(--color-primary)" />
                      {selectedBranchObj.name}
                    </span>
                  )}
                  {step > 1 && formData.partySize && (
                    <span className="summary-chip">
                      <Users size={12} color="var(--color-primary)" />
                      {formData.partySize} Guests
                    </span>
                  )}
                  {step > 2 && formData.date && formData.time && (
                    <span className="summary-chip">
                      <Calendar size={12} color="var(--color-primary)" />
                      {formatTorontoDate(formData.date, { month: 'short', day: 'numeric' })} • {formatTime12h(formData.time)}
                    </span>
                  )}
                </div>
              )}

              {renderStep()}

              <div className="nav-buttons" style={{ marginTop: '1.5rem', paddingTop: '1.15rem', borderTop: '1px solid var(--color-border)' }}>
                {step > 0 ? (
                  <button type="button" className="btn btn-outline" onClick={handleBack} disabled={loading} style={{ borderRadius: '11px' }}>
                    Back
                  </button>
                ) : <div />}

                {step < 4 ? (
                  <button type="button" className="btn btn-primary" onClick={handleNext} disabled={isNextDisabled()} style={{ borderRadius: '11px' }}>
                    <span>Continue</span>
                    <ChevronRight size={17} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      if (loading) return;
                      setShowNoticeModal(true);
                    }}
                    disabled={loading || !policiesAccepted || !stripeInstance || !cardElement || !clientSecret}
                    style={{ borderRadius: '11px', fontWeight: 700 }}
                  >
                    {loading ? 'Processing...' : 'Authorize & Submit Request'}
                  </button>
                )}
              </div>

              <div className="reserve-security-note">
                <ShieldCheck size={14} color="var(--color-primary)" />
                <span>Deposit applies toward your final food bill</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Important Reservation Information Modal */}
      {showNoticeModal && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.78)',
          backdropFilter: 'blur(4px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 99999,
          padding: '1rem'
        }}>
          <div className="animate-fade-in" style={{
            background: 'var(--color-surface, #ffffff)',
            color: 'var(--color-text, #1a1a1a)',
            borderRadius: '12px',
            border: '1px solid var(--color-border, #e5e7eb)',
            maxWidth: '560px',
            width: '100%',
            maxHeight: '90vh',
            overflowY: 'auto',
            padding: '2rem 1.75rem',
            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.4)'
          }}>
            <h3 style={{
              fontSize: '1.4rem',
              fontWeight: 800,
              color: 'var(--color-primary, #D32F2F)',
              marginBottom: '1rem',
              letterSpacing: '-0.02em',
              textAlign: 'center'
            }}>
              Important Reservation Information
            </h3>

            <p style={{
              fontSize: '0.95rem',
              lineHeight: 1.6,
              color: 'var(--color-text)',
              marginBottom: '1.25rem'
            }}>
              We look forward to welcoming you! To ensure a pleasant experience for all our guests, please review the following before booking.
            </p>

            <div style={{
              background: 'rgba(211, 47, 47, 0.05)',
              border: '1px solid rgba(211, 47, 47, 0.2)',
              borderRadius: '8px',
              padding: '1.25rem',
              marginBottom: '1.5rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.9rem'
            }}>
              <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.55 }}>
                <strong>Grace Period:</strong> We kindly request that your party arrive on time. A 10-minute grace period is provided, after which your reservation will be treated as a walk-in. Seating will then be subject to table availability and the existing waiting list.
              </p>
              <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.55 }}>
                <strong>Table Time:</strong> Your table is reserved for 90 minutes, starting from your scheduled reservation time, regardless of guest arrival times. Unfortunately, extensions are not possible, as the same table is reserved for another party afterward. We appreciate your understanding in helping us honour everyone's reservation.
              </p>
              <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.55 }}>
                <strong>Group Arrival:</strong> We encourage your entire party to arrive together to make the most of your reserved time.
              </p>
              <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.55 }}>
                <strong>Reservation Deposit:</strong> Your deposit will be applied toward your final food bill.
              </p>
              <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.55 }}>
                <strong>Gratuity:</strong> A 15% gratuity applies to parties of 5 or more.
              </p>
            </div>

            <p style={{
              fontSize: '0.95rem',
              fontWeight: 600,
              color: 'var(--color-text)',
              textAlign: 'center',
              marginBottom: '1.75rem'
            }}>
              Thank you for your cooperation. We look forward to welcoming you!
            </p>

            <div style={{
              display: 'flex',
              gap: '1rem',
              justifyContent: 'flex-end',
              flexWrap: 'wrap'
            }}>
              <button 
                type="button" 
                className="btn btn-outline" 
                onClick={() => setShowNoticeModal(false)}
                disabled={loading}
                style={{ flex: '1 1 120px' }}
              >
                Review Booking
              </button>
              <button 
                type="button" 
                className="btn btn-primary" 
                onClick={() => {
                  setShowNoticeModal(false);
                  handleBook();
                }}
                disabled={loading}
                style={{ flex: '2 1 180px', fontWeight: 700 }}
              >
                {loading ? 'Processing...' : 'Accept & Place Order'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
