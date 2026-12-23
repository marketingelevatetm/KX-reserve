"use client";
import React, { useState, useEffect, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { loadStripe } from '@stripe/stripe-js';
import { createUserWithEmailAndPassword } from 'firebase/auth';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../../firebase';
import { claimUnlinkedReservationsForUser } from '../../lib/customerAccounts';
import { triggerReservationNotifications } from '../../lib/notifications';
import { formatAssignedTables, formatBookingTimeRange } from '../../lib/floorPlanPresets';
import { formatTorontoDate } from '../../lib/timezone';
import { getManualHoldExpiryStatus, formatRemainingDurationShort, formatTorontoDeadline } from '../../lib/reservationPolicies';
import { CheckCircle, Clock, ShieldCheck, AlertCircle, CreditCard, MapPin, Phone, UserPlus, XCircle } from 'lucide-react';

function ManualPaymentContent() {
  const searchParams = useSearchParams();
  const reservationId = searchParams.get('res') || '';
  const token = searchParams.get('token') || '';

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reservation, setReservation] = useState(null);
  const [franchise, setFranchise] = useState(null);
  const [clientSecret, setClientSecret] = useState('');
  const [paymentIntentId, setPaymentIntentId] = useState('');
  const [stripeInstance, setStripeInstance] = useState(null);
  const [cardElement, setCardElement] = useState(null);
  const [paying, setPaying] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  // Optional 1-click customer account setup so manual reservations sync to My Reservations
  const [setupEmail, setSetupEmail] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [settingUpAccount, setSettingUpAccount] = useState(false);
  const [accountCreated, setAccountCreated] = useState(false);
  const [accountSetupError, setAccountSetupError] = useState('');

  useEffect(() => {
    if (!reservationId || !token) {
      setError('Invalid or incomplete payment link.');
      setLoading(false);
      return;
    }

    let mounted = true;
    let createdCard = null;
    let observer = null;

    const initPayment = async () => {
      try {
        const res = await fetch('/api/manual-payment', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'init',
            reservationId,
            token
          })
        });
        const data = await res.json();
        if (!mounted) return;

        if (data.reservation) {
          setReservation(data.reservation);
          if (data.reservation.email) setSetupEmail(data.reservation.email);
        }
        if (data.franchise) setFranchise(data.franchise);

        if (!res.ok) {
          setError(data.error || 'Unable to load payment session.');
          setLoading(false);
          return;
        }

        if (data.alreadyResolved) {
          setLoading(false);
          return;
        }

        setClientSecret(data.clientSecret);
        setPaymentIntentId(data.paymentIntentId);
        setLoading(false);

        const stripe = await loadStripe(data.publishableKey);
        if (!mounted || !stripe) return;
        setStripeInstance(stripe);

        setTimeout(() => {
          if (!mounted) return;
          const mountNode = document.getElementById('manual-stripe-card-element');
          if (!mountNode) return;

          const elements = stripe.elements();
          const getDark = () => document.documentElement.getAttribute('data-theme') === 'dark';
          const card = elements.create('card', {
            hidePostalCode: true,
            style: {
              base: {
                color: getDark() ? '#ffffff' : '#212529',
                fontFamily: 'Inter, system-ui, sans-serif',
                fontSmoothing: 'antialiased',
                fontSize: '16px',
                '::placeholder': { color: getDark() ? '#aab7c4' : '#6c757d' }
              },
              invalid: { color: '#fa755a', iconColor: '#fa755a' }
            }
          });
          card.mount('#manual-stripe-card-element');
          createdCard = card;
          setCardElement(card);

          observer = new MutationObserver(() => {
            const darkNow = getDark();
            card.update({
              style: {
                base: {
                  color: darkNow ? '#ffffff' : '#212529',
                  '::placeholder': { color: darkNow ? '#aab7c4' : '#6c757d' }
                }
              }
            });
          });
          observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
        }, 120);
      } catch (err) {
        if (!mounted) return;
        setError(err.message || 'Network error loading payment link.');
        setLoading(false);
      }
    };

    initPayment();

    return () => {
      mounted = false;
      if (observer) observer.disconnect();
      if (createdCard) createdCard.destroy();
    };
  }, [reservationId, token]);

  const handlePayNow = async (e) => {
    e.preventDefault();
    if (!stripeInstance || !cardElement || !clientSecret || paying) return;
    setPaying(true);
    setError('');

    try {
      const result = await stripeInstance.confirmCardPayment(clientSecret, {
        payment_method: {
          card: cardElement,
          billing_details: {
            name: reservation?.name || 'Guest',
            email: reservation?.email || undefined,
            phone: reservation?.phone || undefined,
          }
        }
      });

      if (result.error) {
        setError(result.error.message || 'Card payment failed.');
        setPaying(false);
        return;
      }

      if (result.paymentIntent?.status === 'succeeded') {
        const confirmRes = await fetch('/api/manual-payment', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'confirm',
            reservationId,
            token,
            paymentIntentId: result.paymentIntent.id || paymentIntentId
          })
        });
        const confirmData = await confirmRes.json();
        if (!confirmRes.ok) {
          setError(confirmData.error || 'Payment succeeded, but confirmation sync failed.');
          setPaying(false);
          return;
        }

        setReservation(confirmData.reservation);
        if (confirmData.franchise) setFranchise(confirmData.franchise);

        try {
          triggerReservationNotifications(
            {
              id: reservationId,
              ...confirmData.reservation,
              status: 'confirmed',
              paymentStatus: 'paid'
            },
            confirmData.franchise
          );
        } catch (notifErr) {
          console.warn('Confirmation notification warning:', notifErr);
        }
      }
    } catch (err) {
      setError(err.message || 'Unexpected payment error.');
    } finally {
      setPaying(false);
    }
  };

  const handleCreateAccountFromPay = async (e) => {
    e.preventDefault();
    const cleanEmail = String(setupEmail || reservation?.email || '').trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      return setAccountSetupError('Please enter a valid email address.');
    }
    if (!setupPassword || setupPassword.length < 6) {
      return setAccountSetupError('Password must be at least 6 characters.');
    }
    setSettingUpAccount(true);
    setAccountSetupError('');
    try {
      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, setupPassword);
      if (cred.user) {
        await setDoc(doc(db, 'users', cred.user.uid), {
          name: reservation?.name || cleanEmail.split('@')[0],
          email: cleanEmail,
          emailLower: cleanEmail.toLowerCase(),
          phone: reservation?.phone || '',
          createdAt: serverTimestamp()
        }, { merge: true });
        await claimUnlinkedReservationsForUser(db, cred.user.uid, cleanEmail);
        setAccountCreated(true);
        setReservation((prev) => prev ? { ...prev, hasAccount: true, email: cleanEmail } : prev);
      }
    } catch (err) {
      console.error(err);
      if (err.code === 'auth/email-already-in-use') {
        setAccountSetupError('An account with this email already exists — sign in on the Reservations Portal to see your booking.');
      } else {
        setAccountSetupError(err.message?.replace('Firebase:', '').trim() || 'Could not create account.');
      }
    } finally {
      setSettingUpAccount(false);
    }
  };

  const handleCustomerCancelBooking = async () => {
    if (!reservationId || !token || cancelling || paying) return;
    setCancelling(true);
    setError('');
    try {
      const cancelRes = await fetch('/api/manual-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'cancel',
          reservationId,
          token,
          reason: cancelReason,
        }),
      });
      const cancelData = await cancelRes.json();
      if (!cancelRes.ok) {
        setError(cancelData.error || 'Could not cancel reservation.');
        setCancelling(false);
        return;
      }

      setReservation(cancelData.reservation);
      if (cancelData.franchise) setFranchise(cancelData.franchise);
      setShowCancelConfirm(false);

      if (!cancelData.alreadyResolved) {
        try {
          triggerReservationNotifications(
            {
              id: reservationId,
              ...cancelData.reservation,
              status: 'cancelled',
              paymentStatus: 'void',
            },
            cancelData.franchise || franchise
          );
        } catch (notifErr) {
          console.warn('Cancel notification warning:', notifErr);
        }
      }
    } catch (err) {
      setError(err.message || 'Failed to cancel booking.');
    } finally {
      setCancelling(false);
    }
  };

  if (loading) {
    return (
      <div className="container" style={{ maxWidth: '620px', padding: '4rem 1.25rem', textAlign: 'center' }}>
        <div className="glass-panel" style={{ padding: '3rem 1.5rem' }}>
          <Clock size={34} color="var(--color-primary)" style={{ marginBottom: '1rem' }} />
          <h2 style={{ margin: '0 0 0.5rem' }}>Loading Reservation Payment...</h2>
          <p style={{ color: 'var(--color-text-muted)', margin: 0 }}>Connecting securely to KarachiXpress &amp; Stripe</p>
        </div>
      </div>
    );
  }

  if (!reservation) {
    return (
      <div className="container" style={{ maxWidth: '620px', padding: '4rem 1.25rem', textAlign: 'center' }}>
        <div className="glass-panel" style={{ padding: '3rem 1.5rem' }}>
          <AlertCircle size={36} color="var(--color-error)" style={{ marginBottom: '1rem' }} />
          <h2 style={{ margin: '0 0 0.5rem' }}>Payment Link Unavailable</h2>
          <p style={{ color: 'var(--color-text-muted)', marginBottom: '1.5rem' }}>{error || 'Please check the link or contact the restaurant branch.'}</p>
          <Link href="/" className="btn btn-primary" style={{ textDecoration: 'none' }}>Back to KarachiXpress</Link>
        </div>
      </div>
    );
  }

  const formattedDate = reservation.date ? formatTorontoDate(reservation.date) : '';
  const tableDisplay = formatAssignedTables(reservation);
  const isConfirmed = ['confirmed', 'seated', 'completed'].includes((reservation.status || '').toLowerCase());
  const isCancelled = ['cancelled', 'declined', 'no-show'].includes((reservation.status || '').toLowerCase());

  return (
    <div className="container animate-fade-in" style={{ maxWidth: '680px', padding: '2.5rem 1.25rem 4rem' }}>
      <div className="glass-panel" style={{ padding: '2rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', borderBottom: '1px solid var(--color-border)', paddingBottom: '1.1rem', marginBottom: '1.4rem' }}>
          <div>
            <div style={{ fontSize: '0.76rem', textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--color-primary)', fontWeight: 700 }}>
              KarachiXpress • {reservation.franchiseName}
            </div>
            <h1 style={{ fontSize: '1.55rem', margin: '0.2rem 0 0', fontWeight: 700 }}>
              {isConfirmed ? 'Reservation Confirmed!' : isCancelled ? 'Reservation Cancelled' : 'Complete Reservation Deposit'}
            </h1>
          </div>
          <span className={`badge ${isConfirmed ? 'badge-success' : isCancelled ? 'badge-error' : 'badge-warning'}`} style={{ fontSize: '0.78rem' }}>
            {isConfirmed ? 'CONFIRMED • PAID' : isCancelled ? reservation.status.toUpperCase() : 'PAYMENT WAITING'}
          </span>
        </div>

        {/* Reservation Summary Box */}
        <div style={{
          background: 'var(--subtle-bg)',
          border: '1px solid var(--color-border)',
          borderRadius: '12px',
          padding: '1rem 1.15rem',
          marginBottom: '1.35rem',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
          gap: '0.8rem',
          fontSize: '0.9rem'
        }}>
          <div>
            <div style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>Guest &amp; Ref</div>
            <div style={{ fontWeight: 700 }}>{reservation.name}</div>
            <div style={{ fontSize: '0.78rem', fontFamily: 'monospace', color: 'var(--color-text-muted)' }}>{reservation.bookingRef}</div>
          </div>
          <div>
            <div style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>Date &amp; Time</div>
            <div style={{ fontWeight: 700 }}>{formattedDate}</div>
            <div style={{ fontSize: '0.82rem', color: 'var(--color-primary)', fontWeight: 700 }}>{formatBookingTimeRange(reservation)}</div>
          </div>
          <div>
            <div style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>Party &amp; Table</div>
            <div style={{ fontWeight: 700 }}>{reservation.partySize} Guests</div>
            {tableDisplay && <div style={{ fontSize: '0.82rem', color: 'var(--color-success)', fontWeight: 700 }}>{tableDisplay}</div>}
          </div>
          <div>
            <div style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>Deposit Amount</div>
            <div style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--color-primary)' }}>
              ${Number(reservation.advancePrice).toFixed(2)} CAD
            </div>
          </div>
        </div>

        {isConfirmed ? (
          <div style={{ textAlign: 'center', padding: '1.5rem 1rem', background: 'rgba(52, 199, 89, 0.08)', border: '1px solid rgba(52, 199, 89, 0.35)', borderRadius: '12px' }}>
            <CheckCircle size={42} color="#16a34a" style={{ marginBottom: '0.75rem' }} />
            <h2 style={{ margin: '0 0 0.45rem', color: '#16a34a', fontSize: '1.3rem' }}>Payment Received &amp; Table Confirmed!</h2>
            <p style={{ margin: '0 0 1.25rem', color: 'var(--color-text-muted)', fontSize: '0.92rem' }}>
              Your deposit of <strong>${Number(reservation.advancePrice).toFixed(2)} CAD</strong> has been applied and your reservation at <strong>{reservation.franchiseName}</strong> is now confirmed.
            </p>
            <div style={{ display: 'flex', justifyContent: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
              <Link href="/reservations" className="btn btn-primary" style={{ textDecoration: 'none' }}>View Reservations Portal</Link>
              <Link href="/" className="btn btn-outline" style={{ textDecoration: 'none' }}>Back Home</Link>
            </div>
          </div>
        ) : isCancelled ? (
          <div style={{ padding: '1.25rem', background: 'rgba(239, 68, 68, 0.08)', border: '1px solid rgba(239, 68, 68, 0.35)', borderRadius: '12px', textAlign: 'center' }}>
            <AlertCircle size={34} color="var(--color-error)" style={{ marginBottom: '0.5rem' }} />
            <p style={{ margin: '0 0 0.5rem', fontWeight: 700, color: 'var(--color-error)' }}>
              This reservation hold has been cancelled.
            </p>
            {reservation.cancelReason && (
              <p style={{ margin: '0 0 0.75rem', fontSize: '0.88rem', color: 'var(--color-text-muted)' }}>
                Reason: {reservation.cancelReason}
              </p>
            )}
            <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--color-text-muted)' }}>
              Please contact {reservation.franchiseName}{reservation.franchisePhone ? ` at ${reservation.franchisePhone}` : ''} for assistance or book a new table online.
            </p>
          </div>
        ) : (
          <form onSubmit={handlePayNow} style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem' }}>
            {(() => {
              const expiryInfo = getManualHoldExpiryStatus(reservation);
              if (!expiryInfo.deadlineMs) return null;
              return (
                <div style={{
                  background: 'rgba(168, 85, 247, 0.08)',
                  border: '1px solid rgba(168, 85, 247, 0.35)',
                  borderRadius: '10px',
                  padding: '0.75rem 0.95rem',
                  fontSize: '0.82rem',
                  lineHeight: 1.5,
                  color: 'var(--color-text)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '0.5rem'
                }}>
                  <span>
                    ⏳ <strong>Payment Window ({expiryInfo.windowHours}h):</strong> Complete by <strong>{formatTorontoDeadline(expiryInfo.deadlineMs)}</strong> or this hold auto-cancels.
                  </span>
                  <span style={{ fontWeight: 800, color: '#a855f7', fontSize: '0.78rem' }}>
                    {formatRemainingDurationShort(expiryInfo.remainingMs)}
                  </span>
                </div>
              );
            })()}

            <div style={{
              background: 'rgba(245, 158, 11, 0.08)',
              border: '1px solid rgba(245, 158, 11, 0.3)',
              borderRadius: '10px',
              padding: '0.85rem 1rem',
              fontSize: '0.82rem',
              lineHeight: 1.55,
              color: 'var(--color-text)'
            }}>
              <strong>Important Reservation Information:</strong>
              <div style={{ marginTop: '0.35rem', color: 'var(--color-text-muted)' }}>
                Your booking deposit will be applied toward your final food bill. A 10-minute grace period is provided, and each table is reserved for 90 minutes from your scheduled reservation time (or the reserved manual window). A 15% gratuity applies to parties of 5 or more.
              </div>
            </div>

            {error && (
              <div role="alert" style={{ background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.35)', color: 'var(--color-error)', borderRadius: '10px', padding: '0.75rem 0.9rem', fontSize: '0.86rem', fontWeight: 600 }}>
                {error}
              </div>
            )}

            <div>
              <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                <CreditCard size={15} color="var(--color-primary)" /> Card Details (Secured by Stripe)
              </label>
              <div
                id="manual-stripe-card-element"
                style={{
                  padding: '0.9rem 1rem',
                  borderRadius: '10px',
                  border: '1px solid var(--color-border)',
                  background: 'var(--color-surface)'
                }}
              />
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              disabled={paying || cancelling || !clientSecret}
              style={{ width: '100%', padding: '0.9rem', fontSize: '1rem', fontWeight: 700 }}
            >
              {paying ? 'Processing Payment...' : `Pay $${Number(reservation.advancePrice).toFixed(2)} CAD & Confirm Reservation`}
            </button>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.65rem' }}>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>
                <ShieldCheck size={14} /> Instant confirmation once card payment succeeds.
              </div>
              {!showCancelConfirm && (
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={paying || cancelling}
                  onClick={() => setShowCancelConfirm(true)}
                  style={{ padding: '0.4rem 0.85rem', fontSize: '0.8rem', color: 'var(--color-error)', borderColor: 'rgba(239, 68, 68, 0.4)', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                >
                  <XCircle size={14} /> Cancel Booking
                </button>
              )}
            </div>

            {showCancelConfirm && (
              <div style={{
                background: 'rgba(239, 68, 68, 0.08)',
                border: '1px solid rgba(239, 68, 68, 0.35)',
                borderRadius: '10px',
                padding: '0.9rem 1rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.6rem'
              }}>
                <strong style={{ fontSize: '0.88rem', color: 'var(--color-error)' }}>
                  Cancel this table hold?
                </strong>
                <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--color-text-muted)', lineHeight: 1.45 }}>
                  Cancelling releases the reserved table(s) immediately and sends a cancellation confirmation. No payment will be charged.
                </p>
                <input
                  type="text"
                  className="form-control"
                  placeholder="Optional reason (e.g., plans changed)"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={cancelling}
                    onClick={() => setShowCancelConfirm(false)}
                    style={{ padding: '0.4rem 0.85rem', fontSize: '0.82rem' }}
                  >
                    Keep Hold
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={cancelling}
                    onClick={handleCustomerCancelBooking}
                    style={{ padding: '0.4rem 0.9rem', fontSize: '0.82rem', background: '#ef4444', borderColor: '#ef4444' }}
                  >
                    {cancelling ? 'Cancelling...' : 'Confirm Cancel Booking'}
                  </button>
                </div>
              </div>
            )}
          </form>
        )}

        {(reservation.franchiseLocation || reservation.franchisePhone) && (
          <div style={{ marginTop: '1.5rem', paddingTop: '1rem', borderTop: '1px solid var(--color-border)', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.6rem', fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>
            {reservation.franchiseLocation && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                <MapPin size={13} /> {reservation.franchiseLocation}
              </span>
            )}
            {reservation.franchisePhone && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                <Phone size={13} /> {reservation.franchisePhone}
              </span>
            )}
          </div>
        )}

        {!isCancelled && !reservation.hasAccount && (
          <div style={{
            marginTop: '1.5rem',
            padding: '1.15rem 1.25rem',
            borderRadius: '12px',
            background: 'var(--subtle-bg)',
            border: '1px solid var(--color-border)'
          }}>
            {accountCreated ? (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem' }}>
                <div style={{ color: '#16a34a', fontWeight: 700, fontSize: '0.92rem' }}>
                  ✓ Account created and linked to your booking!
                </div>
                <Link href="/reservations" className="btn btn-primary" style={{ textDecoration: 'none', padding: '0.45rem 0.9rem', fontSize: '0.84rem' }}>
                  View in My Reservations →
                </Link>
              </div>
            ) : (
              <form onSubmit={handleCreateAccountFromPay} style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 700, fontSize: '0.95rem' }}>
                  <UserPlus size={16} color="var(--color-primary)" />
                  <span>Set Up Your KarachiXpress Account (Optional)</span>
                </div>
                <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--color-text-muted)', lineHeight: 1.45 }}>
                  You can pay without an account above. Create a password anytime to link this reservation to your account and track it under My Reservations.
                </p>
                {accountSetupError && (
                  <div style={{ color: 'var(--color-error)', fontSize: '0.8rem', fontWeight: 600 }}>
                    {accountSetupError}
                  </div>
                )}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '0.65rem' }}>
                  <input
                    type="email"
                    required
                    className="form-control"
                    placeholder="you@email.com"
                    value={setupEmail}
                    onChange={(e) => setSetupEmail(e.target.value)}
                  />
                  <input
                    type="password"
                    required
                    minLength={6}
                    className="form-control"
                    placeholder="Choose a password (6+ chars)"
                    value={setupPassword}
                    onChange={(e) => setSetupPassword(e.target.value)}
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.6rem' }}>
                  <Link href={`/reservations?setup=1&email=${encodeURIComponent(setupEmail || '')}`} style={{ fontSize: '0.8rem', color: 'var(--color-primary)', fontWeight: 600 }}>
                    Or sign in / set up on Reservations Portal →
                  </Link>
                  <button type="submit" className="btn btn-outline" disabled={settingUpAccount} style={{ padding: '0.45rem 0.95rem', fontSize: '0.84rem' }}>
                    {settingUpAccount ? 'Creating Account...' : 'Create Account & Link Booking'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default function ManualPaymentPage() {
  return (
    <Suspense fallback={<div style={{ padding: '4rem', textAlign: 'center' }}>Loading payment link...</div>}>
      <ManualPaymentContent />
    </Suspense>
  );
}
