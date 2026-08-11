"use client";
import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { db, auth } from '../firebase';
import { collection, addDoc, serverTimestamp, query, where, getDocs, onSnapshot, updateDoc, doc, getDoc, setDoc } from 'firebase/firestore';
import { triggerReservationNotifications } from '../lib/notifications';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut
} from 'firebase/auth';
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
  const [activeWaitlist, setActiveWaitlist] = useState(null);
  const [availableSlots, setAvailableSlots] = useState([]);
  const [userReservations, setUserReservations] = useState([]);
  const [userHistory, setUserHistory] = useState([]);
  const [showHistoryTab, setShowHistoryTab] = useState(false);
  const [franchises, setFranchises] = useState([]);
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
    return () => unsubF();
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
    if (!user) return;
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

        const booked = dayRes.filter(r => r.time === s.time && r.date === s.date && r.bracket === formData.bracket).length;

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
    if (!policiesAccepted) return;
    if (!stripeInstance || !cardElement || !clientSecret) {
      alert("Payment gateway is not fully loaded. Please wait.");
      return;
    }

    setLoading(true);
    setStripeError('');

    try {
      // Confirm the card payment (creates authorization only)
      const result = await stripeInstance.confirmCardPayment(clientSecret, {
        payment_method: {
          card: cardElement,
          billing_details: {
            email: user.email,
            phone: formData.phone,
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
          userId: user.uid,
          name: isLogin ? (user.displayName || user.email.split('@')[0]) : authName || user.email.split('@')[0],
          email: user.email,
          bookingRef,
          status: isAutoAccept ? 'confirmed' : 'pending',
          paymentStatus: 'authorized',
          paymentIntentId: result.paymentIntent.id,
          timestamp: serverTimestamp(),
        };
        await addDoc(collection(db, 'reservations'), resData);
        
        // Save the phone number to the user's account document in Firestore
        try {
          await setDoc(doc(db, 'users', user.uid), {
            name: isLogin ? (user.displayName || user.email.split('@')[0]) : authName || user.email.split('@')[0],
            email: user.email,
            phone: formData.phone,
            updatedAt: serverTimestamp()
          }, { merge: true });
        } catch (err) {
          console.error("Failed to update user profile phone number: ", err);
        }
        
        // Trigger Notifications
        triggerReservationNotifications(resData, targetFranchise);

        // If it is auto-accept, also trigger Stripe payment capture on the backend immediately
        if (isAutoAccept) {
          try {
            await fetch('/api/capture-payment', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                paymentIntentId: result.paymentIntent.id,
                franchiseId: formData.franchiseId
              })
            });
          } catch (e) {
            console.error("Auto-capture failed: ", e);
          }
        }

        const queryParams = new URLSearchParams({
          ref: bookingRef,
          date: formData.date,
          time: formData.time,
          partySize: formData.partySize.toString(),
          name: user.email.split('@')[0]
        }).toString();

        router.push(`/confirmation?${queryParams}&pending=${!isAutoAccept}`);
      } else {
        throw new Error("Payment was not authorized correctly. Status: " + result.paymentIntent?.status);
      }
    } catch (error) {
      console.error("Error booking reservation: ", error);
      alert("Error submitting request: " + error.message);
    } finally {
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

        <div style={{ marginTop: '3.5rem', textAlign: 'left', background: 'rgba(0,0,0,0.6)', padding: '2rem', borderRadius: '1rem', backdropFilter: 'blur(10px)', border: '1px solid rgba(255,255,255,0.1)', maxWidth: '500px' }}>
          <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '2rem', color: 'var(--color-primary)', marginBottom: '1rem', letterSpacing: '1px' }}>Experience Authentic Spice</h3>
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
             <h3 className="title-primary" style={{fontSize: '1.5rem', marginBottom: '1.5rem'}}>Select Branch</h3>
             {franchises.length === 0 ? <p style={{color:'var(--color-text-muted)'}}>Loading branches...</p> : (
               <div style={{display:'grid', gap:'1rem'}}>
                  {franchises.map(f => (
                    <button key={f.id} className={`btn ${formData.franchiseId === f.id ? 'btn-primary' : 'btn-outline'}`} style={{textAlign:'left', padding:'1rem'}} onClick={()=>setFormData({...formData, franchiseId: f.id})}>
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
              <input type="tel" className="form-control" placeholder="+1 (416) 123-4567" value={formData.phone} onChange={e => setFormData({ ...formData, phone: e.target.value })} />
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
            <h3 className="title-primary" style={{ fontSize: '1.5rem', marginBottom: '1.5rem' }}>Review Request</h3>

            <div style={{background: 'rgba(211, 47, 47, 0.1)', color: 'var(--color-error)', padding: '1rem', borderRadius: '8px', marginBottom: '1.5rem', border: '1px solid var(--color-error)'}}>
              <strong style={{display: 'block', marginBottom: '0.5rem'}}>⚠️ IMPORTANT: STRICT 10-MIN GRACE PERIOD</strong>
              Your table limits are secured strictly for <strong>90 Minutes</strong> maximum. If your party fails to arrive within the 10-minute grace window of your selected time, the entire reservation structurally cancels immediately and your hold deposit is forfeited! If your party is 6 or above, we charge a 15% gratuity.
            </div>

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

              <button className="btn btn-primary" onClick={handleBook} disabled={loading || !policiesAccepted || !stripeInstance || !cardElement || !clientSecret} style={{ width: '100%', marginTop: '1rem' }}>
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

          {(userReservations.length > 0 || userHistory.length > 0) && (
            <div className="booking-card animate-fade-in" style={{ marginBottom: '2rem' }}>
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
                    <div key={r.id} style={{ padding: '1rem', background: 'var(--color-surface)', borderRadius: '8px', borderLeft: r.status === 'confirmed' ? '4px solid var(--color-success)' : '4px solid var(--color-warning)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                        <strong style={{ fontFamily: 'monospace' }}>{r.bookingRef}</strong>
                        <span className={`badge ${r.status === 'confirmed' ? 'badge-success' : 'badge-warning'}`}>{r.status.toUpperCase()}</span>
                      </div>
                      <div style={{ fontSize: '0.9rem', marginBottom: '1rem' }}>
                        {r.date} at {r.time} • {r.partySize} Guests<br/>
                        <div style={{color: 'var(--color-primary)', fontWeight: 600, marginTop: '0.25rem'}}>📍 {franchises.find(f => f.id === r.franchiseId)?.name || (r.franchiseId === 'hq' ? 'All Branches' : 'HQ')}</div>
                      </div>
                      <button className="btn btn-outline" style={{ width: '100%', borderColor: 'var(--color-error)', color: 'var(--color-error)' }} onClick={() => handleCancelReservation(r.id, r.date, r.time)}>
                        Cancel Reservation
                      </button>
                    </div>
                  ))}
                  {userReservations.length === 0 && (
                    <div style={{ textAlign: 'center', padding: '1.5rem', color: 'var(--color-text-muted)', fontStyle: 'italic' }}>
                      No active reservations.
                    </div>
                  )}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', maxHeight: '300px', overflowY: 'auto', paddingRight: '0.25rem' }}>
                  {userHistory.map(r => (
                    <div key={r.id} style={{ padding: '1rem', background: 'var(--color-surface)', borderRadius: '8px', borderLeft: r.status === 'seated' ? '4px solid var(--color-success)' : '4px solid var(--color-text-muted)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                        <strong style={{ fontFamily: 'monospace' }}>{r.bookingRef}</strong>
                        <span className={`badge ${r.status === 'seated' ? 'badge-success' : r.status === 'cancelled' || r.status === 'declined' ? 'badge-error' : 'badge-warning'}`}>{r.status.toUpperCase()}</span>
                      </div>
                      <div style={{ fontSize: '0.9rem' }}>
                        {r.date} at {r.time} • {r.partySize} Guests<br/>
                        <div style={{color: 'var(--color-primary)', fontWeight: 600, marginTop: '0.25rem'}}>📍 {franchises.find(f => f.id === r.franchiseId)?.name || (r.franchiseId === 'hq' ? 'All Branches' : 'HQ')}</div>
                      </div>
                    </div>
                  ))}
                  {userHistory.length === 0 && (
                    <div style={{ textAlign: 'center', padding: '1.5rem', color: 'var(--color-text-muted)', fontStyle: 'italic' }}>
                      No past reservations.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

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
              {step > 1 ? (
                <button className="btn btn-outline" onClick={handleBack} disabled={loading}>Back</button>
              ) : <div></div>}

              {step < 4 ? (
                <button className="btn btn-primary" onClick={handleNext} disabled={isNextDisabled()}>Continue</button>
              ) : (
                <button className="btn btn-primary" onClick={handleBook} disabled={loading}>
                  {loading ? 'Processing...' : `Submit Request`}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
