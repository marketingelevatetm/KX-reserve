"use client";
import React, { useState, useEffect, useMemo } from 'react';
import {
  collection,
  query,
  orderBy,
  where,
  onSnapshot,
  doc,
  updateDoc,
  getDocs,
  addDoc,
  serverTimestamp
} from 'firebase/firestore';
import { db } from '../../firebase';
import { triggerReservationNotifications, triggerThankYouReviewNotifications, triggerManualBookingPaymentNotifications } from '../../lib/notifications';
import { formatPhoneNumber } from '../../lib/phoneUtils';
import { resolveAdminBranchAccess } from '../../lib/adminAccess';
import { getTorontoDateStr, addDaysToTorontoDateStr, getTorontoYearMonth, formatTorontoDate, getTorontoTimeHHMM, addMinutesToHHMM } from '../../lib/timezone';
import { saveTableReservationBlock } from '../../lib/tableReservations';
import { findCustomerUidByEmail } from '../../lib/customerAccounts';
import {
  resolveBranchTimingPolicies,
  getManualHoldExpiryStatus,
  formatRemainingDurationShort,
  formatTorontoDeadline
} from '../../lib/reservationPolicies';
import {
  getAllTablesFromFloorPlan,
  getCombinableTablesForPrimary,
  getReservationTableLabels,
  formatAssignedTables,
  findTableConflict,
  getTableBookingsForDate,
  evaluateTableCapacity,
  formatTime12h,
  formatTimeRange90m,
  formatBookingTimeRange,
  timeToMinutes
} from '../../lib/floorPlanPresets';
import AdminModal from './AdminModal';
import {
  Star,
  LayoutGrid,
  List as ListIcon,
  Link2,
  Clock,
  Users,
  Check,
  X,
  AlertCircle,
  GripVertical,
  Calendar as CalendarIcon,
  Bell,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  KeyRound
} from 'lucide-react';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export default function ReservationWorkspace({ userFranchiseId, userFranchiseIds, userRole }) {
  const todayStr = getTorontoDateStr();
  const tomorrowStr = addDaysToTorontoDateStr(todayStr, 1);

  const access = useMemo(
    () => resolveAdminBranchAccess({ role: userRole, franchiseId: userFranchiseId, franchiseIds: userFranchiseIds }),
    [userRole, userFranchiseId, JSON.stringify(userFranchiseIds)]
  );

  const [reservations, setReservations] = useState([]);
  const [seatedWalkins, setSeatedWalkins] = useState([]);
  const [returningIds, setReturningIds] = useState(new Set());
  const [franchises, setFranchises] = useState([]);
  const [selectedBranchId, setSelectedBranchId] = useState(
    access.isMultiBranch ? (access.allowedBranchIds[0] || '') : access.primaryBranchId
  );

  // Filters & View Modes
  const [dateFilter, setDateFilter] = useState(todayStr); // YYYY-MM-DD or 'all'
  const [timeFilter, setTimeFilter] = useState('all'); // 'all' or 'HH:MM'
  const [railFilter, setRailFilter] = useState('active'); // 'active' | 'all'
  const [viewMode, setViewMode] = useState('floor'); // 'floor' | 'list'
  const [activeZoneId, setActiveZoneId] = useState('');

  // Rich Calendar Modal state
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calMonth, setCalMonth] = useState(() => {
    const { year, month } = getTorontoYearMonth();
    return new Date(year, month, 1);
  });

  // Drag / Ticket selection & Multi-table Combine state
  const [selectedTicket, setSelectedTicket] = useState(null);
  const [draggedTicketId, setDraggedTicketId] = useState(null);
  const [combineMode, setCombineMode] = useState(false);
  const [combineSelection, setCombineSelection] = useState([]);

  // Modals (all rendered via portal AdminModal)
  const [assignModal, setAssignModal] = useState(null); // { res, table1, extraTables, combine }
  const [manualTableFallback, setManualTableFallback] = useState('');
  const [inspectTableModal, setInspectTableModal] = useState(null); // { table, bookings, conflictWarning }
  const [manualBookModal, setManualBookModal] = useState(null); // { table, date, fromTime, toTime, partySize, name, phone, email, blockCustomerSlots, isInternalStaff }
  const [passcodeModal, setPasscodeModal] = useState(null); // { mode: 'cancel_booking' | 'unlock_internal_staff', reservation, passcode, reason, error, verifying }
  const [toastMsg, setToastMsg] = useState('');
  const [processingId, setProcessingId] = useState(null);

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 3400);
  };

  const accessibleFranchises = useMemo(
    () => access.filterAccessibleBranches(franchises),
    [franchises, access]
  );

  useEffect(() => {
    const unsubF = onSnapshot(collection(db, 'franchises'), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      setFranchises(list);
      const allowed = access.filterAccessibleBranches(list);
      if (access.isMultiBranch) {
        setSelectedBranchId((prev) => (prev && access.canAccessBranch(prev) ? prev : (allowed[0]?.id || '')));
      } else {
        setSelectedBranchId(access.primaryBranchId);
      }
    });

    const q = query(collection(db, 'reservations'));
    const unsubRes = onSnapshot(q, (snap) => {
      const arr = [];
      snap.forEach((docSnap) => {
        const d = { id: docSnap.id, ...docSnap.data() };
        if (!access.canAccessBranch(d.franchiseId)) return;
        arr.push(d);
      });
      const getSortMs = (item) => {
        if (item?.timestamp?.toMillis) return item.timestamp.toMillis();
        if (typeof item?.timestamp === 'number') return item.timestamp;
        if (item?.createdAt?.toMillis) return item.createdAt.toMillis();
        return 0;
      };
      arr.sort((a, b) => getSortMs(b) - getSortMs(a));
      setReservations(arr);
    });

    const unsubWalkins = onSnapshot(
      query(collection(db, 'waitlist'), where('status', '==', 'seated')),
      (snap) => {
        const wArr = [];
        snap.forEach((docSnap) => {
          const d = { id: docSnap.id, ...docSnap.data() };
          if (!access.canAccessBranch(d.franchiseId)) return;
          if (d.tableCleared) return;
          wArr.push(d);
        });
        setSeatedWalkins(wArr);
      }
    );

    const fetchReturning = async () => {
      try {
        const retQ = query(collection(db, 'reservations'), where('status', '==', 'confirmed'));
        const docsSnap = await getDocs(retQ);
        const userCounts = {};
        docsSnap.forEach((d) => {
          const data = d.data();
          if (!access.canAccessBranch(data.franchiseId)) return;
          if (data.userId) userCounts[data.userId] = (userCounts[data.userId] || 0) + 1;
        });
        setReturningIds(new Set(Object.keys(userCounts).filter((k) => userCounts[k] >= 1)));
      } catch (err) {
        console.error(err);
      }
    };
    fetchReturning();

    return () => {
      unsubF();
      unsubRes();
      unsubWalkins();
    };
  }, [access.primaryBranchId, access.isMultiBranch, JSON.stringify(access.allowedBranchIds)]);

  const activeFranchise = useMemo(() => {
    const id = access.isMultiBranch ? selectedBranchId : access.primaryBranchId;
    return franchises.find((f) => f.id === id) || null;
  }, [franchises, selectedBranchId, access]);
  const hqFranchise = useMemo(() => franchises.find((f) => f.id === 'hq') || null, [franchises]);

  // Periodically sweep expired unpaid manual bookings while admin workspace is open
  useEffect(() => {
    const branchId = activeFranchise?.id || selectedBranchId;
    if (!branchId) return;
    const runSweep = () => {
      fetch('/api/expire-manual-bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ franchiseId: branchId === 'all' ? '' : branchId }),
      }).catch(() => {});
    };
    runSweep();
    const timer = setInterval(runSweep, 60000);
    return () => clearInterval(timer);
  }, [activeFranchise?.id, selectedBranchId]);

  const floorPlan = activeFranchise?.floorPlan;
  const hasFloorPlan = Boolean(floorPlan?.enabled && Array.isArray(floorPlan?.zones) && floorPlan.zones.length > 0);
  const zones = floorPlan?.zones || [];
  const allBranchTables = useMemo(() => getAllTablesFromFloorPlan(floorPlan), [floorPlan]);

  useEffect(() => {
    if (hasFloorPlan) {
      setViewMode('floor');
      setActiveZoneId((prev) => (zones.some((z) => z.id === prev) ? prev : zones[0]?.id || ''));
    } else {
      setViewMode('list');
      setActiveZoneId('');
    }
    setSelectedTicket(null);
    setCombineMode(false);
    setCombineSelection([]);
  }, [activeFranchise?.id, hasFloorPlan]);

  // Filter reservations strictly for the active accessible branch + merge any legacy seated walk-ins
  const branchReservations = useMemo(() => {
    const targetFid = access.isMultiBranch ? selectedBranchId : access.primaryBranchId;
    const filteredRes = reservations.filter((r) => {
      if (!access.canAccessBranch(r.franchiseId)) return false;
      return !targetFid || targetFid === 'all' || r.franchiseId === targetFid;
    });

    const linkedIds = new Set(reservations.map((r) => r.id));
    const linkedWaitIds = new Set(reservations.map((r) => r.waitlistId).filter(Boolean));
    const virtualWalkins = [];

    seatedWalkins.forEach((w) => {
      if (w.tableCleared) return;
      if (!access.canAccessBranch(w.franchiseId)) return;
      if (targetFid && targetFid !== 'all' && w.franchiseId !== targetFid) return;
      if (linkedWaitIds.has(w.id)) return;
      if (w.linkedReservationId && linkedIds.has(w.linkedReservationId)) return;

      const seatedAtMs = w.seatedAt?.toMillis
        ? w.seatedAt.toMillis()
        : (w.statusUpdatedAt?.toMillis ? w.statusUpdatedAt.toMillis() : (w.timestamp?.toMillis ? w.timestamp.toMillis() : Date.now()));
      const wDate = getTorontoDateStr(seatedAtMs);
      const wTime = getTorontoTimeHHMM(seatedAtMs);
      const tblArr = getReservationTableLabels(w);
      virtualWalkins.push({
        id: w.linkedReservationId || `walkin_${w.id}`,
        _isVirtualWalkin: true,
        waitlistId: w.id,
        bookingRef: `WK-${String(w.id).slice(0, 6).toUpperCase()}`,
        name: w.name || 'Walk-in Guest',
        phone: w.phone || '',
        email: w.email || '',
        partySize: Number(w.partySize) || 2,
        bracket: w.bracket || 'small',
        franchiseId: w.franchiseId,
        date: wDate,
        time: wTime,
        endTime: addMinutesToHHMM(wTime, 90),
        table: tblArr.join(' + '),
        tables: tblArr,
        isCombined: tblArr.length > 1,
        isManual: true,
        isWalkinBlock: true,
        source: 'walkin',
        status: 'seated',
        timestamp: seatedAtMs,
      });
    });

    if (virtualWalkins.length === 0) return filteredRes;
    const merged = [...virtualWalkins, ...filteredRes];
    const getSortMs = (item) => {
      if (item?.timestamp?.toMillis) return item.timestamp.toMillis();
      if (typeof item?.timestamp === 'number') return item.timestamp;
      if (item?.createdAt?.toMillis) return item.createdAt.toMillis();
      return 0;
    };
    merged.sort((a, b) => getSortMs(b) - getSortMs(a));
    return merged;
  }, [reservations, seatedWalkins, selectedBranchId, access]);

  // Aggregate telemetry per date across active branch (for badges + calendar popup)
  const bookingsByDate = useMemo(() => {
    const map = {};
    branchReservations.forEach((r) => {
      if (!r.date) return;
      const st = (r.status || 'pending').toLowerCase();
      if (['declined', 'cancelled'].includes(st)) return;
      if (!map[r.date]) map[r.date] = { total: 0, pending: 0, confirmed: 0, seated: 0, completed: 0, awaiting_payment: 0 };
      map[r.date].total += 1;
      if (st === 'pending') map[r.date].pending += 1;
      else if (st === 'awaiting_payment') map[r.date].awaiting_payment += 1;
      else if (st === 'confirmed') map[r.date].confirmed += 1;
      else if (st === 'seated') map[r.date].seated += 1;
      else if (st === 'completed') map[r.date].completed += 1;
    });
    return map;
  }, [branchReservations]);

  // Compute notifications for bookings sitting on OTHER dates than currently viewed dateFilter
  const otherDatesStats = useMemo(() => {
    let totalOtherUpcoming = 0;
    let pendingOther = 0;
    const datesWithPending = [];

    Object.entries(bookingsByDate).forEach(([dStr, counts]) => {
      if (dateFilter !== 'all' && dStr === dateFilter) return;
      if (dStr >= todayStr) {
        totalOtherUpcoming += counts.total;
        pendingOther += counts.pending;
        if (counts.pending > 0) datesWithPending.push({ date: dStr, ...counts });
      }
    });

    datesWithPending.sort((a, b) => a.date.localeCompare(b.date));
    return {
      totalOtherUpcoming,
      pendingOther,
      datesWithPending,
      todayCount: bookingsByDate[todayStr]?.total || 0,
      tomorrowCount: bookingsByDate[tomorrowStr]?.total || 0,
      tomorrowPending: bookingsByDate[tomorrowStr]?.pending || 0,
    };
  }, [bookingsByDate, dateFilter, todayStr, tomorrowStr]);

  // Reservations matching date filter
  const dateFilteredReservations = useMemo(() => {
    if (dateFilter === 'all') return branchReservations;
    return branchReservations.filter((r) => r.date === dateFilter);
  }, [branchReservations, dateFilter]);

  // Unique sorted time slots present on selected date
  const availableTimesForDate = useMemo(() => {
    const set = new Set();
    dateFilteredReservations.forEach((r) => {
      if (r.time) set.add(r.time);
    });
    return Array.from(set).sort();
  }, [dateFilteredReservations]);

  // Final filtered reservations (date + time)
  const visibleReservations = useMemo(() => {
    if (timeFilter === 'all') return dateFilteredReservations;
    return dateFilteredReservations.filter((r) => r.time === timeFilter);
  }, [dateFilteredReservations, timeFilter]);

  // Chef Receipt Rail tickets
  const railTickets = useMemo(() => {
    return visibleReservations.filter((r) => {
      const st = (r.status || 'pending').toLowerCase();
      if (railFilter === 'active') {
        if (st === 'pending' || st === 'awaiting_payment') return true;
        if ((st === 'confirmed' || st === 'seated') && getReservationTableLabels(r).length === 0) return true;
        return false;
      }
      if (railFilter === 'walkins') {
        return Boolean(r.isWalkinBlock) && st === 'seated';
      }
      return !['declined', 'cancelled', 'completed'].includes(st);
    });
  }, [visibleReservations, railFilter]);

  const walkinTicketsCount = useMemo(
    () => visibleReservations.filter((r) => r.isWalkinBlock && r.status === 'seated').length,
    [visibleReservations]
  );

  const allActiveTicketsCount = useMemo(
    () => visibleReservations.filter((r) => !['declined', 'cancelled', 'completed'].includes((r.status || 'pending').toLowerCase())).length,
    [visibleReservations]
  );

  // Active ticket either dragged or clicked
  const activeTicket = useMemo(() => {
    if (draggedTicketId) {
      return branchReservations.find((r) => r.id === draggedTicketId) || selectedTicket;
    }
    return selectedTicket;
  }, [draggedTicketId, selectedTicket, branchReservations]);

  const evalDate = activeTicket?.date || (dateFilter !== 'all' ? dateFilter : todayStr);
  const evalTime = activeTicket?.time || (timeFilter !== 'all' ? timeFilter : '');

  // All guests currently occupying tables on evalDate for 1-click quick billing clear
  const seatedNowOnDate = useMemo(
    () => branchReservations.filter((r) => r.date === evalDate && r.status === 'seated'),
    [branchReservations, evalDate]
  );

  // Calendar Grid cells for Calendar Popup
  const calendarDays = useMemo(() => {
    const year = calMonth.getFullYear();
    const month = calMonth.getMonth();
    const firstDayIdx = new Date(year, month, 1).getDay();
    const totalDays = new Date(year, month + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < firstDayIdx; i++) cells.push(null);
    for (let day = 1; day <= totalDays; day++) {
      cells.push(`${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
    }
    return cells;
  }, [calMonth]);

  // Commit table assignment (1 or 2 tables) + Stripe capture if pending
  const commitAssignment = async (res, tablesList) => {
    const cleanTables = tablesList.map((t) => String(t).trim()).filter(Boolean);
    if (cleanTables.length === 0) {
      return alert('Please choose at least one table.');
    }

    for (const tbl of cleanTables) {
      const conflict = findTableConflict({
        tableLabel: tbl,
        date: res.date,
        time: res.time,
        endTime: res.endTime || '',
        franchiseId: res.franchiseId,
        reservations: branchReservations,
        ignoreReservationId: res.id,
      });
      if (conflict) {
        return alert(
          `Conflict: Table ${tbl} is already booked by ${conflict.name} (${formatTimeRange90m(conflict.time)}).`
        );
      }
    }

    setProcessingId(res.id);
    try {
      if (res.status === 'pending' && res.paymentIntentId && res.paymentStatus === 'authorized') {
        const capRes = await fetch('/api/capture-payment', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            paymentIntentId: res.paymentIntentId,
            franchiseId: res.franchiseId,
            reservationId: res.id,
          }),
        });
        const capData = await capRes.json();
        if (!capRes.ok) {
          setProcessingId(null);
          return alert('Stripe hold capture failed: ' + (capData.error || 'Unknown Stripe error'));
        }
      }

      const nextPayStatus =
        res.status === 'pending' && res.paymentIntentId ? 'paid' : res.paymentStatus || 'authorized';
      const formattedLabel = cleanTables.join(' + ');
      const nextStatus = res.status === 'pending' ? 'confirmed' : res.status;

      if (res._isVirtualWalkin) {
        const fObj = franchises.find((f) => f.id === res.franchiseId) || activeFranchise || { id: res.franchiseId, name: 'KarachiXpress' };
        const created = await saveTableReservationBlock({
          db,
          franchise: fObj,
          reservations: branchReservations,
          name: res.name,
          phone: res.phone,
          email: res.email,
          partySize: res.partySize,
          date: res.date,
          fromTime: res.time,
          toTime: res.endTime || addMinutesToHHMM(res.time, 90),
          tablesToBook: cleanTables,
          bracketId: res.bracket || 'small',
          source: 'walkin',
          status: 'seated',
          blockCustomerSlots: false,
          waitlistId: res.waitlistId
        });
        if (res.waitlistId) {
          await updateDoc(doc(db, 'waitlist', res.waitlistId), {
            table: formattedLabel,
            tables: cleanTables,
            linkedReservationId: created.id,
            tableCleared: false,
          });
        }
      } else {
        await updateDoc(doc(db, 'reservations', res.id), {
          status: nextStatus,
          table: formattedLabel,
          tables: cleanTables,
          isCombined: cleanTables.length > 1,
          paymentStatus: nextPayStatus,
        });

        if (res.waitlistId) {
          try {
            await updateDoc(doc(db, 'waitlist', res.waitlistId), {
              table: formattedLabel,
              tables: cleanTables,
              linkedReservationId: res.id,
              tableCleared: false,
            });
          } catch (waitErr) {
            console.warn('Walk-in table sync warning:', waitErr);
          }
        }
      }

      if (!res.isWalkinBlock) {
        try {
          const updatedDoc = {
            ...res,
            status: nextStatus,
            table: formattedLabel,
            tables: cleanTables,
            isCombined: cleanTables.length > 1,
            paymentStatus: nextPayStatus,
          };
          const fDoc = franchises.find((f) => f.id === res.franchiseId) || activeFranchise;
          triggerReservationNotifications(updatedDoc, fDoc);
        } catch (e) {
          console.warn('Notification warning:', e);
        }
      }

      setAssignModal(null);
      setSelectedTicket(null);
      setCombineMode(false);
      setCombineSelection([]);
      showToast(
        cleanTables.length > 1
          ? `Combined ${formatAssignedTables(cleanTables)} for ${res.name} (${formatTimeRange90m(res.time)}).`
          : `Assigned ${formatAssignedTables(cleanTables)} to ${res.name} (${formatTimeRange90m(res.time)}).`
      );
    } catch (err) {
      console.error(err);
      alert('Error assigning table: ' + err.message);
    } finally {
      setProcessingId(null);
    }
  };

  const computeDefaultDeposit = (pSize) => {
    const n = Math.max(1, parseInt(pSize, 10) || 2);
    const branchBrackets = activeFranchise?.partyBrackets || [];
    const matched = branchBrackets.find((b) => n >= Number(b.minSize) && n <= Number(b.maxSize));
    return Number(matched?.advancePrice) || n * 10;
  };

  const getManualPaymentUrl = (res) => {
    if (!res?.id || !res?.paymentToken || typeof window === 'undefined') return '';
    return `${window.location.origin}/pay?res=${encodeURIComponent(res.id)}&token=${encodeURIComponent(res.paymentToken)}`;
  };

  const copyManualPayLink = (res) => {
    const url = getManualPaymentUrl(res);
    if (!url) return alert('Payment link is not available for this record.');
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(url).then(() => showToast('Payment link copied to clipboard!'));
    } else {
      window.prompt('Copy manual reservation payment link:', url);
    }
  };

  const openPasscodeCancel = (res, defaultReason = '') => {
    if (!res || processingId === res.id) return;
    setPasscodeModal({
      mode: 'cancel_booking',
      reservation: res,
      passcode: '',
      reason: defaultReason || (res.status === 'awaiting_payment' ? 'Payment not received / Payment issue' : 'Cancelled by Admin'),
      error: '',
      verifying: false
    });
  };

  const openPasscodeInternalStaff = () => {
    setPasscodeModal({
      mode: 'unlock_internal_staff',
      reservation: null,
      passcode: '',
      reason: '',
      error: '',
      verifying: false
    });
  };

  const handlePasscodeSubmit = async (e) => {
    e.preventDefault();
    if (!passcodeModal || passcodeModal.verifying) return;
    const code = String(passcodeModal.passcode || '').trim();
    if (!code) {
      setPasscodeModal((prev) => (prev ? { ...prev, error: 'Please enter an Admin or Branch Passcode.' } : prev));
      return;
    }

    const res = passcodeModal.reservation;
    const targetFranchiseId =
      passcodeModal.mode === 'cancel_booking'
        ? (res?.franchiseId || selectedBranchId)
        : selectedBranchId;

    setPasscodeModal((prev) => (prev ? { ...prev, verifying: true, error: '' } : prev));
    try {
      const verifyResp = await fetch('/api/verify-passcode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: code, franchiseId: targetFranchiseId })
      });
      const verifyData = await verifyResp.json().catch(() => ({}));
      if (!verifyResp.ok || !verifyData.valid) {
        setPasscodeModal((prev) =>
          prev
            ? { ...prev, verifying: false, error: verifyData.error || 'Invalid Admin or Branch Passcode.' }
            : prev
        );
        return;
      }

      if (passcodeModal.mode === 'unlock_internal_staff') {
        setManualBookModal((prev) => (prev ? { ...prev, isInternalStaff: true, depositAmount: 0 } : prev));
        setPasscodeModal(null);
        showToast(
          `Internal Staff booking unlocked (${verifyData.scope === 'super_admin' ? 'Global' : 'Branch'} Passcode).`
        );
        return;
      }

      if (!res) {
        setPasscodeModal(null);
        return;
      }

      setProcessingId(res.id);
      if (res.paymentIntentId && ['authorized', 'awaiting_payment'].includes(res.paymentStatus)) {
        await fetch('/api/cancel-payment', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            paymentIntentId: res.paymentIntentId,
            franchiseId: res.franchiseId,
            reservationId: res.id,
          }),
        }).catch((err) => console.warn('Stripe cancel error:', err));
      }

      const cancelReason = String(passcodeModal.reason || '').trim() || 'Cancelled by Admin';
      const payload = {
        status: 'cancelled',
        paymentStatus: 'void',
        cancelReason,
        cancelledAt: serverTimestamp(),
        cancelledByPasscodeScope: verifyData.scope || 'franchise',
        previousStatus: res.status || 'confirmed',
        previousTable: res.table || '',
        previousTables: Array.isArray(res.tables) ? res.tables : [],
        previousIsCombined: Boolean(res.isCombined),
        table: '',
        tables: [],
        isCombined: false,
      };

      await updateDoc(doc(db, 'reservations', res.id), payload);

      if (res.waitlistId) {
        await updateDoc(doc(db, 'waitlist', res.waitlistId), {
          status: 'cancelled',
          table: '',
          tables: []
        }).catch(() => {});
      }

      if (!res.isWalkinBlock && !res.isInternalStaff) {
        try {
          const fDoc = franchises.find((f) => f.id === res.franchiseId) || activeFranchise;
          triggerReservationNotifications({ ...res, ...payload }, fDoc);
        } catch (err) {
          console.warn(err);
        }
      }

      if (inspectTableModal) {
        setInspectTableModal((prev) =>
          prev ? { ...prev, bookings: prev.bookings.filter((b) => b.id !== res.id) } : null
        );
      }

      setPasscodeModal(null);
      showToast(`Cancelled ${res.name}'s booking (${verifyData.scope === 'super_admin' ? 'Global' : 'Branch'} Passcode) & released table(s).`);
    } catch (err) {
      console.error(err);
      setPasscodeModal((prev) =>
        prev ? { ...prev, verifying: false, error: err.message || 'Passcode verification failed.' } : prev
      );
    } finally {
      setProcessingId(null);
    }
  };

  const canSeatReservation = (res) => Boolean(res && res.date === todayStr);

  const updateStatus = async (res, status) => {
    if (status === 'seated' && !canSeatReservation(res)) {
      return alert(`Reservations can only be marked Seated on their scheduled date (${res.date}). Today in Toronto is ${todayStr}.`);
    }

    setProcessingId(res.id);
    try {
      if (['declined', 'cancelled'].includes(status) && res.paymentIntentId && res.paymentStatus === 'authorized') {
        await fetch('/api/cancel-payment', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            paymentIntentId: res.paymentIntentId,
            franchiseId: res.franchiseId,
            reservationId: res.id,
          }),
        }).catch((e) => console.error('Stripe cancel error:', e));
      }

      const nextPayStatus =
        ['declined', 'cancelled'].includes(status) && res.paymentStatus === 'authorized'
          ? 'void'
          : res.paymentStatus || 'authorized';

      const payload = {
        status,
        paymentStatus: nextPayStatus,
        previousStatus: res.status || 'pending',
        previousTable: res.table || '',
        previousTables: Array.isArray(res.tables) ? res.tables : [],
        previousIsCombined: Boolean(res.isCombined),
      };
      if (['declined', 'cancelled', 'no-show'].includes(status)) {
        payload.table = '';
        payload.tables = [];
        payload.isCombined = false;
      }

      if (!res._isVirtualWalkin) {
        await updateDoc(doc(db, 'reservations', res.id), payload);
      }
      if (res.waitlistId && ['declined', 'cancelled', 'no-show'].includes(status)) {
        try {
          await updateDoc(doc(db, 'waitlist', res.waitlistId), {
            status: status === 'no-show' ? 'no-show' : 'cancelled',
            table: '',
            tables: [],
            statusUpdatedAt: serverTimestamp(),
          });
        } catch (waitErr) {
          console.warn('Walk-in status sync warning:', waitErr);
        }
      }

      if (!res.isWalkinBlock) {
        try {
          const fDoc = franchises.find((f) => f.id === res.franchiseId) || activeFranchise;
          triggerReservationNotifications({ ...res, ...payload }, fDoc);
        } catch (e) {
          console.warn(e);
        }
      }

      if (inspectTableModal) {
        setInspectTableModal((prev) =>
          prev
            ? {
                ...prev,
                bookings: prev.bookings
                  .filter((b) => b.id !== res.id || !['declined', 'cancelled', 'no-show'].includes(status))
                  .map((b) => (b.id === res.id ? { ...b, ...payload } : b)),
              }
            : null
        );
      }
      showToast(`Updated ${res.name} to ${status.toUpperCase()}.`);
    } catch (err) {
      console.error(err);
      alert('Status update failed: ' + err.message);
    } finally {
      setProcessingId(null);
    }
  };

  // Done Billing / Early Clear: marks seated guest/walk-in as 'completed', frees their table(s) immediately,
  // and dispatches the Thank You + Branch Google Review Link via Email & SMS once per visit.
  const clearAndMakeTableAvailable = async (res) => {
    if (!res || processingId === res.id) return;
    setProcessingId(res.id);
    try {
      const assignedLabels = getReservationTableLabels(res);
      const shouldSendReview = !res.reviewNotificationSent;

      if (!res._isVirtualWalkin) {
        await updateDoc(doc(db, 'reservations', res.id), {
          status: 'completed',
          completedAt: serverTimestamp(),
          clearedEarly: true,
          reviewNotificationSent: true,
          previousStatus: res.status || 'seated',
          previousTable: res.table || '',
          previousTables: assignedLabels,
          previousIsCombined: Boolean(res.isCombined),
        });
      }

      if (res.waitlistId) {
        try {
          await updateDoc(doc(db, 'waitlist', res.waitlistId), {
            tableCleared: true,
            tableClearedAt: serverTimestamp(),
            reviewNotificationSent: true,
          });
        } catch (waitErr) {
          console.warn('Walk-in tableCleared sync skipped:', waitErr);
        }
      }

      if (shouldSendReview && (res.email || res.phone)) {
        const fDoc = franchises.find((f) => f.id === res.franchiseId) || activeFranchise;
        triggerThankYouReviewNotifications({ guest: res, franchise: fDoc });
      }

      if (inspectTableModal) {
        setInspectTableModal((prev) =>
          prev ? { ...prev, bookings: prev.bookings.filter((b) => b.id !== res.id) } : null
        );
      }

      const tblText = formatAssignedTables(assignedLabels);
      const sentNote = shouldSendReview && (res.email || res.phone) ? ' Thank-you & review link sent!' : '';
      showToast(
        tblText
          ? `${tblText} cleared & now available.${sentNote}`
          : `${res.name} marked completed & cleared.${sentNote}`
      );
    } catch (err) {
      console.error(err);
      alert('Failed to clear table: ' + err.message);
    } finally {
      setProcessingId(null);
    }
  };

  // Manager Revert action: safely restores accidental Seated / Completed / No-Show / Declined / Cancelled states
  const revertReservation = async (res) => {
    if (!res) return;
    const currentStatus = (res.status || '').toLowerCase();
    const isWalkinReturnToQueue = Boolean(res.isWalkinBlock && currentStatus === 'seated');
    let targetStatus = 'confirmed';
    if (isWalkinReturnToQueue) {
      targetStatus = 'cancelled';
    } else if (currentStatus === 'completed') {
      targetStatus = 'seated';
    } else if (currentStatus === 'seated') {
      targetStatus = 'confirmed';
    } else if (['no-show', 'declined', 'cancelled'].includes(currentStatus)) {
      targetStatus = res.previousStatus === 'pending' ? 'pending' : 'confirmed';
    } else {
      return;
    }

    const confirmLabel = isWalkinReturnToQueue
      ? `Revert walk-in ${res.name} back to Waiting Queue and release their table?`
      : `Revert ${res.name}'s reservation from "${currentStatus.toUpperCase()}" back to "${targetStatus.toUpperCase()}"?`;
    if (!window.confirm(confirmLabel)) {
      return;
    }

    setProcessingId(res.id);
    try {
      const payload = { status: targetStatus };

      // Check if previous tables can be safely restored without creating a 90m conflict
      const existingTables = getReservationTableLabels(res);
      const prevTables = existingTables.length > 0
        ? existingTables
        : (Array.isArray(res.previousTables) && res.previousTables.length > 0
            ? res.previousTables
            : (res.previousTable ? [res.previousTable] : []));

      let conflictNotice = '';
      if ((targetStatus === 'confirmed' || targetStatus === 'seated') && prevTables.length > 0) {
        let hasConflict = false;
        for (const tbl of prevTables) {
          const conflict = findTableConflict({
            tableLabel: tbl,
            date: res.date,
            time: res.time,
            endTime: res.endTime || '',
            franchiseId: res.franchiseId,
            reservations: branchReservations,
            ignoreReservationId: res.id,
          });
          if (conflict) {
            hasConflict = true;
            break;
          }
        }
        if (!hasConflict) {
          payload.table = prevTables.join(' + ');
          payload.tables = prevTables;
          payload.isCombined = prevTables.length > 1;
        } else if (currentStatus === 'completed') {
          payload.table = '';
          payload.tables = [];
          payload.isCombined = false;
          conflictNotice = ' (previous table already taken — please assign another)';
        }
      }

      if (isWalkinReturnToQueue) {
        payload.table = '';
        payload.tables = [];
        payload.isCombined = false;
      }

      if (!res._isVirtualWalkin) {
        await updateDoc(doc(db, 'reservations', res.id), payload);
      }

      if (isWalkinReturnToQueue && res.waitlistId) {
        try {
          await updateDoc(doc(db, 'waitlist', res.waitlistId), {
            status: 'waiting',
            statusUpdatedAt: null,
            table: '',
            tables: [],
            linkedReservationId: '',
            tableCleared: false,
          });
        } catch (waitErr) {
          console.warn('Walk-in queue revert skipped:', waitErr);
        }
      } else if (currentStatus === 'completed' && res.waitlistId) {
        try {
          await updateDoc(doc(db, 'waitlist', res.waitlistId), {
            tableCleared: false,
          });
        } catch (waitErr) {
          console.warn('Walk-in tableCleared revert skipped:', waitErr);
        }
      }

      if (inspectTableModal) {
        setInspectTableModal((prev) =>
          prev
            ? {
                ...prev,
                bookings: prev.bookings.map((b) => (b.id === res.id ? { ...b, ...payload } : b)),
              }
            : null
        );
      }
      showToast(`Reverted ${res.name} back to ${targetStatus.toUpperCase()}${conflictNotice}.`);
    } catch (err) {
      console.error(err);
      alert('Failed to revert status: ' + err.message);
    } finally {
      setProcessingId(null);
    }
  };

  const toggleAutoAccept = async () => {
    if (!activeFranchise) return;
    try {
      await updateDoc(doc(db, 'franchises', activeFranchise.id), {
        autoAcceptReservations: !activeFranchise.autoAcceptReservations,
      });
    } catch (err) {
      console.error(err);
    }
  };

  const openAssignModal = (res) => {
    const existing = getReservationTableLabels(res);
    setAssignModal({
      res,
      table1: existing[0] || '',
      extraTables: existing.slice(1),
      combine: existing.length > 1,
    });
    setManualTableFallback(existing.join(' + '));
  };

  const openTableScheduleInspector = (tableEl, tableBookings, conflictWarning = '') => {
    setInspectTableModal({
      table: tableEl,
      bookings: tableBookings,
      conflictWarning,
      date: evalDate,
    });
  };

  const openManualBookForTable = (tableEl, targetDate) => {
    setInspectTableModal(null);
    const defaultSize = Number(tableEl?.seats) || 4;
    const { manualPaymentTimeoutHours } = resolveBranchTimingPolicies(activeFranchise, hqFranchise);
    setManualBookModal({
      table: tableEl,
      combine: false,
      extraTables: [],
      date: targetDate && targetDate !== 'all' ? targetDate : todayStr,
      fromTime: '17:00',
      toTime: '19:00',
      partySize: defaultSize,
      depositAmount: computeDefaultDeposit(defaultSize),
      paymentWindowHours: manualPaymentTimeoutHours,
      name: '',
      phone: '',
      email: '',
      blockCustomerSlots: true,
      isInternalStaff: false
    });
  };

  const handleSaveManualTableBooking = async (e) => {
    e.preventDefault();
    if (!manualBookModal || !activeFranchise) return;
    const { table, combine, extraTables, date, fromTime, toTime, partySize, depositAmount, paymentWindowHours, name, phone, email, blockCustomerSlots, isInternalStaff } = manualBookModal;

    if (!name.trim() || !phone.trim() || !date || !fromTime || !toTime) {
      return alert('Please enter date, From time, To time, customer name, and phone number.');
    }

    const cleanExtras = combine
      ? (Array.isArray(extraTables) ? extraTables : []).filter((lbl) => lbl && lbl !== table.label)
      : [];
    if (combine && cleanExtras.length === 0) {
      return alert('Please select at least 1 additional table to combine, or uncheck Combine.');
    }

    const fromMins = timeToMinutes(fromTime);
    const toMins = timeToMinutes(toTime);
    if (toMins <= fromMins) {
      return alert('"To" time must be later than "From" time.');
    }

    const tablesToBook = [table.label, ...cleanExtras];
    const resolvedDeposit = isInternalStaff ? 0 : Math.max(1, Number(depositAmount) || computeDefaultDeposit(partySize));
    const paymentToken = !isInternalStaff
      ? (typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID().replace(/-/g, '')
          : Math.random().toString(36).slice(2) + Date.now().toString(36))
      : '';

    setProcessingId('manual_' + table.label);
    try {
      const cleanEmail = email.trim();
      const matchedUid = cleanEmail ? await findCustomerUidByEmail(db, cleanEmail) : null;

      const saved = await saveTableReservationBlock({
        db,
        franchise: activeFranchise,
        reservations: branchReservations,
        userId: matchedUid || (isInternalStaff ? 'internal_staff' : 'admin_manual'),
        name: name.trim(),
        phone: phone.trim(),
        email: cleanEmail,
        partySize,
        date,
        fromTime,
        toTime,
        tablesToBook,
        source: 'manual',
        status: isInternalStaff ? 'confirmed' : 'awaiting_payment',
        paymentStatus: isInternalStaff ? 'internal_staff' : 'awaiting_payment',
        advancePrice: resolvedDeposit,
        paymentToken,
        paymentWindowHours: Math.max(1, Number(paymentWindowHours) || 24),
        isInternalStaff: Boolean(isInternalStaff),
        blockCustomerSlots: Boolean(blockCustomerSlots)
      });

      if (isInternalStaff) {
        setManualBookModal(null);
        showToast(
          tablesToBook.length > 1
            ? `Internal staff booking confirmed (${formatAssignedTables(tablesToBook)}) — $0 deposit, no payment link sent.`
            : `Internal staff booking confirmed for Table ${table.label} — $0 deposit, no payment link sent.`
        );
        return;
      }

      const origin = typeof window !== 'undefined' ? window.location.origin : 'https://thekarachitable.ca';
      const paymentLink = `${origin}/pay?res=${encodeURIComponent(saved.id)}&token=${encodeURIComponent(saved.paymentToken || paymentToken)}`;
      const accountSetupLink = !matchedUid
        ? `${origin}/reservations?setup=1${cleanEmail ? `&email=${encodeURIComponent(cleanEmail)}` : ''}&name=${encodeURIComponent(name.trim())}&phone=${encodeURIComponent(phone.trim())}`
        : '';

      triggerManualBookingPaymentNotifications({
        reservation: {
          ...saved,
          tableDisplay: formatAssignedTables(tablesToBook),
          timeRange: formatBookingTimeRange({ time: fromTime, endTime: toTime })
        },
        franchise: activeFranchise,
        paymentLink,
        accountSetupLink
      });

      setManualBookModal(null);
      showToast(
        matchedUid
          ? `${tablesToBook.length > 1 ? formatAssignedTables(tablesToBook) : `Table ${table.label}`} held & linked to customer account — Payment link sent!`
          : `${tablesToBook.length > 1 ? formatAssignedTables(tablesToBook) : `Table ${table.label}`} held (Payment Waiting) — Payment & account setup link sent!`
      );
    } catch (err) {
      console.error('Manual booking failed:', err);
      alert(err.message || 'Failed to create manual booking.');
    } finally {
      setProcessingId(null);
    }
  };

  const handleTableClickOnCanvas = (tableEl, tableBookings, overlapConflict) => {
    if (selectedTicket) {
      if (overlapConflict && overlapConflict.id !== selectedTicket.id) {
        openTableScheduleInspector(
          tableEl,
          tableBookings,
          `Table ${tableEl.label} is already booked by ${overlapConflict.name} (${formatTimeRange90m(overlapConflict.time)}), which overlaps with ${selectedTicket.name} at ${formatTime12h(selectedTicket.time)}.`
        );
        return;
      }

      if (combineMode) {
        const exists = combineSelection.includes(tableEl.label);
        const nextSelection = exists
          ? combineSelection.filter((lbl) => lbl !== tableEl.label)
          : [...combineSelection, tableEl.label];
        setCombineSelection(nextSelection);
        if (!exists && nextSelection.length === 1) {
          showToast(`Selected Table ${tableEl.label}. Tap more tables in this area, then click "Assign ${nextSelection.length} Tables".`);
        }
        return;
      }

      setAssignModal({
        res: selectedTicket,
        table1: tableEl.label,
        extraTables: [],
        combine: false,
      });
      return;
    }

    openTableScheduleInspector(tableEl, tableBookings);
  };

  const handleDropTicketOnTable = (e, tableEl) => {
    e.preventDefault();
    const resId = e.dataTransfer.getData('text/plain') || draggedTicketId;
    setDraggedTicketId(null);
    const ticket = branchReservations.find((r) => r.id === resId);
    if (!ticket) return;

    const exactConflict = findTableConflict({
      tableLabel: tableEl.label,
      date: ticket.date,
      time: ticket.time,
      endTime: ticket.endTime || '',
      franchiseId: ticket.franchiseId,
      reservations: branchReservations,
      ignoreReservationId: ticket.id,
    });

    const dayBookings = getTableBookingsForDate({
      tableLabel: tableEl.label,
      date: ticket.date,
      franchiseId: ticket.franchiseId,
      reservations: branchReservations,
    });

    if (exactConflict) {
      openTableScheduleInspector(
        tableEl,
        dayBookings,
        `Cannot assign ${ticket.name} (${formatTimeRange90m(ticket.time)}): Table ${tableEl.label} overlaps with ${exactConflict.name} (${formatTimeRange90m(exactConflict.time)}).`
      );
      return;
    }

    setAssignModal({
      res: ticket,
      table1: tableEl.label,
      extraTables: [],
      combine: false,
    });
  };

  const currentZone = zones.find((z) => z.id === activeZoneId) || zones[0];

  const combinedBridges = useMemo(() => {
    if (!currentZone) return [];
    const pairs = [];
    const seen = new Set();
    const els = currentZone.elements || [];

    branchReservations.forEach((r) => {
      if (!['confirmed', 'seated', 'awaiting_payment'].includes((r.status || '').toLowerCase())) return;
      if (evalDate && r.date !== evalDate) return;
      if (evalTime && r.time) {
        const m1 = parseInt(evalTime.split(':')[0], 10) * 60 + parseInt(evalTime.split(':')[1], 10);
        const m2 = parseInt(r.time.split(':')[0], 10) * 60 + parseInt(r.time.split(':')[1], 10);
        if (Math.abs(m1 - m2) >= 90) return;
      }

      const assigned = getReservationTableLabels(r);
      if (assigned.length >= 2) {
        for (let idx = 0; idx < assigned.length - 1; idx++) {
          const lblA = assigned[idx];
          const lblB = assigned[idx + 1];
          const elA = els.find((el) => el.kind === 'table' && el.label.toLowerCase() === lblA.toLowerCase());
          const elB = els.find((el) => el.kind === 'table' && el.label.toLowerCase() === lblB.toLowerCase());
          const pairKey = `${r.id}_${idx}`;
          if (elA && elB && !seen.has(pairKey)) {
            seen.add(pairKey);
            pairs.push({
              id: pairKey,
              x1: elA.x + elA.w / 2,
              y1: elA.y + elA.h / 2,
              x2: elB.x + elB.w / 2,
              y2: elB.y + elB.h / 2,
            });
          }
        }
      }
    });
    return pairs;
  }, [currentZone, branchReservations, evalDate, evalTime]);

  const renderBadge = (status) => {
    switch (status) {
      case 'awaiting_payment': return <span className="badge" style={{ background: 'rgba(168, 85, 247, 0.16)', color: '#a855f7', fontWeight: 700 }}>Payment Waiting</span>;
      case 'pending': return <span className="badge badge-warning">Pending</span>;
      case 'confirmed': return <span className="badge badge-primary">Confirmed</span>;
      case 'seated': return <span className="badge badge-success">Seated</span>;
      case 'completed': return <span className="badge badge-success">Cleared / Done</span>;
      default: return <span className="badge badge-error">{status}</span>;
    }
  };

  const formattedDateChip =
    dateFilter === 'all'
      ? 'All Dates'
      : formatTorontoDate(dateFilter, {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
        });

  return (
    <div className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      {toastMsg && (
        <div
          className="animate-fade-in"
          style={{
            background: 'rgba(52, 199, 89, 0.14)',
            border: '1px solid rgba(52, 199, 89, 0.35)',
            color: 'var(--color-success)',
            padding: '0.6rem 1rem',
            borderRadius: '10px',
            fontSize: '0.86rem',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem'
          }}
        >
          <Check size={16} /> {toastMsg}
        </div>
      )}

      {/* Header + Mode Switcher + Auto-Accept */}
      <div className="dashboard-header" style={{ marginBottom: '0.25rem', paddingBottom: '1rem' }}>
        <div>
          <h1 className="dashboard-title" style={{ marginBottom: '0.2rem' }}>Host Stand & Reservations</h1>
          <div style={{ fontSize: '0.82rem', color: 'var(--color-text-muted)' }}>
            {activeFranchise ? `${activeFranchise.name} • ` : ''}Drag or tap tickets to seat tables, or switch to Simple View anytime.
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
          {access.isMultiBranch && (
            <select
              className="form-control"
              style={{ width: 'auto', padding: '0.42rem 0.75rem', fontSize: '0.85rem' }}
              value={selectedBranchId}
              onChange={(e) => setSelectedBranchId(e.target.value)}
            >
              {accessibleFranchises.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          )}

          <div style={{ display: 'inline-flex', padding: '3px', borderRadius: '10px', background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <button
              type="button"
              onClick={() => setViewMode('floor')}
              className={`btn ${viewMode === 'floor' ? 'btn-primary' : ''}`}
              style={{
                padding: '0.35rem 0.75rem',
                fontSize: '0.8rem',
                background: viewMode === 'floor' ? 'var(--color-primary)' : 'transparent',
                color: viewMode === 'floor' ? 'white' : 'var(--color-text-muted)'
              }}
            >
              <LayoutGrid size={14} /> Floor Plan
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`btn ${viewMode === 'list' ? 'btn-primary' : ''}`}
              style={{
                padding: '0.35rem 0.75rem',
                fontSize: '0.8rem',
                background: viewMode === 'list' ? 'var(--color-primary)' : 'transparent',
                color: viewMode === 'list' ? 'white' : 'var(--color-text-muted)'
              }}
            >
              <ListIcon size={14} /> Simple View
            </button>
          </div>

          {activeFranchise && (
            <button
              type="button"
              onClick={toggleAutoAccept}
              className={`btn ${activeFranchise.autoAcceptReservations ? 'btn-primary' : 'btn-outline'}`}
              style={{ padding: '0.4rem 0.85rem', fontSize: '0.8rem' }}
            >
              Auto-Accept: {activeFranchise.autoAcceptReservations ? 'ON' : 'OFF'}
            </button>
          )}
        </div>
      </div>

      {/* Date & Time Window Scrubber Bar + Other Dates Notification Badge */}
      <div
        className="glass-panel"
        style={{
          padding: '0.75rem 1rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.65rem'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.65rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`btn ${dateFilter === todayStr ? 'btn-primary' : 'btn-outline'}`}
              style={{ padding: '0.32rem 0.72rem', fontSize: '0.78rem' }}
              onClick={() => { setDateFilter(todayStr); setTimeFilter('all'); }}
            >
              Today {otherDatesStats.todayCount > 0 && `(${otherDatesStats.todayCount})`}
            </button>
            <button
              type="button"
              className={`btn ${dateFilter === tomorrowStr ? 'btn-primary' : 'btn-outline'}`}
              style={{ padding: '0.32rem 0.72rem', fontSize: '0.78rem' }}
              onClick={() => { setDateFilter(tomorrowStr); setTimeFilter('all'); }}
            >
              Tomorrow {otherDatesStats.tomorrowCount > 0 && `(${otherDatesStats.tomorrowCount})`}
              {otherDatesStats.tomorrowPending > 0 && dateFilter !== tomorrowStr && (
                <span
                  style={{
                    width: '7px',
                    height: '7px',
                    borderRadius: '50%',
                    background: '#ff9500',
                    marginLeft: '3px',
                    display: 'inline-block'
                  }}
                />
              )}
            </button>
            <button
              type="button"
              className={`btn ${dateFilter === 'all' ? 'btn-primary' : 'btn-outline'}`}
              style={{ padding: '0.32rem 0.72rem', fontSize: '0.78rem' }}
              onClick={() => { setDateFilter('all'); setTimeFilter('all'); }}
            >
              All Dates
            </button>

            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setCalendarOpen(true)}
              style={{
                padding: '0.32rem 0.8rem',
                fontSize: '0.78rem',
                borderColor: 'var(--color-primary)',
                color: 'var(--color-text)',
                background: 'rgba(255,65,6,0.08)'
              }}
            >
              <CalendarIcon size={14} color="var(--color-primary)" />
              <strong>{formattedDateChip}</strong>
              <span style={{ fontSize: '0.7rem', opacity: 0.7 }}>▾ Calendar</span>
            </button>
          </div>

          {(otherDatesStats.pendingOther > 0 || otherDatesStats.totalOtherUpcoming > 0) && (
            <button
              type="button"
              onClick={() => setCalendarOpen(true)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.45rem',
                padding: '0.34rem 0.8rem',
                borderRadius: '999px',
                border: otherDatesStats.pendingOther > 0 ? '1px solid rgba(255, 149, 0, 0.5)' : '1px solid var(--color-border)',
                background: otherDatesStats.pendingOther > 0 ? 'rgba(255, 149, 0, 0.14)' : 'var(--subtle-bg)',
                color: otherDatesStats.pendingOther > 0 ? '#ff9500' : 'var(--color-text-muted)',
                fontSize: '0.78rem',
                fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              <Bell size={14} />
              {otherDatesStats.pendingOther > 0 ? (
                <span>
                  {otherDatesStats.pendingOther} Pending on Other Date{otherDatesStats.pendingOther > 1 ? 's' : ''}
                  {otherDatesStats.datesWithPending[0] ? ` (${otherDatesStats.datesWithPending[0].date})` : ''}
                </span>
              ) : (
                <span>{otherDatesStats.totalOtherUpcoming} Upcoming on Other Dates</span>
              )}
            </button>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', borderTop: '1px solid var(--color-border)', paddingTop: '0.55rem' }}>
          <Clock size={14} color="var(--color-text-muted)" />
          <button
            type="button"
            className={`btn ${timeFilter === 'all' ? 'btn-primary' : 'btn-outline'}`}
            style={{ padding: '0.24rem 0.65rem', fontSize: '0.75rem' }}
            onClick={() => setTimeFilter('all')}
          >
            All Times ({dateFilteredReservations.length})
          </button>
          {availableTimesForDate.map((t) => (
            <button
              key={t}
              type="button"
              className={`btn ${timeFilter === t ? 'btn-primary' : 'btn-outline'}`}
              style={{ padding: '0.24rem 0.65rem', fontSize: '0.75rem' }}
              onClick={() => setTimeFilter(t)}
            >
              {formatTime12h(t)}
            </button>
          ))}
        </div>
      </div>

      {/* TOP CHEF TICKET / RECEIPT RAIL */}
      <div
        style={{
          background: 'var(--color-surface)',
          border: '1px solid var(--color-border)',
          borderRadius: '14px',
          padding: '0.85rem 1rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.65rem'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: 'var(--color-primary)' }}>
              Order / Booking Tickets ({railTickets.length})
            </span>
            {selectedTicket && (
              <span className="badge badge-primary" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.74rem' }}>
                Assigning: {selectedTicket.name} ({selectedTicket.partySize}p • {formatTimeRange90m(selectedTicket.time, true)})
                <X
                  size={13}
                  style={{ cursor: 'pointer' }}
                  onClick={() => {
                    setSelectedTicket(null);
                    setCombineMode(false);
                    setCombineSelection([]);
                  }}
                />
              </span>
            )}
          </div>

          <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`btn ${railFilter === 'active' ? 'btn-primary' : 'btn-outline'}`}
              style={{ padding: '0.22rem 0.6rem', fontSize: '0.74rem' }}
              onClick={() => setRailFilter('active')}
            >
              Needs Action
            </button>
            <button
              type="button"
              className={`btn ${railFilter === 'walkins' ? 'btn-primary' : 'btn-outline'}`}
              style={{
                padding: '0.22rem 0.6rem',
                fontSize: '0.74rem',
                background: railFilter === 'walkins' ? '#0284c7' : undefined,
                borderColor: railFilter === 'walkins' ? '#0284c7' : 'rgba(2, 132, 199, 0.45)',
                color: railFilter === 'walkins' ? '#fff' : '#0284c7'
              }}
              onClick={() => setRailFilter('walkins')}
            >
              🚶 Walk-ins ({walkinTicketsCount})
            </button>
            <button
              type="button"
              className={`btn ${railFilter === 'all' ? 'btn-primary' : 'btn-outline'}`}
              style={{ padding: '0.22rem 0.6rem', fontSize: '0.74rem' }}
              onClick={() => setRailFilter('all')}
            >
              All Active ({allActiveTicketsCount})
            </button>
          </div>
        </div>

        {railTickets.length === 0 ? (
          <div style={{ padding: '1rem', textAlign: 'center', color: 'var(--color-text-muted)', fontSize: '0.85rem', border: '1px dashed var(--color-border)', borderRadius: '10px' }}>
            All caught up on {formattedDateChip}! No pending or unassigned tickets for this filter.
          </div>
        ) : (
          <div style={{ display: 'flex', gap: '0.75rem', overflowX: 'auto', paddingBottom: '0.4rem', WebkitOverflowScrolling: 'touch' }}>
            {railTickets.map((r) => {
              const isSelected = selectedTicket?.id === r.id;
              const returning = returningIds.has(r.userId);
              const assignedTbls = getReservationTableLabels(r);
              const accent = r.isWalkinBlock
                ? '#0284c7'
                : r.status === 'awaiting_payment'
                  ? '#a855f7'
                  : r.status === 'pending'
                    ? '#ff9500'
                    : r.status === 'seated'
                    ? '#34c759'
                    : '#ff4106';

              return (
                <div
                  key={r.id}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', r.id);
                    setDraggedTicketId(r.id);
                    setSelectedTicket(r);
                  }}
                  onDragEnd={() => setDraggedTicketId(null)}
                  onClick={() => {
                    setSelectedTicket(isSelected ? null : r);
                    setCombineSelection([]);
                  }}
                  style={{
                    minWidth: '225px',
                    maxWidth: '245px',
                    flexShrink: 0,
                    background: isSelected ? 'rgba(255, 65, 6, 0.08)' : 'var(--color-background)',
                    border: isSelected ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                    borderTop: `4px solid ${accent}`,
                    borderRadius: '10px',
                    padding: '0.7rem 0.8rem',
                    cursor: 'grab',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.4rem',
                    boxShadow: isSelected ? '0 6px 18px rgba(255,65,6,0.18)' : 'var(--shadow-sm)',
                    transition: 'transform 120ms ease, box-shadow 140ms ease'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.72rem' }}>
                    <span style={{ fontFamily: 'monospace', fontWeight: 700, color: 'var(--color-text-muted)', display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}>
                      <GripVertical size={12} /> {r.bookingRef}
                      {r.isWalkinBlock && (
                        <span style={{ fontFamily: 'inherit', fontSize: '0.6rem', background: 'rgba(2, 132, 199, 0.16)', color: '#0284c7', padding: '1px 5px', borderRadius: '4px', fontWeight: 800 }}>
                          WALK-IN
                        </span>
                      )}
                      {r.isInternalStaff && (
                        <span style={{ fontFamily: 'inherit', fontSize: '0.6rem', background: 'rgba(16, 185, 129, 0.16)', color: '#10b981', padding: '1px 5px', borderRadius: '4px', fontWeight: 800 }}>
                          STAFF $0
                        </span>
                      )}
                      {r.isManual && !r.isWalkinBlock && !r.isInternalStaff && (
                        <span style={{ fontFamily: 'inherit', fontSize: '0.6rem', background: 'rgba(245, 158, 11, 0.16)', color: '#d97706', padding: '1px 5px', borderRadius: '4px', fontWeight: 800 }}>
                          MANUAL
                        </span>
                      )}
                    </span>
                    <strong style={{ color: 'var(--color-primary)' }}>{formatBookingTimeRange(r, true)}</strong>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.4rem' }}>
                    <div style={{ fontWeight: 700, fontSize: '0.94rem', color: 'var(--color-text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                      {r.name}
                      {returning && <Star size={12} color="#ff9500" fill="#ff9500" />}
                    </div>
                    <span style={{ fontSize: '0.74rem', fontWeight: 700, background: 'var(--subtle-bg)', padding: '0.12rem 0.42rem', borderRadius: '6px', whiteSpace: 'nowrap' }}>
                      <Users size={11} style={{ marginRight: '2px', verticalAlign: '-1px' }} />{r.partySize}
                    </span>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>
                    <span>{r.date}</span>
                    {r.status === 'awaiting_payment' ? (
                      (() => {
                        const exp = getManualHoldExpiryStatus(r);
                        return (
                          <span style={{ color: '#a855f7', fontWeight: 700 }}>
                            {exp.remainingMs !== null ? `⏳ ${formatRemainingDurationShort(exp.remainingMs)}` : '⏳ Payment Waiting'}
                          </span>
                        );
                      })()
                    ) : assignedTbls.length > 0 ? (
                      <span style={{ color: 'var(--color-success)', fontWeight: 700 }}>
                        {formatAssignedTables(assignedTbls)}
                      </span>
                    ) : (
                      <span style={{ color: accent, fontWeight: 600 }}>
                        {r.status === 'pending' ? 'Needs Table' : 'Unassigned'}
                      </span>
                    )}
                  </div>

                  <div style={{ display: 'flex', gap: '0.35rem', marginTop: '0.2rem' }} onClick={(e) => e.stopPropagation()}>
                    {r.status === 'awaiting_payment' ? (
                      <>
                        {r.paymentToken && (
                          <button
                            type="button"
                            className="btn btn-outline"
                            style={{ padding: '0.26rem 0.45rem', fontSize: '0.7rem', color: '#a855f7', borderColor: 'rgba(168, 85, 247, 0.45)' }}
                            onClick={() => copyManualPayLink(r)}
                            title="Copy guest Stripe deposit payment link"
                          >
                            Pay Link
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-outline"
                          disabled={processingId === r.id}
                          style={{ flex: 1, padding: '0.26rem 0.45rem', fontSize: '0.7rem', color: 'var(--color-error)', borderColor: 'rgba(239,68,68,0.4)' }}
                          onClick={() => openPasscodeCancel(r, 'Cancelled due to payment issue')}
                        >
                          Cancel (Payment Issue)
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="btn btn-primary"
                          style={{ flex: 1, padding: '0.26rem 0.4rem', fontSize: '0.72rem' }}
                          onClick={() => openAssignModal(r)}
                        >
                          {assignedTbls.length > 0 ? 'Reassign' : 'Assign'}
                        </button>
                        {r.status === 'pending' && (
                          <button
                            type="button"
                            className="btn btn-outline"
                            style={{ padding: '0.26rem 0.45rem', fontSize: '0.72rem', color: 'var(--color-error)' }}
                            onClick={() => updateStatus(r, 'declined')}
                          >
                            Decline
                          </button>
                        )}
                        {r.status === 'confirmed' && (() => {
                          const canSeat = canSeatReservation(r);
                          return (
                            <button
                              type="button"
                              className="btn btn-outline"
                              disabled={!canSeat || processingId === r.id}
                              title={canSeat ? 'Mark guest as Seated' : `Seating is only available on reservation date (${r.date})`}
                              style={{
                                padding: '0.26rem 0.45rem',
                                fontSize: '0.72rem',
                                color: canSeat ? 'var(--color-success)' : 'var(--color-text-muted)',
                                background: canSeat ? undefined : 'var(--subtle-bg)',
                                borderColor: canSeat ? undefined : 'var(--color-border)',
                                opacity: canSeat ? 1 : 0.45,
                                cursor: canSeat ? 'pointer' : 'not-allowed'
                              }}
                              onClick={() => updateStatus(r, 'seated')}
                            >
                              Seat
                            </button>
                          );
                        })()}
                        {r.status === 'seated' && (
                          <>
                            <button
                              type="button"
                              className="btn"
                              disabled={processingId === r.id}
                              title="Guest done billing — clear and make table available"
                              style={{
                                flex: 1,
                                padding: '0.26rem 0.45rem',
                                fontSize: '0.72rem',
                                background: 'rgba(52, 199, 89, 0.16)',
                                color: '#15803d',
                                border: '1px solid rgba(52, 199, 89, 0.45)',
                                fontWeight: 700
                              }}
                              onClick={() => clearAndMakeTableAvailable(r)}
                            >
                              ✓ Clear Table
                            </button>
                            <button
                              type="button"
                              className="btn btn-outline"
                              disabled={processingId === r.id}
                              title="Revert Seated back to Confirmed"
                              style={{ padding: '0.26rem 0.45rem', fontSize: '0.72rem', color: '#f59e0b', borderColor: 'rgba(245, 158, 11, 0.45)' }}
                              onClick={() => revertReservation(r)}
                            >
                              <RotateCcw size={11} /> Revert
                            </button>
                          </>
                        )}
                        {['pending', 'confirmed', 'seated'].includes(r.status) && (
                          <button
                            type="button"
                            className="btn btn-outline"
                            disabled={processingId === r.id}
                            title="Cancel booking (requires Admin Passcode)"
                            style={{ padding: '0.26rem 0.42rem', fontSize: '0.7rem', color: 'var(--color-error)', borderColor: 'rgba(239,68,68,0.4)' }}
                            onClick={() => openPasscodeCancel(r)}
                          >
                            Cancel
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* FLOOR PLAN MODE OR SIMPLE LIST MODE */}
      {viewMode === 'floor' && hasFloorPlan ? (
        <div
          style={{
            background: 'var(--color-surface)',
            border: '1px solid var(--color-border)',
            borderRadius: '16px',
            padding: '1rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.85rem'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.65rem' }}>
            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
              {zones.map((z) => (
                <button
                  key={z.id}
                  type="button"
                  className={`btn ${currentZone?.id === z.id ? 'btn-primary' : 'btn-outline'}`}
                  style={{ padding: '0.35rem 0.8rem', fontSize: '0.8rem' }}
                  onClick={() => {
                    setActiveZoneId(z.id);
                    setCombineSelection([]);
                  }}
                >
                  {z.name}
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
              {selectedTicket && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={`btn ${combineMode ? 'btn-primary' : 'btn-outline'}`}
                    style={{
                      padding: '0.35rem 0.8rem',
                      fontSize: '0.8rem',
                      borderColor: combineMode ? 'transparent' : '#f59e0b',
                      color: combineMode ? 'white' : '#f59e0b',
                      background: combineMode ? '#d97706' : 'transparent'
                    }}
                    onClick={() => {
                      setCombineMode(!combineMode);
                      setCombineSelection([]);
                    }}
                  >
                    <Link2 size={14} />{' '}
                    {combineMode
                      ? combineSelection.length > 0
                        ? `Tap More Tables (${combineSelection.map((l) => `T-${l}`).join(' + ')})`
                        : 'Tap 2+ Tables to Combine'
                      : 'Combine Tables'}
                  </button>
                  {combineMode && combineSelection.length >= 2 && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ padding: '0.35rem 0.8rem', fontSize: '0.8rem', background: '#16a34a', borderColor: '#16a34a' }}
                      onClick={() =>
                        setAssignModal({
                          res: selectedTicket,
                          table1: combineSelection[0],
                          extraTables: combineSelection.slice(1),
                          combine: true,
                        })
                      }
                    >
                      ✓ Assign {combineSelection.length} Tables
                    </button>
                  )}
                </div>
              )}

              <div style={{ display: 'flex', gap: '0.65rem', fontSize: '0.74rem', color: 'var(--color-text-muted)', flexWrap: 'wrap' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <span style={{ width: 9, height: 9, borderRadius: 3, border: '1.5px solid var(--subtle-border)' }} /> Free
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <span style={{ width: 9, height: 9, borderRadius: 3, background: 'rgba(255, 65, 6, 0.7)' }} /> Reserved
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <span style={{ width: 9, height: 9, borderRadius: 3, background: '#a855f7' }} /> Payment Waiting
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <span style={{ width: 9, height: 9, borderRadius: 3, background: '#34c759' }} /> Seated
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <span style={{ width: 9, height: 9, borderRadius: 3, background: '#0284c7' }} /> Walk-in Blocked
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <span style={{ width: 9, height: 9, borderRadius: 3, background: '#f59e0b' }} /> Multi / Combined
                </span>
              </div>
            </div>
          </div>

          <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)', background: 'var(--subtle-card-bg)', padding: '0.45rem 0.75rem', borderRadius: '8px', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <AlertCircle size={14} color="var(--color-primary)" />
            Click any table to see all bookings & time blocks on it, or tap Clear Table below as soon as a seated party finishes billing.
          </div>

          {/* 1-Tap Quick Clear Bar for Seated Tables */}
          {seatedNowOnDate.length > 0 && (
            <div style={{
              background: 'rgba(52, 199, 89, 0.08)',
              border: '1px solid rgba(52, 199, 89, 0.35)',
              borderRadius: '12px',
              padding: '0.6rem 0.8rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.45rem'
            }}>
              <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#15803d', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.4rem' }}>
                <span>Seated Now ({seatedNowOnDate.length}) — Tap to Free Table After Billing</span>
                <span style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)', fontWeight: 500 }}>Immediately opens table for next booking or walk-in</span>
              </div>
              <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                {seatedNowOnDate.map((sr) => {
                  const tblTxt = formatAssignedTables(sr) || 'Unassigned';
                  return (
                    <button
                      key={sr.id}
                      type="button"
                      disabled={processingId === sr.id}
                      onClick={() => clearAndMakeTableAvailable(sr)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.45rem',
                        padding: '0.4rem 0.7rem',
                        borderRadius: '9999px',
                        border: `1.5px solid ${sr.isWalkinBlock ? 'rgba(2, 132, 199, 0.45)' : 'rgba(52, 199, 89, 0.45)'}`,
                        background: 'var(--color-surface)',
                        color: 'var(--color-text)',
                        cursor: 'pointer',
                        fontSize: '0.78rem',
                        fontWeight: 600,
                        boxShadow: 'var(--shadow-sm)'
                      }}
                    >
                      <span style={{ fontWeight: 800, color: sr.isWalkinBlock ? '#0284c7' : '#15803d' }}>{tblTxt}</span>
                      <span>{sr.name.split(' ')[0]} ({sr.partySize}p)</span>
                      <span style={{
                        background: '#34c759',
                        color: '#fff',
                        padding: '2px 8px',
                        borderRadius: '9999px',
                        fontSize: '0.7rem',
                        fontWeight: 800
                      }}>
                        ✓ Clear Table
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Interactive Dining Room Floor Canvas */}
          <div
            style={{
              position: 'relative',
              width: '100%',
              aspectRatio: '16 / 10',
              backgroundColor: 'var(--color-background)',
              borderRadius: '14px',
              border: '1px solid var(--color-border)',
              overflow: 'hidden',
              userSelect: 'none'
            }}
          >
            {currentZone?.showBackground && currentZone?.backgroundImage && (
              <img
                src={currentZone.backgroundImage}
                alt="Floorplan background"
                draggable={false}
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  objectFit: 'fill',
                  opacity: 0.22,
                  pointerEvents: 'none'
                }}
              />
            )}

            {combinedBridges.length > 0 && (
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 15 }}
              >
                {combinedBridges.map((bridge) => (
                  <line
                    key={bridge.id}
                    x1={bridge.x1}
                    y1={bridge.y1}
                    x2={bridge.x2}
                    y2={bridge.y2}
                    stroke="#f59e0b"
                    strokeWidth="0.9"
                    strokeDasharray="1.8 1"
                  />
                ))}
              </svg>
            )}

            {(currentZone?.elements || []).map((el) => {
              const isTable = el.kind === 'table';
              const isCircle = el.shape === 'circle';
              const isDiamond = el.shape === 'diamond';
              const isWall = el.shape === 'wall';

              const tableBookings = isTable
                ? getTableBookingsForDate({
                    tableLabel: el.label,
                    date: evalDate,
                    franchiseId: activeFranchise?.id,
                    reservations: branchReservations,
                  })
                : [];

              const overlapConflict =
                isTable && evalTime
                  ? findTableConflict({
                      tableLabel: el.label,
                      date: evalDate,
                      time: evalTime,
                      franchiseId: activeFranchise?.id,
                      reservations: branchReservations,
                      ignoreReservationId: activeTicket?.id,
                    })
                  : null;

              const singleBooking = !evalTime && tableBookings.length === 1 ? tableBookings[0] : null;
              const multiBookings = !evalTime && tableBookings.length >= 2;
              const displayBooking = overlapConflict || singleBooking;

              const isCombined = Boolean(displayBooking && getReservationTableLabels(displayBooking).length > 1);
              const isSeated = displayBooking?.status === 'seated';
              const isAwaitingPayment = displayBooking?.status === 'awaiting_payment';
              const isWalkinBlock = Boolean(displayBooking?.isWalkinBlock);
              const isPickedFirst = combineMode && combineSelection.includes(el.label);

              let bg = isWall ? '#3a3a3c' : 'rgba(134,134,139,0.12)';
              let border = el.shape === 'zone' ? '1.5px dashed rgba(150,150,160,0.45)' : '1.5px solid rgba(150,150,160,0.35)';

              if (isTable) {
                if (isPickedFirst) {
                  bg = 'rgba(245, 158, 11, 0.25)';
                  border = '2.5px solid #f59e0b';
                } else if (overlapConflict) {
                  bg = isAwaitingPayment ? 'rgba(168, 85, 247, 0.2)' : isWalkinBlock ? 'rgba(2, 132, 199, 0.22)' : isSeated ? 'rgba(52, 199, 89, 0.22)' : 'rgba(255, 65, 6, 0.22)';
                  border = isAwaitingPayment ? '2px dashed #a855f7' : isCombined ? '2.5px solid #f59e0b' : isWalkinBlock ? '2px solid #0284c7' : isSeated ? '2px solid #34c759' : '2px solid var(--color-primary)';
                } else if (evalTime && activeTicket) {
                  bg = 'var(--glass-bg)';
                  border = '2px dashed rgba(52, 199, 89, 0.75)';
                } else if (multiBookings) {
                  bg = 'rgba(245, 158, 11, 0.16)';
                  border = '2px solid #f59e0b';
                } else if (singleBooking) {
                  bg = isAwaitingPayment ? 'rgba(168, 85, 247, 0.18)' : isWalkinBlock ? 'rgba(2, 132, 199, 0.2)' : isSeated ? 'rgba(52, 199, 89, 0.2)' : 'rgba(255, 65, 6, 0.2)';
                  border = isAwaitingPayment ? '2px dashed #a855f7' : isCombined ? '2.5px solid #f59e0b' : isWalkinBlock ? '2px solid #0284c7' : isSeated ? '2px solid #34c759' : '2px solid var(--color-primary)';
                } else {
                  bg = 'var(--glass-bg)';
                  border = '1.5px solid var(--subtle-border)';
                }
              }

              return (
                <div
                  key={el.id}
                  onDragOver={(e) => {
                    if (isTable && !overlapConflict) e.preventDefault();
                  }}
                  onDrop={(e) => isTable && handleDropTicketOnTable(e, el)}
                  onClick={() => isTable && handleTableClickOnCanvas(el, tableBookings, overlapConflict)}
                  title={
                    isTable
                      ? tableBookings.length > 0
                        ? `Table ${el.label}: ` + tableBookings.map((b) => `${b.name} (${formatBookingTimeRange(b)})`).join(', ')
                        : `Table ${el.label} (${el.seats} seats) — Free`
                      : el.label
                  }
                  style={{
                    position: 'absolute',
                    left: `${el.x}%`,
                    top: `${el.y}%`,
                    width: `${el.w}%`,
                    height: `${el.h}%`,
                    borderRadius: isCircle ? '9999px' : isWall ? '3px' : '10px',
                    transform: isDiamond ? 'rotate(45deg)' : 'none',
                    background: bg,
                    border,
                    backdropFilter: isTable ? 'blur(8px)' : 'none',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: isTable ? 'pointer' : 'default',
                    zIndex: isTable ? 20 : 5,
                    boxShadow: overlapConflict || singleBooking || multiBookings || isPickedFirst ? 'var(--shadow-md)' : 'var(--shadow-sm)',
                    transition: 'transform 140ms ease, border-color 140ms ease, background 140ms ease',
                    padding: '2px'
                  }}
                >
                  <div
                    style={{
                      transform: isDiamond ? 'rotate(-45deg)' : 'none',
                      textAlign: 'center',
                      lineHeight: 1.12,
                      maxWidth: '100%',
                      overflow: 'hidden'
                    }}
                  >
                    {el.label && (
                      <div style={{ fontWeight: 700, fontSize: isTable ? '0.84rem' : '0.65rem', color: isTable ? 'var(--color-text)' : 'var(--color-text-muted)' }}>
                        {el.label}
                      </div>
                    )}

                    {isTable && overlapConflict ? (
                      <>
                        <div style={{ fontSize: '0.58rem', fontWeight: 700, color: isAwaitingPayment ? '#a855f7' : isCombined ? '#f59e0b' : isWalkinBlock ? '#0284c7' : isSeated ? '#34c759' : 'var(--color-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {isAwaitingPayment ? '💳 ' : isCombined ? '🔗 ' : isWalkinBlock ? '🚶 ' : ''}{overlapConflict.name.split(' ')[0]} ({overlapConflict.partySize})
                        </div>
                        <div style={{ fontSize: '0.54rem', color: 'var(--color-text-muted)', whiteSpace: 'nowrap' }}>
                          {formatBookingTimeRange(overlapConflict, true)}
                        </div>
                      </>
                    ) : isTable && evalTime && activeTicket ? (
                      <>
                        <div style={{ fontSize: '0.56rem', fontWeight: 700, color: '#34c759' }}>
                          Free @ {formatTime12h(evalTime).replace(' ', '')}
                        </div>
                        {tableBookings.length > 0 && (
                          <div style={{ fontSize: '0.5rem', color: '#f59e0b', whiteSpace: 'nowrap' }}>
                            Also: {formatBookingTimeRange(tableBookings[0], true)}
                          </div>
                        )}
                      </>
                    ) : isTable && multiBookings ? (
                      <>
                        <div style={{ fontSize: '0.58rem', fontWeight: 700, color: '#f59e0b' }}>
                          {tableBookings.length} Bookings
                        </div>
                        <div style={{ fontSize: '0.52rem', color: 'var(--color-text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {tableBookings.map((b) => formatTime12h(b.time).replace(':00', '').replace(' ', '')).join(', ')}
                        </div>
                      </>
                    ) : isTable && singleBooking ? (
                      <>
                        <div style={{ fontSize: '0.58rem', fontWeight: 700, color: isAwaitingPayment ? '#a855f7' : isCombined ? '#f59e0b' : isWalkinBlock ? '#0284c7' : isSeated ? '#34c759' : 'var(--color-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {isAwaitingPayment ? '💳 ' : isCombined ? '🔗 ' : isWalkinBlock ? '🚶 ' : ''}{singleBooking.name.split(' ')[0]} ({singleBooking.partySize})
                        </div>
                        <div style={{ fontSize: '0.54rem', color: 'var(--color-text-muted)', whiteSpace: 'nowrap' }}>
                          {formatBookingTimeRange(singleBooking, true)}
                        </div>
                      </>
                    ) : isTable ? (
                      <div style={{ fontSize: '0.58rem', color: 'var(--color-text-muted)' }}>
                        {el.seats}p
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        /* SIMPLIFIED LIST VIEW */
        <div className="data-table-container">
          <table className="data-table">
            <thead>
              <tr>
                <th>Ref</th>
                <th>Customer</th>
                <th>Date & Time Block</th>
                <th>Party</th>
                <th>Assigned Table(s)</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibleReservations.map((r) => {
                const returning = returningIds.has(r.userId);
                const assignedTbls = getReservationTableLabels(r);
                return (
                  <tr key={r.id} style={{ background: r.status === 'pending' ? 'rgba(255,149,0,0.04)' : 'transparent' }}>
                    <td style={{ fontFamily: 'monospace', fontWeight: 'bold' }}>{r.bookingRef}</td>
                    <td>
                      <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                        <span>{r.name}</span>
                        {returning && <Star size={14} color="#ff9500" fill="#ff9500" title="Returning Guest" />}
                        {r.isWalkinBlock && (
                          <span className="badge" style={{ background: 'rgba(2, 132, 199, 0.16)', color: '#0284c7', fontSize: '0.68rem', fontWeight: 700 }}>
                            WALK-IN
                          </span>
                        )}
                        {r.isInternalStaff && (
                          <span className="badge" style={{ background: 'rgba(16, 185, 129, 0.16)', color: '#10b981', fontSize: '0.68rem', fontWeight: 700 }}>
                            INTERNAL STAFF ($0)
                          </span>
                        )}
                        {r.isManual && !r.isWalkinBlock && !r.isInternalStaff && <span className="badge badge-warning" style={{ fontSize: '0.68rem' }}>MANUAL</span>}
                      </div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>
                        {r.email || r.phone}
                      </div>
                    </td>
                    <td>
                      <div>{r.date}</div>
                      <strong style={{ color: 'var(--color-primary)' }}>{formatBookingTimeRange(r)}</strong>
                    </td>
                    <td>{r.partySize} Guests</td>
                    <td>
                      {assignedTbls.length > 0 ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontWeight: 700, color: assignedTbls.length > 1 ? '#f59e0b' : 'var(--color-text)' }}>
                          {assignedTbls.length > 1 && <Link2 size={13} />}
                          {formatAssignedTables(assignedTbls)}
                        </span>
                      ) : (
                        <span style={{ color: 'var(--color-text-muted)' }}>—</span>
                      )}
                    </td>
                    <td>{renderBadge(r.status)}</td>
                    <td style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                      {r.status === 'awaiting_payment' && (
                        <>
                          {r.paymentToken && (
                            <button
                              type="button"
                              className="action-btn"
                              style={{ background: 'rgba(168, 85, 247, 0.14)', color: '#a855f7', border: '1px solid rgba(168, 85, 247, 0.4)', fontWeight: 700 }}
                              onClick={() => copyManualPayLink(r)}
                            >
                              📋 Copy Pay Link
                            </button>
                          )}
                          <button
                            type="button"
                            className="action-btn action-cancel"
                            disabled={processingId === r.id}
                            onClick={() => openPasscodeCancel(r, 'Cancelled due to payment issue')}
                          >
                            Cancel (Payment Issue)
                          </button>
                        </>
                      )}
                      {r.status === 'pending' && (
                        <>
                          <button className="action-btn action-seat" style={{ background: 'var(--color-primary)' }} onClick={() => openAssignModal(r)}>
                            Accept & Assign
                          </button>
                          <button className="action-btn action-cancel" onClick={() => updateStatus(r, 'declined')}>
                            Decline
                          </button>
                          <button type="button" className="action-btn action-cancel" onClick={() => openPasscodeCancel(r)}>
                            Cancel Booking
                          </button>
                        </>
                      )}
                      {r.status === 'confirmed' && (() => {
                        const canSeat = canSeatReservation(r);
                        return (
                          <>
                            <button
                              type="button"
                              className="action-btn action-seat"
                              disabled={!canSeat || processingId === r.id}
                              title={canSeat ? 'Mark guest as Seated' : `Seating locked until reservation date (${r.date})`}
                              style={canSeat ? {} : {
                                background: 'var(--subtle-bg)',
                                color: 'var(--color-text-muted)',
                                border: '1px solid var(--color-border)',
                                opacity: 0.45,
                                cursor: 'not-allowed'
                              }}
                              onClick={() => updateStatus(r, 'seated')}
                            >
                              Seat
                            </button>
                            <button className="action-btn" style={{ background: 'var(--subtle-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }} onClick={() => openAssignModal(r)}>
                              Table
                            </button>
                            <button className="action-btn action-cancel" onClick={() => updateStatus(r, 'no-show')}>
                              No Show
                            </button>
                            <button type="button" className="action-btn action-cancel" onClick={() => openPasscodeCancel(r)}>
                              Cancel Booking
                            </button>
                          </>
                        );
                      })()}
                      {r.status === 'seated' && (
                        <>
                          <button
                            type="button"
                            className="action-btn action-seat"
                            disabled={processingId === r.id}
                            onClick={() => clearAndMakeTableAvailable(r)}
                            title="Guest done billing — clear and make table available"
                            style={{
                              background: 'rgba(52, 199, 89, 0.16)',
                              color: '#15803d',
                              border: '1px solid rgba(52, 199, 89, 0.45)',
                              fontWeight: 700
                            }}
                          >
                            ✓ Clear Table
                          </button>
                          <button type="button" className="action-btn action-cancel" onClick={() => openPasscodeCancel(r)}>
                            Cancel Booking
                          </button>
                        </>
                      )}
                      {['seated', 'completed', 'no-show', 'declined', 'cancelled'].includes(r.status) && (
                        <button
                          type="button"
                          className="action-btn"
                          disabled={processingId === r.id}
                          onClick={() => revertReservation(r)}
                          title="Revert accidental status change"
                          style={{
                            background: 'rgba(245, 158, 11, 0.14)',
                            color: '#f59e0b',
                            border: '1px solid rgba(245, 158, 11, 0.4)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.3rem',
                            fontWeight: 700
                          }}
                        >
                          <RotateCcw size={12} /> Revert
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {visibleReservations.length === 0 && (
                <tr>
                  <td colSpan="7" style={{ textAlign: 'center', color: 'var(--color-text-muted)', padding: '2rem' }}>
                    No reservations match this date/time filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* FEATURE-RICH RESERVATION CALENDAR POPUP (Portal) */}
      <AdminModal
        open={calendarOpen}
        onClose={() => setCalendarOpen(false)}
        title="Reservations Calendar"
        subtitle="Select any date to view bookings and table assignments"
        maxWidth="660px"
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
          <strong style={{ fontSize: '1.08rem' }}>
            {calMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
          </strong>
          <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-outline"
              style={{ padding: '0.32rem 0.55rem' }}
              onClick={() => setCalMonth(new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1))}
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              className="btn btn-outline"
              style={{ padding: '0.32rem 0.65rem', fontSize: '0.78rem' }}
              onClick={() => {
                const { year, month } = getTorontoYearMonth();
                setCalMonth(new Date(year, month, 1));
                setDateFilter(todayStr);
                setTimeFilter('all');
                setCalendarOpen(false);
              }}
            >
              Today
            </button>
            <button
              type="button"
              className="btn btn-outline"
              style={{ padding: '0.32rem 0.65rem', fontSize: '0.78rem' }}
              onClick={() => {
                setDateFilter('all');
                setTimeFilter('all');
                setCalendarOpen(false);
              }}
            >
              All Dates
            </button>
            <button
              type="button"
              className="btn btn-outline"
              style={{ padding: '0.32rem 0.55rem' }}
              onClick={() => setCalMonth(new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1))}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '0.35rem', marginBottom: '0.4rem', textAlign: 'center' }}>
          {WEEKDAYS.map((w) => (
            <div key={w} style={{ fontSize: '0.74rem', fontWeight: 600, color: 'var(--color-text-muted)' }}>
              {w}
            </div>
          ))}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '0.35rem' }}>
          {calendarDays.map((dStr, i) => {
            if (!dStr) return <div key={`c_${i}`} />;
            const dayNum = parseInt(dStr.split('-')[2], 10);
            const info = bookingsByDate[dStr];
            const isSelected = dStr === dateFilter;
            const isToday = dStr === todayStr;

            return (
              <button
                key={dStr}
                type="button"
                onClick={() => {
                  setDateFilter(dStr);
                  setTimeFilter('all');
                  setCalendarOpen(false);
                }}
                style={{
                  minHeight: '68px',
                  padding: '0.4rem',
                  borderRadius: '10px',
                  border: isSelected
                    ? '2px solid var(--color-primary)'
                    : info?.pending > 0
                    ? '1.5px solid rgba(255, 149, 0, 0.55)'
                    : isToday
                    ? '1.5px solid rgba(255, 65, 6, 0.35)'
                    : '1px solid var(--color-border)',
                  background: isSelected
                    ? 'rgba(255, 65, 6, 0.14)'
                    : info?.total > 0
                    ? 'var(--subtle-card-bg)'
                    : 'transparent',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  textAlign: 'left'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.84rem', fontWeight: isSelected || isToday ? 700 : 500, color: isSelected ? 'var(--color-primary)' : 'var(--color-text)' }}>
                    {dayNum}
                  </span>
                  {info?.pending > 0 && (
                    <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: '#ff9500' }} title={`${info.pending} pending`} />
                  )}
                </div>

                {info?.total > 0 ? (
                  <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <span style={{ fontSize: '0.66rem', fontWeight: 700, color: 'var(--color-text)', background: 'var(--subtle-bg)', padding: '1px 5px', borderRadius: '5px', textAlign: 'center' }}>
                      {info.total} res
                    </span>
                    {info.pending > 0 && (
                      <span style={{ fontSize: '0.6rem', fontWeight: 700, color: '#ff9500', textAlign: 'center' }}>
                        {info.pending} pending
                      </span>
                    )}
                  </div>
                ) : (
                  <span style={{ fontSize: '0.65rem', color: 'var(--color-text-muted)' }}>—</span>
                )}
              </button>
            );
          })}
        </div>
      </AdminModal>

      {/* ASSIGN / COMBINE 2 TABLES MODAL (Portal, Customer-style clean sheet) */}
      <AdminModal
        open={Boolean(assignModal)}
        onClose={() => setAssignModal(null)}
        title={assignModal?.res?.status === 'pending' ? 'Accept & Assign Table' : 'Assign / Combine Table'}
        subtitle={assignModal ? `${assignModal.res.bookingRef} • ${assignModal.res.name}` : ''}
        maxWidth="470px"
      >
        {assignModal && (
          <div>
            <div style={{
              background: 'rgba(211, 47, 47, 0.06)',
              border: '1px solid rgba(211, 47, 47, 0.22)',
              borderRadius: '10px',
              padding: '0.9rem 1rem',
              marginBottom: '1.15rem',
              fontSize: '0.9rem',
              lineHeight: 1.55
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong>{assignModal.res.name}</strong>
                <span className="badge badge-primary">{assignModal.res.partySize} Guests</span>
              </div>
              <div style={{ color: 'var(--color-text-muted)', fontSize: '0.84rem', marginTop: '0.3rem' }}>
                📅 {assignModal.res.date} • ⏰ <strong style={{ color: 'var(--color-primary)' }}>{formatTimeRange90m(assignModal.res.time)}</strong>
              </div>
            </div>

            {allBranchTables.length > 0 ? (
              <>
                <div className="form-group">
                  <label className="form-label">Select Table</label>
                  <select
                    className="form-control"
                    value={assignModal.table1}
                    onChange={(e) => {
                      const nextPrimary = e.target.value;
                      const sameZoneSet = new Set(
                        getCombinableTablesForPrimary({
                          primaryTableLabel: nextPrimary,
                          branchTables: allBranchTables,
                        }).map((t) => t.label)
                      );
                      setAssignModal((prev) => ({
                        ...prev,
                        table1: nextPrimary,
                        extraTables: (prev.extraTables || []).filter((lbl) => sameZoneSet.has(lbl)),
                      }));
                    }}
                  >
                    <option value="">-- Choose an available table --</option>
                    {zones.length > 1 ? (
                      zones.map((z) => {
                        const zTables = allBranchTables.filter((t) => t.zoneId === z.id);
                        if (zTables.length === 0) return null;
                        return (
                          <optgroup key={z.id} label={z.name}>
                            {zTables.map((t) => {
                              const conflict = findTableConflict({
                                tableLabel: t.label,
                                date: assignModal.res.date,
                                time: assignModal.res.time,
                                franchiseId: assignModal.res.franchiseId,
                                reservations: branchReservations,
                                ignoreReservationId: assignModal.res.id,
                              });
                              return (
                                <option key={t.id} value={t.label} disabled={Boolean(conflict)}>
                                  T-{t.label} ({t.seats} seats) {conflict ? `— BOOKED ${formatTimeRange90m(conflict.time, true)} (${conflict.name})` : ''}
                                </option>
                              );
                            })}
                          </optgroup>
                        );
                      })
                    ) : (
                      allBranchTables.map((t) => {
                        const conflict = findTableConflict({
                          tableLabel: t.label,
                          date: assignModal.res.date,
                          time: assignModal.res.time,
                          franchiseId: assignModal.res.franchiseId,
                          reservations: branchReservations,
                          ignoreReservationId: assignModal.res.id,
                        });
                        return (
                          <option key={t.id} value={t.label} disabled={Boolean(conflict)}>
                            T-{t.label} ({t.seats} seats • {t.zoneName}) {conflict ? `— BOOKED ${formatTimeRange90m(conflict.time, true)} (${conflict.name})` : ''}
                          </option>
                        );
                      })
                    )}
                  </select>
                </div>

                {assignModal.table1 && (() => {
                  const otherToday = getTableBookingsForDate({
                    tableLabel: assignModal.table1,
                    date: assignModal.res.date,
                    franchiseId: assignModal.res.franchiseId,
                    reservations: branchReservations,
                  }).filter((b) => b.id !== assignModal.res.id);
                  if (otherToday.length === 0) return null;
                  return (
                    <div style={{ fontSize: '0.78rem', color: '#f59e0b', background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.28)', borderRadius: '8px', padding: '0.55rem 0.75rem', marginBottom: '0.9rem' }}>
                      <strong>Table {assignModal.table1} schedule on {assignModal.res.date}:</strong>{' '}
                      {otherToday.map((b) => `${b.name} (${formatTimeRange90m(b.time)})`).join(' • ')} — Free for your slot!
                    </div>
                  );
                })()}

                {(() => {
                  const primaryObj = allBranchTables.find((t) => t.label === assignModal.table1);
                  const combinableCandidates = getCombinableTablesForPrimary({
                    primaryTableLabel: assignModal.table1,
                    branchTables: allBranchTables,
                  });
                  const selectedExtras = Array.isArray(assignModal.extraTables) ? assignModal.extraTables : [];
                  return (
                    <>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.85rem', fontSize: '0.88rem', fontWeight: 600, cursor: 'pointer', color: '#f59e0b' }}>
                        <input
                          type="checkbox"
                          checked={assignModal.combine}
                          onChange={(e) =>
                            setAssignModal({
                              ...assignModal,
                              combine: e.target.checked,
                              extraTables: e.target.checked ? selectedExtras : [],
                            })
                          }
                          style={{ accentColor: '#f59e0b', width: '1rem', height: '1rem' }}
                        />
                        <Link2 size={15} />
                        Combine additional tables{primaryObj?.zoneName ? ` (${primaryObj.zoneName} only)` : ''}
                      </label>

                      {assignModal.combine && (
                        <div className="form-group animate-fade-in">
                          <label className="form-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.3rem' }}>
                            <span>Select Tables to Combine {primaryObj?.zoneName ? `— ${primaryObj.zoneName}` : ''}</span>
                            <span style={{ fontSize: '0.74rem', color: 'var(--color-text-muted)', fontWeight: 500 }}>Tap 1 or more free tables</span>
                          </label>
                          {combinableCandidates.length === 0 ? (
                            <div style={{ fontSize: '0.82rem', color: 'var(--color-text-muted)' }}>No other tables in this dining area.</div>
                          ) : (
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(118px, 1fr))', gap: '0.45rem', maxHeight: '185px', overflowY: 'auto', padding: '2px' }}>
                              {combinableCandidates.map((t) => {
                                const conflict = findTableConflict({
                                  tableLabel: t.label,
                                  date: assignModal.res.date,
                                  time: assignModal.res.time,
                                  franchiseId: assignModal.res.franchiseId,
                                  reservations: branchReservations,
                                  ignoreReservationId: assignModal.res.id,
                                });
                                const isAdded = selectedExtras.includes(t.label);
                                return (
                                  <button
                                    key={t.id}
                                    type="button"
                                    disabled={Boolean(conflict)}
                                    onClick={() =>
                                      setAssignModal((prev) => {
                                        const cur = Array.isArray(prev.extraTables) ? prev.extraTables : [];
                                        const next = cur.includes(t.label)
                                          ? cur.filter((x) => x !== t.label)
                                          : [...cur, t.label];
                                        return { ...prev, extraTables: next };
                                      })
                                    }
                                    style={{
                                      padding: '0.48rem 0.52rem',
                                      borderRadius: '9px',
                                      border: isAdded
                                        ? '2px solid #f59e0b'
                                        : conflict
                                          ? '1px solid rgba(255, 59, 48, 0.3)'
                                          : '1px solid var(--color-border)',
                                      background: isAdded
                                        ? 'rgba(245, 158, 11, 0.16)'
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
                                    <div style={{ fontWeight: 700, fontSize: '0.84rem' }}>
                                      {isAdded ? '✓ ' : ''}T-{t.label} ({t.seats}p)
                                    </div>
                                    <div style={{ fontSize: '0.66rem', color: conflict ? 'var(--color-error)' : isAdded ? '#d97706' : '#16a34a', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                      {conflict ? `Booked ${formatTimeRange90m(conflict.time, true)}` : isAdded ? 'Combined' : 'Free'}
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  );
                })()}

                {assignModal.table1 && (() => {
                  const chosenLabels = assignModal.combine
                    ? [assignModal.table1, ...(assignModal.extraTables || []).filter((l) => l && l !== assignModal.table1)]
                    : [assignModal.table1];
                  const capCheck = evaluateTableCapacity({
                    selectedLabels: chosenLabels,
                    branchTables: allBranchTables,
                    partySize: assignModal.res.partySize,
                  });
                  return (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', marginBottom: '1rem' }}>
                      <div style={{ fontSize: '0.84rem', color: 'var(--color-success)', fontWeight: 700 }}>
                        ✓ Assigning: {formatAssignedTables(chosenLabels)}{chosenLabels.length > 1 ? ` (${chosenLabels.length} Combined)` : ''}
                        {capCheck.hasMatchedTables ? ` • ${capCheck.totalSeats} seats total (Party of ${assignModal.res.partySize})` : ''}
                      </div>
                      {capCheck.isUnderCapacity && (
                        <div
                          role="alert"
                          style={{
                            background: 'rgba(245, 158, 11, 0.14)',
                            border: '1px solid rgba(245, 158, 11, 0.45)',
                            color: '#f59e0b',
                            borderRadius: '10px',
                            padding: '0.7rem 0.85rem',
                            fontSize: '0.83rem',
                            fontWeight: 600,
                            lineHeight: 1.45
                          }}
                        >
                          ⚠️ {capCheck.warningText}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </>
            ) : (
              <div className="form-group">
                <label className="form-label">Table Number / Combined (e.g. 12 or 1-A + 1-B + 1-C)</label>
                <input
                  type="text"
                  autoFocus
                  className="form-control"
                  placeholder="e.g. 5 or 1-A + 1-B + 1-C"
                  value={manualTableFallback}
                  onChange={(e) => setManualTableFallback(e.target.value)}
                />
              </div>
            )}

            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', marginTop: '1.25rem' }}>
              <button type="button" className="btn btn-outline" onClick={() => setAssignModal(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={processingId === assignModal.res.id}
                onClick={() => {
                  const chosen =
                    allBranchTables.length > 0
                      ? assignModal.combine
                        ? [assignModal.table1, ...(assignModal.extraTables || []).filter((l) => l && l !== assignModal.table1)]
                        : [assignModal.table1]
                      : manualTableFallback.split(/\+|,/).map((s) => s.trim()).filter(Boolean);
                  commitAssignment(assignModal.res, chosen);
                }}
              >
                {processingId === assignModal.res.id
                  ? 'Saving...'
                  : assignModal.res.status === 'pending'
                  ? 'Confirm & Capture Hold'
                  : 'Save Table Assignment'}
              </button>
            </div>
          </div>
        )}
      </AdminModal>

      {/* TABLE SCHEDULE & BOOKINGS LIST MODAL (Portal) */}
      <AdminModal
        open={Boolean(inspectTableModal)}
        onClose={() => setInspectTableModal(null)}
        title={inspectTableModal ? `Table ${inspectTableModal.table.label} Schedule` : ''}
        subtitle={
          inspectTableModal
            ? `${inspectTableModal.table.seats} Seats • ${inspectTableModal.date}`
            : ''
        }
        maxWidth="500px"
      >
        {inspectTableModal && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
            {inspectTableModal.conflictWarning && (
              <div
                style={{
                  background: 'rgba(255, 59, 48, 0.12)',
                  border: '1px solid rgba(255, 59, 48, 0.35)',
                  color: 'var(--color-error)',
                  padding: '0.75rem 0.9rem',
                  borderRadius: '10px',
                  fontSize: '0.84rem',
                  fontWeight: 600,
                  lineHeight: 1.45
                }}
              >
                ⚠️ {inspectTableModal.conflictWarning}
              </div>
            )}

            {inspectTableModal.bookings.length === 0 ? (
              <div style={{ padding: '1.5rem', textAlign: 'center', borderRadius: '10px', border: '1px dashed var(--color-border)', color: 'var(--color-text-muted)', fontSize: '0.88rem' }}>
                No reservations booked on Table {inspectTableModal.table.label} for {inspectTableModal.date}.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                {inspectTableModal.bookings.map((b) => {
                  const tbls = getReservationTableLabels(b);
                  return (
                    <div
                      key={b.id}
                      style={{
                        background: 'var(--color-background)',
                        border: '1px solid var(--color-border)',
                        borderLeft: `4px solid ${b.status === 'awaiting_payment' ? '#a855f7' : b.status === 'seated' ? '#34c759' : 'var(--color-primary)'}`,
                        borderRadius: '10px',
                        padding: '0.85rem 1rem',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.45rem'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.4rem' }}>
                        <strong style={{ color: 'var(--color-primary)', fontSize: '0.92rem' }}>
                          ⏰ {formatBookingTimeRange(b)}
                        </strong>
                        <div style={{ display: 'inline-flex', gap: '0.35rem', alignItems: 'center' }}>
                          {b.isWalkinBlock && (
                            <span className="badge" style={{ background: 'rgba(2, 132, 199, 0.16)', color: '#0284c7', fontSize: '0.68rem', fontWeight: 700 }}>
                              WALK-IN
                            </span>
                          )}
                          {b.isInternalStaff && (
                            <span className="badge" style={{ background: 'rgba(16, 185, 129, 0.16)', color: '#10b981', fontSize: '0.68rem', fontWeight: 700 }}>
                              INTERNAL STAFF ($0)
                            </span>
                          )}
                          {b.isManual && !b.isWalkinBlock && !b.isInternalStaff && <span className="badge badge-warning" style={{ fontSize: '0.68rem' }}>MANUAL</span>}
                          {renderBadge(b.status)}
                        </div>
                      </div>

                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.9rem' }}>
                        <strong>{b.name} ({b.partySize} Guests)</strong>
                        <code style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>{b.bookingRef}</code>
                      </div>

                      {tbls.length > 1 && (
                        <div style={{ fontSize: '0.78rem', color: '#f59e0b', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                          <Link2 size={13} /> Combined Tables: {formatAssignedTables(tbls)}
                        </div>
                      )}

                      {b.status === 'awaiting_payment' && (
                        <div style={{ display: 'flex', gap: '0.45rem', marginTop: '0.25rem', flexWrap: 'wrap' }}>
                          {b.paymentToken && (
                            <button
                              type="button"
                              className="action-btn"
                              style={{ background: 'rgba(168, 85, 247, 0.14)', color: '#a855f7', border: '1px solid rgba(168, 85, 247, 0.4)', fontWeight: 700 }}
                              onClick={() => copyManualPayLink(b)}
                            >
                              📋 Copy Pay Link {b.advancePrice ? `($${Number(b.advancePrice).toFixed(0)})` : ''}
                            </button>
                          )}
                          <button
                            type="button"
                            className="action-btn action-cancel"
                            disabled={processingId === b.id}
                            onClick={() => openPasscodeCancel(b, 'Cancelled due to payment issue')}
                          >
                            Cancel (Payment Issue)
                          </button>
                        </div>
                      )}

                      {b.status === 'confirmed' && (() => {
                        const canSeat = canSeatReservation(b);
                        return (
                          <div style={{ display: 'flex', gap: '0.45rem', marginTop: '0.25rem', flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              className="action-btn action-seat"
                              disabled={!canSeat || processingId === b.id}
                              title={canSeat ? 'Mark guest as Seated' : `Seating locked until reservation date (${b.date})`}
                              style={canSeat ? {} : {
                                background: 'var(--subtle-bg)',
                                color: 'var(--color-text-muted)',
                                border: '1px solid var(--color-border)',
                                opacity: 0.45,
                                cursor: 'not-allowed'
                              }}
                              onClick={() => updateStatus(b, 'seated')}
                            >
                              Mark Seated
                            </button>
                            <button
                              type="button"
                              className="action-btn"
                              style={{ background: 'var(--subtle-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
                              onClick={() => {
                                setInspectTableModal(null);
                                openAssignModal(b);
                              }}
                            >
                              Change Tables
                            </button>
                            <button
                              type="button"
                              className="action-btn action-cancel"
                              onClick={() => updateStatus(b, 'no-show')}
                            >
                              No-Show
                            </button>
                            <button
                              type="button"
                              className="action-btn action-cancel"
                              onClick={() => openPasscodeCancel(b)}
                            >
                              Cancel Booking
                            </button>
                          </div>
                        );
                      })()}
                      {b.status === 'seated' && (
                        <div style={{ display: 'flex', gap: '0.45rem', marginTop: '0.25rem', flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="action-btn action-seat"
                            disabled={processingId === b.id}
                            onClick={() => clearAndMakeTableAvailable(b)}
                            style={{
                              background: 'rgba(52, 199, 89, 0.18)',
                              color: '#15803d',
                              border: '1.5px solid rgba(52, 199, 89, 0.5)',
                              fontWeight: 800
                            }}
                          >
                            ✓ Done Billing — Make Table Available
                          </button>
                          <button
                            type="button"
                            className="action-btn"
                            disabled={processingId === b.id}
                            onClick={() => revertReservation(b)}
                            style={{
                              background: 'rgba(245, 158, 11, 0.14)',
                              color: '#f59e0b',
                              border: '1px solid rgba(245, 158, 11, 0.4)',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.3rem',
                              fontWeight: 700
                            }}
                          >
                            <RotateCcw size={12} /> Revert to Confirmed
                          </button>
                          <button
                            type="button"
                            className="action-btn action-cancel"
                            onClick={() => openPasscodeCancel(b)}
                          >
                            Cancel Booking
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.6rem', marginTop: '0.35rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => openManualBookForTable(inspectTableModal.table, inspectTableModal.date)}
                style={{ fontSize: '0.84rem' }}
              >
                + Book Table {inspectTableModal.table.label} Manually
              </button>
              <button type="button" className="btn btn-outline" onClick={() => setInspectTableModal(null)}>
                Close
              </button>
            </div>
          </div>
        )}
      </AdminModal>

      {/* MANUAL TABLE BOOKING & SLOT BLOCK MODAL (Portal) */}
      <AdminModal
        open={Boolean(manualBookModal)}
        onClose={() => setManualBookModal(null)}
        title={
          manualBookModal
            ? manualBookModal.combine && (manualBookModal.extraTables || []).length > 0
              ? `Manual Booking — Combined ${formatAssignedTables([manualBookModal.table.label, ...manualBookModal.extraTables])}`
              : `Manual Booking — Table ${manualBookModal.table.label}`
            : ''
        }
        subtitle={manualBookModal ? `${activeFranchise?.name || ''} • Hold table(s) for any custom duration & block online timeslots.` : ''}
        maxWidth="520px"
      >
        {manualBookModal && (() => {
          const sameZoneTables = getCombinableTablesForPrimary({
            primaryTableLabel: manualBookModal.table.label,
            branchTables: allBranchTables,
          });
          const selectedExtras = Array.isArray(manualBookModal.extraTables) ? manualBookModal.extraTables : [];
          const manualLabels = manualBookModal.combine && selectedExtras.length > 0
            ? [manualBookModal.table.label, ...selectedExtras]
            : [manualBookModal.table.label];
          const manualCap = evaluateTableCapacity({
            selectedLabels: manualLabels,
            branchTables: allBranchTables,
            partySize: manualBookModal.partySize,
          });

          return (
            <form onSubmit={handleSaveManualTableBooking} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: '0.75rem' }}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Date</label>
                  <input
                    type="date"
                    required
                    className="form-control"
                    value={manualBookModal.date}
                    onChange={(e) => setManualBookModal({ ...manualBookModal, date: e.target.value })}
                  />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Party Size</label>
                  <input
                    type="number"
                    min="1"
                    required
                    className="form-control"
                    value={manualBookModal.partySize}
                    onChange={(e) => setManualBookModal({ ...manualBookModal, partySize: e.target.value })}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">From Time</label>
                  <input
                    type="time"
                    required
                    className="form-control"
                    value={manualBookModal.fromTime}
                    onChange={(e) => setManualBookModal({ ...manualBookModal, fromTime: e.target.value })}
                  />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">To Time</label>
                  <input
                    type="time"
                    required
                    className="form-control"
                    value={manualBookModal.toTime}
                    onChange={(e) => setManualBookModal({ ...manualBookModal, toTime: e.target.value })}
                  />
                </div>
              </div>

              {sameZoneTables.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem', padding: '0.75rem 0.85rem', borderRadius: '10px', background: 'var(--subtle-bg)', border: '1px solid var(--color-border)' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.86rem', fontWeight: 600, cursor: 'pointer', color: '#f59e0b' }}>
                    <input
                      type="checkbox"
                      checked={Boolean(manualBookModal.combine)}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        const firstFree = checked
                          ? sameZoneTables.find((t) => !findTableConflict({
                              tableLabel: t.label,
                              date: manualBookModal.date,
                              time: manualBookModal.fromTime,
                              endTime: manualBookModal.toTime,
                              franchiseId: activeFranchise?.id,
                              reservations: branchReservations,
                            }))
                          : null;
                        const nextExtras = checked
                          ? (selectedExtras.length > 0 ? selectedExtras : (firstFree ? [firstFree.label] : []))
                          : [];
                        const nextSeatSum = [manualBookModal.table.label, ...nextExtras].reduce((sum, lbl) => {
                          const obj = allBranchTables.find((x) => x.label === lbl);
                          return sum + (Number(obj?.seats) || 4);
                        }, 0);
                        setManualBookModal({
                          ...manualBookModal,
                          combine: checked,
                          extraTables: nextExtras,
                          partySize: checked && nextExtras.length > 0 ? nextSeatSum : manualBookModal.partySize
                        });
                      }}
                      style={{ accentColor: '#f59e0b' }}
                    />
                    <Link2 size={14} /> Combine with other tables{manualBookModal.table.zoneName ? ` (${manualBookModal.table.zoneName} only)` : ''}
                  </label>

                  {manualBookModal.combine && (
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" style={{ fontSize: '0.78rem', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.3rem' }}>
                        <span>Additional Tables in {manualBookModal.table.zoneName || 'Area'}</span>
                        <span style={{ color: 'var(--color-text-muted)', fontWeight: 500 }}>
                          {manualCap.totalSeats} seats across {manualLabels.length} {manualLabels.length === 1 ? 'table' : 'tables'}
                        </span>
                      </label>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(112px, 1fr))', gap: '0.4rem', maxHeight: '165px', overflowY: 'auto', padding: '2px' }}>
                        {sameZoneTables.map((t) => {
                          const conflict2 = findTableConflict({
                            tableLabel: t.label,
                            date: manualBookModal.date,
                            time: manualBookModal.fromTime,
                            endTime: manualBookModal.toTime,
                            franchiseId: activeFranchise?.id,
                            reservations: branchReservations,
                          });
                          const isAdded = selectedExtras.includes(t.label);
                          return (
                            <button
                              key={t.id}
                              type="button"
                              disabled={Boolean(conflict2)}
                              onClick={() => {
                                const nextExtras = isAdded
                                  ? selectedExtras.filter((l) => l !== t.label)
                                  : [...selectedExtras, t.label];
                                const nextSeats = [manualBookModal.table.label, ...nextExtras].reduce((sum, lbl) => {
                                  const obj = allBranchTables.find((x) => x.label === lbl);
                                  return sum + (Number(obj?.seats) || 4);
                                }, 0);
                                setManualBookModal({
                                  ...manualBookModal,
                                  extraTables: nextExtras,
                                  partySize: nextExtras.length > 0 ? nextSeats : (Number(manualBookModal.table?.seats) || 4)
                                });
                              }}
                              style={{
                                padding: '0.42rem 0.48rem',
                                borderRadius: '8px',
                                border: isAdded
                                  ? '2px solid #f59e0b'
                                  : conflict2
                                    ? '1px solid rgba(255, 59, 48, 0.3)'
                                    : '1px solid var(--color-border)',
                                background: isAdded
                                  ? 'rgba(245, 158, 11, 0.16)'
                                  : conflict2
                                    ? 'rgba(255, 59, 48, 0.06)'
                                    : 'var(--color-surface)',
                                color: conflict2 ? 'var(--color-text-muted)' : 'var(--color-text)',
                                cursor: conflict2 ? 'not-allowed' : 'pointer',
                                opacity: conflict2 ? 0.52 : 1,
                                textAlign: 'left',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '1px'
                              }}
                            >
                              <div style={{ fontWeight: 700, fontSize: '0.82rem' }}>{isAdded ? '✓ ' : ''}T-{t.label} ({t.seats}p)</div>
                              <div style={{ fontSize: '0.64rem', color: conflict2 ? 'var(--color-error)' : isAdded ? '#d97706' : '#16a34a', fontWeight: 600 }}>
                                {conflict2 ? `Booked ${formatBookingTimeRange(conflict2, true)}` : isAdded ? 'Combined' : 'Free'}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {manualCap.isUnderCapacity && (
                <div
                  role="alert"
                  style={{
                    background: 'rgba(245, 158, 11, 0.14)',
                    border: '1px solid rgba(245, 158, 11, 0.45)',
                    color: '#f59e0b',
                    borderRadius: '10px',
                    padding: '0.68rem 0.85rem',
                    fontSize: '0.82rem',
                    fontWeight: 600,
                    lineHeight: 1.45
                  }}
                >
                  ⚠️ {manualCap.warningText}
                </div>
              )}

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Customer Name</label>
                <input
                  type="text"
                  required
                  className="form-control"
                  placeholder="Guest full name"
                  value={manualBookModal.name}
                  onChange={(e) => setManualBookModal({ ...manualBookModal, name: e.target.value })}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '0.75rem' }}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Phone Number</label>
                  <input
                    type="tel"
                    required
                    className="form-control"
                    placeholder="+1 (416) 123-4567"
                    value={manualBookModal.phone}
                    onChange={(e) => setManualBookModal({ ...manualBookModal, phone: e.target.value })}
                    onBlur={(e) => setManualBookModal({ ...manualBookModal, phone: formatPhoneNumber(e.target.value) })}
                  />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Email (Optional — receives payment link)</label>
                  <input
                    type="email"
                    className="form-control"
                    placeholder="guest@email.com"
                    value={manualBookModal.email}
                    onChange={(e) => setManualBookModal({ ...manualBookModal, email: e.target.value })}
                  />
                </div>
              </div>

              <label style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '0.6rem',
                padding: '0.75rem 0.85rem',
                borderRadius: '10px',
                background: manualBookModal.isInternalStaff ? 'rgba(16, 185, 129, 0.12)' : 'var(--subtle-bg)',
                border: manualBookModal.isInternalStaff ? '1px solid rgba(16, 185, 129, 0.4)' : '1px solid var(--color-border)',
                fontSize: '0.82rem',
                lineHeight: 1.45,
                cursor: 'pointer'
              }}>
                <input
                  type="checkbox"
                  checked={Boolean(manualBookModal.isInternalStaff)}
                  onChange={(e) => {
                    if (e.target.checked) {
                      openPasscodeInternalStaff();
                    } else {
                      setManualBookModal({
                        ...manualBookModal,
                        isInternalStaff: false,
                        depositAmount: computeDefaultDeposit(manualBookModal.partySize)
                      });
                    }
                  }}
                  style={{ marginTop: '0.18rem', accentColor: '#10b981' }}
                />
                <span>
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                    <KeyRound size={13} color={manualBookModal.isInternalStaff ? '#10b981' : 'var(--color-primary)'} />
                    Internal Staff / Complimentary Booking ($0 — No Stripe Link)
                  </strong>
                  <span style={{ display: 'block', fontSize: '0.75rem', color: 'var(--color-text-muted)', marginTop: '0.15rem' }}>
                    {manualBookModal.isInternalStaff
                      ? '✓ Unlocked with Admin Passcode — table will be confirmed immediately with $0 deposit and no payment SMS/Email.'
                      : 'Requires Admin or Branch Override Passcode when checked.'}
                  </span>
                </span>
              </label>

              {!manualBookModal.isInternalStaff && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '0.75rem' }}>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label" style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.3rem' }}>
                      <span>Deposit Amount ($ CAD)</span>
                    </label>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      required
                      className="form-control"
                      value={manualBookModal.depositAmount ?? ''}
                      onChange={(e) => setManualBookModal({ ...manualBookModal, depositAmount: e.target.value })}
                    />
                  </div>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Payment Window (Hours)</label>
                    <input
                      type="number"
                      min="1"
                      max="336"
                      step="1"
                      required
                      className="form-control"
                      value={manualBookModal.paymentWindowHours ?? 24}
                      onChange={(e) => setManualBookModal({ ...manualBookModal, paymentWindowHours: e.target.value })}
                    />
                    <span style={{ display: 'block', fontSize: '0.7rem', color: 'var(--color-text-muted)', marginTop: '0.2rem' }}>
                      Auto-cancels &amp; notifies guest if unpaid within {Math.max(1, Number(manualBookModal.paymentWindowHours) || 24)}h.
                    </span>
                  </div>
                </div>
              )}

              <label style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '0.6rem',
                padding: '0.75rem 0.85rem',
                borderRadius: '10px',
                background: 'var(--subtle-bg)',
                border: '1px solid var(--color-border)',
                fontSize: '0.82rem',
                lineHeight: 1.45,
                cursor: 'pointer'
              }}>
                <input
                  type="checkbox"
                  checked={manualBookModal.blockCustomerSlots}
                  onChange={(e) => setManualBookModal({ ...manualBookModal, blockCustomerSlots: e.target.checked })}
                  style={{ marginTop: '0.18rem', accentColor: 'var(--color-primary)' }}
                />
                <span>
                  <strong>Disable overlapping customer timeslots</strong> on the online booking page during this From–To time window.
                </span>
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem', marginTop: '0.25rem' }}>
                <button type="button" className="btn btn-outline" onClick={() => setManualBookModal(null)}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={processingId === 'manual_' + manualBookModal.table.label}
                  style={manualBookModal.isInternalStaff ? { background: '#10b981', borderColor: '#10b981' } : undefined}
                >
                  {processingId === 'manual_' + manualBookModal.table.label
                    ? (manualBookModal.isInternalStaff ? 'Confirming Staff Booking...' : 'Sending Payment Link...')
                    : manualBookModal.isInternalStaff
                    ? (manualBookModal.combine && selectedExtras.length > 0
                        ? `Confirm Internal Staff (${formatAssignedTables(manualLabels)})`
                        : 'Confirm Internal Staff Booking ($0)')
                    : manualBookModal.combine && selectedExtras.length > 0
                    ? `Book & Send Link (${formatAssignedTables(manualLabels)})`
                    : 'Book & Send Payment Link'}
                </button>
              </div>
            </form>
          );
        })()}
      </AdminModal>

      {/* Admin / Branch Override Passcode Verification Modal */}
      <AdminModal
        open={Boolean(passcodeModal)}
        onClose={() => !passcodeModal?.verifying && setPasscodeModal(null)}
        title={passcodeModal?.mode === 'unlock_internal_staff' ? 'Unlock Internal Staff Booking ($0)' : 'Cancel Booking — Admin Passcode'}
        subtitle={
          passcodeModal?.mode === 'unlock_internal_staff'
            ? 'Enter the Global Super Admin Passcode or this branch’s Override Passcode to confirm a complimentary $0 internal booking.'
            : passcodeModal?.reservation
            ? `${passcodeModal.reservation.name} • ${passcodeModal.reservation.bookingRef} • ${passcodeModal.reservation.date} ${formatBookingTimeRange(passcodeModal.reservation)}`
            : ''
        }
        maxWidth={440}
      >
        {passcodeModal && (
          <form onSubmit={handlePasscodeSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
            {passcodeModal.mode === 'cancel_booking' && (
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Cancellation Reason</label>
                <input
                  type="text"
                  className="form-control"
                  value={passcodeModal.reason}
                  onChange={(e) => setPasscodeModal({ ...passcodeModal, reason: e.target.value })}
                  placeholder="Reason for cancellation"
                />
              </div>
            )}

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Admin / Branch Override Passcode</label>
              <input
                type="password"
                required
                autoFocus
                className="form-control"
                value={passcodeModal.passcode}
                onChange={(e) => setPasscodeModal({ ...passcodeModal, passcode: e.target.value, error: '' })}
                placeholder="Enter passcode set in Settings"
              />
              <span style={{ display: 'block', fontSize: '0.74rem', color: 'var(--color-text-muted)', marginTop: '0.3rem' }}>
                Global Super Admin passcode works on every branch; Branch passcode works on this branch only.
              </span>
            </div>

            {passcodeModal.error && (
              <div style={{ padding: '0.6rem 0.8rem', borderRadius: '8px', background: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(239, 68, 68, 0.35)', color: '#ef4444', fontSize: '0.82rem', fontWeight: 600 }}>
                {passcodeModal.error}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
              <button
                type="button"
                className="btn btn-outline"
                disabled={passcodeModal.verifying}
                onClick={() => setPasscodeModal(null)}
              >
                Close
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={passcodeModal.verifying}
                style={passcodeModal.mode === 'cancel_booking' ? { background: '#ef4444', borderColor: '#ef4444' } : { background: '#10b981', borderColor: '#10b981' }}
              >
                {passcodeModal.verifying
                  ? 'Verifying...'
                  : passcodeModal.mode === 'unlock_internal_staff'
                  ? 'Unlock Internal Staff ($0)'
                  : 'Verify & Cancel Booking'}
              </button>
            </div>
          </form>
        )}
      </AdminModal>
    </div>
  );
}
