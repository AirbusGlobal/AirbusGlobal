import {
  AirBusCollectionId,
  Booking,
  ListingStatus,
  ListingVisibilityGuardReport,
  Stay,
  User,
} from '../../types';
import type { DatabaseSchema } from '../types';
import { getListingDisplayPricing } from '../../shared/pricingEngine';

export const VALID_COLLECTION_IDS: readonly AirBusCollectionId[] = [
  'black-friday',
  'work',
  'local',
  'worldwide',
  'escapes',
  'plus',
];

const VALID_COLLECTION_SET = new Set<AirBusCollectionId>(VALID_COLLECTION_IDS);

export interface StayFeedSortKey {
  isBoosted: number;
  sortTs: number;
  createdAt: number;
  id: string;
}

export interface DecodedFeedCursor {
  isBoosted: number | null;
  sortTs: number;
  id: string;
  raw: string;
}

export interface PublicFeedQueryFilter {
  query?: string;
  guests?: number;
  minPrice?: number;
  maxPrice?: number;
  types?: string[];
  features?: string[];
  instantBook?: boolean;
  isFeatured?: boolean;
  category?: string;
  status?: ListingStatus;
  checkIn?: string;
  checkOut?: string;
  beds?: number;
  includePendingForAdmin?: boolean;
  viewerUser?: User | null;
  includeVVVIP?: boolean;
  cursor?: string;
  limit?: number;
  sort?: 'new' | 'featured';
  collectionSlug?: AirBusCollectionId;
}

/**
 * Single canonical visibility gate for ALL public feeds, search, collections, detail pages, and SSE.
 * Approval is the sole gate: only DRAFT / PENDING / DECLINED listings are excluded.
 * Stale flags (expired host plan, isDelisted drift on an APPROVED record, AirBus Plus flag, null owner)
 * never hide an approved listing from public cards.
 */
export function isStayApprovedPublic(stay: Stay | undefined | null): boolean {
  if (!stay) return false;
  const statusLower = String(stay.status || '').trim().toLowerCase();
  const publishUpper = String(stay.publishState || '').trim().toUpperCase();
  if (statusLower === 'draft' || publishUpper === 'DRAFT') {
    return false;
  }

  const modStateUpper = String(stay.moderationState || '').trim().toUpperCase();
  if (modStateUpper) {
    return modStateUpper === 'APPROVED';
  }

  const modStatusLower = String(stay.moderationStatus || '').trim().toLowerCase();
  if (modStatusLower === 'rejected' || modStatusLower === 'suspended' || modStatusLower === 'pending') {
    return false;
  }
  if (modStatusLower === 'approved') {
    return true;
  }

  return (statusLower === 'live' || statusLower === 'published') && stay.isApprovedByAdmin !== false;
}

export function extractCollectionIdsForStay(stay: Partial<Stay>): AirBusCollectionId[] {
  const result = new Set<AirBusCollectionId>();
  if (Array.isArray(stay.collections)) {
    for (const c of stay.collections) {
      if (VALID_COLLECTION_SET.has(c)) result.add(c);
    }
  }
  if (stay.blackFridayOptIn) result.add('black-friday');
  if (stay.isAirbusWork) result.add('work');
  if (stay.isLocalGuideExperience) result.add('local');
  if (stay.isWorldWide) result.add('worldwide');
  if (stay.isEscapeOffer) result.add('escapes');
  if (stay.isPlusVVVIP) result.add('plus');
  return Array.from(result);
}

/**
 * Canonical sort key for public feeds:
 * 1. Actively boosted listings (isPromoted && boost_end > now) pin first by boost_start DESC.
 * 2. All other approved listings strictly follow immutable createdAt DESC, then id DESC.
 *    (Approvals, edits, or resubmissions never overwrite createdAt to alter chronological rank.)
 */
export function getStaySortKey(stay: Stay, now = Date.now()): StayFeedSortKey {
  const boostEnd = Number(stay.boost_end || 0);
  const boostStart = Number(stay.boost_start || 0);
  const isBoosted = Boolean(
    stay.isPromoted && boostEnd > now && (!boostStart || boostStart <= now)
  )
    ? 1
    : 0;
  const createdAt = Number(stay.createdAt || 0);
  const sortTs = isBoosted ? Number(stay.boost_start ?? createdAt ?? 0) : createdAt;
  return {
    isBoosted,
    sortTs,
    createdAt,
    id: String(stay.id || ''),
  };
}

export function compareFeedStays(a: Stay, b: Stay, now = Date.now()): number {
  const ka = getStaySortKey(a, now);
  const kb = getStaySortKey(b, now);
  if (kb.isBoosted !== ka.isBoosted) return kb.isBoosted - ka.isBoosted;
  if (kb.sortTs !== ka.sortTs) return kb.sortTs - ka.sortTs;
  if (kb.createdAt !== ka.createdAt) return kb.createdAt - ka.createdAt;
  return kb.id.localeCompare(ka.id);
}

export function encodeFeedCursor(stay: Stay, now = Date.now()): string {
  const key = getStaySortKey(stay, now);
  return `${key.isBoosted}|${key.sortTs}|${key.id}`;
}

export function decodeFeedCursor(cursor?: string | null): DecodedFeedCursor | null {
  if (!cursor || typeof cursor !== 'string') return null;
  const trimmed = cursor.trim();
  if (!trimmed) return null;
  const parts = trimmed.split('|');
  if (parts.length >= 3) {
    const isBoosted = Number(parts[0]);
    const sortTs = Number(parts[1]);
    const id = parts.slice(2).join('|');
    if (Number.isFinite(isBoosted) && Number.isFinite(sortTs) && id) {
      return { isBoosted, sortTs, id, raw: trimmed };
    }
  }
  if (parts.length === 2) {
    const sortTs = Number(parts[0]);
    const id = parts[1];
    if (Number.isFinite(sortTs) && id) {
      return { isBoosted: null, sortTs, id, raw: trimmed };
    }
  }
  return { isBoosted: null, sortTs: NaN, id: trimmed, raw: trimmed };
}

export function isStayAfterCursor(
  stay: Stay,
  decoded: DecodedFeedCursor,
  now = Date.now()
): boolean {
  const k = getStaySortKey(stay, now);
  if (decoded.isBoosted !== null) {
    if (k.isBoosted < decoded.isBoosted) return true;
    if (k.isBoosted > decoded.isBoosted) return false;
    if (k.sortTs < decoded.sortTs) return true;
    if (k.sortTs > decoded.sortTs) return false;
    return k.id.localeCompare(decoded.id) < 0;
  }

  if (Number.isFinite(decoded.sortTs)) {
    if (k.sortTs < decoded.sortTs) return true;
    if (k.sortTs > decoded.sortTs) return false;
    return k.id.localeCompare(decoded.id) < 0;
  }

  return false;
}

export function decorateStayVisibilityForViewer(
  stay: Stay,
  options: { viewerUser?: User | null; canSeePlus: boolean; includeVVVIP?: boolean }
): Stay {
  const cleanStay: Stay = {
    ...stay,
    isVerified: stay.isVerified !== false,
    ownerSubscriptionExpired: false,
  };

  if (!cleanStay.isPlusVVVIP) {
    return { ...cleanStay, plusLocked: false };
  }

  const viewerEmail = String(options.viewerUser?.email || '').trim().toLowerCase();
  const ownerEmail = String(cleanStay.ownerEmail || cleanStay.owner || '').trim().toLowerCase();
  const isOwnerOrAdmin = Boolean(
    options.viewerUser &&
      (options.viewerUser.role === 'admin' || (viewerEmail && ownerEmail && viewerEmail === ownerEmail))
  );

  if (options.includeVVVIP || options.canSeePlus || isOwnerOrAdmin) {
    return { ...cleanStay, plusLocked: false };
  }

  // Card stays visible in the public feed, while VVVIP contact details & booking remain locked
  return {
    ...cleanStay,
    plusLocked: true,
    whatsapp: undefined,
    hostPhone: undefined,
    hostMessage: undefined,
  };
}

export function applyPublicStayFilters(
  stays: Stay[],
  bookings: Booking[],
  filter?: PublicFeedQueryFilter
): Stay[] {
  let list = stays.slice();
  const isAdminPreview = Boolean(
    filter?.includePendingForAdmin && filter?.viewerUser?.role === 'admin'
  );

  if (!filter?.status) {
    if (!isAdminPreview) {
      list = list.filter(s => isStayApprovedPublic(s));
    }
  } else {
    list = list.filter(s => {
      if (s.status !== filter.status) return false;
      if (!isAdminPreview && !isStayApprovedPublic(s)) return false;
      return true;
    });
  }

  if (filter) {
    if (filter.query && filter.query.trim()) {
      const words = filter.query.toLowerCase().trim().split(/\s+/);
      list = list.filter(s => {
        const searchable = `${s.title} ${s.location} ${s.type} ${s.description} ${s.category} ${s.hostName || ''} ${(s.features || []).join(' ')} ${(s.highlights || []).join(' ')}`.toLowerCase();
        return words.every(w => searchable.includes(w));
      });
    }

    if (filter.guests && filter.guests > 1) {
      list = list.filter(s => s.guests >= filter.guests!);
    }

    if (filter.beds && filter.beds > 0) {
      list = list.filter(s => s.beds >= filter.beds!);
    }

    if (filter.minPrice && filter.minPrice > 0) {
      list = list.filter(s => getListingDisplayPricing(s).finalPricePerNight >= filter.minPrice!);
    }

    if (filter.maxPrice && filter.maxPrice > 0) {
      list = list.filter(s => getListingDisplayPricing(s).finalPricePerNight <= filter.maxPrice!);
    }

    if (filter.types && filter.types.length > 0) {
      list = list.filter(s => filter.types!.includes(s.type));
    }

    if (filter.features && filter.features.length > 0) {
      list = list.filter(s => filter.features!.every(f => s.features.includes(f)));
    }

    if (filter.instantBook) {
      list = list.filter(s => s.instantBook);
    }

    if (filter.isFeatured) {
      list = list.filter(s => s.isFeatured);
    }

    if (filter.category && filter.category !== 'all') {
      list = list.filter(s => s.category.toLowerCase() === filter.category!.toLowerCase());
    }

    if (filter.checkIn && filter.checkOut) {
      const cin = filter.checkIn;
      const cout = filter.checkOut;
      list = list.filter(s => {
        const hasClash = bookings.some(
          b =>
            b.stayId === s.id &&
            (b.status === 'confirmed' || b.status === 'requested') &&
            cin < b.checkOut &&
            cout > b.checkIn
        );
        if (hasClash) return false;
        if (s.blockedDates && s.blockedDates.length > 0) {
          const hasBlocked = s.blockedDates.some(block => cin < block.to && cout > block.from);
          if (hasBlocked) return false;
        }
        return true;
      });
    }
  }

  return list;
}

export function paginateSortedStays(
  sortedStays: Stay[],
  cursor?: string | null,
  limitInput?: number,
  now = Date.now()
): { stays: Stay[]; nextCursor: string | null; hasMore: boolean; totalCount: number } {
  const limit = Math.min(50, Math.max(1, Number(limitInput) || 20));
  let remaining = sortedStays;

  const decoded = decodeFeedCursor(cursor);
  if (decoded) {
    if (decoded.isBoosted === null && !Number.isFinite(decoded.sortTs)) {
      const idx = sortedStays.findIndex(s => s.id === decoded.id);
      if (idx >= 0) {
        remaining = sortedStays.slice(idx + 1);
      }
    } else {
      remaining = sortedStays.filter(s => isStayAfterCursor(s, decoded, now));
    }
  }

  const page = remaining.slice(0, limit);
  const hasMore = remaining.length > limit;
  const last = page[page.length - 1];
  const nextCursor = hasMore && last ? encodeFeedCursor(last, now) : null;

  return {
    stays: page,
    nextCursor,
    hasMore,
    totalCount: sortedStays.length,
  };
}

export function buildPublicFeedIndex(stays: Stay[], now = Date.now()): Stay[] {
  return (stays || [])
    .filter(s => isStayApprovedPublic(s))
    .slice()
    .sort((a, b) => compareFeedStays(a, b, now));
}

export function inspectAndRepairApprovedVisibility(
  data: DatabaseSchema,
  options?: { autoRepair?: boolean; now?: number }
): ListingVisibilityGuardReport {
  const now = options?.now ?? Date.now();
  const autoRepair = Boolean(options?.autoRepair);
  const stays = data.stays || [];
  if (!data.listing_collections) data.listing_collections = [];

  const publicFeedBefore = buildPublicFeedIndex(stays, now);
  const publicIdsBefore = new Set(publicFeedBefore.map(s => s.id));

  let approvedCount = 0;
  let driftCount = 0;
  let repairedCount = 0;
  const issues: ListingVisibilityGuardReport['issues'] = [];

  for (const s of stays) {
    if (!isStayApprovedPublic(s)) continue;
    approvedCount += 1;

    const reasons: string[] = [];
    if (!publicIdsBefore.has(s.id)) reasons.push('missing_from_public_feed');
    if (s.status !== 'live') reasons.push(`status:${s.status}`);
    if (s.publishState !== 'PUBLISHED') reasons.push(`publishState:${String(s.publishState || 'unset')}`);
    if (s.moderationState !== 'APPROVED') reasons.push(`moderationState:${String(s.moderationState || 'unset')}`);
    if (s.moderationStatus !== 'approved') reasons.push(`moderationStatus:${String(s.moderationStatus || 'unset')}`);
    if (s.isApprovedByAdmin !== true) reasons.push(`isApprovedByAdmin:${String(s.isApprovedByAdmin)}`);
    if (s.isDelisted === true) reasons.push('isDelisted:true');
    if (s.ownerSubscriptionExpired === true) reasons.push('ownerSubscriptionExpired:true');
    if (!Number.isFinite(Number(s.createdAt)) || Number(s.createdAt) <= 0) {
      reasons.push('missing_createdAt');
    }

    const expectedCollections = extractCollectionIdsForStay(s);
    const existingJoins = new Set(
      data.listing_collections
        .filter(j => j.listing_id === s.id)
        .map(j => j.collection_id)
    );
    const missingCollections = expectedCollections.filter(c => !existingJoins.has(c));
    if (missingCollections.length > 0) {
      reasons.push(`missing_collection_joins:${missingCollections.join(',')}`);
    }

    if (reasons.length > 0) {
      driftCount += 1;
      let repaired = false;
      if (autoRepair) {
        s.status = 'live';
        s.publishState = 'PUBLISHED';
        s.moderationState = 'APPROVED';
        s.moderationStatus = 'approved';
        s.isApprovedByAdmin = true;
        s.isDelisted = false;
        s.ownerSubscriptionExpired = false;
        if (!Number.isFinite(Number(s.createdAt)) || Number(s.createdAt) <= 0) {
          s.createdAt = Number(s.published_at || s.reviewed_at || now);
        }
        if (!s.published_at) {
          s.published_at = Number(s.reviewed_at || s.createdAt || now);
        }
        if (!s.approved_by) {
          s.approved_by = s.reviewed_by || 'admin@airbus.ke';
        }
        if (missingCollections.length > 0) {
          for (const col of missingCollections) {
            data.listing_collections.push({
              listing_id: s.id,
              collection_id: col,
              created_at: now,
            });
          }
          s.collections = Array.from(new Set([...(s.collections || []), ...expectedCollections]));
        }
        repaired = true;
        repairedCount += 1;
      }

      issues.push({
        stayId: s.id,
        title: s.title || s.id,
        reasons,
        repaired,
      });
    }
  }

  const publicFeedAfter = buildPublicFeedIndex(stays, now);
  const publicIdsAfter = new Set(publicFeedAfter.map(s => s.id));
  const hiddenApprovedCount = stays.filter(
    s => isStayApprovedPublic(s) && !publicIdsAfter.has(s.id)
  ).length;

  return {
    checkedAt: now,
    totalStays: stays.length,
    approvedStays: approvedCount,
    visibleInPublicFeed: publicFeedAfter.length,
    hiddenApprovedCount,
    driftCount,
    repairedCount,
    issues,
  };
}
