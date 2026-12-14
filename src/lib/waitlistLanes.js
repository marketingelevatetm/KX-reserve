/**
 * Helpers for Walk-in / Kiosk Parent Brackets and Optional Sub-Lanes.
 *
 * Allows a parent bracket like "Medium (5-8)" to either act as a single queue lane
 * OR contain sub-lanes (e.g. "5-6 Guests" and "7-8 Guests") so parties needing
 * different physical table combinations (4+2 vs 4+4) wait in separate lines.
 */

export function getBracketEffectiveLanes(bracket) {
  if (!bracket) return [];
  const rawLanes = Array.isArray(bracket.lanes) ? bracket.lanes : [];
  if (rawLanes.length > 0) {
    return rawLanes.map((lane, idx) => ({
      id: String(lane.id || `${bracket.id}_lane_${idx + 1}`),
      name: String(lane.name || `${lane.minSize || 1}-${lane.maxSize || 4} Guests`),
      minSize: Number(lane.minSize) || 1,
      maxSize: Number(lane.maxSize) || Number(lane.minSize) || 1,
      parentId: String(bracket.id || 'small'),
      parentName: String(bracket.name || 'Group'),
      isSubLane: true,
    }));
  }
  return [
    {
      id: String(bracket.id || 'small'),
      name: String(bracket.name || 'Group'),
      minSize: Number(bracket.minSize) || 1,
      maxSize: Number(bracket.maxSize) || Number(bracket.minSize) || 1,
      parentId: String(bracket.id || 'small'),
      parentName: String(bracket.name || 'Group'),
      isSubLane: false,
    },
  ];
}

export function flattenWalkinLanes(brackets = []) {
  const flat = [];
  (Array.isArray(brackets) ? brackets : []).forEach((b) => {
    flat.push(...getBracketEffectiveLanes(b));
  });
  return flat;
}

export function matchWalkinLane({ partySize = 0, preferredLaneId = '', brackets = [] }) {
  const flat = flattenWalkinLanes(brackets);
  const size = Number(partySize) || 0;
  if (flat.length === 0 || size <= 0) return null;

  if (preferredLaneId) {
    const explicit = flat.find(
      (l) => l.id === preferredLaneId && size >= l.minSize && size <= l.maxSize
    );
    if (explicit) return explicit;
  }

  return flat.find((l) => size >= l.minSize && size <= l.maxSize) || null;
}

/**
 * Resolves a stored waitlist entry's effective lane ID even if the branch recently
 * split a parent bracket (e.g. legacy "medium") into sub-lanes ("5-6" & "7-8").
 */
export function resolvePartyLaneId(party, brackets = []) {
  if (!party) return 'small';
  const rawBracket = String(party.bracket || '').trim();
  const flat = flattenWalkinLanes(brackets);
  if (flat.length === 0) return rawBracket || 'small';

  if (rawBracket && flat.some((l) => l.id === rawBracket)) {
    return rawBracket;
  }

  const size = Number(party.partySize) || 0;
  if (rawBracket && size > 0) {
    const insideParent = flat.find(
      (l) => l.parentId === rawBracket && size >= l.minSize && size <= l.maxSize
    );
    if (insideParent) return insideParent.id;
  }

  if (size > 0) {
    const bySize = flat.find((l) => size >= l.minSize && size <= l.maxSize);
    if (bySize) return bySize.id;
  }

  if (rawBracket) {
    const firstInParent = flat.find((l) => l.parentId === rawBracket);
    if (firstInParent) return firstInParent.id;
  }

  return flat[0].id;
}
