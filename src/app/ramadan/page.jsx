"use client";
import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { db, auth } from '../../firebase';
import { collection, addDoc, serverTimestamp, query, where, getDocs, onSnapshot, getDoc, doc } from 'firebase/firestore';
import { triggerReservationNotifications } from '../../lib/notifications';
import { formatPhoneNumber } from '../../lib/phoneUtils';
import { onAuthStateChanged } from 'firebase/auth';
import { Moon, Sun, Calendar, Users, CreditCard, Clock, MapPin, AlertCircle, Info, CheckCircle2, Sparkles } from 'lucide-react';
import { loadStripe } from '@stripe/stripe-js';

const DEFAULT_AGE_BRACKETS = [
  { id: 'adults', name: 'Adults', minAge: 12, maxAge: 99, weekdayPrice: 10, weekendPrice: 14 },
  { id: 'kids', name: 'Kids', minAge: 4, maxAge: 11, weekdayPrice: 5, weekendPrice: 8 },
  { id: 'infants', name: 'Infants', minAge: 0, maxAge: 3, weekdayPrice: 0, weekendPrice: 0 }
];

export default function RamadanBuffetPage() {
  const router = useRouter();
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);

  // Franchise & Config State
  const [franchises, setFranchises] = useState([]);
  const [ramadanConfig, setRamadanConfig] = useState({
    startDate: new Date().toISOString().split('T')[0],
    endDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
    enabled: true,
    weekendDays: [0, 5, 6], // Sunday (0), Friday (5), Saturday (6)
    specialWeekendDates: [],
    ageBrackets: DEFAULT_AGE_BRACKETS,
    dailyCapacity: 60
  });

  // Booking Inputs
  const [franchiseId, setFranchiseId] = useState('');
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [bracketCounts, setBracketCounts] = useState({ adults: 2, kids: 0, infants: 0 });

  // Contact Info
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');

  // Stripe & Processing State
  const [stripeInstance, setStripeInstance] = useState(null);
  const [cardElement, setCardElement] = useState(null);
  const [stripeError, setStripeError] = useState('');
  const [loading, setLoading] = useState(false);
  const [step, setStep] = useState(1);
  const [bookedSeatsCount, setBookedSeatsCount] = useState(0);

  // Fetch Franchises & Ramadan Config
  useEffect(() => {
    const unsubF = onSnapshot(collection(db, 'franchises'), snap => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      setFranchises(list);
      if (list.length > 0 && !franchiseId) {
        setFranchiseId(list[0].id);
      }
    });

    const unsubC = onSnapshot(doc(db, 'ramadanConfig', 'global'), docSnap => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        setRamadanConfig(prev => ({
          ...prev,
          ...data,
          ageBrackets: data.ageBrackets && data.ageBrackets.length > 0 ? data.ageBrackets : DEFAULT_AGE_BRACKETS
        }));
        if (data.startDate && new Date(data.startDate) > new Date()) {
          setDate(data.startDate);
        }
      }
    });

    return () => {
      unsubF();
      unsubC();
    };
  }, []);

  // Fetch user auth
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      if (u) {
        setEmail(u.email || '');
        setName(u.displayName || u.email?.split('@')[0] || '');
        try {
          const userSnap = await getDoc(doc(db, 'users', u.uid));
          if (userSnap.exists()) {
            const data = userSnap.data();
            if (data.name) setName(data.name);
            if (data.phone) setPhone(data.phone);
          }
        } catch (e) {
          console.warn("Could not load user doc:", e);
        }
      }
      setAuthLoading(false);
    });
    return () => unsub();
  }, []);

  // Check Seats Availability for Selected Date & Franchise
  useEffect(() => {
    if (!franchiseId || !date) return;
    const fetchBookings = async () => {
      try {
        const q = query(
          collection(db, 'reservations'),
          where('franchiseId', '==', franchiseId),
          where('date', '==', date),
          where('type', '==', 'ramadan')
        );
        const snap = await getDocs(q);
        let taken = 0;
        snap.forEach(d => {
          const r = d.data();
          if (['confirmed', 'pending', 'seated'].includes(r.status)) {
            taken += (r.partySize || 1);
          }
        });
        setBookedSeatsCount(taken);
      } catch (e) {
        console.error("Error fetching Ramadan bookings count:", e);
      }
    };
    fetchBookings();
  }, [franchiseId, date]);

  // Stripe Loader
  useEffect(() => {
    if (step === 3 && franchiseId && !stripeInstance) {
      const selectedFranchise = franchises.find(f => f.id === franchiseId);
      const pubKey = selectedFranchise?.stripePublishableKey || process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
      if (pubKey) {
        loadStripe(pubKey).then(stripe => {
          setStripeInstance(stripe);
          if (stripe && typeof window !== 'undefined' && window.Stripe) {
            const elements = stripe.elements();
            const card = elements.create('card', {
              hidePostalCode: true,
              style: {
                base: {
                  color: '#ffffff',
                  fontFamily: 'Moula, sans-serif',
                  fontSmoothing: 'antialiased',
                  fontSize: '16px',
                  '::placeholder': { color: '#86868b' }
                },
                invalid: { color: '#ff3b30', iconColor: '#ff3b30' }
              }
            });
            const container = document.getElementById('ramadan-card-element');
            if (container) {
              container.innerHTML = '';
              card.mount('#ramadan-card-element');
              setCardElement(card);
            }
          }
        }).catch(err => console.error("Failed to load Stripe:", err));
      }
    }
  }, [step, franchiseId, franchises]);

  // Weekend Evaluation Helper
  const checkIsWeekend = (dateStr) => {
    if (!dateStr) return false;
    const d = new Date(dateStr + 'T12:00:00');
    const dayOfWeek = d.getDay(); // 0 = Sun, 5 = Fri, 6 = Sat
    const weekendDays = ramadanConfig.weekendDays || [0, 5, 6];
    const specialDates = ramadanConfig.specialWeekendDates || [];
    return weekendDays.includes(dayOfWeek) || specialDates.includes(dateStr);
  };

  const isWeekendActive = checkIsWeekend(date);

  // Dynamic Pricing Calculation
  const ageBracketsList = ramadanConfig.ageBrackets && ramadanConfig.ageBrackets.length > 0
    ? ramadanConfig.ageBrackets
    : DEFAULT_AGE_BRACKETS;

  let grandTotal = 0;
  let totalGuests = 0;

  ageBracketsList.forEach(b => {
    const qty = bracketCounts[b.id] || 0;
    const price = isWeekendActive ? (b.weekendPrice ?? b.weekdayPrice) : b.weekdayPrice;
    grandTotal += qty * price;
    totalGuests += qty;
  });

  const maxCapacity = ramadanConfig.dailyCapacity || 60;
  const remainingSeats = Math.max(0, maxCapacity - bookedSeatsCount);

  const updateQuantity = (bracketId, delta) => {
    setBracketCounts(prev => {
      const current = prev[bracketId] || 0;
      const updated = Math.max(0, current + delta);
      return { ...prev, [bracketId]: updated };
    });
  };

  const handleCreateRamadanBooking = async (e) => {
    e.preventDefault();
    if (loading) return;
    if (!name || !email || !phone) {
      return alert("Please fill in your name, email, and phone number.");
    }
    if (totalGuests <= 0) {
      return alert("Please select at least 1 guest.");
    }
    if (remainingSeats < totalGuests) {
      return alert(`Sorry, only ${remainingSeats} seat(s) remaining for Ramadan Buffet on ${date}.`);
    }

    setLoading(true);
    setStripeError('');

    try {
      const formattedPhone = formatPhoneNumber(phone);
      let paymentIntentId = null;
      let paymentStatus = 'pending';

      // 1. Process Stripe Authorization Hold
      if (stripeInstance && cardElement && grandTotal > 0) {
        const intentRes = await fetch('/api/create-payment-intent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amount: grandTotal,
            franchiseId,
            metadata: {
              type: 'ramadan',
              date,
              partySize: totalGuests,
              name,
              email,
              phone: formattedPhone
            }
          })
        });

        const intentData = await intentRes.json();
        if (!intentRes.ok) {
          throw new Error(intentData.error || 'Failed to create payment hold.');
        }

        const { clientSecret } = intentData;
        const confirmResult = await stripeInstance.confirmCardPayment(clientSecret, {
          payment_method: {
            card: cardElement,
            billing_details: { name, email, phone: formattedPhone }
          }
        });

        if (confirmResult.error) {
          throw new Error(confirmResult.error.message);
        }

        if (confirmResult.paymentIntent && ['requires_capture', 'succeeded'].includes(confirmResult.paymentIntent.status)) {
          paymentIntentId = confirmResult.paymentIntent.id;
          paymentStatus = 'authorized';
        }
      }

      // 2. Write Document to Firestore
      const bookingRef = 'RAMADAN-' + Math.random().toString(36).substring(2, 8).toUpperCase();
      const selectedFranchise = franchises.find(f => f.id === franchiseId);

      const reservationPayload = {
        bookingRef,
        userId: user?.uid || 'guest',
        name,
        email,
        phone: formattedPhone,
        partySize: totalGuests,
        bracketCounts,
        adultsCount: bracketCounts.adults || 0,
        kidsCount: bracketCounts.kids || 0,
        infantsCount: bracketCounts.infants || 0,
        totalAmount: grandTotal,
        isWeekendPricing: isWeekendActive,
        date,
        time: 'Iftar Time',
        bracket: totalGuests > 4 ? 'large' : 'small',
        franchiseId,
        franchiseName: selectedFranchise?.name || 'KarachiXpress',
        type: 'ramadan',
        status: 'pending',
        paymentStatus,
        paymentIntentId,
        timestamp: serverTimestamp()
      };

      const docRef = await addDoc(collection(db, 'reservations'), reservationPayload);

      // 3. Trigger SMS & Email Notifications in background (NON-BLOCKING)
      triggerReservationNotifications(
        { id: docRef.id, ...reservationPayload },
        selectedFranchise
      );

      // 4. Redirect immediately to confirmation page
      router.push(`/confirmation?id=${docRef.id}&type=ramadan`);
    } catch (err) {
      console.error(err);
      setStripeError(err.message || 'Payment hold failed. Please try again.');
      setLoading(false);
    }
  };

  return (
    <div className="home-wrapper" style={{ paddingBottom: '4rem' }}>
      {/* Hero Section */}
      <div className="hero-section" style={{ background: 'linear-gradient(rgba(0,0,0,0.7), rgba(0,0,0,0.85)), url("/main%20image.webp") center/cover no-repeat' }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', background: 'rgba(245, 158, 11, 0.2)', border: '1px solid rgba(245, 158, 11, 0.4)', color: '#f59e0b', padding: '0.4rem 1.2rem', borderRadius: '9999px', fontSize: '0.9rem', fontWeight: 600, marginBottom: '1rem' }}>
          <Moon size={16} /> Ramadan Special 2026
        </div>
        <h1 className="hero-title" style={{ color: '#f59e0b' }}>🌙 Ramadan Iftar Buffet</h1>
        <p className="hero-subtitle">
          Celebrate the holy month of Ramadan with an exquisite daily Iftar feast. Limited seats available per day.
        </p>
      </div>

      {/* Main Container */}
      <div className="main-container" style={{ marginTop: '-2.5rem', maxWidth: '780px' }}>
        <div className="booking-card glass-panel animate-fade-in" style={{ borderTop: '4px solid #f59e0b' }}>
          
          {/* Step Navigator */}
          <div className="step-indicator">
            <div className={`step ${step >= 1 ? 'completed' : ''}`}>1</div>
            <div className={`step ${step >= 2 ? 'completed' : ''}`}>2</div>
            <div className={`step ${step >= 3 ? 'active' : ''}`}>3</div>
          </div>

          {/* STEP 1: Branch & Date Selection */}
          {step === 1 && (
            <div className="animate-fade-in">
              <h2 style={{ fontSize: '1.6rem', fontWeight: 700, marginBottom: '0.5rem', color: 'var(--color-text)' }}>
                1. Select Location & Date
              </h2>
              <p style={{ color: 'var(--color-text-muted)', marginBottom: '1.5rem', fontSize: '0.95rem' }}>
                Choose your preferred KarachiXpress branch and date for the Iftar Buffet.
              </p>

              {/* Franchise Select */}
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 600 }}>Select Branch</label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem' }}>
                  {franchises.map(f => (
                    <div
                      key={f.id}
                      className={`bracket-card ${franchiseId === f.id ? 'selected' : ''}`}
                      onClick={() => setFranchiseId(f.id)}
                      style={{ padding: '1.2rem', borderRadius: 'var(--radius-lg)', textAlign: 'left', alignItems: 'flex-start' }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 700, fontSize: '1.1rem', color: franchiseId === f.id ? 'var(--color-primary)' : 'var(--color-text)' }}>
                        <MapPin size={18} /> {f.name}
                      </div>
                      <span style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', marginTop: '0.25rem' }}>
                        {f.location || 'Karachi'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Date Select */}
              <div className="form-group" style={{ marginTop: '1.5rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                  <label className="form-label" style={{ fontWeight: 600, margin: 0 }}>Select Ramadan Date</label>
                  {isWeekendActive && (
                    <span className="badge" style={{ background: 'rgba(245, 158, 11, 0.2)', color: '#f59e0b', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                      <Sparkles size={14} /> Weekend Rate Active
                    </span>
                  )}
                </div>
                <input
                  type="date"
                  className="date-picker"
                  value={date}
                  min={ramadanConfig.startDate}
                  max={ramadanConfig.endDate}
                  onChange={e => setDate(e.target.value)}
                />
              </div>

              {/* Time Indicator & Seats Remaining */}
              <div style={{ background: 'var(--color-surface)', padding: '1.2rem', borderRadius: 'var(--radius-lg)', border: '1px solid var(--color-border)', marginBottom: '2rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
                <div>
                  <div style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Buffet Timing</div>
                  <div style={{ fontSize: '1.15rem', fontWeight: 700, color: '#f59e0b', display: 'flex', alignItems: 'center', gap: '0.4rem', marginTop: '0.2rem' }}>
                    <Clock size={18} /> Exact Iftar Time (Sunset)
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Seats Status</div>
                  <div style={{ fontSize: '1.15rem', fontWeight: 700, color: remainingSeats > 10 ? 'var(--color-success)' : 'var(--color-warning)', marginTop: '0.2rem' }}>
                    {remainingSeats > 0 ? `${remainingSeats} Seats Available` : 'Fully Booked'}
                  </div>
                </div>
              </div>

              <button
                className="btn btn-primary"
                style={{ width: '100%', padding: '0.9rem', fontSize: '1.05rem' }}
                disabled={remainingSeats <= 0}
                onClick={() => setStep(2)}
              >
                Continue to Guest Selection
              </button>
            </div>
          )}

          {/* STEP 2: Guests Breakdown & Pricing */}
          {step === 2 && (
            <div className="animate-fade-in">
              <h2 style={{ fontSize: '1.6rem', fontWeight: 700, marginBottom: '0.5rem', color: 'var(--color-text)' }}>
                2. Guest Breakdown & Age Brackets
              </h2>
              <p style={{ color: 'var(--color-text-muted)', marginBottom: '1.5rem', fontSize: '0.95rem' }}>
                Specify guest count by age bracket to ensure proper seating and high chairs allocation.
              </p>

              {/* Dynamic Age Brackets Counters */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', marginBottom: '2rem' }}>
                {ageBracketsList.map(b => {
                  const currentPrice = isWeekendActive ? (b.weekendPrice ?? b.weekdayPrice) : b.weekdayPrice;
                  const qty = bracketCounts[b.id] || 0;

                  return (
                    <div
                      key={b.id}
                      style={{
                        background: 'var(--color-surface)',
                        padding: '1.25rem',
                        borderRadius: 'var(--radius-lg)',
                        border: '1px solid var(--color-border)',
                        display: 'flex',
                        justify: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '1rem'
                      }}
                    >
                      <div>
                        {/* USER REQUESTED FORMAT: NAME: Age X to Y */}
                        <div style={{ fontWeight: 700, fontSize: '1.1rem', color: 'var(--color-text)', textTransform: 'uppercase' }}>
                          {b.name}: <span style={{ color: 'var(--color-primary)', textTransform: 'none' }}>Age {b.minAge} to {b.maxAge}</span>
                        </div>
                        <div style={{ fontSize: '0.875rem', color: 'var(--color-text-muted)', marginTop: '0.2rem' }}>
                          {currentPrice > 0 ? (
                            <span>
                              <strong>${currentPrice.toFixed(2)}</strong> / person
                              {isWeekendActive && b.weekendPrice !== b.weekdayPrice && (
                                <span style={{ color: '#f59e0b', fontSize: '0.8rem', marginLeft: '0.5rem' }}>(Weekend Rate)</span>
                              )}
                            </span>
                          ) : (
                            <span style={{ color: 'var(--color-success)', fontWeight: 600 }}>FREE ($0) — tracked for seating/high chairs</span>
                          )}
                        </div>
                      </div>

                      {/* Counter Controls */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
                        <button
                          className="btn btn-outline"
                          style={{ width: '38px', height: '38px', padding: 0, borderRadius: '50%', fontSize: '1.2rem', fontWeight: 700 }}
                          onClick={() => updateQuantity(b.id, -1)}
                        >
                          -
                        </button>
                        <span style={{ fontSize: '1.25rem', fontWeight: 700, minWidth: '28px', textAlign: 'center' }}>
                          {qty}
                        </span>
                        <button
                          className="btn btn-outline"
                          style={{ width: '38px', height: '38px', padding: 0, borderRadius: '50%', fontSize: '1.2rem', fontWeight: 700 }}
                          onClick={() => updateQuantity(b.id, 1)}
                        >
                          +
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Price Calculation Summary */}
              <div className="payment-box">
                {ageBracketsList.map(b => {
                  const qty = bracketCounts[b.id] || 0;
                  if (qty === 0) return null;
                  const currentPrice = isWeekendActive ? (b.weekendPrice ?? b.weekdayPrice) : b.weekdayPrice;
                  const lineTotal = qty * currentPrice;

                  return (
                    <div key={b.id} className="payment-row">
                      <span>{b.name} ({qty} × ${currentPrice.toFixed(2)})</span>
                      <span>${lineTotal.toFixed(2)}</span>
                    </div>
                  );
                })}

                <div className="payment-total">
                  <span>Total Payable ({totalGuests} Guests)</span>
                  <span>${grandTotal.toFixed(2)}</span>
                </div>
              </div>

              <div className="nav-buttons">
                <button className="btn btn-outline" onClick={() => setStep(1)}>Back</button>
                <button className="btn btn-primary" onClick={() => setStep(3)}>Proceed to Checkout</button>
              </div>
            </div>
          )}

          {/* STEP 3: Contact & Payment Authorization */}
          {step === 3 && (
            <div className="animate-fade-in">
              <h2 style={{ fontSize: '1.6rem', fontWeight: 700, marginBottom: '0.5rem', color: 'var(--color-text)' }}>
                3. Final Authorization & Confirmation
              </h2>
              <p style={{ color: 'var(--color-text-muted)', marginBottom: '1.5rem', fontSize: '0.95rem' }}>
                Please review your contact info, read the Ramadan notices, and authorize your reservation card hold.
              </p>

              {/* MANDATORY RAMADAN NOTICES BOX */}
              <div style={{ background: 'rgba(245, 158, 11, 0.08)', border: '1.5px solid rgba(245, 158, 11, 0.4)', borderRadius: 'var(--radius-lg)', padding: '1.4rem', marginBottom: '2rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#f59e0b', fontWeight: 700, fontSize: '1.1rem', marginBottom: '0.75rem' }}>
                  <AlertCircle size={22} /> Important Ramadan Guidelines
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', color: 'var(--color-text)', fontSize: '0.95rem', lineHeight: 1.5 }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.6rem' }}>
                    <Clock size={18} style={{ color: '#f59e0b', marginTop: '2px', flexShrink: 0 }} />
                    <span><strong>Arrival Notice:</strong> Please arrive <strong>30 minutes before actual Iftar time</strong> so our team can seat your party smoothly.</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.6rem' }}>
                    <Info size={18} style={{ color: '#f59e0b', marginTop: '2px', flexShrink: 0 }} />
                    <span><strong>Prayer Facility Notice:</strong> Please note there is <strong>no dedicated prayer area on-site</strong>. The buffet will open immediately at exact Iftar time.</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.6rem' }}>
                    <CreditCard size={18} style={{ color: '#f59e0b', marginTop: '2px', flexShrink: 0 }} />
                    <span><strong>Payment Notice:</strong> Your card is only <strong>authorized</strong> now. Your payment will only be charged when the staff accepts & seats your reservation at the branch.</span>
                  </div>
                </div>
              </div>

              {/* Contact Form */}
              <form onSubmit={handleCreateRamadanBooking}>
                <div className="form-group">
                  <label className="form-label">Full Name</label>
                  <input
                    type="text"
                    required
                    className="form-control"
                    value={name}
                    onChange={e => setName(e.target.value)}
                    placeholder="Guest Name"
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                  <div className="form-group">
                    <label className="form-label">Email Address</label>
                    <input
                      type="email"
                      required
                      className="form-control"
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                      placeholder="guest@example.com"
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Phone Number</label>
                    <input
                      type="tel"
                      required
                      className="form-control"
                      value={phone}
                      onChange={e => setPhone(e.target.value)}
                      onBlur={e => setPhone(formatPhoneNumber(e.target.value))}
                      placeholder="+1 (416) 123-4567"
                    />
                  </div>
                </div>

                {/* Stripe Card Container */}
                <div className="form-group" style={{ marginTop: '1rem' }}>
                  <label className="form-label">Card Information (Authorization Hold)</label>
                  <div
                    id="ramadan-card-element"
                    style={{
                      padding: '1rem',
                      background: 'var(--color-surface)',
                      border: '1px solid var(--color-border)',
                      borderRadius: 'var(--radius-md)'
                    }}
                  ></div>
                </div>

                {stripeError && (
                  <div style={{ color: 'var(--color-error)', margin: '1rem 0', fontSize: '0.9rem', textAlign: 'center' }}>
                    {stripeError}
                  </div>
                )}

                <div className="nav-buttons">
                  <button type="button" className="btn btn-outline" onClick={() => setStep(2)}>Back</button>
                  <button type="submit" className="btn btn-primary" style={{ background: 'linear-gradient(135deg, #f59e0b, #d97706)', color: 'white' }} disabled={loading}>
                    {loading ? 'Authorizing Card...' : `Authorize Hold & Reserve ($${grandTotal.toFixed(2)})`}
                  </button>
                </div>
              </form>
            </div>
          )}

        </div>
      </div>
    </div>
  );
}
