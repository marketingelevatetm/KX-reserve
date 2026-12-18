/**
 * Pre-built Floor Plan Vector Presets matched directly to the restaurant floorplans
 * in /public/floorplans/*.jpeg, plus helper utilities for table lookup and conflict checks.
 */

export const FLOORPLAN_IMAGES = [
  { id: 'scarborough', label: 'Scarborough Floor Plan', src: '/floorplans/Scarborough.jpeg' },
  { id: 'etobicoke', label: 'Etobicoke Floor Plan', src: '/floorplans/etobicoke.jpeg' },
  { id: 'ajax-1', label: 'Ajax Dining Area 1', src: '/floorplans/ajax%20dinner%20area%201.jpeg' },
  { id: 'ajax-2', label: 'Ajax Dining Area 2', src: '/floorplans/ajax%20dinning%20area%202.jpeg' },
  { id: 'mississauga-1', label: 'Mississauga Dining Area 1', src: '/floorplans/Mississaugac%20Dinning%20area%201.jpeg' },
  { id: 'mississauga-2', label: 'Mississauga Dining Area 2', src: '/floorplans/Missi%20Dinning%20area%202.jpeg' },
];

export const FLOORPLAN_PRESETS = {
  scarborough: {
    id: 'scarborough',
    name: 'Scarborough Preset',
    enabled: true,
    zones: [
      {
        id: 'scarb_main',
        name: 'Main Dining',
        backgroundImage: '/floorplans/Scarborough.jpeg',
        showBackground: false,
        elements: [
          { id: 't_13', kind: 'table', label: '13', shape: 'rect', x: 10, y: 3, w: 7, h: 20, seats: 6, combinable: true },
          { id: 't_12', kind: 'table', label: '12', shape: 'rect', x: 10, y: 29, w: 7, h: 20, seats: 6, combinable: true },
          { id: 'f_wall', kind: 'fixture', label: 'PARTITION', shape: 'wall', x: 2, y: 53, w: 48, h: 10 },
          { id: 't_1', kind: 'table', label: '1', shape: 'rect', x: 2, y: 65, w: 26, h: 10, seats: 8, combinable: true },
          { id: 't_2', kind: 'table', label: '2', shape: 'rect', x: 2, y: 77, w: 26, h: 10, seats: 8, combinable: true },
          { id: 't_3', kind: 'table', label: '3', shape: 'square', x: 4, y: 92, w: 7, h: 7, seats: 2, combinable: true },
          { id: 't_4', kind: 'table', label: '4', shape: 'rect', x: 38, y: 91, w: 7, h: 7, seats: 2, combinable: true },
          { id: 't_5', kind: 'table', label: '5', shape: 'circle', x: 38, y: 65, w: 7, h: 10, seats: 4, combinable: false },
          { id: 't_6', kind: 'table', label: '6', shape: 'rect', x: 72, y: 88, w: 17, h: 10, seats: 6, combinable: true },
          { id: 't_7', kind: 'table', label: '7', shape: 'rect', x: 72, y: 71, w: 17, h: 10, seats: 6, combinable: true },
          { id: 't_8', kind: 'table', label: '8', shape: 'square', x: 77, y: 56, w: 8, h: 10, seats: 4, combinable: true },
          { id: 't_9', kind: 'table', label: '9', shape: 'square', x: 77, y: 39, w: 8, h: 10, seats: 4, combinable: true },
          { id: 't_10', kind: 'table', label: '10', shape: 'square', x: 77, y: 21, w: 8, h: 10, seats: 4, combinable: true },
          { id: 't_11', kind: 'table', label: '11', shape: 'square', x: 77, y: 4, w: 8, h: 10, seats: 4, combinable: true },
        ],
      },
    ],
  },

  etobicoke: {
    id: 'etobicoke',
    name: 'Etobicoke Preset',
    enabled: true,
    zones: [
      {
        id: 'etob_main',
        name: 'Main Dining',
        backgroundImage: '/floorplans/etobicoke.jpeg',
        showBackground: false,
        elements: [
          { id: 't_1', kind: 'table', label: '1', shape: 'square', x: 2, y: 25, w: 7, h: 13, seats: 4, combinable: true },
          { id: 'f_door', kind: 'fixture', label: 'DOOR', shape: 'zone', x: 9, y: 21, w: 11, h: 12 },
          { id: 't_4', kind: 'table', label: '4', shape: 'square', x: 11, y: 36, w: 7, h: 13, seats: 4, combinable: true },
          { id: 't_2', kind: 'table', label: '2', shape: 'square', x: 2, y: 56, w: 7, h: 10, seats: 4, combinable: true },
          { id: 't_3', kind: 'table', label: '3', shape: 'square', x: 2, y: 68, w: 7, h: 13, seats: 4, combinable: true },
          { id: 't_5', kind: 'table', label: '5', shape: 'rect', x: 21, y: 21, w: 10, h: 10, seats: 4, combinable: true },
          { id: 't_6', kind: 'table', label: '6', shape: 'rect', x: 34, y: 21, w: 10, h: 10, seats: 4, combinable: true },
          { id: 't_7', kind: 'table', label: '7', shape: 'square', x: 46, y: 21, w: 7, h: 10, seats: 4, combinable: true },
          { id: 't_8', kind: 'table', label: '8', shape: 'square', x: 56, y: 21, w: 7, h: 10, seats: 4, combinable: true },
          { id: 'f_div', kind: 'fixture', label: '', shape: 'wall', x: 63, y: 21, w: 2, h: 29 },
          { id: 't_9', kind: 'table', label: '9', shape: 'rect', x: 66, y: 21, w: 10, h: 10, seats: 4, combinable: true },
          { id: 't_10', kind: 'table', label: '10', shape: 'rect', x: 78, y: 21, w: 10, h: 10, seats: 4, combinable: true },
          { id: 't_11', kind: 'table', label: '11', shape: 'rect', x: 90, y: 21, w: 9, h: 10, seats: 4, combinable: true },
          { id: 't_12', kind: 'table', label: '12', shape: 'circle', x: 28, y: 42, w: 8, h: 12, seats: 4, combinable: false },
          { id: 't_13', kind: 'table', label: '13', shape: 'circle', x: 46, y: 42, w: 8, h: 12, seats: 4, combinable: false },
          { id: 'f_wr', kind: 'fixture', label: 'WASHROOM', shape: 'zone', x: 67, y: 52, w: 32, h: 22 },
          { id: 'f_counter', kind: 'fixture', label: 'COUNTER', shape: 'counter', x: 20, y: 79, w: 48, h: 9 },
          { id: 't_14', kind: 'table', label: '14', shape: 'square', x: 92, y: 81, w: 7, h: 10, seats: 4, combinable: true },
        ],
      },
    ],
  },

  ajax: {
    id: 'ajax',
    name: 'Ajax Preset (2 Areas)',
    enabled: true,
    zones: [
      {
        id: 'ajax_area_1',
        name: 'Dining Area 1',
        backgroundImage: '/floorplans/ajax%20dinner%20area%201.jpeg',
        showBackground: false,
        elements: [
          { id: 't_9', kind: 'table', label: '9', shape: 'square', x: 31, y: 7, w: 9, h: 13, seats: 4, combinable: true },
          { id: 't_8', kind: 'table', label: '8', shape: 'circle', x: 53, y: 7, w: 9, h: 13, seats: 4, combinable: false },
          { id: 't_7', kind: 'table', label: '7', shape: 'square', x: 74, y: 7, w: 9, h: 13, seats: 4, combinable: true },
          { id: 't_6', kind: 'table', label: '6', shape: 'diamond', x: 44, y: 33, w: 10, h: 16, seats: 4, combinable: false },
          { id: 'f_host1', kind: 'fixture', label: 'HOST', shape: 'zone', x: 9, y: 52, w: 6, h: 15 },
          { id: 't_4', kind: 'table', label: '4', shape: 'square', x: 31, y: 55, w: 9, h: 13, seats: 4, combinable: true },
          { id: 't_5', kind: 'table', label: '5', shape: 'square', x: 57, y: 55, w: 9, h: 13, seats: 4, combinable: true },
          { id: 't_1', kind: 'table', label: '1', shape: 'square', x: 26, y: 79, w: 9, h: 13, seats: 4, combinable: true },
          { id: 't_2', kind: 'table', label: '2', shape: 'square', x: 47, y: 79, w: 9, h: 13, seats: 4, combinable: true },
          { id: 't_3', kind: 'table', label: '3', shape: 'circle', x: 66, y: 79, w: 9, h: 13, seats: 4, combinable: false },
          { id: 'f_bar1', kind: 'fixture', label: 'BAR', shape: 'counter', x: 86, y: 26, w: 13, h: 41 },
        ],
      },
      {
        id: 'ajax_area_2',
        name: 'Dining Area 2',
        backgroundImage: '/floorplans/ajax%20dinning%20area%202.jpeg',
        showBackground: false,
        elements: [
          { id: 't_15', kind: 'table', label: '15', shape: 'square', x: 8, y: 3, w: 8, h: 12, seats: 4, combinable: true },
          { id: 't_16', kind: 'table', label: '16', shape: 'square', x: 31, y: 3, w: 8, h: 12, seats: 4, combinable: true },
          { id: 't_17', kind: 'table', label: '17', shape: 'square', x: 43, y: 3, w: 8, h: 12, seats: 4, combinable: true },
          { id: 't_14', kind: 'table', label: '14', shape: 'square', x: 8, y: 17, w: 8, h: 12, seats: 4, combinable: true },
          { id: 't_13', kind: 'table', label: '13', shape: 'square', x: 8, y: 31, w: 8, h: 12, seats: 4, combinable: true },
          { id: 'f_tree', kind: 'fixture', label: 'TREE', shape: 'zone', x: 26, y: 28, w: 18, h: 15 },
          { id: 't_12', kind: 'table', label: '12', shape: 'circle', x: 8, y: 45, w: 8, h: 12, seats: 4, combinable: false },
          { id: 't_11', kind: 'table', label: '11', shape: 'square', x: 8, y: 59, w: 8, h: 12, seats: 4, combinable: true },
          { id: 't_10', kind: 'table', label: '10', shape: 'square', x: 8, y: 73, w: 8, h: 12, seats: 4, combinable: true },
          { id: 'f_host2', kind: 'fixture', label: 'HOST', shape: 'zone', x: 5, y: 89, w: 9, h: 10 },
          { id: 'f_bar2', kind: 'fixture', label: 'BAR', shape: 'counter', x: 84, y: 29, w: 15, h: 35 },
        ],
      },
    ],
  },

  mississauga: {
    id: 'mississauga',
    name: 'Mississauga Preset (2 Areas)',
    enabled: true,
    zones: [
      {
        id: 'miss_area_1',
        name: 'Dining Area 1',
        backgroundImage: '/floorplans/Mississaugac%20Dinning%20area%201.jpeg',
        showBackground: false,
        elements: [
          { id: 't_7', kind: 'table', label: '7', shape: 'square', x: 14, y: 7, w: 8, h: 14, seats: 4, combinable: true },
          { id: 't_6', kind: 'table', label: '6', shape: 'square', x: 28, y: 7, w: 8, h: 14, seats: 4, combinable: true },
          { id: 't_5', kind: 'table', label: '5', shape: 'rect', x: 41, y: 5, w: 9, h: 12, seats: 4, combinable: true },
          { id: 't_4', kind: 'table', label: '4', shape: 'circle', x: 52, y: 5, w: 8, h: 12, seats: 4, combinable: false },
          { id: 't_3', kind: 'table', label: '3', shape: 'rect', x: 63, y: 5, w: 9, h: 12, seats: 4, combinable: true },
          { id: 'f_host', kind: 'fixture', label: 'HOST', shape: 'diamond', x: 78, y: 5, w: 9, h: 14 },
          { id: 'f_cutlery', kind: 'fixture', label: 'CUTLERY STAND', shape: 'zone', x: 7, y: 31, w: 23, h: 12 },
          { id: 'f_counter', kind: 'fixture', label: 'COUNTER', shape: 'counter', x: 34, y: 43, w: 19, h: 10 },
          { id: 't_2b', kind: 'table', label: '2-B', shape: 'square', x: 55, y: 49, w: 7, h: 11, seats: 4, combinable: true },
          { id: 't_2a', kind: 'table', label: '2-A', shape: 'square', x: 64, y: 49, w: 7, h: 11, seats: 4, combinable: true },
          { id: 't_1b', kind: 'table', label: '1-B', shape: 'square', x: 74, y: 49, w: 7, h: 11, seats: 4, combinable: true },
          { id: 't_1a', kind: 'table', label: '1-A', shape: 'square', x: 82, y: 49, w: 7, h: 11, seats: 4, combinable: true },
          { id: 'f_wr', kind: 'fixture', label: 'WR', shape: 'zone', x: 91, y: 39, w: 7, h: 27 },
          { id: 't_8_8', kind: 'table', label: '8-8', shape: 'rect', x: 8, y: 59, w: 18, h: 9, seats: 8, combinable: true },
        ],
      },
      {
        id: 'miss_area_2',
        name: 'Dining Area 2',
        backgroundImage: '/floorplans/Missi%20Dinning%20area%202.jpeg',
        showBackground: false,
        elements: [
          { id: 't_14', kind: 'table', label: '14', shape: 'rect', x: 2, y: 8, w: 10, h: 14, seats: 4, combinable: true },
          { id: 't_13_6', kind: 'table', label: '13-6', shape: 'rect', x: 20, y: 8, w: 16, h: 14, seats: 6, combinable: true },
          { id: 't_12_6', kind: 'table', label: '12-6', shape: 'rect', x: 40, y: 8, w: 16, h: 14, seats: 6, combinable: true },
          { id: 't_11', kind: 'table', label: '11', shape: 'circle', x: 60, y: 8, w: 9, h: 14, seats: 4, combinable: false },
          { id: 't_10', kind: 'table', label: '10', shape: 'square', x: 74, y: 8, w: 9, h: 14, seats: 4, combinable: true },
          { id: 't_9', kind: 'table', label: '9', shape: 'square', x: 89, y: 8, w: 9, h: 14, seats: 4, combinable: true },
          { id: 't_20', kind: 'table', label: '20', shape: 'rect', x: 1, y: 78, w: 11, h: 14, seats: 4, combinable: true },
          { id: 't_19', kind: 'table', label: '19', shape: 'rect', x: 15, y: 78, w: 11, h: 14, seats: 4, combinable: true },
          { id: 't_18', kind: 'table', label: '18', shape: 'rect', x: 30, y: 78, w: 11, h: 14, seats: 4, combinable: true },
          { id: 't_17', kind: 'table', label: '17', shape: 'rect', x: 44, y: 78, w: 11, h: 14, seats: 4, combinable: true },
          { id: 'f_kitchen', kind: 'fixture', label: 'KITCHEN', shape: 'counter', x: 58, y: 75, w: 14, h: 20 },
          { id: 't_16', kind: 'table', label: '16', shape: 'circle', x: 74, y: 76, w: 9, h: 14, seats: 4, combinable: false },
          { id: 't_15', kind: 'table', label: '15', shape: 'rect', x: 88, y: 78, w: 11, h: 14, seats: 4, combinable: true },
        ],
      },
    ],
  },
};

export function suggestPresetForFranchise(franchiseName = '') {
  const lower = franchiseName.toLowerCase();
  if (lower.includes('mississauga')) return FLOORPLAN_PRESETS.mississauga;
  if (lower.includes('ajax')) return FLOORPLAN_PRESETS.ajax;
  if (lower.includes('scarborough')) return FLOORPLAN_PRESETS.scarborough;
  if (lower.includes('etobicoke')) return FLOORPLAN_PRESETS.etobicoke;
  return null;
}

/**
 * Natural alphanumeric comparator for table labels so dropdowns & pickers appear
 * in exact sequence (e.g. "1", "1-A", "1-B", "2", ..., "9", "10", "11", "12-6").
 */
export function compareTableLabels(aLabel = '', bLabel = '') {
  return String(aLabel || '').localeCompare(String(bLabel || ''), undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

/**
 * Extracts all physical tables across all zones in a floorPlan object,
 * grouped by zone and sorted in natural numeric label sequence.
 */
export function getAllTablesFromFloorPlan(floorPlan) {
  if (!floorPlan || !Array.isArray(floorPlan.zones)) return [];
  const list = [];
  floorPlan.zones.forEach((zone) => {
    const zoneTables = (zone.elements || [])
      .filter((el) => el.kind === 'table')
      .map((el) => ({
        ...el,
        zoneId: zone.id,
        zoneName: zone.name,
      }))
      .sort((a, b) => compareTableLabels(a.label, b.label));
    list.push(...zoneTables);
  });
  return list;
}

/**
 * Filters candidate tables available to combine with a selected primary table:
 * excludes the primary table itself and restricts choices strictly to the same
 * dining area (zoneId) when zone metadata exists, preserving natural label order.
 */
export function getCombinableTablesForPrimary({ primaryTableLabel, branchTables = [] }) {
  const cleanPrimary = String(primaryTableLabel || '').trim().replace(/^T-/i, '').toLowerCase();
  if (!Array.isArray(branchTables) || branchTables.length === 0) return [];
  const primaryObj = cleanPrimary
    ? branchTables.find((t) => String(t.label || '').trim().toLowerCase() === cleanPrimary)
    : null;
  const targetZoneId = primaryObj?.zoneId || '';

  return branchTables
    .filter((t) => {
      const lbl = String(t.label || '').trim().toLowerCase();
      if (cleanPrimary && lbl === cleanPrimary) return false;
      if (targetZoneId && t.zoneId && t.zoneId !== targetZoneId) return false;
      return true;
    })
    .sort((a, b) => compareTableLabels(a.label, b.label));
}

/**
 * Normalizes assigned table labels from a reservation document into an array of labels.
 * Supports legacy single `table: "5"`, combined `table: "1-A + 1-B"`, or `tables: ["1-A", "1-B"]`.
 */
export function getReservationTableLabels(res) {
  if (!res) return [];
  if (Array.isArray(res.tables) && res.tables.length > 0) {
    return res.tables.map((t) => String(t).trim()).filter(Boolean);
  }
  if (res.table) {
    return String(res.table)
      .split(/\+|,/)
      .map((s) => s.trim().replace(/^T-/i, ''))
      .filter(Boolean);
  }
  return [];
}

/**
 * Formats an array of table labels for clean display, e.g. "T-1-A + T-1-B".
 */
export function formatAssignedTables(tablesOrRes) {
  const arr = Array.isArray(tablesOrRes)
    ? tablesOrRes
    : getReservationTableLabels(tablesOrRes);
  if (arr.length === 0) return '';
  return arr.map((t) => `T-${t}`).join(' + ');
}

/**
 * Parses HH:MM into minutes from midnight.
 */
export function timeToMinutes(timeStr = '00:00') {
  const [h, m] = String(timeStr).split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return h * 60 + m;
}

/**
 * Formats 24h HH:MM into crisp 12h string (e.g. "5:00 PM").
 */
export function formatTime12h(time24 = '') {
  if (!time24 || !String(time24).includes(':')) return time24;
  const [hStr, mStr] = String(time24).split(':');
  const h = parseInt(hStr, 10);
  if (Number.isNaN(h)) return time24;
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mStr || '00'} ${ampm}`;
}

/**
 * Formats a 90-minute dining block range (e.g. "5:00 PM – 6:30 PM").
 */
export function formatTimeRange90m(time24 = '', compact = false) {
  if (!time24 || !String(time24).includes(':')) return time24;
  const startMins = timeToMinutes(time24);
  const endMins = (startMins + 90) % (24 * 60);
  const endH = String(Math.floor(endMins / 60)).padStart(2, '0');
  const endM = String(endMins % 60).padStart(2, '0');
  if (compact) {
    const fmtCompact = (t) => {
      const [hs, ms] = t.split(':');
      const h = parseInt(hs, 10);
      const ap = h >= 12 ? 'p' : 'a';
      const h12 = h % 12 === 0 ? 12 : h % 12;
      return `${h12}:${ms}${ap}`;
    };
    return `${fmtCompact(time24)}–${fmtCompact(`${endH}:${endM}`)}`;
  }
  return `${formatTime12h(time24)} – ${formatTime12h(`${endH}:${endM}`)}`;
}

/**
 * Checks whether two reservation times on the same date overlap within the 90-minute dining block.
 */
export function timesOverlap90Min(timeA, timeB) {
  if (!timeA || !timeB) return true;
  const minsA = timeToMinutes(timeA);
  const minsB = timeToMinutes(timeB);
  return Math.abs(minsA - minsB) < 90;
}

/**
 * Returns [startMins, endMins] for a reservation or manual booking.
 * Uses custom `endTime` if set, otherwise defaults to a 90-minute block.
 */
export function getReservationRangeMinutes(res) {
  const start = timeToMinutes(res?.time || '00:00');
  if (res?.endTime && String(res.endTime).includes(':')) {
    let end = timeToMinutes(res.endTime);
    if (end <= start) end = start + 90;
    return [start, end];
  }
  return [start, start + 90];
}

/**
 * Formats a booking's time range: uses explicit `endTime` for manual bookings or 90m block otherwise.
 */
export function formatBookingTimeRange(res, compact = false) {
  if (!res?.time) return '';
  if (res.endTime && String(res.endTime).includes(':')) {
    if (compact) {
      const fmtCompact = (t) => {
        const [hs, ms] = String(t).split(':');
        const h = parseInt(hs, 10);
        const ap = h >= 12 ? 'p' : 'a';
        const h12 = h % 12 === 0 ? 12 : h % 12;
        return `${h12}:${ms}${ap}`;
      };
      return `${fmtCompact(res.time)}–${fmtCompact(res.endTime)}`;
    }
    return `${formatTime12h(res.time)} – ${formatTime12h(res.endTime)}`;
  }
  return formatTimeRange90m(res.time, compact);
}

/**
 * Checks whether two [start, end) minute intervals overlap.
 */
export function intervalsOverlap(startA, endA, startB, endB) {
  return startA < endB && startB < endA;
}

/**
 * Checks whether a customer 90-minute slot starting at `slotTime24` overlaps a booking
 * (supports both standard 90m bookings and custom From-To manual bookings).
 */
export function slotsOverlapBooking(slotTime24, booking) {
  if (!slotTime24 || !booking?.time) return false;
  const slotStart = timeToMinutes(slotTime24);
  const slotEnd = slotStart + 90;
  const [bStart, bEnd] = getReservationRangeMinutes(booking);
  return intervalsOverlap(slotStart, slotEnd, bStart, bEnd);
}

/**
 * Returns ALL confirmed/seated bookings assigned to a table label on a specific date, sorted by time.
 */
export function getTableBookingsForDate({
  tableLabel,
  date,
  franchiseId,
  reservations = [],
}) {
  const normalizedTarget = String(tableLabel).trim().replace(/^T-/i, '').toLowerCase();
  const list = [];
  for (const r of reservations) {
    if (!r) continue;
    if (!['confirmed', 'seated', 'awaiting_payment'].includes((r.status || '').toLowerCase())) continue;
    if (franchiseId && franchiseId !== 'all' && r.franchiseId !== franchiseId) continue;
    if (date && r.date !== date) continue;

    const assigned = getReservationTableLabels(r);
    if (assigned.some((lbl) => lbl.toLowerCase() === normalizedTarget)) {
      list.push(r);
    }
  }
  list.sort((a, b) => timeToMinutes(a.time) - timeToMinutes(b.time));
  return list;
}

/**
 * Finds the active conflicting reservation holding a specific table label at a target date & [time, endTime).
 */
export function findTableConflict({
  tableLabel,
  date,
  time,
  endTime = null,
  franchiseId,
  reservations = [],
  ignoreReservationId = null,
}) {
  const normalizedTarget = String(tableLabel).trim().replace(/^T-/i, '').toLowerCase();
  const [reqStart, reqEnd] = time
    ? getReservationRangeMinutes({ time, endTime })
    : [0, 24 * 60];

  for (const r of reservations) {
    if (!r || r.id === ignoreReservationId) continue;
    if (!['confirmed', 'seated', 'awaiting_payment'].includes((r.status || '').toLowerCase())) continue;
    if (franchiseId && franchiseId !== 'all' && r.franchiseId !== franchiseId) continue;
    if (date && r.date !== date) continue;
    if (time && r.time) {
      const [bStart, bEnd] = getReservationRangeMinutes(r);
      if (!intervalsOverlap(reqStart, reqEnd, bStart, bEnd)) continue;
    }

    const assigned = getReservationTableLabels(r);
    if (assigned.some((lbl) => lbl.toLowerCase() === normalizedTarget)) {
      return r;
    }
  }
  return null;
}

/**
 * Evaluates total seat capacity of selected/combined table label(s) vs reservation party size.
 * Returns a non-blocking warning when combined seat capacity is below the guest count.
 */
export function evaluateTableCapacity({ selectedLabels = [], branchTables = [], partySize = 0 }) {
  const labels = (selectedLabels || [])
    .map((l) => String(l || '').trim().replace(/^T-/i, ''))
    .filter(Boolean);
  const guests = Number(partySize) || 0;

  if (labels.length === 0 || !Array.isArray(branchTables) || branchTables.length === 0 || guests <= 0) {
    return {
      totalSeats: 0,
      partySize: guests,
      shortage: 0,
      hasMatchedTables: false,
      isUnderCapacity: false,
      warningText: ''
    };
  }

  let matchedCount = 0;
  let totalSeats = 0;
  labels.forEach((lbl) => {
    const found = branchTables.find((t) => String(t.label).trim().toLowerCase() === lbl.toLowerCase());
    if (found) {
      matchedCount += 1;
      totalSeats += Number(found.seats) || 0;
    }
  });

  if (matchedCount === 0) {
    return {
      totalSeats: 0,
      partySize: guests,
      shortage: 0,
      hasMatchedTables: false,
      isUnderCapacity: false,
      warningText: ''
    };
  }

  const shortage = Math.max(0, guests - totalSeats);
  const isUnderCapacity = shortage > 0;
  const tableDesc = labels.map((l) => `T-${l}`).join(' + ');
  const warningText = isUnderCapacity
    ? `Capacity Warning: ${tableDesc} seats ${totalSeats}, which is ${shortage} seat${shortage === 1 ? '' : 's'} short for a party of ${guests}. You can still proceed or combine tables.`
    : '';

  return {
    totalSeats,
    partySize: guests,
    shortage,
    hasMatchedTables: true,
    isUnderCapacity,
    warningText
  };
}
