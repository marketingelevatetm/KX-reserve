"use client";
import React, { useState, useMemo, useEffect } from 'react';
import {
  collection,
  doc,
  writeBatch,
  deleteDoc,
  updateDoc
} from 'firebase/firestore';
import { db } from '../../firebase';
import { getAllTablesFromFloorPlan } from '../../lib/floorPlanPresets';
import { countSlotBookings, validateCapacityEditAgainstBookings } from '../../lib/slotAvailability';
import { getTorontoDateStr, getTorontoYearMonth, getTorontoDayOfWeek, formatTorontoDate } from '../../lib/timezone';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  Plus,
  Trash2,
  Copy,
  Sparkles,
  Check,
  X,
  Sliders
} from 'lucide-react';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const DEFAULT_WEEKLY_RULE = {
  0: { open: true, shifts: [{ start: '12:00', end: '22:00', interval: 90 }] },
  1: { open: true, shifts: [{ start: '17:00', end: '22:00', interval: 90 }] },
  2: { open: true, shifts: [{ start: '17:00', end: '22:00', interval: 90 }] },
  3: { open: true, shifts: [{ start: '17:00', end: '22:00', interval: 90 }] },
  4: { open: true, shifts: [{ start: '17:00', end: '22:00', interval: 90 }] },
  5: { open: true, shifts: [{ start: '12:00', end: '15:00', interval: 90 }, { start: '17:00', end: '23:00', interval: 90 }] },
  6: { open: true, shifts: [{ start: '12:00', end: '23:00', interval: 90 }] },
};

function generateTimesFromRange(startTime, endTime, intervalMins = 90) {
  const [sh, sm] = startTime.split(':').map(Number);
  const [eh, em] = endTime.split(':').map(Number);
  let cur = sh * 60 + sm;
  const end = eh * 60 + em;
  const step = Math.max(15, Number(intervalMins) || 90);
  const out = [];
  while (cur < end) {
    const h = String(Math.floor(cur / 60)).padStart(2, '0');
    const m = String(cur % 60).padStart(2, '0');
    out.push(`${h}:${m}`);
    cur += step;
  }
  return out;
}

function formatTime12h(time24 = '') {
  const [hStr, mStr] = time24.split(':');
  const h = parseInt(hStr, 10);
  if (Number.isNaN(h)) return time24;
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mStr || '00'} ${ampm}`;
}

export default function ScheduleStudio({
  branchId,
  franchiseDoc,
  slots = [],
  reservations = []
}) {
  const todayStr = getTorontoDateStr();
  const [viewDate, setViewDate] = useState(() => {
    const { year, month } = getTorontoYearMonth();
    return new Date(year, month, 1);
  });
  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [showWeeklyDrawer, setShowWeeklyDrawer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusToast, setStatusToast] = useState('');

  const activeBrackets = franchiseDoc?.partyBrackets || [
    { id: 'small', name: 'Small Group', minSize: 2, maxSize: 5 },
    { id: 'large', name: 'Large Group', minSize: 5, maxSize: 10 },
  ];

  // Auto-calculate sensible table capacities from physical floorplan if enabled
  const floorPlanCaps = useMemo(() => {
    const tables = getAllTablesFromFloorPlan(franchiseDoc?.floorPlan);
    if (tables.length === 0) return null;
    const caps = {};
    activeBrackets.forEach((b) => {
      const matching = tables.filter((t) => {
        const seats = Number(t.seats) || 4;
        return seats >= Number(b.minSize) && seats <= Number(b.maxSize);
      });
      // Fallback: if no exact match in range (e.g. maxSize 10 with mostly 4-top combinables), allocate at least proportional count
      caps[b.id] = matching.length > 0 ? matching.length : Math.max(1, Math.floor(tables.length / 2));
    });
    return caps;
  }, [franchiseDoc, activeBrackets]);

  const buildDefaultCaps = () => {
    const caps = {};
    activeBrackets.forEach((b) => {
      caps[b.id] = floorPlanCaps?.[b.id] ?? 5;
    });
    return caps;
  };

  // Multi-range builder state for selected calendar day
  const [dayRanges, setDayRanges] = useState([
    { id: 'r1', start: '17:00', end: '22:30', interval: 90 }
  ]);
  const [dayCaps, setDayCaps] = useState(() => buildDefaultCaps());

  // Weekly blueprint state
  const [weeklyRules, setWeeklyRules] = useState(() => franchiseDoc?.weeklySchedule || DEFAULT_WEEKLY_RULE);
  const [weeklyCaps, setWeeklyCaps] = useState(() => buildDefaultCaps());
  const [activeWeekdayEdit, setActiveWeekdayEdit] = useState(5); // Friday default focus

  useEffect(() => {
    setDayCaps(buildDefaultCaps());
    setWeeklyCaps(buildDefaultCaps());
    if (franchiseDoc?.weeklySchedule) {
      setWeeklyRules(franchiseDoc.weeklySchedule);
    }
  }, [branchId, franchiseDoc?.id]);

  const notify = (msg) => {
    setStatusToast(msg);
    setTimeout(() => setStatusToast(''), 3200);
  };

  // Group slots & reservations by date for quick calendar lookups
  const slotsByDate = useMemo(() => {
    const map = {};
    slots.forEach((s) => {
      if (!map[s.date]) map[s.date] = [];
      map[s.date].push(s);
    });
    Object.keys(map).forEach((d) => {
      map[d].sort((a, b) => a.time.localeCompare(b.time));
    });
    return map;
  }, [slots]);

  const resCountByDate = useMemo(() => {
    const map = {};
    reservations.forEach((r) => {
      if (['declined', 'cancelled'].includes(r.status)) return;
      map[r.date] = (map[r.date] || 0) + 1;
    });
    return map;
  }, [reservations]);

  const selectedDaySlots = slotsByDate[selectedDate] || [];

  // Calendar grid dates for viewDate month
  const calendarDays = useMemo(() => {
    const year = viewDate.getFullYear();
    const month = viewDate.getMonth();
    const firstDayIdx = new Date(year, month, 1).getDay();
    const totalDays = new Date(year, month + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < firstDayIdx; i++) cells.push(null);
    for (let day = 1; day <= totalDays; day++) {
      const yyyy = year;
      const mm = String(month + 1).padStart(2, '0');
      const dd = String(day).padStart(2, '0');
      cells.push(`${yyyy}-${mm}-${dd}`);
    }
    return cells;
  }, [viewDate]);

  const getSlotBookingSummary = (dateStr, timeStr) =>
    countSlotBookings({
      reservations,
      franchiseId: branchId,
      date: dateStr,
      slotTime: timeStr,
      bracketId: null,
      brackets: activeBrackets,
    });

  // Write/upsert generated slots cleanly without resetting/overbooking slots that already have reservations
  const upsertSlotsForDates = async (dates, ranges, capsMap) => {
    if (!branchId) return alert('Select a branch first.');
    if (dates.length === 0) return;

    const timesSet = new Set();
    ranges.forEach((r) => {
      if (r.start && r.end && r.start < r.end) {
        generateTimesFromRange(r.start, r.end, r.interval).forEach((t) => timesSet.add(t));
      }
    });
    const times = Array.from(timesSet).sort();
    if (times.length === 0) {
      return alert('Please check that End Time is after Start Time.');
    }

    const cleanCaps = {};
    activeBrackets.forEach((b) => {
      cleanCaps[b.id] = Math.max(0, parseInt(capsMap[b.id] ?? 0, 10) || 0);
    });

    // Check existing slots with active bookings first
    const bookedConflicts = [];
    for (const dateStr of dates) {
      const existingForDay = slotsByDate[dateStr] || [];
      for (const t of times) {
        const match = existingForDay.find((s) => s.time === t);
        if (!match) continue;
        const summary = getSlotBookingSummary(dateStr, t);
        if (summary.totalBooked > 0) {
          bookedConflicts.push({ dateStr, time: t, match, summary });
        }
      }
    }

    let skipBookedSlots = true;
    if (bookedConflicts.length > 0) {
      const proceed = window.confirm(
        `${bookedConflicts.length} existing slot(s) already have active reservations (for example, ${bookedConflicts[0].dateStr} at ${formatTime12h(bookedConflicts[0].time)} has ${bookedConflicts[0].summary.totalBooked} booking(s)).\n\nExisting booked slots will be kept untouched so active bookings and full-slot locks are NOT reset or overbooked.\n\nClick OK to save/update only unbooked slots, or Cancel to abort.`
      );
      if (!proceed) return;
      skipBookedSlots = true;
    }

    setBusy(true);
    try {
      let batch = writeBatch(db);
      let ops = 0;
      let protectedCount = 0;

      const commitIfFull = async () => {
        if (ops >= 420) {
          await batch.commit();
          batch = writeBatch(db);
          ops = 0;
        }
      };

      for (const dateStr of dates) {
        const existingForDay = slotsByDate[dateStr] || [];
        for (const t of times) {
          const match = existingForDay.find((s) => s.time === t);
          if (match) {
            const summary = getSlotBookingSummary(dateStr, t);
            if (summary.totalBooked > 0 && skipBookedSlots) {
              protectedCount++;
              continue;
            }
            const validated = validateCapacityEditAgainstBookings({
              requestedCaps: cleanCaps,
              slotTime: t,
              date: dateStr,
              franchiseId: branchId,
              reservations,
              brackets: activeBrackets,
            });
            batch.update(doc(db, 'slots', match.id), { capacities: validated.safeCaps });
          } else {
            const newRef = doc(collection(db, 'slots'));
            batch.set(newRef, {
              date: dateStr,
              time: t,
              capacities: cleanCaps,
              franchiseId: branchId,
            });
          }
          ops++;
          await commitIfFull();
        }
      }
      if (ops > 0) await batch.commit();
      notify(
        protectedCount > 0
          ? `Saved slots across ${dates.length} day(s) (${protectedCount} booked slot(s) preserved).`
          : `Saved ${times.length} time slots across ${dates.length} day(s).`
      );
    } catch (err) {
      console.error(err);
      alert('Error updating slots: ' + err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSelectedDay = () => {
    upsertSlotsForDates([selectedDate], dayRanges, dayCaps);
  };

  const handleClearDay = async (dateStr = selectedDate) => {
    const existing = slotsByDate[dateStr] || [];
    if (existing.length === 0) return;

    const bookedOnDay = existing.filter((s) => getSlotBookingSummary(dateStr, s.time).totalBooked > 0);
    if (bookedOnDay.length > 0) {
      return alert(
        `Cannot close ${dateStr}: ${bookedOnDay.length} slot(s) already have active reservations (${bookedOnDay.map((s) => formatTime12h(s.time)).join(', ')}). Cancel or move those reservations first.`
      );
    }

    if (!confirm(`Close ${dateStr} and remove all ${existing.length} time slots for this day?`)) return;

    setBusy(true);
    try {
      let batch = writeBatch(db);
      let ops = 0;
      for (const s of existing) {
        batch.delete(doc(db, 'slots', s.id));
        ops++;
        if (ops >= 420) {
          await batch.commit();
          batch = writeBatch(db);
          ops = 0;
        }
      }
      if (ops > 0) await batch.commit();
      notify(`Cleared all slots on ${dateStr}.`);
    } catch (err) {
      console.error(err);
      alert('Failed clearing day: ' + err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleCopyDay = async (mode) => {
    if (selectedDaySlots.length === 0) {
      return alert('Add at least one time slot to the selected day first before copying.');
    }
    const year = viewDate.getFullYear();
    const month = viewDate.getMonth();
    const totalDays = new Date(year, month + 1, 0).getDate();
    const targetDates = [];
    const selectedDow = getTorontoDayOfWeek(selectedDate);

    for (let day = 1; day <= totalDays; day++) {
      const dStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      if (dStr < todayStr || dStr === selectedDate) continue;
      const dow = getTorontoDayOfWeek(dStr);
      if (mode === 'weekends' && (dow === 0 || dow === 6)) targetDates.push(dStr);
      else if (mode === 'same_dow' && dow === selectedDow) targetDates.push(dStr);
      else if (mode === 'month') targetDates.push(dStr);
    }

    if (targetDates.length === 0) {
      return alert('No upcoming dates in this month match that filter.');
    }
    if (!confirm(`Copy ${selectedDaySlots.length} time slot(s) from ${selectedDate} to ${targetDates.length} day(s)?`)) return;

    setBusy(true);
    try {
      let batch = writeBatch(db);
      let ops = 0;
      let protectedCount = 0;
      for (const dStr of targetDates) {
        const existing = slotsByDate[dStr] || [];
        for (const srcSlot of selectedDaySlots) {
          const match = existing.find((s) => s.time === srcSlot.time);
          if (match) {
            const summary = getSlotBookingSummary(dStr, srcSlot.time);
            if (summary.totalBooked > 0) {
              protectedCount++;
              continue;
            }
            batch.update(doc(db, 'slots', match.id), { capacities: srcSlot.capacities });
          } else {
            batch.set(doc(collection(db, 'slots')), {
              date: dStr,
              time: srcSlot.time,
              capacities: srcSlot.capacities,
              franchiseId: branchId,
            });
          }
          ops++;
          if (ops >= 420) {
            await batch.commit();
            batch = writeBatch(db);
            ops = 0;
          }
        }
      }
      if (ops > 0) await batch.commit();
      notify(
        protectedCount > 0
          ? `Copied schedule to ${targetDates.length} day(s) (${protectedCount} already-booked slot(s) preserved).`
          : `Copied schedule to ${targetDates.length} day(s).`
      );
    } catch (err) {
      console.error(err);
      alert('Copy failed: ' + err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleApplyWeeklyToMonth = async () => {
    if (!branchId) return;
    setBusy(true);
    try {
      // Save weekly template on franchise doc too
      await updateDoc(doc(db, 'franchises', branchId), { weeklySchedule: weeklyRules });

      const cleanCaps = {};
      activeBrackets.forEach((b) => {
        cleanCaps[b.id] = Math.max(0, parseInt(weeklyCaps[b.id] ?? 0, 10) || 0);
      });

      const year = viewDate.getFullYear();
      const month = viewDate.getMonth();
      const totalDays = new Date(year, month + 1, 0).getDate();

      let batch = writeBatch(db);
      let ops = 0;
      let daysApplied = 0;

      for (let day = 1; day <= totalDays; day++) {
        const dStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        if (dStr < todayStr) continue;
        const dow = getTorontoDayOfWeek(dStr);
        const rule = weeklyRules[dow];
        const existing = slotsByDate[dStr] || [];

        if (!rule || !rule.open) {
          // Skip closed days (or remove if empty)
          continue;
        }

        const timesSet = new Set();
        (rule.shifts || []).forEach((sh) => {
          if (sh.start && sh.end && sh.start < sh.end) {
            generateTimesFromRange(sh.start, sh.end, sh.interval).forEach((t) => timesSet.add(t));
          }
        });

        for (const t of timesSet) {
          const match = existing.find((s) => s.time === t);
          if (match) {
            const summary = getSlotBookingSummary(dStr, t);
            if (summary.totalBooked > 0) continue; // Never overwrite booked slots via blueprint
            batch.update(doc(db, 'slots', match.id), { capacities: cleanCaps });
          } else {
            batch.set(doc(collection(db, 'slots')), {
              date: dStr,
              time: t,
              capacities: cleanCaps,
              franchiseId: branchId,
            });
          }
          ops++;
          if (ops >= 420) {
            await batch.commit();
            batch = writeBatch(db);
            ops = 0;
          }
        }
        daysApplied++;
      }

      if (ops > 0) await batch.commit();
      setShowWeeklyDrawer(false);
      notify(`Weekly blueprint applied to ${daysApplied} days in ${viewDate.toLocaleDateString('en-US', { month: 'long' })}.`);
    } catch (err) {
      console.error(err);
      alert('Failed applying weekly schedule: ' + err.message);
    } finally {
      setBusy(false);
    }
  };

  const adjustSlotBracketCap = async (slot, bracketId, delta) => {
    const currentCaps = { ...(slot.capacities || {}) };
    const curVal = Number(currentCaps[bracketId] ?? (bracketId === 'small' ? slot.capSmall : bracketId === 'large' ? slot.capLarge : 0)) || 0;
    const nextVal = Math.max(0, curVal + delta);
    currentCaps[bracketId] = nextVal;

    if (delta < 0) {
      const check = validateCapacityEditAgainstBookings({
        requestedCaps: currentCaps,
        slotTime: slot.time,
        date: slot.date,
        franchiseId: branchId,
        reservations,
        brackets: activeBrackets,
      });
      if (!check.valid) {
        const v = check.violations.find((item) => item.bracketId === bracketId) || check.violations[0];
        alert(
          `Cannot reduce ${v.bracketName} tables to ${nextVal} at ${formatTime12h(slot.time)} on ${slot.date}.\n\n${v.activeBooked} active booking(s) already exist for this slot. Cancel or reassign those bookings first.`
        );
        return;
      }
    }

    try {
      await updateDoc(doc(db, 'slots', slot.id), { capacities: currentCaps });
    } catch (err) {
      console.error(err);
    }
  };

  const removeSingleSlot = async (slot) => {
    const slotId = typeof slot === 'string' ? slot : slot?.id;
    const slotObj = typeof slot === 'object' ? slot : selectedDaySlots.find((s) => s.id === slotId);
    if (slotObj) {
      const summary = getSlotBookingSummary(slotObj.date, slotObj.time);
      if (summary.totalBooked > 0) {
        return alert(
          `Cannot delete ${formatTime12h(slotObj.time)} on ${slotObj.date}: ${summary.totalBooked} active booking(s) already exist for this slot.`
        );
      }
    }
    try {
      await deleteDoc(doc(db, 'slots', slotId));
    } catch (err) {
      console.error(err);
    }
  };

  const syncDayCapsFromFloorPlan = () => {
    if (!floorPlanCaps) {
      return alert('Set up your Floor Plan first to auto-calculate physical table capacities.');
    }
    setDayCaps({ ...floorPlanCaps });
    setWeeklyCaps({ ...floorPlanCaps });
    notify('Synced capacity counts from your Floor Plan tables.');
  };

  const currentRule = weeklyRules[activeWeekdayEdit] || { open: false, shifts: [] };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {/* Toast Notification */}
      {statusToast && (
        <div
          className="animate-fade-in"
          style={{
            background: 'rgba(52, 199, 89, 0.14)',
            border: '1px solid rgba(52, 199, 89, 0.35)',
            color: 'var(--color-success)',
            padding: '0.65rem 1rem',
            borderRadius: '10px',
            fontSize: '0.88rem',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem'
          }}
        >
          <Check size={16} /> {statusToast}
        </div>
      )}

      {/* Weekly Master Blueprint Bar */}
      <div
        className="glass-panel"
        style={{
          padding: '1rem 1.25rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '1rem'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
            <div style={{ width: '34px', height: '34px', borderRadius: '9px', background: 'rgba(255,65,6,0.14)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--color-primary)' }}>
              <Sliders size={18} />
            </div>
            <div>
              <div style={{ fontWeight: 600, fontSize: '0.98rem', color: 'var(--color-text)' }}>
                Weekly Service Blueprint
              </div>
              <div style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>
                Set repeating shifts once, then click any day on the calendar below for custom overrides.
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            {floorPlanCaps && (
              <button
                type="button"
                className="btn btn-outline"
                onClick={syncDayCapsFromFloorPlan}
                style={{ fontSize: '0.82rem', padding: '0.45rem 0.85rem' }}
              >
                <Sparkles size={14} /> Sync Floor Plan Tables
              </button>
            )}
            <button
              type="button"
              className={`btn ${showWeeklyDrawer ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => setShowWeeklyDrawer(!showWeeklyDrawer)}
              style={{ fontSize: '0.82rem', padding: '0.45rem 0.9rem' }}
            >
              {showWeeklyDrawer ? 'Close Weekly Editor' : 'Configure Weekly Rules'}
            </button>
          </div>
        </div>

        {/* 7-Day Compact Status Pills */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: '0.5rem' }}>
          {WEEKDAYS.map((label, idx) => {
            const rule = weeklyRules[idx];
            const isSelected = showWeeklyDrawer && activeWeekdayEdit === idx;
            return (
              <button
                key={label}
                type="button"
                onClick={() => {
                  setActiveWeekdayEdit(idx);
                  setShowWeeklyDrawer(true);
                }}
                style={{
                  textAlign: 'left',
                  padding: '0.55rem 0.7rem',
                  borderRadius: '10px',
                  border: isSelected
                    ? '1.5px solid var(--color-primary)'
                    : '1px solid var(--color-border)',
                  background: rule?.open ? 'var(--color-surface)' : 'var(--subtle-card-bg)',
                  cursor: 'pointer',
                  transition: 'all 160ms ease',
                  opacity: rule?.open ? 1 : 0.65
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.2rem' }}>
                  <span style={{ fontWeight: 700, fontSize: '0.82rem', color: 'var(--color-text)' }}>{label}</span>
                  <span
                    style={{
                      width: '7px',
                      height: '7px',
                      borderRadius: '50%',
                      background: rule?.open ? 'var(--color-success)' : 'var(--color-text-muted)'
                    }}
                  />
                </div>
                <div style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {rule?.open
                    ? (rule.shifts || []).map((s) => `${s.start}–${s.end}`).join(', ')
                    : 'Closed'}
                </div>
              </button>
            );
          })}
        </div>

        {/* Expandable Weekly Rule Editor */}
        {showWeeklyDrawer && (
          <div
            className="animate-fade-in"
            style={{
              background: 'var(--color-surface)',
              border: '1px solid var(--color-border)',
              borderRadius: '12px',
              padding: '1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.9rem'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                <strong style={{ fontSize: '0.95rem' }}>{WEEKDAYS[activeWeekdayEdit]} Default Shifts</strong>
                <button
                  type="button"
                  className={`btn ${currentRule.open ? 'btn-primary' : 'btn-outline'}`}
                  style={{ padding: '0.25rem 0.7rem', fontSize: '0.78rem' }}
                  onClick={() => {
                    setWeeklyRules((prev) => ({
                      ...prev,
                      [activeWeekdayEdit]: { ...prev[activeWeekdayEdit], open: !currentRule.open }
                    }));
                  }}
                >
                  {currentRule.open ? 'Open' : 'Closed'}
                </button>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={handleApplyWeeklyToMonth}
                style={{ fontSize: '0.82rem', padding: '0.45rem 0.9rem' }}
              >
                {busy ? 'Applying...' : `Apply Weekly Blueprint to ${viewDate.toLocaleDateString('en-US', { month: 'short' })}`}
              </button>
            </div>

            {currentRule.open && (
              <>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  {(currentRule.shifts || []).map((sh, i) => (
                    <div key={i} style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
                      <input
                        type="time"
                        className="form-control"
                        style={{ width: '130px', padding: '0.35rem 0.5rem' }}
                        value={sh.start}
                        onChange={(e) => {
                          const next = [...currentRule.shifts];
                          next[i] = { ...next[i], start: e.target.value };
                          setWeeklyRules({ ...weeklyRules, [activeWeekdayEdit]: { ...currentRule, shifts: next } });
                        }}
                      />
                      <span style={{ color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>to</span>
                      <input
                        type="time"
                        className="form-control"
                        style={{ width: '130px', padding: '0.35rem 0.5rem' }}
                        value={sh.end}
                        onChange={(e) => {
                          const next = [...currentRule.shifts];
                          next[i] = { ...next[i], end: e.target.value };
                          setWeeklyRules({ ...weeklyRules, [activeWeekdayEdit]: { ...currentRule, shifts: next } });
                        }}
                      />
                      <select
                        className="form-control"
                        style={{ width: '120px', padding: '0.35rem 0.5rem' }}
                        value={sh.interval || 90}
                        onChange={(e) => {
                          const next = [...currentRule.shifts];
                          next[i] = { ...next[i], interval: Number(e.target.value) };
                          setWeeklyRules({ ...weeklyRules, [activeWeekdayEdit]: { ...currentRule, shifts: next } });
                        }}
                      >
                        <option value={30}>Every 30m</option>
                        <option value={60}>Every 60m</option>
                        <option value={90}>Every 90m</option>
                      </select>
                      {currentRule.shifts.length > 1 && (
                        <button
                          type="button"
                          className="btn btn-outline"
                          style={{ padding: '0.3rem 0.5rem', color: 'var(--color-error)' }}
                          onClick={() => {
                            const next = currentRule.shifts.filter((_, idx) => idx !== i);
                            setWeeklyRules({ ...weeklyRules, [activeWeekdayEdit]: { ...currentRule, shifts: next } });
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  ))}
                  <div>
                    <button
                      type="button"
                      className="btn btn-outline"
                      style={{ fontSize: '0.78rem', padding: '0.3rem 0.7rem' }}
                      onClick={() => {
                        const next = [...(currentRule.shifts || []), { start: '18:00', end: '22:00', interval: 90 }];
                        setWeeklyRules({ ...weeklyRules, [activeWeekdayEdit]: { ...currentRule, shifts: next } });
                      }}
                    >
                      <Plus size={14} /> Add Split Shift
                    </button>
                  </div>
                </div>

                {/* Default bracket capacities */}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', borderTop: '1px solid var(--color-border)', paddingTop: '0.75rem' }}>
                  {activeBrackets.map((b) => (
                    <div key={b.id} style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                      <label style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>{b.name} tables:</label>
                      <input
                        type="number"
                        min="0"
                        className="form-control"
                        style={{ width: '72px', padding: '0.3rem 0.5rem' }}
                        value={weeklyCaps[b.id] ?? 0}
                        onChange={(e) => setWeeklyCaps({ ...weeklyCaps, [b.id]: e.target.value })}
                      />
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Main Master-Detail Split: Left Month Calendar | Right Day Inspector */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))', gap: '1.25rem', alignItems: 'start' }}>
        {/* Left: Month Calendar */}
        <div
          style={{
            background: 'var(--color-surface)',
            border: '1px solid var(--color-border)',
            borderRadius: '16px',
            padding: '1.25rem',
            boxShadow: 'var(--shadow-sm)'
          }}
        >
          {/* Calendar Toolbar */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <CalendarIcon size={18} color="var(--color-primary)" />
              <h3 style={{ fontSize: '1.1rem', fontWeight: 700, margin: 0 }}>
                {viewDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
              </h3>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
              <button
                type="button"
                className="btn btn-outline"
                style={{ padding: '0.35rem 0.55rem' }}
                onClick={() => setViewDate(new Date(viewDate.getFullYear(), viewDate.getMonth() - 1, 1))}
              >
                <ChevronLeft size={16} />
              </button>
              <button
                type="button"
                className="btn btn-outline"
                style={{ padding: '0.35rem 0.7rem', fontSize: '0.78rem' }}
                onClick={() => {
                  const { year, month } = getTorontoYearMonth();
                  setViewDate(new Date(year, month, 1));
                  setSelectedDate(todayStr);
                }}
              >
                Today
              </button>
              <button
                type="button"
                className="btn btn-outline"
                style={{ padding: '0.35rem 0.55rem' }}
                onClick={() => setViewDate(new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 1))}
              >
                <ChevronRight size={16} />
              </button>
            </div>
          </div>

          {/* Weekday Headers */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '0.35rem', marginBottom: '0.4rem', textAlign: 'center' }}>
            {WEEKDAYS.map((w) => (
              <div key={w} style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--color-text-muted)', padding: '0.25rem 0' }}>
                {w}
              </div>
            ))}
          </div>

          {/* Day Cells */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '0.35rem' }}>
            {calendarDays.map((dateStr, i) => {
              if (!dateStr) return <div key={`empty_${i}`} />;
              const dayNum = parseInt(dateStr.split('-')[2], 10);
              const daySlots = slotsByDate[dateStr] || [];
              const resCount = resCountByDate[dateStr] || 0;
              const isSelected = dateStr === selectedDate;
              const isToday = dateStr === todayStr;
              const isPast = dateStr < todayStr;

              return (
                <button
                  key={dateStr}
                  type="button"
                  onClick={() => setSelectedDate(dateStr)}
                  style={{
                    minHeight: '72px',
                    padding: '0.4rem',
                    borderRadius: '10px',
                    border: isSelected
                      ? '2px solid var(--color-primary)'
                      : isToday
                      ? '1.5px solid rgba(255,65,6,0.45)'
                      : '1px solid var(--color-border)',
                    background: isSelected
                      ? 'rgba(255, 65, 6, 0.1)'
                      : daySlots.length > 0
                      ? 'var(--subtle-card-bg)'
                      : 'transparent',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    alignItems: 'flex-start',
                    textAlign: 'left',
                    opacity: isPast && !isSelected ? 0.45 : 1,
                    transition: 'transform 100ms ease, border-color 140ms ease'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
                    <span style={{ fontSize: '0.85rem', fontWeight: isToday || isSelected ? 700 : 500, color: isSelected ? 'var(--color-primary)' : 'var(--color-text)' }}>
                      {dayNum}
                    </span>
                    {resCount > 0 && (
                      <span style={{ fontSize: '0.65rem', background: 'rgba(52,199,89,0.2)', color: 'var(--color-success)', padding: '0.05rem 0.35rem', borderRadius: '99px', fontWeight: 700 }}>
                        {resCount}
                      </span>
                    )}
                  </div>

                  {daySlots.length > 0 ? (
                    <span style={{ fontSize: '0.68rem', fontWeight: 600, color: 'var(--color-primary)', background: 'rgba(255,65,6,0.1)', padding: '0.12rem 0.35rem', borderRadius: '6px', width: '100%', textAlign: 'center' }}>
                      {daySlots.length} {daySlots.length === 1 ? 'slot' : 'slots'}
                    </span>
                  ) : (
                    <span style={{ fontSize: '0.65rem', color: 'var(--color-text-muted)' }}>—</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Day Inspector Sheet */}
        <div
          style={{
            background: 'var(--color-surface)',
            border: '1px solid var(--color-border)',
            borderRadius: '16px',
            padding: '1.25rem',
            boxShadow: 'var(--shadow-sm)',
            display: 'flex',
            flexDirection: 'column',
            gap: '1.1rem'
          }}
        >
          {/* Inspector Header */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '1px solid var(--color-border)', paddingBottom: '0.85rem', gap: '0.5rem' }}>
            <div>
              <div style={{ fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--color-primary)' }}>
                Day Schedule Inspector
              </div>
              <h3 style={{ fontSize: '1.2rem', fontWeight: 700, margin: '0.15rem 0 0', color: 'var(--color-text)' }}>
                {formatTorontoDate(selectedDate, {
                  weekday: 'long',
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric'
                })}
              </h3>
            </div>
            {selectedDaySlots.length > 0 && (
              <button
                type="button"
                className="btn btn-outline"
                disabled={busy}
                onClick={() => handleClearDay(selectedDate)}
                style={{ fontSize: '0.75rem', padding: '0.35rem 0.65rem', color: 'var(--color-error)', borderColor: 'rgba(255,59,48,0.3)' }}
              >
                Close Day
              </button>
            )}
          </div>

          {/* Add Multiple Time Ranges Builder */}
          <div style={{ background: 'var(--subtle-card-bg)', border: '1px solid var(--color-border)', borderRadius: '12px', padding: '0.9rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>Add Time Ranges & Tables</span>
              <button
                type="button"
                className="btn btn-outline"
                style={{ fontSize: '0.75rem', padding: '0.25rem 0.55rem' }}
                onClick={() =>
                  setDayRanges([...dayRanges, { id: 'r_' + Date.now(), start: '12:00', end: '15:00', interval: 90 }])
                }
              >
                <Plus size={13} /> Another Range
              </button>
            </div>

            {dayRanges.map((rng, idx) => (
              <div key={rng.id} style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', alignItems: 'center' }}>
                <input
                  type="time"
                  className="form-control"
                  style={{ flex: '1 1 110px', padding: '0.35rem 0.5rem', fontSize: '0.85rem' }}
                  value={rng.start}
                  onChange={(e) => setDayRanges(dayRanges.map((r, i) => (i === idx ? { ...r, start: e.target.value } : r)))}
                />
                <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>→</span>
                <input
                  type="time"
                  className="form-control"
                  style={{ flex: '1 1 110px', padding: '0.35rem 0.5rem', fontSize: '0.85rem' }}
                  value={rng.end}
                  onChange={(e) => setDayRanges(dayRanges.map((r, i) => (i === idx ? { ...r, end: e.target.value } : r)))}
                />
                <select
                  className="form-control"
                  style={{ width: '105px', padding: '0.35rem 0.45rem', fontSize: '0.82rem' }}
                  value={rng.interval}
                  onChange={(e) => setDayRanges(dayRanges.map((r, i) => (i === idx ? { ...r, interval: Number(e.target.value) } : r)))}
                >
                  <option value={30}>30m slots</option>
                  <option value={60}>60m slots</option>
                  <option value={90}>90m slots</option>
                </select>
                {dayRanges.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ padding: '0.3rem 0.45rem', color: 'var(--color-error)' }}
                    onClick={() => setDayRanges(dayRanges.filter((_, i) => i !== idx))}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            ))}

            {/* Bracket Table Counts */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.65rem', paddingTop: '0.4rem' }}>
              {activeBrackets.map((b) => (
                <div key={b.id} style={{ flex: '1 1 115px' }}>
                  <label style={{ display: 'block', fontSize: '0.72rem', color: 'var(--color-text-muted)', marginBottom: '0.2rem' }}>
                    {b.name} Tables
                  </label>
                  <input
                    type="number"
                    min="0"
                    className="form-control"
                    style={{ padding: '0.35rem 0.55rem', fontSize: '0.88rem' }}
                    value={dayCaps[b.id] ?? 0}
                    onChange={(e) => setDayCaps({ ...dayCaps, [b.id]: e.target.value })}
                  />
                </div>
              ))}
            </div>

            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={handleSaveSelectedDay}
              style={{ width: '100%', padding: '0.55rem', fontSize: '0.88rem' }}
            >
              {busy ? 'Saving...' : 'Generate & Save Shifts for This Day'}
            </button>
          </div>

          {/* Active Time Chips for Selected Day (Zero Clutter Table!) */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem' }}>
              <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>
                Active Times on {selectedDate} ({selectedDaySlots.length})
              </span>
              {selectedDaySlots.length > 0 && (
                <div style={{ display: 'flex', gap: '0.35rem' }}>
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ fontSize: '0.72rem', padding: '0.22rem 0.5rem' }}
                    onClick={() => handleCopyDay('same_dow')}
                    title="Copy this day's slots to the same weekday across this month"
                  >
                    <Copy size={12} /> Copy to All {WEEKDAYS[getTorontoDayOfWeek(selectedDate)]}s
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ fontSize: '0.72rem', padding: '0.22rem 0.5rem' }}
                    onClick={() => handleCopyDay('weekends')}
                  >
                    Copy to Weekends
                  </button>
                </div>
              )}
            </div>

            {selectedDaySlots.length === 0 ? (
              <div style={{ padding: '1.5rem', textAlign: 'center', borderRadius: '10px', border: '1px dashed var(--color-border)', color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>
                No time slots configured on this day yet. Guests cannot book on closed dates.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', maxHeight: '320px', overflowY: 'auto', paddingRight: '0.25rem' }}>
                {selectedDaySlots.map((slot) => {
                  const slotSummary = getSlotBookingSummary(slot.date, slot.time);
                  return (
                  <div
                    key={slot.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: '0.5rem',
                      padding: '0.55rem 0.75rem',
                      borderRadius: '10px',
                      background: 'var(--subtle-card-bg)',
                      border: slotSummary.totalBooked > 0 ? '1px solid rgba(245, 158, 11, 0.45)' : '1px solid var(--color-border)'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 700, fontSize: '0.9rem', color: 'var(--color-primary)' }}>
                      <Clock size={14} /> {formatTime12h(slot.time)}
                      {slotSummary.totalBooked > 0 && (
                        <span style={{ fontSize: '0.68rem', padding: '0.1rem 0.42rem', borderRadius: '999px', background: 'rgba(245, 158, 11, 0.16)', color: '#d97706', fontWeight: 700 }}>
                          {slotSummary.totalBooked} booked
                        </span>
                      )}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                      {activeBrackets.map((b) => {
                        const val = slot.capacities?.[b.id] ?? (b.id === 'small' ? slot.capSmall : b.id === 'large' ? slot.capLarge : 0) ?? 0;
                        const bookedForB = slotSummary.byBracket[b.id] || 0;
                        const atFloor = val <= bookedForB && bookedForB > 0;
                        return (
                          <div key={b.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.76rem', background: 'var(--color-background)', padding: '0.18rem 0.4rem', borderRadius: '6px', border: bookedForB >= val && bookedForB > 0 ? '1px solid rgba(239, 68, 68, 0.45)' : '1px solid var(--color-border)' }}>
                            <span style={{ color: 'var(--color-text-muted)' }}>{b.name.split(' ')[0]}:</span>
                            <button
                              type="button"
                              onClick={() => adjustSlotBracketCap(slot, b.id, -1)}
                              title={atFloor ? `${bookedForB} already booked — cannot lower further` : 'Decrease capacity'}
                              style={{ background: 'none', border: 'none', color: atFloor ? 'var(--color-text-muted)' : 'var(--color-text)', opacity: atFloor ? 0.45 : 1, cursor: 'pointer', fontWeight: 700, padding: '0 0.2rem' }}
                            >−</button>
                            <strong style={{ minWidth: '16px', textAlign: 'center' }}>{val}</strong>
                            {bookedForB > 0 && (
                              <span style={{ fontSize: '0.66rem', color: bookedForB >= val ? '#ef4444' : '#f59e0b', fontWeight: 700 }}>
                                ({bookedForB} bkd)
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => adjustSlotBracketCap(slot, b.id, 1)}
                              style={{ background: 'none', border: 'none', color: 'var(--color-text)', cursor: 'pointer', fontWeight: 700, padding: '0 0.2rem' }}
                            >+</button>
                          </div>
                        );
                      })}

                      <button
                        type="button"
                        onClick={() => removeSingleSlot(slot)}
                        title={slotSummary.totalBooked > 0 ? `${slotSummary.totalBooked} booking(s) exist — locked` : 'Remove time slot'}
                        style={{
                          background: 'rgba(255,59,48,0.1)',
                          border: 'none',
                          color: 'var(--color-error)',
                          opacity: slotSummary.totalBooked > 0 ? 0.4 : 1,
                          borderRadius: '6px',
                          padding: '0.3rem',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center'
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
