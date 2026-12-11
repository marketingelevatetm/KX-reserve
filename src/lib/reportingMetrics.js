/**
 * Extracts epoch milliseconds from Firestore Timestamp, Date, number, or ISO string.
 */
export function toMillisSafe(val) {
  if (!val) return null;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val?.toMillis === 'function') return val.toMillis();
  if (typeof val?.toDate === 'function') return val.toDate().getTime();
  if (val instanceof Date) return Number.isFinite(val.getTime()) ? val.getTime() : null;
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof val?.seconds === 'number') {
    return val.seconds * 1000 + Math.floor((val.nanoseconds || 0) / 1e6);
  }
  return null;
}

/**
 * Computes walk-in wait time averages, committed SLA adherence, per-franchise wait stats,
 * and a detailed list of guests who waited longer than their quoted/committed wait time.
 */
export function computeWalkinReportingMetrics({
  waitlist = [],
  franchises = [],
  nowMs = Date.now(),
} = {}) {
  const branchNameLookup = {};
  (franchises || []).forEach((f) => {
    if (f?.id) branchNameLookup[f.id] = f.name || f.id;
  });

  let measuredCount = 0;
  let totalActualMins = 0;
  let totalCommittedMins = 0;
  let maxActualWaitMins = 0;
  let exceededCount = 0;
  let onTimeCount = 0;

  const byFranchiseMap = {};
  const exceededParties = [];

  const ensureBranchBucket = (fId) => {
    const key = fId || 'hq';
    if (!byFranchiseMap[key]) {
      byFranchiseMap[key] = {
        franchiseId: key,
        name: branchNameLookup[key] || (key === 'hq' ? 'HQ Default' : `Branch (${key})`),
        totalWalkins: 0,
        seatedCount: 0,
        measuredCount: 0,
        totalActualMins: 0,
        totalCommittedMins: 0,
        avgActualWaitMins: 0,
        avgCommittedMins: 0,
        exceededCount: 0,
        exceededRate: 0,
        longestOverByMins: 0,
      };
    }
    return byFranchiseMap[key];
  };

  (waitlist || []).forEach((w) => {
    if (!w) return;
    const fId = w.franchiseId || 'hq';
    const bucket = ensureBranchBucket(fId);
    bucket.totalWalkins += 1;
    if (w.status === 'seated') bucket.seatedCount += 1;

    const startMs = toMillisSafe(w.createdAt) ?? toMillisSafe(w.timestamp);
    if (!startMs) return;

    const committedMins = Math.max(1, Number(w.estWaitTimeMins) || 15);
    let endMs = null;

    if (w.status === 'seated') {
      endMs = toMillisSafe(w.seatedAt) ?? toMillisSafe(w.statusUpdatedAt);
    } else if (w.status === 'ready') {
      endMs = toMillisSafe(w.readyAt) ?? toMillisSafe(w.statusUpdatedAt) ?? nowMs;
    } else if (w.status === 'waiting') {
      endMs = nowMs;
    } else if (w.status === 'cancelled' || w.status === 'no-show') {
      endMs = toMillisSafe(w.statusUpdatedAt);
    }

    if (!endMs || endMs < startMs) return;

    const actualWaitMins = Math.max(0, Math.round((endMs - startMs) / 60000));
    measuredCount += 1;
    totalActualMins += actualWaitMins;
    totalCommittedMins += committedMins;
    if (actualWaitMins > maxActualWaitMins) maxActualWaitMins = actualWaitMins;

    bucket.measuredCount += 1;
    bucket.totalActualMins += actualWaitMins;
    bucket.totalCommittedMins += committedMins;

    if (actualWaitMins > committedMins) {
      const overByMins = actualWaitMins - committedMins;
      exceededCount += 1;
      bucket.exceededCount += 1;
      if (overByMins > bucket.longestOverByMins) {
        bucket.longestOverByMins = overByMins;
      }

      exceededParties.push({
        id: w.id || `${w.name || 'guest'}_${startMs}`,
        name: w.name || 'Walk-in Guest',
        phone: w.phone || '',
        partySize: Number(w.partySize) || 0,
        franchiseId: fId,
        branchName: bucket.name,
        committedMins,
        actualWaitMins,
        overByMins,
        status: w.status || 'waiting',
        addedMs: startMs,
      });
    } else {
      onTimeCount += 1;
    }
  });

  Object.values(byFranchiseMap).forEach((b) => {
    b.avgActualWaitMins = b.measuredCount > 0 ? Math.round(b.totalActualMins / b.measuredCount) : 0;
    b.avgCommittedMins = b.measuredCount > 0 ? Math.round(b.totalCommittedMins / b.measuredCount) : 0;
    b.exceededRate = b.measuredCount > 0 ? Math.round((b.exceededCount / b.measuredCount) * 100) : 0;
  });

  exceededParties.sort((a, b) => b.overByMins - a.overByMins || b.actualWaitMins - a.actualWaitMins);

  return {
    measuredCount,
    averageActualWaitMins: measuredCount > 0 ? Math.round(totalActualMins / measuredCount) : 0,
    averageCommittedMins: measuredCount > 0 ? Math.round(totalCommittedMins / measuredCount) : 0,
    maxActualWaitMins,
    exceededCount,
    exceededRate: measuredCount > 0 ? Math.round((exceededCount / measuredCount) * 100) : 0,
    onTimeCount,
    onTimeRate: measuredCount > 0 ? Math.round((onTimeCount / measuredCount) * 100) : 0,
    byFranchise: byFranchiseMap,
    byFranchiseList: Object.values(byFranchiseMap).sort((a, b) => b.avgActualWaitMins - a.avgActualWaitMins),
    exceededParties,
  };
}
