import type { ChatThread, NegotiationRecord, Stay } from '../types';

export type QuoteSource = 'NEGOTIATED' | 'PROMO' | 'LISTED';

export interface AppliedDiscount {
  kind: 'negotiated' | 'black_friday' | 'escape';
  label: string;
  percent: number;
  amountSavedPerNight: number;
}

export interface PriceQuote {
  listingId: string;
  basePricePerNight: number;
  appliedDiscounts: AppliedDiscount[];
  finalPricePerNight: number;
  nights: number;
  subtotal: number;
  cleaningFee: number;
  serviceFee: number;
  baseTotal: number;
  instalmentSurcharge: number;
  total: number;
  currency: string;
  quoteSource: QuoteSource;
  quoteId?: string;
  negotiationId?: string;
  expiresAt?: number;
}

export interface ListingDisplayPricing {
  listingId: string;
  basePricePerNight: number;
  finalPricePerNight: number;
  hasDiscount: boolean;
  appliedDiscounts: AppliedDiscount[];
  primaryDiscount: AppliedDiscount | null;
  quoteSource: QuoteSource;
  currency: string;
}

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Parse a strict YYYY-MM-DD calendar date into UTC midnight ms without timezone/DST shift.
 * Returns null if invalid format or non-existent calendar date (e.g. 2026-02-30).
 */
export function parseDateOnly(dateStr?: string | null): number | null {
  if (typeof dateStr !== 'string') return null;
  const trimmed = dateStr.trim();
  const match = DATE_ONLY_RE.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const utcMs = Date.UTC(year, month - 1, day);
  const verify = new Date(utcMs);
  if (
    verify.getUTCFullYear() !== year ||
    verify.getUTCMonth() !== month - 1 ||
    verify.getUTCDate() !== day
  ) {
    return null;
  }
  return utcMs;
}

/**
 * Compute whole calendar nights between YYYY-MM-DD checkIn and checkOut.
 * Example: 2026-05-10 -> 2026-05-12 = 2 nights.
 * Returns 0 if either date is invalid or checkOut <= checkIn.
 */
export function diffCalendarDays(checkIn?: string | null, checkOut?: string | null): number {
  const inMs = parseDateOnly(checkIn);
  const outMs = parseDateOnly(checkOut);
  if (inMs === null || outMs === null || outMs <= inMs) return 0;
  return Math.round((outMs - inMs) / 86_400_000);
}

/**
 * Add whole calendar days to a YYYY-MM-DD string in UTC without timezone/DST shift.
 */
export function addCalendarDays(dateStr: string, days: number): string {
  const baseMs = parseDateOnly(dateStr);
  if (baseMs === null) {
    const today = new Date();
    const utcToday = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
    return new Date(utcToday + days * 86_400_000).toISOString().slice(0, 10);
  }
  return new Date(baseMs + days * 86_400_000).toISOString().slice(0, 10);
}

export function getTodayDateOnly(): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
    .toISOString()
    .slice(0, 10);
}

function getEffectivePromoCandidate(stay: Partial<Stay>): {
  basePrice: number;
  promoDiscount: AppliedDiscount | null;
  promoFinalPrice: number;
} {
  const rawPrice = Math.max(0, Math.round(Number(stay.price || 0)));
  const candidates: Array<{ discount: AppliedDiscount; finalPrice: number; base: number }> = [];

  if (stay.blackFridayOptIn) {
    const pct = Math.min(90, Math.max(1, Math.round(Number(stay.blackFridayDiscountPercent || 50))));
    const finalPrice = Math.max(1, Math.round(rawPrice * (1 - pct / 100)));
    const saved = Math.max(0, rawPrice - finalPrice);
    if (saved > 0) {
      candidates.push({
        base: rawPrice,
        finalPrice,
        discount: {
          kind: 'black_friday',
          label: `-${pct}% OFF`,
          percent: pct,
          amountSavedPerNight: saved,
        },
      });
    }
  }

  if (stay.isEscapeOffer) {
    const orig =
      stay.escapeOriginalPrice && Number(stay.escapeOriginalPrice) > 0
        ? Math.round(Number(stay.escapeOriginalPrice))
        : rawPrice;
    const rawOfferPrice =
      stay.escapeOfferPrice && Number(stay.escapeOfferPrice) > 0 && Number(stay.escapeOfferPrice) < orig
        ? Math.round(Number(stay.escapeOfferPrice))
        : Math.max(1, Math.round(orig * (1 - Math.min(90, Math.max(1, Number(stay.escapeDiscountPercent || 25))) / 100)));
    const pct =
      stay.escapeDiscountPercent && Number(stay.escapeDiscountPercent) > 0
        ? Math.min(90, Math.max(1, Math.round(Number(stay.escapeDiscountPercent))))
        : orig > 0
        ? Math.max(1, Math.round(((orig - rawOfferPrice) / orig) * 100))
        : 25;
    const saved = Math.max(0, orig - rawOfferPrice);
    if (saved > 0) {
      candidates.push({
        base: orig,
        finalPrice: rawOfferPrice,
        discount: {
          kind: 'escape',
          label: `-${pct}% ESCAPE`,
          percent: pct,
          amountSavedPerNight: saved,
        },
      });
    }
  }

  if (candidates.length === 0) {
    return {
      basePrice: rawPrice,
      promoDiscount: null,
      promoFinalPrice: rawPrice,
    };
  }

  // Pick a single authoritative discount (never stack or render duplicate struck-through base prices)
  candidates.sort((a, b) => {
    if (b.discount.percent !== a.discount.percent) return b.discount.percent - a.discount.percent;
    if (a.discount.kind === 'black_friday' && b.discount.kind !== 'black_friday') return -1;
    return 0;
  });

  const winner = candidates[0];
  return {
    basePrice: winner.base,
    promoDiscount: winner.discount,
    promoFinalPrice: winner.finalPrice,
  };
}

export interface ActiveNegotiationInput {
  id?: string;
  agreedPricePerNight: number;
  status: string;
  expiresAt?: number;
  checkIn?: string;
  checkOut?: string;
}

/**
 * Extracts an active, non-expired ACCEPTED negotiation from a NegotiationRecord or ChatThread.
 * Enforces date scoping when both negotiation and query specify dates.
 */
export function resolveActiveAcceptedNegotiation(
  source: NegotiationRecord | ChatThread | null | undefined,
  opts?: { checkIn?: string; checkOut?: string; nowMs?: number }
): ActiveNegotiationInput | null {
  if (!source) return null;
  const now = opts?.nowMs ?? Date.now();

  if ('agreedPricePerNight' in source && ('state' in source || 'status' in source)) {
    const negStatus = (source as any).state ?? (source as any).status;
    if (negStatus !== 'ACCEPTED') return null;
    if (source.expiresAt && source.expiresAt <= now) return null;
    if (
      opts?.checkIn &&
      opts?.checkOut &&
      source.checkIn &&
      source.checkOut &&
      (source.checkIn !== opts.checkIn || source.checkOut !== opts.checkOut)
    ) {
      return null;
    }
    const agreed = Math.round(Number(source.agreedPricePerNight || 0));
    if (agreed <= 0) return null;
    return {
      id: source.id,
      agreedPricePerNight: agreed,
      status: 'ACCEPTED',
      expiresAt: source.expiresAt,
      checkIn: source.checkIn,
      checkOut: source.checkOut,
    };
  }

  // ChatThread shape
  const thread = source as ChatThread;
  if (thread.negotiation) {
    return resolveActiveAcceptedNegotiation(thread.negotiation, opts);
  }
  const acceptedOffer = [...(thread.messages || [])]
    .reverse()
    .find(
      m =>
        (m.type === 'offer' || m.type === 'counter' || m.type === 'accept') &&
        m.status === 'accepted' &&
        Number(m.amount || 0) > 0
    );
  if (!acceptedOffer) return null;
  if (acceptedOffer.expiresAt && acceptedOffer.expiresAt <= now) return null;
  const msgCheckIn = acceptedOffer.checkIn || thread.checkIn;
  const msgCheckOut = acceptedOffer.checkOut || thread.checkOut;
  if (
    opts?.checkIn &&
    opts?.checkOut &&
    msgCheckIn &&
    msgCheckOut &&
    (msgCheckIn !== opts.checkIn || msgCheckOut !== opts.checkOut)
  ) {
    return null;
  }
  return {
    id: thread.id,
    agreedPricePerNight: Math.round(Number(acceptedOffer.amount)),
    status: 'ACCEPTED',
    expiresAt: acceptedOffer.expiresAt,
    checkIn: msgCheckIn,
    checkOut: msgCheckOut,
  };
}

/**
 * Single source of truth for per-night display pricing (cards, map pins, search, filters, details).
 * Priority: Active non-expired ACCEPTED negotiation > single promo discount > listed base price.
 */
export function getListingDisplayPricing(
  stay: Partial<Stay>,
  activeNegotiation?: NegotiationRecord | ChatThread | ActiveNegotiationInput | null,
  opts?: { checkIn?: string; checkOut?: string; nowMs?: number }
): ListingDisplayPricing {
  const { basePrice, promoDiscount, promoFinalPrice } = getEffectivePromoCandidate(stay);
  const resolvedNeg =
    activeNegotiation && 'agreedPricePerNight' in activeNegotiation && !('history' in activeNegotiation)
      ? (activeNegotiation as ActiveNegotiationInput)
      : resolveActiveAcceptedNegotiation(activeNegotiation as any, opts);

  if (resolvedNeg && resolvedNeg.agreedPricePerNight > 0) {
    const negPrice = Math.round(resolvedNeg.agreedPricePerNight);
    const saved = Math.max(0, basePrice - negPrice);
    const pct = basePrice > 0 && saved > 0 ? Math.max(1, Math.round((saved / basePrice) * 100)) : 0;
    const disc: AppliedDiscount = {
      kind: 'negotiated',
      label: pct > 0 ? `NEGOTIATED -${pct}%` : 'NEGOTIATED RATE',
      percent: pct,
      amountSavedPerNight: saved,
    };
    return {
      listingId: String(stay.id || ''),
      basePricePerNight: basePrice,
      finalPricePerNight: negPrice,
      hasDiscount: negPrice < basePrice,
      appliedDiscounts: [disc],
      primaryDiscount: disc,
      quoteSource: 'NEGOTIATED',
      currency: stay.currency || 'KES',
    };
  }

  if (promoDiscount && promoFinalPrice < basePrice) {
    return {
      listingId: String(stay.id || ''),
      basePricePerNight: basePrice,
      finalPricePerNight: promoFinalPrice,
      hasDiscount: true,
      appliedDiscounts: [promoDiscount],
      primaryDiscount: promoDiscount,
      quoteSource: 'PROMO',
      currency: stay.currency || 'KES',
    };
  }

  return {
    listingId: String(stay.id || ''),
    basePricePerNight: basePrice,
    finalPricePerNight: basePrice,
    hasDiscount: false,
    appliedDiscounts: [],
    primaryDiscount: null,
    quoteSource: 'LISTED',
    currency: stay.currency || 'KES',
  };
}

/**
 * Single authoritative quote calculation engine shared by backend quote/booking routes and UI checkout.
 */
export function calculateQuote(params: {
  stay: Partial<Stay>;
  checkIn?: string | null;
  checkOut?: string | null;
  nightsOverride?: number;
  activeNegotiation?: NegotiationRecord | ChatThread | ActiveNegotiationInput | null;
  acceptedNegotiation?: NegotiationRecord | ChatThread | ActiveNegotiationInput | null;
  agreedNightlyPriceOverride?: number;
  paymentType?: 'full' | 'instalments';
  instalmentCount?: number;
  nowMs?: number;
}): PriceQuote {
  const effectiveNegotiationSource: NegotiationRecord | ChatThread | ActiveNegotiationInput | null | undefined =
    params.agreedNightlyPriceOverride && params.agreedNightlyPriceOverride > 0
      ? {
          agreedPricePerNight: Math.round(params.agreedNightlyPriceOverride),
          status: 'ACCEPTED',
          checkIn: params.checkIn || undefined,
          checkOut: params.checkOut || undefined,
        }
      : params.activeNegotiation ?? params.acceptedNegotiation;

  const display = getListingDisplayPricing(params.stay, effectiveNegotiationSource, {
    checkIn: params.checkIn || undefined,
    checkOut: params.checkOut || undefined,
    nowMs: params.nowMs,
  });

  const computedNights =
    params.checkIn && params.checkOut
      ? diffCalendarDays(params.checkIn, params.checkOut)
      : Math.max(1, Math.round(Number(params.nightsOverride || 1)));
  const nights = Math.max(0, computedNights);

  const subtotal = Math.round(display.finalPricePerNight * nights);
  const cleaningFee = nights > 0 ? Math.round(display.finalPricePerNight * 0.15) : 0;
  const serviceFee = 0; // AirBus has no escrow, so we don't collect a host booking fee.
  const baseTotal = subtotal + cleaningFee;
  const instalmentSurcharge =
    params.paymentType === 'instalments' && nights > 0 ? Math.round(baseTotal * 0.10) : 0;
  const total = baseTotal + instalmentSurcharge;

  return {
    listingId: display.listingId,
    basePricePerNight: display.basePricePerNight,
    appliedDiscounts: display.appliedDiscounts,
    finalPricePerNight: display.finalPricePerNight,
    nights,
    subtotal,
    cleaningFee,
    serviceFee,
    baseTotal,
    instalmentSurcharge,
    total,
    currency: display.currency,
    quoteSource: display.quoteSource,
    negotiationId:
      display.quoteSource === 'NEGOTIATED' && effectiveNegotiationSource && 'id' in effectiveNegotiationSource
        ? effectiveNegotiationSource.id
        : undefined,
  };
}
