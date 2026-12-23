export const DEFAULT_MANUAL_PAYMENT_TIMEOUT_HOURS = 24;
export const DEFAULT_CANCELLATION_WINDOW_HOURS = 4;

/**
 * Resolves branch-level timing policies with HQ defaults and built-in fallbacks:
 * - `manualPaymentTimeoutHours`: defaults to 24 hours
 * - `cancellationWindowHours`: defaults to 4 hours
 */
export function resolveBranchTimingPolicies(branchDoc = null, hqDoc = null) {
  const rawPayBranch = branchDoc?.manualPaymentTimeoutHours;
  const rawPayHq = hqDoc?.manualPaymentTimeoutHours;
  const manualPaymentTimeoutHours =
    Number.isFinite(Number(rawPayBranch)) && Number(rawPayBranch) >= 1
      ? Number(rawPayBranch)
      : Number.isFinite(Number(rawPayHq)) && Number(rawPayHq) >= 1
      ? Number(rawPayHq)
      : DEFAULT_MANUAL_PAYMENT_TIMEOUT_HOURS;

  const rawCancelBranch = branchDoc?.cancellationWindowHours;
  const rawCancelHq = hqDoc?.cancellationWindowHours;
  const cancellationWindowHours =
    rawCancelBranch !== undefined && rawCancelBranch !== null && rawCancelBranch !== '' && Number.isFinite(Number(rawCancelBranch)) && Number(rawCancelBranch) >= 0
      ? Number(rawCancelBranch)
      : rawCancelHq !== undefined && rawCancelHq !== null && rawCancelHq !== '' && Number.isFinite(Number(rawCancelHq)) && Number(rawCancelHq) >= 0
      ? Number(rawCancelHq)
      : DEFAULT_CANCELLATION_WINDOW_HOURS;

  return {
    manualPaymentTimeoutHours,
    cancellationWindowHours,
  };
}

export function getCreatedTimestampMs(res) {
  if (!res) return null;
  if (typeof res.createdAt?.toMillis === 'function') return res.createdAt.toMillis();
  if (typeof res.timestamp?.toMillis === 'function') return res.timestamp.toMillis();
  if (typeof res.timestamp === 'number' && Number.isFinite(res.timestamp)) return res.timestamp;
  if (typeof res.createdAt === 'number' && Number.isFinite(res.createdAt)) return res.createdAt;
  return null;
}

/**
 * Computes deadline epoch ms and whether an unpaid manual booking hold (`awaiting_payment`)
 * has exceeded its configured payment timeframe.
 */
export function getManualHoldExpiryStatus(res, nowMs = Date.now()) {
  if (!res || res.isInternalStaff || String(res.status || '').toLowerCase() !== 'awaiting_payment') {
    return { expired: false, deadlineMs: null, remainingMs: null, windowHours: null };
  }

  const windowHours =
    Number.isFinite(Number(res.paymentWindowHours)) && Number(res.paymentWindowHours) >= 1
      ? Number(res.paymentWindowHours)
      : DEFAULT_MANUAL_PAYMENT_TIMEOUT_HOURS;

  let deadlineMs = Number.isFinite(Number(res.paymentDeadlineMs)) && Number(res.paymentDeadlineMs) > 0
    ? Number(res.paymentDeadlineMs)
    : null;

  if (!deadlineMs) {
    const createdMs = getCreatedTimestampMs(res);
    if (createdMs) {
      deadlineMs = createdMs + windowHours * 3600 * 1000;
    }
  }

  if (!deadlineMs) {
    return { expired: false, deadlineMs: null, remainingMs: null, windowHours };
  }

  const remainingMs = Math.max(0, deadlineMs - nowMs);
  return {
    expired: nowMs >= deadlineMs,
    deadlineMs,
    remainingMs,
    windowHours,
  };
}

export function formatRemainingDurationShort(remainingMs) {
  if (remainingMs == null || remainingMs <= 0) return 'Expired';
  const totalMins = Math.ceil(remainingMs / 60000);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remH = hours % 24;
    return remH > 0 ? `${days}d ${remH}h left` : `${days}d left`;
  }
  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m left` : `${hours}h left`;
  }
  return `${mins}m left`;
}

export function formatTorontoDeadline(deadlineMs) {
  if (!deadlineMs || !Number.isFinite(Number(deadlineMs))) return '';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Toronto',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(Number(deadlineMs))) + ' ET';
  } catch {
    return '';
  }
}
