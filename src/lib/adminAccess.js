/**
 * Normalizes an admin account's branch assignments into canonical multi-franchise helpers.
 * Supports both legacy single `franchiseId` and array `franchiseIds` for backward compatibility.
 */
export function resolveAdminBranchAccess({ role, franchiseId, franchiseIds } = {}) {
  const list = Array.isArray(franchiseIds)
    ? franchiseIds.map((id) => String(id).trim()).filter(Boolean)
    : [];

  if (franchiseId && franchiseId !== 'all' && !list.includes(franchiseId)) {
    list.unshift(franchiseId);
  }

  const isGlobalAll =
    role === 'super_admin' ||
    franchiseId === 'all' ||
    list.includes('all');

  const cleanList = list.filter((id) => id !== 'all');

  return {
    isGlobalAll,
    allowedBranchIds: isGlobalAll ? [] : cleanList,
    isMultiBranch: isGlobalAll || cleanList.length > 1,
    primaryBranchId: isGlobalAll ? 'all' : (cleanList[0] || ''),
    canAccessBranch: (branchId) => {
      if (isGlobalAll) return true;
      return Boolean(branchId && cleanList.includes(branchId));
    },
    filterAccessibleBranches: (branches = []) => {
      const nonHq = (branches || []).filter((f) => f && f.id !== 'hq');
      return isGlobalAll ? nonHq : nonHq.filter((f) => cleanList.includes(f.id));
    }
  };
}
