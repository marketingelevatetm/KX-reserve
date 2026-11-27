"use client";
import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { db, auth } from '../firebase';
import { collection, addDoc, serverTimestamp, query, where, getDocs, onSnapshot, updateDoc, doc, getDoc, setDoc } from 'firebase/firestore';
import { triggerReservationNotifications } from '../lib/notifications';
import { formatPhoneNumber } from '../lib/phoneUtils';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut
} from 'firebase/auth';
import Link from 'next/link';
import { Users, User, CreditCard, Clock, LogOut } from 'lucide-react';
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
  const [authError, setAuthError] = useState('');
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
    date: new Date().toISOString().split('T')[0],
    bracket: '',
    partySize: 2,
    time: '',
    phone: '',
  });

  useEffect(() => {
    const unsubF = onSnapshot(collection(db, 'franchises'), snap => {
      setFranchises(snap.docs.map(d => ({id: d.id, ...d.data()})));
    });

    const unsubC = onSnapshot(doc(db, 'ramadanConfig', 'global'), docSnap => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        const today = new Date().toISOString().split('T')[0];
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
      const todayStr = new Date().toISOString().split('T')[0];
      const slotSnap = await getDocs(query(collection(db, 'slots'), where('date', '>=', todayStr)));
      const resSnap = await getDocs(query(collection(db, 'reservations'), where('date', '>=', todayStr)));

      const daySlots = [];
      slotSnap.forEach(doc => {
        const d = doc.data();
        if (d.franchiseId === formData.franchiseId || d.franchiseId === 'hq' || d.franchiseId === 'all' || !d.franchiseId) daySlots.push({ id: doc.id, ...d });
      });

      const dayRes = [];
      resSnap.forEach(doc => {
        const d = doc.data();
        if (d.status === 'confirmed' && (d.franchiseId === formData.franchiseId || d.franchiseId === 'hq' || d.franchiseId === 'all' || !d.franchiseId)) dayRes.push(d);
      });

      const groupedOptions = {};
      const nowMs = Date.now();
      
      daySlots.forEach(s => {
        let cap = 0;
        if (s.capacities && s.capacities[formData.bracket] !== undefined) {
          cap = s.capacities[formData.bracket];
        } else {
          // Fallback legacy support
          if (formData.bracket === 'small') cap = s.capSmall || 0;
          else if (formData.bracket === 'large') cap = s.capLarge || 0;
        }

        const booked = dayRes
          .filter(r => r.time === s.time && r.date === s.date && r.bracket === formData.bracket)
          .reduce((acc, r) => acc + ((Array.isArray(r.tables) && r.tables.length > 1) ? r.tables.length : 1), 0);

        // Time rule evaluation
        const targetDateStr = `${s.date}T${s.time}:00`;
        const targetMs = new Date(targetDateStr).getTime();
        const diffHours = (targetMs - nowMs) / (1000 * 60 * 60);

        if (cap - booked > 0 && diffHours >= 0) {
          if (!groupedOptions[s.date]) groupedOptions[s.date] = [];
          groupedOptions[s.date].push(s.time);
        }
      });

      // Sort dates
      const sortedDates = Object.keys(groupedOptions).sort();
      const finalOptions = sortedDates.map(date => {
         return {
            date,
            times: groupedOptions[date].sort()
         };
      });
      
      setAvailableSlots(finalOptions);
    };
    if (formData.franchiseId) fetchSlots();
  }, [formData.date, formData.bracket, formData.franchiseId]);

  const handleCancelReservation = async (id, targetDate, targetTime) => {
    const targetMs = new Date(`${targetDate}T${targetTime}:00`).getTime();
    const diffHours = (targetMs - Date.now()) / (1000 * 60 * 60);
    
    if (diffHours < 4) {
      return alert("Sorry! Cancellations must occur at least 4 hours before the reserved time block dynamically representing structural constraints.");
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
        <h2 className="hero-title" style={{ textAlign: 'left', fontSize: '4.5rem', lineHeight: 1.1, margin: 0 }}>The Karachi Table</h2>
        <p className="hero-subtitle" style={{ textAlign: 'left', margin: 0, fontSize: '1.4rem', maxWidth: '400px', marginTop: '1rem' }}>Reserve Your Feast with KarachiXpress</p>

        {/* Big Ramadan Buffet Hero CTA */}
        {showRamadanBanner && (
          <div style={{ marginTop: '2.5rem', background: 'linear-gradient(135deg, rgba(245, 158, 11, 0.2), rgba(0, 0, 0, 0.75))', padding: '1.75rem', borderRadius: '1.25rem', backdropFilter: 'blur(12px)', border: '1.5px solid rgba(245, 158, 11, 0.4)', maxWidth: '520px', textAlign: 'left' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#f59e0b', fontWeight: 700, fontSize: '0.9rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              <span>🌙</span> Ramadan Special 2026
            </div>
            <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '2.2rem', fontWeight: 300, color: '#f59e0b', margin: '0.5rem 0', lineHeight: 1.1, letterSpacing: '1.2px' }}>Ramadan Iftar Buffet</h3>
            <p style={{ fontSize: '0.95rem', color: '#e0e0e0', lineHeight: 1.5, marginBottom: '1.25rem' }}>
              Celebrate Ramadan with your family. Daily lavish Iftar buffet at exact sunset. Seats are limited!
            </p>
            <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
              <Link href="/ramadan" className="btn btn-primary" style={{ background: 'linear-gradient(135deg, #f59e0b, #d97706)', color: 'white', fontWeight: 700, padding: '0.75rem 1.5rem', borderRadius: 'var(--radius-md)', textDecoration: 'none' }}>
                Reserve For Ramadan Buffet →
              </Link>
              <span style={{ fontSize: '0.85rem', color: '#f59e0b', fontWeight: 600 }}>Limited Seats • Iftar Buffet</span>
            </div>
          </div>
        )}

        <div style={{ marginTop: '2rem', textAlign: 'left', background: 'rgba(0,0,0,0.6)', padding: '2rem', borderRadius: '1rem', backdropFilter: 'blur(10px)', border: '1px solid rgba(255,255,255,0.1)', maxWidth: '520px' }}>
          <h3 style={{ fontWeight: 300, fontFamily: 'var(--font-display)', fontSize: '2rem', color: 'var(--color-primary)', marginBottom: '1rem', letterSpacing: '1.2px' }}>Experience Authentic Spice</h3>
          <p style={{ fontSize: '1.05rem', color: '#e0e0e0', lineHeight: 1.6, marginBottom: '1.5rem' }}>
            Join us at the table where tradition meets modern culinary excellence. Relish in the fiery hand-ground spices, smoky charcoal BBQ, and rich curries directly imported from the bustling streets of Karachi to your plate.
          </p>
          <div style={{ display: 'flex', gap: '2.5rem' }}>
            <div>
              <div style={{ fontSize: '2rem', fontWeight: 'bold', color: 'white' }}>100+</div>
              <div style={{ fontSize: '0.9rem', color: 'var(--color-primary)', textTransform: 'uppercase', fontWeight: 600 }}>Signature Dishes</div>
            </div>
            <div>
              <div style={{ fontSize: '2rem', fontWeight: 'bold', color: 'white' }}>5★</div>
              <div style={{ fontSize: '0.9rem', color: 'var(--color-primary)', textTransform: 'uppercase', fontWeight: 600 }}>Customer Rating</div>
            </div>
          </div>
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
                {isLogin ? 'Sign In' : 'Create Account'}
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
                  {isLogin ? 'Sign In & Book' : 'Create Account'}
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

  const renderStep = () => {
    switch (step) {
      case 0:
        return (
          <div className="animate-fade-in">
             <h3 className="title-primary" style={{ fontSize: '1.8rem', letterSpacing: '1.2px', marginBottom: '1.5rem' }}>Select Branch</h3>
             {franchises.length === 0 ? <p style={{color:'var(--color-text-muted)'}}>Loading branches...</p> : (
               <div style={{display:'grid', gap:'1rem'}}>
                  {franchises.map(f => (
                    <button key={f.id} className={`btn ${formData.franchiseId === f.id ? 'btn-primary' : 'btn-outline'}`} style={{textAlign:'left', padding:'1rem', justifyContent: "left"}} onClick={()=>setFormData({...formData, franchiseId: f.id})}>
                      <strong>{f.name}</strong><br/><small style={{opacity:0.8}}>{f.location}</small>
                    </button>
                  ))}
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
            <h3 className="title-primary" style={{ fontSize: '1.5rem', marginBottom: '1.5rem' }}>Select Party Size</h3>
            <div className="bracket-selector" style={{display: 'flex', flexWrap: 'wrap', gap: '1rem'}}>
              {activeBrackets.map(b => (
                <div
                  key={b.id}
                  className={`bracket-card ${formData.bracket === b.id ? 'selected' : ''}`}
                  onClick={() => setFormData({ ...formData, bracket: b.id, partySize: Number(b.minSize) })}
                  style={{flex: '1 1 200px'}}
                >
                  <Users size={32} color={formData.bracket === b.id ? 'var(--color-primary)' : 'var(--color-text-muted)'} />
                  <div className="bracket-title">{b.name}</div>
                  <div className="bracket-desc">{b.minSize} - {b.maxSize} people</div>
                </div>
              ))}
            </div>

            {formData.bracket && activeBracketObj && (
              <div className="form-group" style={{marginTop: '2rem'}}>
                <label className="form-label">Exact Party Size</label>
                <select
                  className="form-control"
                  value={formData.partySize}
                  onChange={(e) => setFormData({ ...formData, partySize: parseInt(e.target.value) })}
                >
                  {optionsArray.map(n => <option key={n} value={n}>{n} Guests</option>)}
                </select>
              </div>
            )}
          </div>
        );
      }
      case 2:
        return (
          <div className="animate-fade-in">
            <h3 className="title-primary" style={{ fontSize: '1.5rem', marginBottom: '1.5rem' }}>Select Date & Time</h3>
            <p style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', marginBottom: '1.5rem' }}>Note: Your request will be reviewed by our staff. Approvals block table inventory.</p>
            
            <div style={{display: 'flex', flexDirection: 'column', gap: '1.5rem', maxHeight: '400px', overflowY: 'auto', paddingRight: '0.5rem'}}>
              {availableSlots.length > 0 ? availableSlots.map(slotGroup => (
                <div key={slotGroup.date} style={{background: 'var(--color-surface)', padding: '1rem', borderRadius: '8px', border: '1px solid var(--color-border)'}}>
                  <div style={{fontWeight: 700, marginBottom: '1rem', fontSize: '1.1rem', color: 'var(--color-primary)'}}>
                    {new Date(slotGroup.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
                  </div>
                  <div className="time-slots">
                    {slotGroup.times.map(t => {
                      const isSelected = formData.date === slotGroup.date && formData.time === t;
                      return (
                        <button
                          key={t}
                          className={`time-slot ${isSelected ? 'selected' : ''}`}
                          onClick={() => setFormData({ ...formData, date: slotGroup.date, time: t })}
                        >
                          {t}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )) : (
                <div style={{ color: 'var(--color-text-muted)' }}>No upcoming slots available.</div>
              )}
            </div>
          </div>
        );
      case 3:
        return (
          <div className="animate-fade-in">
            <h3 className="title-primary" style={{ fontSize: '1.5rem', marginBottom: '1.5rem' }}>Contact Details</h3>
            <div className="form-group">
              <label className="form-label">Account Email</label>
              <input type="email" className="form-control" disabled value={user.email} style={{ opacity: 0.7, background: 'var(--color-surface)' }} />
            </div>
            <div className="form-group">
              <label className="form-label">Phone Number (Required)</label>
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
            <h3 className="title-primary" style={{ fontSize: '1.5rem', letterSpacing: '1.2px', marginBottom: '1.5rem' }}>Review Request</h3>

            <div className="payment-box">
              <h4 style={{ marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}><Clock size={20} /> Reservation Request</h4>
              <div className="payment-row"><span>Date:</span> <strong>{formData.date} at {formData.time}</strong></div>
              <div className="payment-row"><span>Party Size:</span> <strong>{formData.partySize} Guests</strong></div>
              <div className="payment-row"><span>Guest Account:</span> <strong>{user.email}</strong></div>

              <div className="payment-total">
                <span>Hold Deposit {showCustomAdvance ? `(${activeBracketObj.name})` : `($10/person)`}:</span>
                <span>${showCustomAdvance ? activeBracketObj.advancePrice : formData.partySize * 10} CAD</span>
              </div>
            </div>

            <div className="payment-box" style={{ background: 'rgba(212, 175, 55, 0.1)', borderColor: 'var(--color-secondary)' }}>
              <h4 style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem', color: 'var(--color-text)' }}>
                <CreditCard size={20} /> Credit Card Authorization
              </h4>
              <p style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', marginBottom: '1rem' }}>
                Your card will be authorized now. The final charge confirms ONLY when staff accepts and assigns your table.
              </p>
              
              <div className="form-group" style={{ marginBottom: '1rem' }}>
                <div id="stripe-card-element" style={{
                  padding: '0.75rem', 
                  border: '1px solid var(--color-border)', 
                  borderRadius: '6px', 
                  background: 'var(--color-surface)',
                  color: 'white'
                }}></div>
                {stripeError && <div style={{ color: 'var(--color-error)', fontSize: '0.85rem', marginTop: '0.5rem' }}>{stripeError}</div>}
              </div>

              <div style={{marginTop: '1.5rem', marginBottom: '1rem', background: 'var(--color-background)', padding: '1rem', borderRadius: '8px', border: '1px solid var(--color-border)', display: 'flex', alignItems: 'flex-start', gap: '0.75rem'}}>
                <input 
                  type="checkbox" 
                  checked={policiesAccepted} 
                  onChange={e => setPoliciesAccepted(e.target.checked)} 
                  style={{marginTop: '0.25rem', width: '1.2rem', height: '1.2rem', accentColor: 'var(--color-primary)', cursor: 'pointer'}} 
                  id="policy-checkbox"
                />
                <label htmlFor="policy-checkbox" style={{fontSize: '0.85rem', color: 'var(--color-text)', lineHeight: 1.5, cursor: 'pointer'}}>
                  I understand that my credit card will be charged upon submitting the reservation request and agree to the <a href={globalLinks.terms || '#'} target="_blank" style={{color: 'var(--color-primary)', textDecoration: 'underline'}}>Terms and Conditions</a>, <a href={globalLinks.policies || '#'} target="_blank" style={{color: 'var(--color-primary)', textDecoration: 'underline'}}>Restaurant Policies</a>, and <a href={globalLinks.cancel || '#'} target="_blank" style={{color: 'var(--color-primary)', textDecoration: 'underline'}}>Cancellation Policy</a>.
                </label>
              </div>

              <button 
                type="button" 
                className="btn btn-primary" 
                onClick={() => {
                  if (loading) return;
                  setShowNoticeModal(true);
                }} 
                disabled={loading || !policiesAccepted || !stripeInstance || !cardElement || !clientSecret} 
                style={{ width: '100%', marginTop: '1rem' }}
              >
                {loading ? 'Processing...' : 'Authorize & Submit Request'}
              </button>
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

  return (
    <div className="home-wrapper" style={{ display: 'flex', flexWrap: 'wrap' }}>
      {LeftHero}
      <div style={{ flex: '1 1 50%', minWidth: '320px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-start', padding: '4rem 1rem', background: 'var(--color-background)', height: 'calc(100vh - 80px)', overflowY: 'auto' }}>
        <div className="mobile-container" style={{ margin: 0, width: '100%', maxWidth: '500px' }}>


          <div className="booking-card animate-fade-in">
            <div className="step-indicator">
              {[0, 1, 2, 3, 4].map(s => (
                <div key={s} className={`step ${s === step ? 'active' : ''} ${s < step ? 'completed' : ''}`}>
                  {s < step ? '✓' : (s === 0 ? 'B' : s)}
                </div>
              ))}
            </div>

            {renderStep()}

            <div className="nav-buttons">
              {step > 0 ? (
                <button className="btn btn-outline" onClick={handleBack} disabled={loading}>Back</button>
              ) : <div></div>}

              {step < 4 ? (
                <button className="btn btn-primary" onClick={handleNext} disabled={isNextDisabled()}>Continue</button>
              ) : (
                <button 
                  type="button"
                  className="btn btn-primary" 
                  onClick={() => {
                    if (loading) return;
                    setShowNoticeModal(true);
                  }} 
                  disabled={loading || !policiesAccepted || !stripeInstance || !cardElement || !clientSecret}
                >
                  {loading ? 'Processing...' : `Submit Request`}
                </button>
              )}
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
