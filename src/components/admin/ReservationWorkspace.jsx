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
  getDocs
} from 'firebase/firestore';
import { db } from '../../firebase';
import { triggerReservationNotifications } from '../../lib/notifications';
import { getTorontoDateStr, addDaysToTorontoDateStr, getTorontoYearMonth, formatTorontoDate } from '../../lib/timezone';
import {
  getAllTablesFromFloorPlan,
  getReservationTableLabels,
  formatAssignedTables,
  findTableConflict,
  getTableBookingsForDate,
  formatTime12h,
  formatTimeRange90m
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
  ChevronRight
} from 'lucide-react';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export default function ReservationWorkspace({ userFranchiseId }) {
  const todayStr = getTorontoDateStr();
  const tomorrowStr = addDaysToTorontoDateStr(todayStr, 1);

  const [reservations, setReservations] = useState([]);
  const [returningIds, setReturningIds] = useState(new Set());
  const [franchises, setFranchises] = useState([]);
  const [selectedBranchId, setSelectedBranchId] = useState(
    userFranchiseId === 'all' ? '' : userFranchiseId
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

  // Drag / Ticket selection & 2-table Combine state
  const [selectedTicket, setSelectedTicket] = useState(null);
  const [draggedTicketId, setDraggedTicketId] = useState(null);
  const [combineMode, setCombineMode] = useState(false);
  const [combineFirstTable, setCombineFirstTable] = useState(null);

  // Modals (all rendered via portal AdminModal)
  const [assignModal, setAssignModal] = useState(null); // { res, table1, table2, combine }
  const [manualTableFallback, setManualTableFallback] = useState('');
  const [inspectTableModal, setInspectTableModal] = useState(null); // { table, bookings, conflictWarning }
  const [toastMsg, setToastMsg] = useState('');
  const [processingId, setProcessingId] = useState(null);

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 3400);
  };

  useEffect(() => {
    const unsubF = onSnapshot(collection(db, 'franchises'), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      setFranchises(list);
      if (userFranchiseId === 'all' && !selectedBranchId && list.length > 0) {
        const firstNonHq = list.find((f) => f.id !== 'hq') || list[0];
        setSelectedBranchId(firstNonHq.id);
      }
    });

    const q = query(collection(db, 'reservations'), orderBy('timestamp', 'desc'));
    const unsubRes = onSnapshot(q, (snap) => {
      const arr = [];
      snap.forEach((docSnap) => {
        const d = { id: docSnap.id, ...docSnap.data() };
        if (userFranchiseId !== 'all' && d.franchiseId !== userFranchiseId) return;
        arr.push(d);
      });
      setReservations(arr);
    });

    const fetchReturning = async () => {
      try {
        const retQ = query(collection(db, 'reservations'), where('status', '==', 'confirmed'));
        const docsSnap = await getDocs(retQ);
        const userCounts = {};
        docsSnap.forEach((d) => {
          const data = d.data();
          if (userFranchiseId !== 'all' && data.franchiseId !== userFranchiseId) return;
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
    };
  }, [userFranchiseId]);

  const activeFranchise = useMemo(() => {
    const id = userFranchiseId === 'all' ? selectedBranchId : userFranchiseId;
    return franchises.find((f) => f.id === id) || null;
  }, [franchises, selectedBranchId, userFranchiseId]);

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
    setCombineFirstTable(null);
  }, [activeFranchise?.id, hasFloorPlan]);

  // Filter reservations for the active branch
  const branchReservations = useMemo(() => {
    const targetFid = userFranchiseId === 'all' ? selectedBranchId : userFranchiseId;
    return reservations.filter((r) => !targetFid || targetFid === 'all' || r.franchiseId === targetFid);
  }, [reservations, selectedBranchId, userFranchiseId]);

  // Aggregate telemetry per date across active branch (for badges + calendar popup)
  const bookingsByDate = useMemo(() => {
    const map = {};
    branchReservations.forEach((r) => {
      if (!r.date) return;
      const st = (r.status || 'pending').toLowerCase();
      if (['declined', 'cancelled'].includes(st)) return;
      if (!map[r.date]) map[r.date] = { total: 0, pending: 0, confirmed: 0, seated: 0 };
      map[r.date].total += 1;
      if (st === 'pending') map[r.date].pending += 1;
      else if (st === 'confirmed') map[r.date].confirmed += 1;
      else if (st === 'seated') map[r.date].seated += 1;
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
        if (st === 'pending') return true;
        if (st === 'confirmed' && getReservationTableLabels(r).length === 0) return true;
        return false;
      }
      return !['declined', 'cancelled'].includes(st);
    });
  }, [visibleReservations, railFilter]);

  // Active ticket either dragged or clicked
  const activeTicket = useMemo(() => {
    if (draggedTicketId) {
      return branchReservations.find((r) => r.id === draggedTicketId) || selectedTicket;
    }
    return selectedTicket;
  }, [draggedTicketId, selectedTicket, branchReservations]);

  const evalDate = activeTicket?.date || (dateFilter !== 'all' ? dateFilter : todayStr);
  const evalTime = activeTicket?.time || (timeFilter !== 'all' ? timeFilter : '');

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

      await updateDoc(doc(db, 'reservations', res.id), {
        status: nextStatus,
        table: formattedLabel,
        tables: cleanTables,
        isCombined: cleanTables.length > 1,
        paymentStatus: nextPayStatus,
      });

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

      setAssignModal(null);
      setSelectedTicket(null);
      setCombineMode(false);
      setCombineFirstTable(null);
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

  const updateStatus = async (res, status) => {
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

      const payload = { status, paymentStatus: nextPayStatus };
      if (['declined', 'cancelled', 'no-show'].includes(status)) {
        payload.table = '';
        payload.tables = [];
        payload.isCombined = false;
      }

      await updateDoc(doc(db, 'reservations', res.id), payload);

      try {
        const fDoc = franchises.find((f) => f.id === res.franchiseId) || activeFranchise;
        triggerReservationNotifications({ ...res, ...payload }, fDoc);
      } catch (e) {
        console.warn(e);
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
      table2: existing[1] || '',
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
        if (!combineFirstTable) {
          setCombineFirstTable(tableEl.label);
          showToast(`Selected Table ${tableEl.label}. Now tap a 2nd free table to combine!`);
          return;
        }
        if (combineFirstTable === tableEl.label) {
          setCombineFirstTable(null);
          return;
        }
        setAssignModal({
          res: selectedTicket,
          table1: combineFirstTable,
          table2: tableEl.label,
          combine: true,
        });
        return;
      }

      setAssignModal({
        res: selectedTicket,
        table1: tableEl.label,
        table2: '',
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
      table2: '',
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
      if (!['confirmed', 'seated'].includes((r.status || '').toLowerCase())) return;
      if (evalDate && r.date !== evalDate) return;
      if (evalTime && r.time) {
        const m1 = parseInt(evalTime.split(':')[0], 10) * 60 + parseInt(evalTime.split(':')[1], 10);
        const m2 = parseInt(r.time.split(':')[0], 10) * 60 + parseInt(r.time.split(':')[1], 10);
        if (Math.abs(m1 - m2) >= 90) return;
      }

      const assigned = getReservationTableLabels(r);
      if (assigned.length >= 2) {
        const elA = els.find((el) => el.kind === 'table' && el.label.toLowerCase() === assigned[0].toLowerCase());
        const elB = els.find((el) => el.kind === 'table' && el.label.toLowerCase() === assigned[1].toLowerCase());
        if (elA && elB && !seen.has(r.id)) {
          seen.add(r.id);
          pairs.push({
            id: r.id,
            x1: elA.x + elA.w / 2,
            y1: elA.y + elA.h / 2,
            x2: elB.x + elB.w / 2,
            y2: elB.y + elB.h / 2,
          });
        }
      }
    });
    return pairs;
  }, [currentZone, branchReservations, evalDate, evalTime]);

  const renderBadge = (status) => {
    switch (status) {
      case 'pending': return <span className="badge badge-warning">Pending</span>;
      case 'confirmed': return <span className="badge badge-primary">Confirmed</span>;
      case 'seated': return <span className="badge badge-success">Seated</span>;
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
          {userFranchiseId === 'all' && (
            <select
              className="form-control"
              style={{ width: 'auto', padding: '0.42rem 0.75rem', fontSize: '0.85rem' }}
              value={selectedBranchId}
              onChange={(e) => setSelectedBranchId(e.target.value)}
            >
              {franchises
                .filter((f) => f.id !== 'hq')
                .map((f) => (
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
                    setCombineFirstTable(null);
                  }}
                />
              </span>
            )}
          </div>

          <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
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
              className={`btn ${railFilter === 'all' ? 'btn-primary' : 'btn-outline'}`}
              style={{ padding: '0.22rem 0.6rem', fontSize: '0.74rem' }}
              onClick={() => setRailFilter('all')}
            >
              All Active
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
              const accent =
                r.status === 'pending'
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
                    setCombineFirstTable(null);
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
                    </span>
                    <strong style={{ color: 'var(--color-primary)' }}>{formatTimeRange90m(r.time, true)}</strong>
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
                    {assignedTbls.length > 0 ? (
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
                    {r.status === 'confirmed' && (
                      <button
                        type="button"
                        className="btn btn-outline"
                        style={{ padding: '0.26rem 0.45rem', fontSize: '0.72rem', color: 'var(--color-success)' }}
                        onClick={() => updateStatus(r, 'seated')}
                      >
                        Seat
                      </button>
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
                  onClick={() => setActiveZoneId(z.id)}
                >
                  {z.name}
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
              {selectedTicket && (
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
                    setCombineFirstTable(null);
                  }}
                >
                  <Link2 size={14} /> {combineMode ? (combineFirstTable ? `Tap 2nd Table (+ ${combineFirstTable})` : 'Tap 1st Table to Combine') : 'Combine 2 Tables'}
                </button>
              )}

              <div style={{ display: 'flex', gap: '0.65rem', fontSize: '0.74rem', color: 'var(--color-text-muted)' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <span style={{ width: 9, height: 9, borderRadius: 3, border: '1.5px solid var(--subtle-border)' }} /> Free
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <span style={{ width: 9, height: 9, borderRadius: 3, background: 'rgba(255, 65, 6, 0.7)' }} /> Reserved
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <span style={{ width: 9, height: 9, borderRadius: 3, background: '#34c759' }} /> Seated
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <span style={{ width: 9, height: 9, borderRadius: 3, background: '#f59e0b' }} /> Multi / Combined
                </span>
              </div>
            </div>
          </div>

          <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)', background: 'var(--subtle-card-bg)', padding: '0.45rem 0.75rem', borderRadius: '8px', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <AlertCircle size={14} color="var(--color-primary)" />
            Click any table to see all bookings & time blocks on it. When dragging/selecting a ticket, only overlapping 90-minute windows lock a table.
          </div>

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
              const isPickedFirst = combineMode && combineFirstTable === el.label;

              let bg = isWall ? '#3a3a3c' : 'rgba(134,134,139,0.12)';
              let border = el.shape === 'zone' ? '1.5px dashed rgba(150,150,160,0.45)' : '1.5px solid rgba(150,150,160,0.35)';

              if (isTable) {
                if (isPickedFirst) {
                  bg = 'rgba(245, 158, 11, 0.25)';
                  border = '2.5px solid #f59e0b';
                } else if (overlapConflict) {
                  bg = isSeated ? 'rgba(52, 199, 89, 0.22)' : 'rgba(255, 65, 6, 0.22)';
                  border = isCombined ? '2.5px solid #f59e0b' : isSeated ? '2px solid #34c759' : '2px solid var(--color-primary)';
                } else if (evalTime && activeTicket) {
                  bg = 'var(--glass-bg)';
                  border = '2px dashed rgba(52, 199, 89, 0.75)';
                } else if (multiBookings) {
                  bg = 'rgba(245, 158, 11, 0.16)';
                  border = '2px solid #f59e0b';
                } else if (singleBooking) {
                  bg = isSeated ? 'rgba(52, 199, 89, 0.2)' : 'rgba(255, 65, 6, 0.2)';
                  border = isCombined ? '2.5px solid #f59e0b' : isSeated ? '2px solid #34c759' : '2px solid var(--color-primary)';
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
                        ? `Table ${el.label}: ` + tableBookings.map((b) => `${b.name} (${formatTimeRange90m(b.time)})`).join(', ')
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
                        <div style={{ fontSize: '0.58rem', fontWeight: 700, color: isCombined ? '#f59e0b' : isSeated ? '#34c759' : 'var(--color-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {isCombined ? '🔗 ' : ''}{overlapConflict.name.split(' ')[0]} ({overlapConflict.partySize})
                        </div>
                        <div style={{ fontSize: '0.54rem', color: 'var(--color-text-muted)', whiteSpace: 'nowrap' }}>
                          {formatTimeRange90m(overlapConflict.time, true)}
                        </div>
                      </>
                    ) : isTable && evalTime && activeTicket ? (
                      <>
                        <div style={{ fontSize: '0.56rem', fontWeight: 700, color: '#34c759' }}>
                          Free @ {formatTime12h(evalTime).replace(' ', '')}
                        </div>
                        {tableBookings.length > 0 && (
                          <div style={{ fontSize: '0.5rem', color: '#f59e0b', whiteSpace: 'nowrap' }}>
                            Also: {formatTimeRange90m(tableBookings[0].time, true)}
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
                        <div style={{ fontSize: '0.58rem', fontWeight: 700, color: isCombined ? '#f59e0b' : isSeated ? '#34c759' : 'var(--color-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {isCombined ? '🔗 ' : ''}{singleBooking.name.split(' ')[0]} ({singleBooking.partySize})
                        </div>
                        <div style={{ fontSize: '0.54rem', color: 'var(--color-text-muted)', whiteSpace: 'nowrap' }}>
                          {formatTimeRange90m(singleBooking.time, true)}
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
                      <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                        {r.name}
                        {returning && <Star size={14} color="#ff9500" fill="#ff9500" title="Returning Guest" />}
                      </div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>{r.email}</div>
                    </td>
                    <td>
                      <div>{r.date}</div>
                      <strong style={{ color: 'var(--color-primary)' }}>{formatTimeRange90m(r.time)}</strong>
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
                      {r.status === 'pending' && (
                        <>
                          <button className="action-btn action-seat" style={{ background: 'var(--color-primary)' }} onClick={() => openAssignModal(r)}>
                            Accept & Assign
                          </button>
                          <button className="action-btn action-cancel" onClick={() => updateStatus(r, 'declined')}>
                            Decline
                          </button>
                        </>
                      )}
                      {r.status === 'confirmed' && (
                        <>
                          <button className="action-btn action-seat" onClick={() => updateStatus(r, 'seated')}>
                            Seat
                          </button>
                          <button className="action-btn" style={{ background: 'var(--subtle-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }} onClick={() => openAssignModal(r)}>
                            Table
                          </button>
                          <button className="action-btn action-cancel" onClick={() => updateStatus(r, 'no-show')}>
                            No Show
                          </button>
                        </>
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
                    onChange={(e) => setAssignModal({ ...assignModal, table1: e.target.value })}
                  >
                    <option value="">-- Choose an available table --</option>
                    {allBranchTables.map((t) => {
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
                    })}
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

                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem', fontSize: '0.88rem', fontWeight: 600, cursor: 'pointer', color: '#f59e0b' }}>
                  <input
                    type="checkbox"
                    checked={assignModal.combine}
                    onChange={(e) =>
                      setAssignModal({
                        ...assignModal,
                        combine: e.target.checked,
                        table2: e.target.checked ? assignModal.table2 : '',
                      })
                    }
                    style={{ accentColor: '#f59e0b', width: '1rem', height: '1rem' }}
                  />
                  <Link2 size={15} /> Combine a 2nd table for this family
                </label>

                {assignModal.combine && (
                  <div className="form-group animate-fade-in">
                    <label className="form-label">Select 2nd Combined Table</label>
                    <select
                      className="form-control"
                      value={assignModal.table2}
                      onChange={(e) => setAssignModal({ ...assignModal, table2: e.target.value })}
                    >
                      <option value="">-- Choose 2nd table --</option>
                      {allBranchTables
                        .filter((t) => t.label !== assignModal.table1)
                        .map((t) => {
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
                        })}
                    </select>
                  </div>
                )}

                {assignModal.table1 && (
                  <div style={{ fontSize: '0.84rem', color: 'var(--color-success)', marginBottom: '1rem', fontWeight: 700 }}>
                    ✓ Assigning: {assignModal.combine && assignModal.table2 ? `T-${assignModal.table1} + T-${assignModal.table2} (Combined)` : `T-${assignModal.table1}`}
                  </div>
                )}
              </>
            ) : (
              <div className="form-group">
                <label className="form-label">Table Number / Combined (e.g. 12 or 1-A + 1-B)</label>
                <input
                  type="text"
                  autoFocus
                  className="form-control"
                  placeholder="e.g. 5 or 1-A + 1-B"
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
                      ? assignModal.combine && assignModal.table2
                        ? [assignModal.table1, assignModal.table2]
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
                        borderLeft: `4px solid ${b.status === 'seated' ? '#34c759' : 'var(--color-primary)'}`,
                        borderRadius: '10px',
                        padding: '0.85rem 1rem',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.45rem'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.4rem' }}>
                        <strong style={{ color: 'var(--color-primary)', fontSize: '0.92rem' }}>
                          ⏰ {formatTimeRange90m(b.time)}
                        </strong>
                        {renderBadge(b.status)}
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

                      {b.status === 'confirmed' && (
                        <div style={{ display: 'flex', gap: '0.45rem', marginTop: '0.25rem', flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="action-btn action-seat"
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
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.25rem' }}>
              <button type="button" className="btn btn-outline" onClick={() => setInspectTableModal(null)}>
                Close
              </button>
            </div>
          </div>
        )}
      </AdminModal>
    </div>
  );
}
