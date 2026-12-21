"use client";
import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { db, auth } from '../../firebase';
import { collection, addDoc, serverTimestamp, query, where, getDocs, onSnapshot, getDoc, doc } from 'firebase/firestore';
import { triggerReservationNotifications } from '../../lib/notifications';
import { formatPhoneNumber } from '../../lib/phoneUtils';
import { getTorontoDateStr, addDaysToTorontoDateStr, getTorontoDayOfWeek, formatTorontoDate } from '../../lib/timezone';
import { onAuthStateChanged } from 'firebase/auth';
import { Moon, Calendar, Users, CreditCard, Clock, MapPin, AlertCircle, Info, Sparkles, Check, ChevronRight, ShieldCheck } from 'lucide-react';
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
  const [globalConfig, setGlobalConfig] = useState(null);
  const [branchConfig, setBranchConfig] = useState(null);
  const [ramadanConfig, setRamadanConfig] = useState({
    enabled: true,
    startDate: getTorontoDateStr(),
    endDate: addDaysToTorontoDateStr(getTorontoDateStr(), 30),
    weekendDays: [0, 5, 6], // Sunday (0), Friday (5), Saturday (6)
    specialWeekendDates: [],
    ageBrackets: DEFAULT_AGE_BRACKETS,
    dailyCapacity: 60
  });

  // Booking Inputs
  const [franchiseId, setFranchiseId] = useState('');
  const [date, setDate] = useState(getTorontoDateStr());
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

  // Fetch Franchises & Global Ramadan Config
  useEffect(() => {
    const unsubF = onSnapshot(collection(db, 'franchises'), snap => {
      const list = snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .filter(f => f.id !== 'hq' && !f.disabled);
      setFranchises(list);
      setFranchiseId(prev => {
        if (prev && list.some(f => f.id === prev)) return prev;
        return list.length > 0 ? list[0].id : '';
      });
    });

    const unsubGlobal = onSnapshot(doc(db, 'ramadanConfig', 'global'), docSnap => {
      setGlobalConfig(docSnap.exists() ? docSnap.data() : null);
    });

    return () => {
      unsubF();
      unsubGlobal();
    };
  }, []);

  // Listen to Franchise-Level Ramadan Config override when branch changes
  useEffect(() => {
    if (!franchiseId) {
      setBranchConfig(null);
      return;
    }
    const unsubBranch = onSnapshot(doc(db, 'ramadanConfig', franchiseId), docSnap => {
      setBranchConfig(docSnap.exists() ? docSnap.data() : null);
    });
    return () => unsubBranch();
  }, [franchiseId]);

  // Resolve Effective Ramadan Config (Franchise Override vs Global Default)
  useEffect(() => {
    const effective = (branchConfig && branchConfig.useGlobal === false)
      ? branchConfig
      : (globalConfig || {});

    setRamadanConfig(prev => ({
      ...prev,
      ...effective,
      ageBrackets: effective.ageBrackets && effective.ageBrackets.length > 0
        ? effective.ageBrackets
        : DEFAULT_AGE_BRACKETS
    }));

    if (effective.startDate && effective.startDate > getTorontoDateStr()) {
      setDate(effective.startDate);
    }
  }, [globalConfig, branchConfig]);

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
          if (['confirmed', 'pending', 'seated', 'completed'].includes(r.status)) {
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

  // Stripe Loader & Theme-Aware Card Text Styling
  useEffect(() => {
    if (step !== 3) {
      if (cardElement) {
        cardElement.destroy();
        setCardElement(null);
        setStripeInstance(null);
      }
      return;
    }
    if (franchiseId && !stripeInstance) {
      const selectedFranchise = franchises.find(f => f.id === franchiseId);
      const pubKey = selectedFranchise?.stripePublishableKey;
      if (!pubKey) {
        setStripeError('Online payment is not configured for this branch.');
        return;
      }
      loadStripe(pubKey).then(stripe => {
          setStripeInstance(stripe);
          if (stripe && typeof window !== 'undefined' && window.Stripe) {
            const isDark = document.documentElement.getAttribute('data-theme') !== 'light';
            const elements = stripe.elements();
            const card = elements.create('card', {
              hidePostalCode: true,
              style: {
                base: {
                  color: isDark ? '#ffffff' : '#1d1d1f',
                  fontFamily: 'Moula, system-ui, sans-serif',
                  fontSmoothing: 'antialiased',
                  fontSize: '16px',
                  '::placeholder': { color: isDark ? '#86868b' : '#6e6e73' }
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
  }, [step, franchiseId, franchises]);

  useEffect(() => {
    if (!cardElement) return;
    const updateCardTheme = () => {
      const isDark = document.documentElement.getAttribute('data-theme') !== 'light';
      cardElement.update({
        style: {
          base: {
            color: isDark ? '#ffffff' : '#1d1d1f',
            '::placeholder': { color: isDark ? '#86868b' : '#6e6e73' }
          }
        }
      });
    };
    updateCardTheme();
    const observer = new MutationObserver(updateCardTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, [cardElement]);

  // Weekend Evaluation Helper
  const checkIsWeekend = (dateStr) => {
    if (!dateStr) return false;
    const dayOfWeek = getTorontoDayOfWeek(dateStr); // 0 = Sun, 5 = Fri, 6 = Sat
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

  const adultBracket = ageBracketsList.find(b => b.id === 'adults' || /adult/i.test(b.name || ''));
  const adultsCount = adultBracket ? (bracketCounts[adultBracket.id] || 0) : (bracketCounts.adults || 0);
  const hasAdult = adultsCount >= 1;
  const maxCapacity = ramadanConfig.dailyCapacity || 60;
  const remainingSeats = Math.max(0, maxCapacity - bookedSeatsCount);
  const selectedBranchObj = franchises.find(f => f.id === franchiseId);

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
    if (!franchiseId || !selectedBranchObj || selectedBranchObj.disabled) {
      return alert("This branch is currently not accepting online reservations. Please select an available branch.");
    }
    if (!hasAdult || adultsCount < 1) {
      return alert("At least 1 adult is required for a Ramadan Iftar reservation.");
    }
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
            amount: Math.round(grandTotal * 100),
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

  const ramadanSteps = ['Location', 'Guests', 'Confirm'];

  return (
    <div className="reserve-shell">
      {/* Left Editorial Showcase */}
      <div className="reserve-showcase ramadan-showcase">
        <div className="reserve-showcase-inner">
          <div className="reserve-topbar">
            <div className="reserve-eyebrow-pill" style={{ borderColor: 'rgba(245, 158, 11, 0.4)', color: '#fbbf24' }}>
              <Moon size={13} color="#fbbf24" />
              <span>Ramadan Special 2026</span>
            </div>
            <Link href="/" className="reserve-signout-btn" style={{ textDecoration: 'none' }}>
              Standard Table Booking →
            </Link>
          </div>

          <div>
            <div className="reserve-hero-copy">
              <h1 className="reserve-display-title" style={{ color: '#fbbf24' }}>Ramadan Iftar Buffet</h1>
              <p className="reserve-hero-subtitle">
                Celebrate the holy month of Ramadan with your family over an abundant daily Iftar feast served fresh at sunset.
              </p>
              <div className="reserve-pillars">
                <span className="reserve-pillar-chip"><Clock size={13} color="#fbbf24" /> Exact Iftar Seating</span>
                <span className="reserve-pillar-chip"><Users size={13} color="#fbbf24" /> High Chairs Available</span>
                <span className="reserve-pillar-chip"><ShieldCheck size={13} color="#fbbf24" /> Hold Only Until Seated</span>
              </div>
            </div>
          </div>

          <div className="reserve-story-card">
            <h3 className="reserve-story-title" style={{ color: '#fbbf24' }}>Evening Iftar Hospitality</h3>
            <p style={{ fontSize: '0.94rem', color: 'rgba(249, 247, 242, 0.82)', lineHeight: 1.6, margin: 0 }}>
              Dates, refreshing Rooh Afza, sizzling charcoal grill platters, aromatic biryanis, and festive desserts — prepared for your family gathering.
            </p>
            <div className="reserve-metrics">
              <div>
                <div className="reserve-metric-value" style={{ color: '#fbbf24' }}>Iftar</div>
                <div className="reserve-metric-label">Sunset Opening</div>
              </div>
              <div>
                <div className="reserve-metric-value">30m</div>
                <div className="reserve-metric-label">Early Arrival</div>
              </div>
              <div>
                <div className="reserve-metric-value">{franchises.length}</div>
                <div className="reserve-metric-label">Branches</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Right Booking Concierge Panel */}
      <div className="reserve-panel">
        <div className="concierge-container animate-fade-in">
          <div className="concierge-bezel">
            <div className="concierge-card">
              {/* Step Rail (3 columns) */}
              <div className="step-rail" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }} role="navigation" aria-label="Ramadan booking steps">
                {ramadanSteps.map((label, idx) => {
                  const s = idx + 1;
                  const isActive = step === s;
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
                        {isCompleted ? <Check size={12} /> : s}
                      </span>
                      <span className="step-pill-label">{label}</span>
                    </button>
                  );
                })}
              </div>

              {(selectedBranchObj || step > 1) && (
                <div className="summary-pill-bar">
                  {selectedBranchObj && (
                    <span className="summary-chip">
                      <MapPin size={12} color="#f59e0b" />
                      {selectedBranchObj.name}
                    </span>
                  )}
                  {date && (
                    <span className="summary-chip">
                      <Calendar size={12} color="#f59e0b" />
                      {formatTorontoDate(date, { month: 'short', day: 'numeric' })}
                    </span>
                  )}
                  {step > 1 && (
                    <span className="summary-chip">
                      <Users size={12} color="#f59e0b" />
                      {totalGuests} Guests • ${grandTotal.toFixed(2)}
                    </span>
                  )}
                </div>
              )}

              {/* STEP 1: Branch & Date Selection */}
              {step === 1 && (
                <div className="animate-fade-in">
                  <h2 className="reserve-step-heading">Location & Date</h2>
                  <p className="reserve-step-caption">
                    Choose your preferred KarachiXpress branch and evening for the Iftar Buffet.
                  </p>

                  <div className="form-group" style={{ marginBottom: '1.2rem' }}>
                    <label className="form-label">Select Branch</label>
                    {franchises.length === 0 ? (
                      <div style={{ padding: '1.1rem', borderRadius: '12px', border: '1px dashed var(--color-border)', color: 'var(--color-text-muted)', fontSize: '0.88rem', textAlign: 'center' }}>
                        No branches are currently accepting online Ramadan reservations.
                      </div>
                    ) : (
                    <div className="branch-grid">
                      {franchises.map(f => {
                        const isSelected = franchiseId === f.id;
                        return (
                          <button
                            type="button"
                            key={f.id}
                            className={`branch-option ${isSelected ? 'selected' : ''}`}
                            onClick={() => setFranchiseId(f.id)}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', minWidth: 0 }}>
                              <div className="branch-icon-badge">
                                <MapPin size={18} />
                              </div>
                              <div style={{ minWidth: 0 }}>
                                <div style={{ fontWeight: 700, fontSize: '1rem', color: 'var(--color-text)' }}>{f.name}</div>
                                <div style={{ fontSize: '0.82rem', color: 'var(--color-text-muted)', marginTop: '0.15rem' }}>{f.location || 'Karachi'}</div>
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

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem', flexWrap: 'wrap', gap: '0.4rem' }}>
                      <label className="form-label" style={{ margin: 0 }}>Select Ramadan Date</label>
                      {isWeekendActive && (
                        <span className="badge" style={{ background: 'rgba(245, 158, 11, 0.2)', color: '#f59e0b', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                          <Sparkles size={13} /> Weekend Rate Active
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

                  <div className="ramadan-meta-grid">
                    <div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.07em', fontWeight: 600 }}>Buffet Timing</div>
                      <div style={{ fontSize: '1rem', fontWeight: 700, color: '#f59e0b', display: 'flex', alignItems: 'center', gap: '0.4rem', marginTop: '0.25rem' }}>
                        <Clock size={16} /> Exact Iftar Time (Sunset)
                      </div>
                    </div>

                    <div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.07em', fontWeight: 600 }}>Seats Status</div>
                      <div style={{ fontSize: '1rem', fontWeight: 700, color: remainingSeats > 0 ? '#f59e0b' : 'var(--color-error)', marginTop: '0.25rem' }}>
                        {remainingSeats > 0 ? 'Limited Seats' : 'Fully Booked'}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ width: '100%', padding: '0.9rem 1.25rem', borderRadius: '12px' }}
                    disabled={remainingSeats <= 0 || !franchiseId}
                    onClick={() => setStep(2)}
                  >
                    <span>Continue to Guest Selection</span>
                    <ChevronRight size={17} />
                  </button>
                </div>
              )}

              {/* STEP 2: Guests Breakdown & Pricing */}
              {step === 2 && (
                <div className="animate-fade-in">
                  <h2 className="reserve-step-heading">Guest Breakdown</h2>
                  <p className="reserve-step-caption">
                    Specify party count by age bracket. At least 1 adult is required with children or infants.
                  </p>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', marginBottom: '1.25rem' }}>
                    {ageBracketsList.map(b => {
                      const currentPrice = isWeekendActive ? (b.weekendPrice ?? b.weekdayPrice) : b.weekdayPrice;
                      const qty = bracketCounts[b.id] || 0;

                      return (
                        <div
                          key={b.id}
                          className={`ramadan-bracket-row ${qty > 0 ? 'has-count' : ''}`}
                        >
                          <div>
                            <div style={{ fontWeight: 700, fontSize: '1rem', color: 'var(--color-text)', textTransform: 'uppercase' }}>
                              {b.name}: <span style={{ color: 'var(--color-primary)', textTransform: 'none' }}>Age {b.minAge} to {b.maxAge}</span>
                            </div>
                            <div style={{ fontSize: '0.84rem', color: 'var(--color-text-muted)', marginTop: '0.18rem' }}>
                              {currentPrice > 0 ? (
                                <span>
                                  <strong>${currentPrice.toFixed(2)}</strong> / person
                                  {isWeekendActive && b.weekendPrice !== b.weekdayPrice && (
                                    <span style={{ color: '#f59e0b', fontSize: '0.78rem', marginLeft: '0.45rem', fontWeight: 600 }}>(Weekend Rate)</span>
                                  )}
                                </span>
                              ) : (
                                <span style={{ color: 'var(--color-success)', fontWeight: 600 }}>FREE ($0) — tracked for seating/high chairs</span>
                              )}
                            </div>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                            <button
                              type="button"
                              className="ramadan-qty-btn"
                              disabled={qty <= 0}
                              onClick={() => updateQuantity(b.id, -1)}
                              aria-label={`Decrease ${b.name}`}
                            >
                              -
                            </button>
                            <span style={{ fontSize: '1.15rem', fontWeight: 700, minWidth: '26px', textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
                              {qty}
                            </span>
                            <button
                              type="button"
                              className="ramadan-qty-btn"
                              onClick={() => updateQuantity(b.id, 1)}
                              aria-label={`Increase ${b.name}`}
                            >
                              +
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {!hasAdult && (
                    <div style={{
                      background: 'rgba(239, 68, 68, 0.1)',
                      border: '1px solid rgba(239, 68, 68, 0.35)',
                      color: 'var(--color-error)',
                      borderRadius: '11px',
                      padding: '0.75rem 0.9rem',
                      fontSize: '0.84rem',
                      fontWeight: 600,
                      marginBottom: '1rem',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.5rem'
                    }}>
                      <AlertCircle size={16} style={{ flexShrink: 0 }} />
                      <span>At least 1 Adult must be included in a Ramadan Buffet reservation.</span>
                    </div>
                  )}

                  {remainingSeats < totalGuests && (
                    <div style={{
                      background: 'rgba(239, 68, 68, 0.1)',
                      border: '1px solid rgba(239, 68, 68, 0.35)',
                      color: 'var(--color-error)',
                      borderRadius: '11px',
                      padding: '0.75rem 0.9rem',
                      fontSize: '0.84rem',
                      fontWeight: 600,
                      marginBottom: '1rem'
                    }}>
                      Only {remainingSeats} seat(s) left for {date}. Please reduce guest count or choose another date.
                    </div>
                  )}

                  {/* Price Calculation Summary */}
                  <div className="payment-box" style={{ borderRadius: '14px', padding: '1rem 1.15rem', marginBottom: 0 }}>
                    {ageBracketsList.map(b => {
                      const qty = bracketCounts[b.id] || 0;
                      if (qty === 0) return null;
                      const currentPrice = isWeekendActive ? (b.weekendPrice ?? b.weekdayPrice) : b.weekdayPrice;
                      const lineTotal = qty * currentPrice;

                      return (
                        <div key={b.id} className="payment-row">
                          <span>{b.name} ({qty} × ${currentPrice.toFixed(2)})</span>
                          <strong>${lineTotal.toFixed(2)}</strong>
                        </div>
                      );
                    })}

                    <div className="payment-total">
                      <span>Total Payable ({totalGuests} Guests)</span>
                      <span>${grandTotal.toFixed(2)}</span>
                    </div>
                  </div>

                  <div className="nav-buttons" style={{ marginTop: '1.35rem', paddingTop: '1.1rem', borderTop: '1px solid var(--color-border)' }}>
                    <button type="button" className="btn btn-outline" onClick={() => setStep(1)} style={{ borderRadius: '11px' }}>Back</button>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={!hasAdult || totalGuests <= 0 || remainingSeats < totalGuests}
                      onClick={() => setStep(3)}
                      style={{ borderRadius: '11px' }}
                    >
                      <span>Proceed to Checkout</span>
                      <ChevronRight size={17} />
                    </button>
                  </div>
                </div>
              )}

              {/* STEP 3: Contact & Payment Authorization */}
              {step === 3 && (
                <div className="animate-fade-in">
                  <h2 className="reserve-step-heading">Confirm & Authorize</h2>
                  <p className="reserve-step-caption">
                    Review important Iftar guidelines, guest details, and authorize your card hold.
                  </p>

                  <div className="ramadan-notice-panel">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#f59e0b', fontWeight: 700, fontSize: '0.96rem', marginBottom: '0.65rem' }}>
                      <AlertCircle size={18} /> Important Ramadan Guidelines
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', color: 'var(--color-text)', fontSize: '0.86rem', lineHeight: 1.5 }}>
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.55rem' }}>
                        <Clock size={16} style={{ color: '#f59e0b', marginTop: '2px', flexShrink: 0 }} />
                        <span><strong>Arrival Notice:</strong> Please arrive <strong>30 minutes before actual Iftar time</strong> so our team can seat your party smoothly.</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.55rem' }}>
                        <Info size={16} style={{ color: '#f59e0b', marginTop: '2px', flexShrink: 0 }} />
                        <span><strong>Prayer Facility Notice:</strong> Please note there is <strong>no dedicated prayer area on-site</strong>. The buffet opens immediately at exact Iftar time.</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.55rem' }}>
                        <CreditCard size={16} style={{ color: '#f59e0b', marginTop: '2px', flexShrink: 0 }} />
                        <span><strong>Payment Notice:</strong> Your card is only <strong>authorized</strong> now. Payment captures only when staff accepts & seats your reservation.</span>
                      </div>
                    </div>
                  </div>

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

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.85rem' }}>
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

                    <div className="form-group" style={{ marginTop: '0.35rem', marginBottom: '0.5rem' }}>
                      <label className="form-label">Card Information (Authorization Hold)</label>
                      <div id="ramadan-card-element" className="stripe-frame"></div>
                    </div>

                    {stripeError && (
                      <div style={{ color: 'var(--color-error)', margin: '0.75rem 0', fontSize: '0.86rem', textAlign: 'center' }}>
                        {stripeError}
                      </div>
                    )}

                    <div className="nav-buttons" style={{ marginTop: '1.35rem', paddingTop: '1.1rem', borderTop: '1px solid var(--color-border)' }}>
                      <button type="button" className="btn btn-outline" onClick={() => setStep(2)} style={{ borderRadius: '11px' }}>Back</button>
                      <button
                        type="submit"
                        className="btn btn-primary"
                        style={{ background: 'linear-gradient(135deg, #f59e0b, #d97706)', color: 'white', borderRadius: '11px', fontWeight: 700 }}
                        disabled={loading || !hasAdult}
                      >
                        {loading ? 'Authorizing Card...' : `Authorize Hold & Reserve ($${grandTotal.toFixed(2)})`}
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
  );
}
