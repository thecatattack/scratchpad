import { Part } from '../types';

export function computeNextPartSnapshot(
  before: Part,
  updates: Partial<Part>
): Part {
  const isFullPropertyReset = 'name' in updates && 'partNumber' in updates;
  const isShopFloorOrSpendingUpdate =
    !isFullPropertyReset &&
    ('totalMachined' in updates ||
      'totalOrdered' in updates ||
      'machinesUsed' in updates ||
      'machiningNotes' in updates);

  const isRequesting =
    !isShopFloorOrSpendingUpdate &&
    (updates.status === 'Requested' ||
      (typeof updates.sparesRequested === 'number' &&
        updates.sparesRequested > 0));
  const isClearingRequest =
    !isShopFloorOrSpendingUpdate &&
    (updates.status === 'Not Started' ||
      (updates.status === 'Obtained' && updates.sparesRequested === 0));

  let nextRequestedAt = before.requestedAt;
  if (isRequesting) {
    nextRequestedAt = before.requestedAt || ({} as Part['requestedAt']);
  } else if (isClearingRequest) {
    nextRequestedAt = null;
  }

  return {
    ...before,
    ...updates,
    requestedAt: nextRequestedAt,
  };
}
