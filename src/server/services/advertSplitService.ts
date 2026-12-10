export const ADMIN_SHARE_PERCENT = 50;
export const OWNER_SHARE_PERCENT = 50;

if (ADMIN_SHARE_PERCENT + OWNER_SHARE_PERCENT !== 100) {
  throw new Error(
    `Invalid advert revenue split configuration: ADMIN_SHARE_PERCENT (${ADMIN_SHARE_PERCENT}) + OWNER_SHARE_PERCENT (${OWNER_SHARE_PERCENT}) must equal 100.`
  );
}

export interface AdvertFeeSplit {
  fee: number;
  ownerShare: number;
  adminShare: number;
  adminSharePercent: number;
  ownerSharePercent: number;
}

/**
 * Single authoritative server-side 50/50 advert split rule.
 * Uses integer math only (zero floating point rounding drift).
 * For odd shilling amounts (e.g. 1001), owner gets floor(fee / 2) and admin gets the remaining shilling.
 */
export function splitAdvertFee(fee: number): AdvertFeeSplit {
  if (!Number.isFinite(fee) || !Number.isInteger(fee) || fee <= 0) {
    throw new Error('Advert fee must be a positive whole integer in Ksh.');
  }
  const ownerShare = Math.floor((fee * OWNER_SHARE_PERCENT) / 100);
  const adminShare = fee - ownerShare;

  if (
    !Number.isInteger(ownerShare) ||
    !Number.isInteger(adminShare) ||
    ownerShare < 0 ||
    adminShare < 0 ||
    ownerShare + adminShare !== fee
  ) {
    throw new Error('Advert fee split conservation check failed.');
  }

  return {
    fee,
    ownerShare,
    adminShare,
    adminSharePercent: ADMIN_SHARE_PERCENT,
    ownerSharePercent: OWNER_SHARE_PERCENT,
  };
}

export function calculateAdvertFee(days: number, ratePerDay: number): number {
  const cleanDays = Math.floor(Number(days));
  const cleanRate = Math.floor(Number(ratePerDay));
  if (!Number.isInteger(cleanDays) || cleanDays < 1 || cleanDays > 365) {
    throw new Error('Advert duration must be a whole number between 1 and 365 days.');
  }
  if (!Number.isInteger(cleanRate) || cleanRate <= 0) {
    throw new Error('Advert daily rate must be a positive whole integer.');
  }
  const fee = cleanDays * cleanRate;
  if (!Number.isSafeInteger(fee) || fee <= 0) {
    throw new Error('Computed advert fee is invalid.');
  }
  return fee;
}
