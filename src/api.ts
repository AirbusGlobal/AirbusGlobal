import {
  User,
  Stay,
  StayTranslationFields,
  Booking,
  ChatMessage,
  ChatThread,
  NegotiationRecord,
  Review,
  HostPlanStatus,
  PaymentRecord,
  NotificationItem,
  VideoComment,
  VideoCommentReply,
  Post,
  PostStatus,
  PostType,
  LedgerEntry,
  WalletRecord,
  AdRequest,
  ReferralProfile,
  ReferralCommissionRecord,
  PlatformSettings,
  StayPriceTrend,
  ViralityReport,
  StayCategory,
  ListingPromotion,
  DormantOwner,
  TripDatingProfile,
  TripDatingPaymentRequest,
  TripDatingContactUnlock,
  TripDatingStats,
  AdSlot,
  SubscriptionRecord,
  WalletTransaction,
  PaymentRecordType,
  PaymentRecordMethod,
  PaymentRecordStatus,
  ListingReport,
  AuditLog,
  BoostRecord,
  SponsorSlot,
  LocalGuideProfile,
  NeighborhoodArticle,
  AudioTrack,
  AudioLicense,
  ShortAudioConfig,
  ShortJob,
  PostComment,
  ListingAudioConfig,
  ShortIntentType,
  ShortAnalyticsRecord,
  MediaAsset,
  TripDatingAdminCounts,
  AuthConsistencyReport,
  ListingVisibilityGuardReport,
} from './types';
import type { PriceQuote } from './shared/pricingEngine';
import { isAdminRoute } from './config/adminRoute';

type PortalSlot = 'guest' | 'owner' | 'admin';

const TOKEN_KEYS: Record<PortalSlot, string> = {
  guest: 'airbus_token_guest',
  owner: 'airbus_token_owner',
  admin: 'airbus_token_admin',
};
const ACTIVE_PUBLIC_PORTAL_KEY = 'airbus_active_portal';
const LEGACY_TOKEN_KEY = 'airbus_auth_token';

let apiActivityListener: (() => void) | null = null;
let sessionExpiredListener: ((slot: PortalSlot, message?: string) => void) | null = null;

const API_BASE_URL = (
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL) || ''
).replace(/\/$/, '');

export function getViewSessionId(): string {
  if (typeof window === 'undefined') return 'ssr_session';
  try {
    const existing = window.localStorage.getItem('airbus_view_session');
    if (existing && existing.trim()) return existing.trim();
    const generated = `vs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem('airbus_view_session', generated);
    return generated;
  } catch {
    return 'anon_session';
  }
}

// Static fallback data for GitHub Pages / static hosting without active Node server
const STATIC_FALLBACK_STAYS: Stay[] = [
  {
    id: 's1',
    title: 'Modern Westlands Penthouse with Panoramic City Views',
    location: 'Westlands, Nairobi',
    lat: -1.2676,
    lng: 36.8108,
    price: 8500,
    currency: 'KES',
    rating: 4.9,
    reviewsCount: 142,
    type: 'Apartment',
    guests: 4,
    beds: 2,
    area: 95,
    category: 'Diamond',
    status: 'live',
    features: ['WiFi', 'Fiber Internet', 'Air Conditioning', 'Elevator', 'Swimming Pool', 'Parking', 'Smart Lock', '24/7 Check-in'],
    highlights: ['360° Nairobi Skyline Balcony', 'High-speed 100Mbps Fiber', 'Heated Rooftop Pool', '5-min walk to Sarit Centre'],
    description: 'Immaculately styled 2-bedroom executive penthouse located on the 18th floor in the heart of Westlands. Features floor-to-ceiling glass, ultra-fast fiber internet, chef kitchen, and private sundowner terrace with breathtaking views over Nairobi.',
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-modern-apartment-with-living-room-and-terrace-43405-large.mp4',
    thumbnailUrl: 'https://images.unsplash.com/photo-1545324418-cc1a3fa10c00?auto=format&fit=crop&w=800&q=80',
    source: 'Direct',
    instantBook: true,
    isFeatured: true,
    isApprovedByAdmin: true,
    isPromoted: true,
    promotedUntil: Date.now() + 14 * 864e5,
    promotionImpressions: 480,
    promotionClicks: 62,
    welcomeGifts: ['Complimentary Kenyan Kahawa & Safari Bites', 'Chilled Tropical Passion Juice', 'Late Checkout 1PM'],
    hostMessage: 'Karibu sana! I personally prepare every detail so you enjoy our penthouse rooftop sunset and heated infinity pool.',
    ownerEmail: 'owner@airbus.ke',
    hostName: 'David Mutua',
    hostPhone: '+254 722 987 654',
    whatsapp: '254722987654',
    minNights: 1,
    views: 1420,
    likesCount: 184,
    commentsCount: 3,
    hostFollowerCount: 382,
    gradientHue: [262, 330],
    createdAt: Date.now() - 40 * 864e5,
  },
  {
    id: 's2',
    title: 'Cozy Kilimani Designer Studio near Yaya Centre',
    location: 'Kilimani, Nairobi',
    lat: -1.2921,
    lng: 36.7872,
    price: 4500,
    currency: 'KES',
    rating: 4.8,
    reviewsCount: 88,
    type: 'Studio',
    guests: 2,
    beds: 1,
    area: 45,
    category: 'Silver',
    status: 'live',
    features: ['WiFi', 'Kitchen', 'Gym', 'Parking', 'Workspace', 'Security 24/7'],
    highlights: ['5 min to Yaya Centre', 'High speed WiFi & Work desk', 'Modern rainfall shower'],
    description: 'Chic, sun-filled studio in Kilimani. Perfect for digital nomads, consultants, and romantic weekend escapes. Quiet compound with landscaped garden and gym.',
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-luxurious-living-room-with-a-modern-interior-design-43409-large.mp4',
    thumbnailUrl: 'https://images.unsplash.com/photo-1502672260266-1c1ef2d93688?auto=format&fit=crop&w=800&q=80',
    source: 'Direct',
    instantBook: true,
    isFeatured: false,
    isApprovedByAdmin: true,
    welcomeGifts: ['Artisanal Tea & Macadamia Cookies', 'Filtered Spring Water Jug'],
    hostMessage: 'Welcome to Kilimani! The gym and rooftop terrace are at your service 24/7.',
    ownerEmail: 'owner@airbus.ke',
    hostName: 'David Mutua',
    hostPhone: '+254 722 987 654',
    whatsapp: '254722987654',
    minNights: 1,
    views: 980,
    likesCount: 96,
    commentsCount: 1,
    hostFollowerCount: 382,
    gradientHue: [320, 360],
    createdAt: Date.now() - 25 * 864e5,
  },
  {
    id: 's3',
    title: 'Lavington Garden Villa with Heated Private Pool',
    location: 'Lavington, Nairobi',
    lat: -1.2842,
    lng: 36.7681,
    price: 22000,
    currency: 'KES',
    rating: 4.95,
    reviewsCount: 64,
    type: 'Villa',
    guests: 8,
    beds: 4,
    area: 320,
    category: 'Gold',
    status: 'live',
    features: ['WiFi', 'Swimming Pool', 'Garden', 'Chef on Call', 'Bathtub', 'Balcony', 'Fireplace', 'Parking', 'BBQ Grill'],
    highlights: ['0.5 Acre Lush Manicured Lawn', 'Heated Private Pool & Cabana', 'Full Backup Solar & Generator', 'Private Guard 24/7'],
    description: 'Stately 4-bedroom colonial-contemporary villa nestled in gated Lavington enclave. Private heated pool, outdoor dining gazebo with BBQ, chef on call, and manicured green lawns.',
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-villa-with-pool-and-terrace-in-front-of-the-sea-43406-large.mp4',
    thumbnailUrl: 'https://images.unsplash.com/photo-1580587771525-78b9dba3b914?auto=format&fit=crop&w=800&q=80',
    source: 'Direct',
    instantBook: true,
    isFeatured: true,
    isApprovedByAdmin: true,
    welcomeGifts: ['Mount Kenya Sparkling Wine Bottle', 'Fresh Farm Avocado & Fruit Basket', 'Complimentary Firewood Pack'],
    hostMessage: 'Karibu Lavington sanctuary! Our estate groundskeeper and chef are ready to assist you anytime.',
    ownerEmail: 'owner@airbus.ke',
    hostName: 'David Mutua',
    hostPhone: '+254 722 987 654',
    whatsapp: '254722987654',
    minNights: 2,
    views: 3120,
    likesCount: 420,
    commentsCount: 5,
    hostFollowerCount: 382,
    gradientHue: [140, 210],
    createdAt: Date.now() - 50 * 864e5,
  },
  {
    id: 's4',
    title: 'Nyali Beachfront Villa with Direct Ocean Access',
    location: 'Nyali, Mombasa',
    lat: -4.0322,
    lng: 39.7112,
    price: 18500,
    currency: 'KES',
    rating: 4.98,
    reviewsCount: 112,
    type: 'Villa',
    guests: 6,
    beds: 3,
    area: 240,
    category: 'Gold',
    status: 'live',
    features: ['WiFi', 'Swimming Pool', 'Air Conditioning', 'Beachfront', 'Kitchen', 'Terrace', 'Sea View', 'Parking'],
    highlights: ['Direct Pathway to Nyali Beach', 'Infinity Pool overlooking Indian Ocean', 'Swahili Coral Architecture & Carved Doors'],
    description: 'Sensational beachfront villa facing the turquoise waters of Mombasa Indian Ocean. Step directly onto the white sands, swim in your oceanfront infinity pool, and enjoy coastal breezes under makuti pergolas.',
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-luxury-home-with-pool-and-sea-view-43410-large.mp4',
    thumbnailUrl: 'https://images.unsplash.com/photo-1512917774080-9991f1c4c750?auto=format&fit=crop&w=800&q=80',
    source: 'Direct',
    instantBook: true,
    isFeatured: true,
    isApprovedByAdmin: true,
    isPromoted: true,
    promotedUntil: Date.now() + 12 * 864e5,
    promotionImpressions: 890,
    promotionClicks: 142,
    welcomeGifts: ['Chilled Fresh Coconut Madafu Drinks', 'Mombasa Halwa & Coastal Spice Pack', 'Complimentary Beach Towels & Snorkels'],
    hostMessage: 'Jambo and Karibu to the beach! Enjoy fresh ocean breeze and private chef assistance on request.',
    ownerEmail: 'owner@airbus.ke',
    hostName: 'David Mutua',
    hostPhone: '+254 722 987 654',
    whatsapp: '254722987654',
    minNights: 2,
    views: 4500,
    likesCount: 680,
    commentsCount: 8,
    hostFollowerCount: 382,
    gradientHue: [180, 240],
    createdAt: Date.now() - 60 * 864e5,
  },
];

const STATIC_FALLBACK_ADS: AdRequest[] = [
  {
    id: 'ad_1',
    advertiserEmail: 'guest@airbus.ke',
    stayId: 's1',
    title: 'Nairobi Airport Transfers & Chauffeur VIP',
    description: 'Mercedes E-Class & Prado airport pickups 24/7. 10% off for AirBus guests.',
    imageUrl: 'https://images.unsplash.com/photo-1549399542-7e3f8b79c341?auto=format&fit=crop&w=400&q=80',
    targetUrl: 'https://wa.me/254712345678',
    contactPhone: '+254 712 345 678',
    tag: 'Chauffeur',
    days: 5,
    totalAmount: 500,
    platformFee: 150,
    hostNet: 350,
    status: 'approved',
    startsAt: Date.now() - 864e5,
    expiresAt: Date.now() + 4 * 864e5,
    createdAt: Date.now() - 864e5,
  },
  {
    id: 'ad_2',
    advertiserEmail: 'guest@airbus.ke',
    stayId: 's4',
    title: 'Nyali Coastal Watersports & Jet Ski Hire',
    description: 'Guided dolphin tours, kitesurfing school and jet ski rentals directly off Nyali beach.',
    imageUrl: 'https://images.unsplash.com/photo-1544551763-46a013bb70d5?auto=format&fit=crop&w=400&q=80',
    targetUrl: 'https://wa.me/254700000001',
    contactPhone: '+254 700 000 001',
    tag: 'Experiences',
    days: 7,
    totalAmount: 700,
    platformFee: 210,
    hostNet: 490,
    status: 'approved',
    startsAt: Date.now() - 2 * 864e5,
    expiresAt: Date.now() + 5 * 864e5,
    createdAt: Date.now() - 2 * 864e5,
  },
  {
    id: 'ad_3',
    advertiserEmail: 'guest@airbus.ke',
    stayId: 's1',
    title: 'Westlands Organic Rooftop Brunch & Cafe',
    description: 'Fresh artisanal sourdough, espresso, and avocado toast 2 mins walk from your penthouse.',
    imageUrl: 'https://images.unsplash.com/photo-1554118811-1e0d58224f24?auto=format&fit=crop&w=400&q=80',
    targetUrl: 'https://wa.me/254712345678',
    contactPhone: '+254 712 345 678',
    tag: 'Cafe & Dining',
    days: 3,
    totalAmount: 300,
    platformFee: 90,
    hostNet: 210,
    status: 'approved',
    startsAt: Date.now() - 3600e3,
    expiresAt: Date.now() + 3 * 864e5,
    createdAt: Date.now() - 3600e3,
  },
];

export const api = {
  setActivityListener(cb: (() => void) | null) {
    apiActivityListener = cb;
  },

  setSessionExpiredListener(cb: ((slot: PortalSlot, message?: string) => void) | null) {
    sessionExpiredListener = cb;
  },

  getActivePortalSlot(endpoint?: string): PortalSlot {
    if (endpoint && endpoint.startsWith('/api/admin')) {
      return 'admin';
    }
    if (typeof window !== 'undefined' && isAdminRoute(window.location.pathname)) {
      return 'admin';
    }
    try {
      const saved = localStorage.getItem(ACTIVE_PUBLIC_PORTAL_KEY);
      if (saved === 'owner' || saved === 'guest' || saved === 'admin') return saved;
    } catch {}
    if (typeof window !== 'undefined') {
      const h = window.location.hash.slice(1);
      if (h === 'owner' || h === 'host') return 'owner';
      if (h === 'guest') return 'guest';
    }
    // Fallback if only one role token exists cleanly
    try {
      if (localStorage.getItem(TOKEN_KEYS.admin) && !localStorage.getItem(TOKEN_KEYS.guest) && !localStorage.getItem(TOKEN_KEYS.owner)) {
        return 'admin';
      }
      if (localStorage.getItem(TOKEN_KEYS.owner) && !localStorage.getItem(TOKEN_KEYS.guest)) {
        return 'owner';
      }
    } catch {}
    return 'guest';
  },

  setActivePublicPortal(portal: PortalSlot) {
    try {
      localStorage.setItem(ACTIVE_PUBLIC_PORTAL_KEY, portal);
    } catch {}
  },

  getToken(slot?: PortalSlot, endpoint?: string): string | null {
    const resolvedSlot = slot || this.getActivePortalSlot(endpoint);
    try {
      const scoped = localStorage.getItem(TOKEN_KEYS[resolvedSlot]);
      if (scoped) return scoped;
      // Non-destructive legacy fallback only if prefix matches role
      const legacy = localStorage.getItem(LEGACY_TOKEN_KEY);
      if (legacy && legacy.startsWith(`sess_${resolvedSlot}_`)) {
        localStorage.setItem(TOKEN_KEYS[resolvedSlot], legacy);
        return legacy;
      }
    } catch {}
    return null;
  },

  setToken(token: string | null, slot?: PortalSlot) {
    const resolvedSlot = slot || this.getActivePortalSlot();
    try {
      if (token) {
        localStorage.setItem(TOKEN_KEYS[resolvedSlot], token);
        localStorage.setItem(ACTIVE_PUBLIC_PORTAL_KEY, resolvedSlot);
      } else {
        localStorage.removeItem(TOKEN_KEYS[resolvedSlot]);
        if (localStorage.getItem(ACTIVE_PUBLIC_PORTAL_KEY) === resolvedSlot) {
          localStorage.removeItem(ACTIVE_PUBLIC_PORTAL_KEY);
        }
        const legacy = localStorage.getItem(LEGACY_TOKEN_KEY);
        if (legacy && legacy.startsWith(`sess_${resolvedSlot}_`)) {
          localStorage.removeItem(LEGACY_TOKEN_KEY);
        }
      }
    } catch {}
  },

  async request<T>(
    endpoint: string,
    options: RequestInit & { portalSlot?: PortalSlot } = {}
  ): Promise<T> {
    const { portalSlot: explicitSlot, ...fetchOptions } = options;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(fetchOptions.headers as Record<string, string>),
    };

    const isPublicAuthMutation =
      endpoint === '/api/auth/login' ||
      endpoint === '/api/auth/register' ||
      endpoint === '/api/auth/recovery';

    const slot = explicitSlot || this.getActivePortalSlot(endpoint);
    const token = isPublicAuthMutation ? null : this.getToken(slot, endpoint);
    if (token && !headers['Authorization']) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const isBackgroundCall =
      endpoint.includes('/api/auth/ping') ||
      endpoint.includes('/api/live/updates') ||
      endpoint.includes('silent=1');

    if (!isBackgroundCall && token && apiActivityListener) {
      try {
        apiActivityListener();
      } catch {}
    }

    const targetUrl = API_BASE_URL ? `${API_BASE_URL}${endpoint}` : endpoint;

    const isCriticalEndpoint =
      endpoint.startsWith('/api/auth/') ||
      endpoint.startsWith('/api/wallet') ||
      endpoint.startsWith('/api/payments') ||
      endpoint.startsWith('/api/subscriptions') ||
      endpoint.startsWith('/api/host/plan') ||
      endpoint.startsWith('/api/admin');

    let res: Response;
    try {
      res = await fetch(targetUrl, {
        credentials: 'same-origin',
        ...fetchOptions,
        headers,
      });
    } catch (err: any) {
      const isMutation = Boolean(fetchOptions.method && fetchOptions.method.toUpperCase() !== 'GET');
      // Never fake auth/session/wallet/mutation success on transient network loss
      if (isCriticalEndpoint || isMutation || endpoint.startsWith('/api/threads')) {
        const netErr: any = new Error('Network connection interrupted. Please try again.');
        netErr.status = 0;
        netErr.isNetworkError = true;
        throw netErr;
      }
      console.warn(`Network call failed for ${endpoint}, using resilient fallback:`, err);
      return this.getStaticFallback<T>(endpoint);
    }

    const contentType = res.headers.get('content-type') || '';
    let data: any = null;
    if (contentType.includes('application/json')) {
      data = await res.json();
    } else {
      const rawText = await res.text().catch(() => '');
      const trimmed = rawText.trim();
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        try {
          data = JSON.parse(trimmed);
        } catch {
          data = null;
        }
      }
      if (!data) {
        if (isCriticalEndpoint) {
          let message: string;
          if (res.status === 401) {
            message = 'Session expired. Please log in again.';
          } else if (isPublicAuthMutation) {
            message =
              res.status === 403
                ? 'Sign-in request was blocked before reaching the AirBus server (HTTP 403). Please refresh the page and ensure you are on the live AirBus web server.'
                : `Sign-in failed due to an unexpected server response (HTTP ${res.status}). Please refresh and try again.`;
          } else {
            message = `Server returned an unexpected response (HTTP ${res.status}). Please verify you are signed in and try again.`;
          }
          const unexpectedErr: any = new Error(message);
          unexpectedErr.status = res.status;
          throw unexpectedErr;
        }
        return this.getStaticFallback<T>(endpoint);
      }
    }
    if (!res.ok) {
      if (
        res.status === 401 &&
        token &&
        (data?.code === 'SESSION_IDLE_EXPIRED' || data?.code === 'UNAUTHENTICATED')
      ) {
        this.setToken(null, slot);
        try {
          sessionExpiredListener?.(slot, data.error);
        } catch {}
      }
      const apiErr: any = new Error(data.error || `HTTP error ${res.status}`);
      apiErr.status = res.status;
      apiErr.data = data;
      if (data.code) apiErr.code = data.code;
      if (data.updatedQuote) apiErr.updatedQuote = data.updatedQuote;
      if (data.previousTotal !== undefined) apiErr.previousTotal = data.previousTotal;
      if (data.failedAttempts !== undefined) apiErr.failedAttempts = data.failedAttempts;
      if (data.showRecovery !== undefined) apiErr.showRecovery = data.showRecovery;
      if (data.requireReset !== undefined) apiErr.requireReset = data.requireReset;
      if (data.resetPortal) apiErr.resetPortal = data.resetPortal;
      if (data.retryAfterSeconds !== undefined) apiErr.retryAfterSeconds = data.retryAfterSeconds;
      throw apiErr;
    }
    return data;
  },

  getStaticFallback<T>(endpoint: string): T {
    if (endpoint.includes('/view') || endpoint.includes('/click') || endpoint.includes('/promo-')) {
      return { recorded: true } as unknown as T;
    }
    if (endpoint.startsWith('/api/stays')) {
      return { stays: STATIC_FALLBACK_STAYS } as unknown as T;
    }
    if (endpoint.startsWith('/api/ads')) {
      return { ads: STATIC_FALLBACK_ADS } as unknown as T;
    }
    if (endpoint.startsWith('/api/host/plan')) {
      return {
        plan: {
          tier: 'Diamond',
          status: 'active',
          expiresAt: Date.now() + 28 * 864e5,
          graceExpiresAt: Date.now() + 30 * 864e5,
          hasPaidSubscription: true,
        },
        wallet: 14500,
        availablePlans: {
          Silver: { p: 1000, l: 3, name: 'Silver' },
          Diamond: { p: 2500, l: 10, name: 'Diamond' },
          Gold: { p: 5000, l: 50, name: 'Gold' },
        },
      } as unknown as T;
    }
    if (endpoint.startsWith('/api/wallet')) {
      return {
        wallet: { email: 'owner@airbus.ke', balance: 14500, holdBalance: 0, lifetimeEarnings: 21000, lifetimeSpent: 6500, updatedAt: Date.now() },
        ledger: [],
      } as unknown as T;
    }
    if (endpoint.startsWith('/api/bookings')) {
      return { bookings: [] } as unknown as T;
    }
    if (endpoint.startsWith('/api/threads')) {
      return { threads: [] } as unknown as T;
    }
    if (endpoint.startsWith('/api/wishlist')) {
      return { wishlist: ['s1', 's4'], stays: STATIC_FALLBACK_STAYS.slice(0, 2) } as unknown as T;
    }
    if (endpoint.startsWith('/api/notifications')) {
      return {
        notifications: [
          {
            id: 'notif_welcome',
            userEmail: 'guest@airbus.ke',
            title: 'Welcome to AirBus 🚀',
            message: 'Discover high-definition video stays across Nairobi and the Kenyan coast with direct booking and zero fees.',
            read: false,
            link: '/#home',
            type: 'system',
            createdAt: Date.now(),
          },
        ],
        unreadCount: 1,
      } as unknown as T;
    }
    if (endpoint.startsWith('/api/settings')) {
      return {
        settings: {
          adPricePerDay: 100,
          adPlatformFeePercent: 30,
          maxAdSlotsPerPost: 5,
          referralCommissionPercent: 10,
          referralDurationDays: 365,
          minWithdrawalKes: 500,
          planPrices: { Silver: 1000, Diamond: 2500, Gold: 5000 },
          currencyRates: { KES: 1, USD: 0.0077, EUR: 0.0071 },
          contentPolicies: { maxDescriptionChars: 300, maxPostImages: 10, maxShortSeconds: 60, maxVideoSeconds: 1800 },
        },
      } as unknown as T;
    }
    if (endpoint.includes('/dormant-owners') || endpoint.includes('/delist') || endpoint.includes('/relist')) {
      return {
        success: true,
        dormantOwners: [
          {
            name: 'Kariuki Evans',
            email: 'dormant_host@airbus.ke',
            tier: 'Silver',
            lastExpiryDate: Date.now() - 95 * 864e5,
            daysInactive: 95,
            listingCount: 2,
            isDelisted: false,
          },
        ],
      } as unknown as T;
    }
    return {} as T;
  },

  // Auth (Admin Email Login + Isolated Guest/Host Portal Login & Sign-Up)
  async login(
    email: string,
    password: string
  ): Promise<{ user: User; token: string; session?: { portal: string; role: string; idleTimeoutMs: number } }> {
    const data = await this.request<{
      user: User;
      token: string;
      session?: { portal: string; role: string; idleTimeoutMs: number };
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    const slot: PortalSlot = data.user.role === 'admin' ? 'admin' : data.user.role === 'owner' ? 'owner' : 'guest';
    this.setToken(data.token, slot);
    return data;
  },

  async loginPortal(
    portal: 'guest' | 'owner',
    username: string,
    password: string
  ): Promise<{ user: User; token: string; session?: { portal: string; role: string; idleTimeoutMs: number } }> {
    const data = await this.request<{
      user: User;
      token: string;
      session?: { portal: string; role: string; idleTimeoutMs: number };
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ portal, username, password }),
    });
    this.setToken(data.token, portal);
    return data;
  },

  async register(userData: any): Promise<{ user: User; token: string }> {
    const data = await this.request<{ user: User; token: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(userData),
    });
    const slot: PortalSlot = data.user.role === 'admin' ? 'admin' : data.user.role === 'owner' ? 'owner' : 'guest';
    this.setToken(data.token, slot);
    return data;
  },

  async registerPortal(data: {
    portal: 'guest' | 'owner';
    username: string;
    password: string;
    referredByCode?: string;
  }): Promise<{ user: User; token: string }> {
    const res = await this.request<{ user: User; token: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    this.setToken(res.token, data.portal);
    return res;
  },

  async recoverCredential(data: {
    portal: 'guest' | 'owner';
    mode: 'password' | 'username';
    currentUsername?: string;
    newPassword?: string;
    currentPassword?: string;
    newUsername?: string;
  }): Promise<{ user: User; token: string; message: string }> {
    const res = await this.request<{ user: User; token: string; message: string }>('/api/auth/recovery', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    this.setToken(res.token, data.portal);
    return res;
  },

  async requestPasswordReset(data: {
    identifier: string;
    portal?: 'guest' | 'owner' | 'email';
  }): Promise<{
    requested: boolean;
    expiresInMinutes: number;
    requiresResetFlow: boolean;
    resetToken?: string;
    userEmail?: string;
  }> {
    return this.request('/api/auth/password-reset/request', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async confirmPasswordReset(data: {
    token: string;
    newPassword: string;
  }): Promise<{ user: User; token: string; message: string }> {
    const res = await this.request<{ user: User; token: string; message: string }>('/api/auth/password-reset/confirm', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    const slot: PortalSlot =
      res.user.role === 'admin' ? 'admin' : res.user.role === 'owner' ? 'owner' : 'guest';
    this.setToken(res.token, slot);
    return res;
  },

  async logoutSession(slot?: PortalSlot): Promise<void> {
    const targetSlot = slot || this.getActivePortalSlot();
    const token = this.getToken(targetSlot);
    if (token) {
      try {
        const targetUrl = API_BASE_URL ? `${API_BASE_URL}/api/auth/logout` : '/api/auth/logout';
        await fetch(targetUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
        });
      } catch {
        // Ignore logout network error
      }
    }
    this.logout(targetSlot);
  },

  async getMe(silent = false, slot?: PortalSlot): Promise<{
    user: User;
    session?: {
      portal: string;
      role: string;
      lastActiveAt: number;
      idleTimeoutMs: number;
      idleRemainingMs: number;
    };
    walletBalance?: number;
    hostPlan?: HostPlanStatus;
  }> {
    return this.request(`/api/auth/me${silent ? '?silent=1' : ''}`, { portalSlot: slot });
  },

  async pingSession(slot?: PortalSlot): Promise<{
    ok: boolean;
    lastActiveAt: number;
    idleTimeoutMs: number;
    idleRemainingMs: number;
  }> {
    const resolvedSlot = slot || this.getActivePortalSlot();
    const token = this.getToken(resolvedSlot);
    const targetUrl = API_BASE_URL ? `${API_BASE_URL}/api/auth/ping` : '/api/auth/ping';
    const res = await fetch(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    const data = await res.json();
    if (!res.ok) {
      if (res.status === 401 && data?.code === 'SESSION_IDLE_EXPIRED' && token) {
        this.setToken(null, resolvedSlot);
        try {
          sessionExpiredListener?.(resolvedSlot, data.error);
        } catch {}
      }
      const err: any = new Error(data.error || 'Session ping failed.');
      err.status = res.status;
      err.code = data.code;
      throw err;
    }
    return data;
  },

  async updateProfile(profileData: any): Promise<{ user: User }> {
    return this.request<{ user: User }>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(profileData),
    });
  },

  async updateLanguagePreference(language: string, slot?: PortalSlot): Promise<{ user: User; preferredLanguage: string }> {
    return this.request<{ user: User; preferredLanguage: string }>('/api/preferences/language', {
      method: 'PUT',
      portalSlot: slot,
      body: JSON.stringify({ language }),
    });
  },

  async changePassword(passwords: { currentPassword: string; newPassword: string }): Promise<{ success: boolean; message: string }> {
    return this.request<{ success: boolean; message: string }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(passwords),
    });
  },

  async changeAdminCredentials(data: {
    currentPassword: string;
    newPassword?: string;
    newName?: string;
    newEmail?: string;
  }): Promise<{ user: User; token: string; message: string }> {
    const res = await this.request<{ user: User; token: string; message: string }>('/api/admin/change-credentials', {
      method: 'POST',
      portalSlot: 'admin',
      body: JSON.stringify(data),
    });
    if (res.token) {
      this.setToken(res.token, 'admin');
    }
    return res;
  },

  async restoreAdminFactorySettings(data: {
    adminPassword: string;
    scope?: 'admin_only' | 'full_factory';
  }): Promise<{
    message: string;
    user: User;
    token?: string;
    scope: 'admin_only' | 'full_factory';
    settings: PlatformSettings;
    adminWalletBalance: number;
    counts: any;
    reconciliation: any;
  }> {
    const res = await this.request<{
      message: string;
      user: User;
      token?: string;
      scope: 'admin_only' | 'full_factory';
      settings: PlatformSettings;
      adminWalletBalance: number;
      counts: any;
      reconciliation: any;
    }>('/api/admin/factory-reset', {
      method: 'POST',
      portalSlot: 'admin',
      body: JSON.stringify(data),
    });
    if (res.token) {
      this.setToken(res.token, 'admin');
    }
    return res;
  },

  logout(slot?: PortalSlot) {
    this.setToken(null, slot);
  },

  // Stays
  async getStays(params: Record<string, any> = {}): Promise<{
    stays: Stay[];
    nextCursor?: string | null;
    hasMore?: boolean;
    totalCount?: number;
  }> {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') {
        if (Array.isArray(v)) {
          v.forEach(val => query.append(k, val));
        } else {
          query.set(k, String(v));
        }
      }
    });
    const qs = query.toString();
    return this.request(`/api/stays${qs ? `?${qs}` : ''}`);
  },

  async getMyStays(slot?: PortalSlot): Promise<{ stays: Stay[] }> {
    return this.request<{ stays: Stay[] }>('/api/stays/my-submissions', { portalSlot: slot });
  },

  async getStayDrafts(slot?: PortalSlot): Promise<{ drafts: Stay[] }> {
    return this.request<{ drafts: Stay[] }>('/api/stays/drafts', { portalSlot: slot });
  },

  async saveStayDraft(
    draft: Partial<Stay> & Record<string, any>,
    slot?: PortalSlot
  ): Promise<{ draft: Stay }> {
    if (draft.id && draft.id.startsWith('draft_')) {
      return this.request<{ draft: Stay }>(`/api/stays/drafts/${encodeURIComponent(draft.id)}`, {
        method: 'PATCH',
        portalSlot: slot,
        body: JSON.stringify(draft),
      });
    }
    return this.request<{ draft: Stay }>('/api/stays/drafts', {
      method: 'POST',
      portalSlot: slot,
      body: JSON.stringify(draft),
    });
  },

  async deleteStayDraft(id: string, slot?: PortalSlot): Promise<{ deleted: boolean; id: string }> {
    return this.request<{ deleted: boolean; id: string }>(`/api/stays/drafts/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      portalSlot: slot,
    });
  },

  async submitStayDraft(
    id: string,
    updates?: Partial<Stay> & Record<string, any>,
    slot?: PortalSlot
  ): Promise<{ stay: Stay; message: string }> {
    return this.request<{ stay: Stay; message: string }>(`/api/stays/drafts/${encodeURIComponent(id)}/submit`, {
      method: 'POST',
      portalSlot: slot,
      body: JSON.stringify(updates || {}),
    });
  },

  async resubmitStay(
    id: string,
    updates: Partial<Stay> & Record<string, any>
  ): Promise<{ stay: Stay; message: string }> {
    return this.request<{ stay: Stay; message: string }>(`/api/stays/${encodeURIComponent(id)}/resubmit`, {
      method: 'POST',
      body: JSON.stringify(updates),
    });
  },

  async uploadMediaWithProgress(
    file: File | Blob,
    kind: 'photo' | 'video',
    filename?: string,
    onProgress?: (pct: number) => void
  ): Promise<{
    id?: string;
    url: string;
    posterUrl?: string;
    status?: string;
    duration?: number;
    width?: number;
    height?: number;
    mediaAsset?: MediaAsset;
    kind: 'photo' | 'video';
    bytes: number;
    mime: string;
  }> {
    const token = this.getToken();
    const sessionId =
      typeof window !== 'undefined'
        ? window.localStorage.getItem('trip_dating_session_id') ||
          window.localStorage.getItem('airbus_dating_session_id') ||
          ''
        : '';
    const resolvedName =
      filename || (file instanceof File ? file.name : `${kind}.${kind === 'video' ? 'mp4' : 'jpg'}`);
    const resolvedMime = file.type || (kind === 'video' ? 'video/mp4' : 'image/jpeg');

    const CHUNK_THRESHOLD = 4 * 1024 * 1024;
    if (kind === 'video' && file.size > CHUNK_THRESHOLD) {
      const initUrl = API_BASE_URL ? `${API_BASE_URL}/api/uploads/media/init` : '/api/uploads/media/init';
      const initRes = await fetch(initUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(sessionId ? { 'x-client-session': sessionId } : {}),
        },
        body: JSON.stringify({
          filename: resolvedName,
          mime: resolvedMime,
          size: file.size,
          kind,
        }),
      });
      const initData = await initRes.json().catch(() => ({}));
      if (!initRes.ok || !initData.uploadId) {
        throw new Error(initData.error || `Failed to initialize video upload (${initRes.status})`);
      }

      const chunkSize = Number(initData.chunkSize || 4 * 1024 * 1024);
      const totalChunks = Math.ceil(file.size / chunkSize);

      for (let idx = 0; idx < totalChunks; idx++) {
        const start = idx * chunkSize;
        const end = Math.min(file.size, start + chunkSize);
        const slice = file.slice(start, end);
        let attempt = 0;
        let uploadedChunk = false;
        while (attempt < 3 && !uploadedChunk) {
          attempt++;
          try {
            const chunkUrl = API_BASE_URL
              ? `${API_BASE_URL}/api/uploads/media/chunk/${encodeURIComponent(initData.uploadId)}?index=${idx}`
              : `/api/uploads/media/chunk/${encodeURIComponent(initData.uploadId)}?index=${idx}`;
            const chunkRes = await fetch(chunkUrl, {
              method: 'PUT',
              headers: {
                'Content-Type': 'application/octet-stream',
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
                ...(sessionId ? { 'x-client-session': sessionId } : {}),
              },
              body: slice,
            });
            if (!chunkRes.ok) {
              const errBody = await chunkRes.json().catch(() => ({}));
              throw new Error(errBody.error || `Chunk ${idx + 1} upload failed (${chunkRes.status})`);
            }
            uploadedChunk = true;
            onProgress?.(Math.min(92, Math.round(((idx + 1) / totalChunks) * 90)));
          } catch (err) {
            if (attempt >= 3) throw err;
            await new Promise(r => setTimeout(r, 400 * attempt));
          }
        }
      }

      onProgress?.(94);
      const completeUrl = API_BASE_URL
        ? `${API_BASE_URL}/api/uploads/media/complete/${encodeURIComponent(initData.uploadId)}`
        : `/api/uploads/media/complete/${encodeURIComponent(initData.uploadId)}`;
      const completeRes = await fetch(completeUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(sessionId ? { 'x-client-session': sessionId } : {}),
        },
        body: JSON.stringify({}),
      });
      const completeData = await completeRes.json().catch(() => ({}));
      if (!completeRes.ok || !completeData.url) {
        throw new Error(completeData.error || `Video processing failed (${completeRes.status})`);
      }
      onProgress?.(100);
      return completeData;
    }

    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const targetUrl = API_BASE_URL ? `${API_BASE_URL}/api/uploads/media` : '/api/uploads/media';

      xhr.open('POST', targetUrl, true);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.setRequestHeader('x-file-mime', resolvedMime);
      xhr.setRequestHeader('x-file-name', encodeURIComponent(resolvedName));
      xhr.setRequestHeader('x-media-kind', kind);
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      if (sessionId) xhr.setRequestHeader('x-client-session', sessionId);

      xhr.upload.onprogress = e => {
        if (e.lengthComputable && onProgress) {
          onProgress(Math.min(kind === 'video' ? 92 : 99, Math.round((e.loaded / e.total) * 100)));
        }
      };

      xhr.onload = () => {
        try {
          const data = JSON.parse(xhr.responseText || '{}');
          if (xhr.status >= 200 && xhr.status < 300 && data.url) {
            onProgress?.(100);
            resolve(data);
          } else {
            reject(new Error(data.error || `Upload failed (${xhr.status})`));
          }
        } catch {
          reject(new Error(`Upload failed (${xhr.status})`));
        }
      };

      xhr.onerror = () => reject(new Error('Network error while uploading media. Please retry.'));
      xhr.send(file);
    });
  },

  async getMediaAsset(id: string): Promise<{ media: MediaAsset }> {
    return this.request<{ media: MediaAsset }>(`/api/media/${encodeURIComponent(id)}`);
  },

  async cleanupUploadedMedia(urls: string[]): Promise<{ removed: number }> {
    const clean = urls.filter(u => typeof u === 'string' && u.startsWith('/uploads/'));
    if (clean.length === 0) return { removed: 0 };
    return this.request<{ removed: number }>('/api/uploads/cleanup', {
      method: 'POST',
      body: JSON.stringify({ urls: clean }),
    });
  },

  async getStay(id: string): Promise<{ stay: Stay }> {
    return this.request<{ stay: Stay }>(`/api/stays/${id}`);
  },

  async checkStayLive(id: string): Promise<{
    exists: boolean;
    id?: string;
    title?: string;
    status?: string;
    publishState?: string;
    published_at?: number | null;
    approved_by?: string | null;
    ownerPlanActive?: boolean;
    collections?: string[];
    inPublicFeed: boolean;
    feedRank?: number | null;
    reasons: string[];
  }> {
    return this.request(`/api/stays/check-live/${encodeURIComponent(id)}`);
  },

  async incrementViews(id: string, sessionId?: string): Promise<{ views: number; counted?: boolean }> {
    return this.request<{ views: number; counted?: boolean }>(`/api/stays/${id}/view`, {
      method: 'POST',
      body: JSON.stringify({ sessionId: sessionId || getViewSessionId() }),
    });
  },

  async recordStayView(id: string, sessionId?: string): Promise<{ views: number; counted?: boolean }> {
    return this.incrementViews(id, sessionId);
  },

  async toggleLikeStay(id: string): Promise<{ likesCount: number; isLiked: boolean; liked: boolean }> {
    const res = await this.request<{ likesCount: number; isLiked: boolean }>(`/api/listings/${encodeURIComponent(id)}/like`, {
      method: 'POST',
    });
    return { ...res, liked: res.isLiked };
  },

  async toggleFollowHost(hostEmail: string): Promise<{ followerCount: number; isFollowing: boolean }> {
    return this.request<{ followerCount: number; isFollowing: boolean }>(
      `/api/hosts/${encodeURIComponent(hostEmail)}/follow`,
      { method: 'POST' }
    );
  },

  async getComments(stayId: string): Promise<{ comments: VideoComment[] }> {
    return this.request<{ comments: VideoComment[] }>(`/api/stays/${stayId}/comments`);
  },

  async addStayComment(stayId: string, text: string): Promise<{ comment: VideoComment; comments: VideoComment[] }> {
    return this.request<{ comment: VideoComment; comments: VideoComment[] }>(`/api/stays/${stayId}/comments`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
  },

  async addComment(stayId: string, text: string): Promise<{ comment: VideoComment; comments: VideoComment[] }> {
    return this.addStayComment(stayId, text);
  },

  async addCommentReply(
    stayId: string,
    commentId: string,
    text: string
  ): Promise<{ reply: VideoCommentReply; comments: VideoComment[] }> {
    return this.request<{ reply: VideoCommentReply; comments: VideoComment[] }>(
      `/api/stays/${stayId}/comments/${commentId}/reply`,
      {
        method: 'POST',
        body: JSON.stringify({ text }),
      }
    );
  },

  async askAirBusAI(stayId: string, question: string): Promise<{ answer: string }> {
    return this.request<{ answer: string }>('/api/ai/ask-stay', {
      method: 'POST',
      body: JSON.stringify({ stayId, question }),
    });
  },

  async askStayAi(stayId: string, question: string): Promise<{ answer: string }> {
    return this.askAirBusAI(stayId, question);
  },

  async createStay(stay: Partial<Stay>): Promise<{ stay: Stay }> {
    return this.request<{ stay: Stay }>('/api/stays', {
      method: 'POST',
      body: JSON.stringify(stay),
    });
  },

  async approveStayByAdmin(id: string): Promise<{ stay: Stay }> {
    return this.request<{ stay: Stay }>(`/api/admin/stays/${id}/approve`, {
      method: 'POST',
    });
  },

  async updateStay(id: string, updates: Partial<Stay>): Promise<{ stay: Stay }> {
    return this.request<{ stay: Stay }>(`/api/stays/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    });
  },

  async deleteStay(id: string): Promise<{ success: boolean }> {
    return this.request<{ success: boolean }>(`/api/stays/${id}`, {
      method: 'DELETE',
    });
  },

  // Quotes & Bookings
  async calculateQuote(params: {
    stayId: string;
    checkIn?: string;
    checkOut?: string;
    paymentType?: 'full' | 'instalments';
    instalmentCount?: number;
  }): Promise<{ quote: PriceQuote }> {
    return this.request<{ quote: PriceQuote }>('/api/quotes', {
      method: 'POST',
      body: JSON.stringify(params),
    });
  },

  async getBookings(slot?: PortalSlot): Promise<{ bookings: Booking[] }> {
    return this.request<{ bookings: Booking[] }>('/api/bookings', { portalSlot: slot });
  },

  async checkUpcomingCheckinReminders(): Promise<{
    upcomingReminders: Array<{
      booking: Booking;
      stay: Stay;
      hoursUntilCheckIn: number;
      isWithin24Hours: boolean;
    }>;
  }> {
    return this.request('/api/bookings/check-reminders');
  },

  async createBooking(bookingData: {
    stayId: string;
    checkIn: string;
    checkOut: string;
    guests: number;
    note?: string;
    selectedGifts?: string[];
    quoteId?: string;
    expectedTotal?: number;
    [key: string]: any;
  }): Promise<{ booking: Booking; quote?: PriceQuote }> {
    return this.request<{ booking: Booking; quote?: PriceQuote }>('/api/bookings', {
      method: 'POST',
      body: JSON.stringify(bookingData),
    });
  },

  async updateBookingStatus(id: string, status: Booking['status']): Promise<{ booking: Booking }> {
    return this.request<{ booking: Booking }>(`/api/bookings/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },

  // Threads & Negotiations
  async getThreads(slot?: PortalSlot): Promise<{ threads: ChatThread[] }> {
    return this.request<{ threads: ChatThread[] }>('/api/threads', { portalSlot: slot });
  },

  async getMissedChatEvents(
    sinceTs: number
  ): Promise<{
    events: Array<{
      id: string;
      kind: 'chat_message' | 'thread_update';
      thread: ChatThread;
      message?: ChatMessage;
      negotiation?: NegotiationRecord;
      ts: number;
    }>;
  }> {
    return this.request(`/api/threads/missed?since=${encodeURIComponent(String(sinceTs || 0))}`);
  },

  async getThread(id: string, guestEmail?: string): Promise<{ thread: ChatThread }> {
    const qs = guestEmail ? `?guestEmail=${encodeURIComponent(guestEmail)}` : '';
    return this.request<{ thread: ChatThread }>(`/api/threads/${encodeURIComponent(id)}${qs}`);
  },

  async markThreadRead(id: string): Promise<{ thread: ChatThread }> {
    return this.request<{ thread: ChatThread }>(`/api/threads/${encodeURIComponent(id)}/read`, {
      method: 'POST',
    });
  },

  async sendMessage(
    id: string,
    message: {
      type: 'text' | 'offer' | 'counter';
      text?: string;
      amount?: number;
      checkIn?: string;
      checkOut?: string;
      guestEmail?: string;
      idempotencyKey?: string;
    }
  ): Promise<{ thread: ChatThread; message?: ChatMessage; negotiation?: NegotiationRecord }> {
    return this.request<{ thread: ChatThread; message?: ChatMessage; negotiation?: NegotiationRecord }>(
      `/api/threads/${encodeURIComponent(id)}/message`,
      {
        method: 'POST',
        body: JSON.stringify(message),
      }
    );
  },

  async replyOffer(
    id: string,
    action: 'accept' | 'decline' | 'withdraw' | 'counter',
    opts?: {
      counterAmount?: number;
      note?: string;
      checkIn?: string;
      checkOut?: string;
      negotiationId?: string;
      idempotencyKey?: string;
    }
  ): Promise<{
    thread: ChatThread;
    message?: ChatMessage;
    negotiation?: NegotiationRecord;
    quote?: PriceQuote;
  }> {
    return this.request(`/api/threads/${encodeURIComponent(id)}/reply`, {
      method: 'POST',
      body: JSON.stringify({ action, ...(opts || {}) }),
    });
  },

  // Reviews
  async getReviews(stayId: string): Promise<{ reviews: Review[] }> {
    return this.request<{ reviews: Review[] }>(`/api/reviews/${stayId}`);
  },

  async createReview(reviewData: {
    stayId: string;
    rating: number;
    comment: string;
  }): Promise<{ review: Review }> {
    return this.request<{ review: Review }>('/api/reviews', {
      method: 'POST',
      body: JSON.stringify(reviewData),
    });
  },

  // Host Plan & Wallet
  async getHostPlan(slot?: PortalSlot): Promise<{
    plan: HostPlanStatus;
    wallet: number;
    availablePlans: Record<string, { p: number; l: number; name: string }>;
  }> {
    return this.request('/api/host/plan', { portalSlot: slot });
  },

  // Payments (Ledger & Audit)
  async getPaymentRecords(
    filter?: {
      status?: string;
      type?: string;
      method?: string;
      search?: string;
    },
    slot?: PortalSlot
  ): Promise<{ payments: PaymentRecord[]; count: number; pendingCount?: number }> {
    const params = new URLSearchParams();
    if (filter?.status && filter.status !== 'all') params.set('status', filter.status);
    if (filter?.type && filter.type !== 'all') params.set('type', filter.type);
    if (filter?.method && filter.method !== 'all') params.set('method', filter.method);
    if (filter?.search) params.set('search', filter.search);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return this.request<{ payments: PaymentRecord[]; count: number; pendingCount?: number }>(`/api/payments${qs}`, {
      portalSlot: slot,
    });
  },

  async payWithWallet(data: {
    type: PaymentRecordType;
    amountSc: number;
    referenceId: string;
    planTier?: string;
    durationDays?: number;
    period?: 'monthly' | 'annual';
    note?: string;
  }): Promise<{ payment: PaymentRecord; userTx: WalletTransaction; adminTx: WalletTransaction }> {
    return this.request('/api/payments/wallet', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async submitMpesaPayment(data: {
    type: PaymentRecordType;
    amountKes: number;
    mpesaCode: string;
    referenceId: string;
    planTier?: string;
    durationDays?: number;
    period?: 'monthly' | 'annual';
  }): Promise<{ payment: PaymentRecord }> {
    return this.request('/api/payments/mpesa', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async approvePayment(
    paymentId: string,
    idempotencyKey?: string
  ): Promise<{
    payment: PaymentRecord;
    userWalletBalance?: number;
    adminWalletBalance?: number;
    counts?: {
      total: number;
      pending: number;
      approved: number;
      declined: number;
      rejected: number;
      refunded: number;
      pendingDeposits: number;
      pendingTotalKes: number;
      approvedTotalKes: number;
    };
  }> {
    return this.request(`/api/admin/payments/${paymentId}/approve`, {
      method: 'POST',
      portalSlot: 'admin',
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
      body: JSON.stringify({ idempotencyKey }),
    });
  },

  async getAdminPayments(params?: {
    status?: string;
    type?: string;
    method?: string;
    search?: string;
    code?: string;
    dateFrom?: string;
    dateTo?: string;
    minAmount?: number;
    maxAmount?: number;
    page?: number;
    limit?: number;
  }): Promise<{
    payments: PaymentRecord[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    counts: {
      total: number;
      pending: number;
      approved: number;
      declined: number;
      rejected: number;
      refunded: number;
      pendingDeposits: number;
      pendingTotalKes: number;
      approvedTotalKes: number;
    };
  }> {
    const sp = new URLSearchParams();
    if (params?.status && params.status !== 'all') sp.set('status', params.status);
    if (params?.type && params.type !== 'all') sp.set('type', params.type);
    if (params?.method && params.method !== 'all') sp.set('method', params.method);
    if (params?.search) sp.set('search', params.search);
    if (params?.code) sp.set('code', params.code);
    if (params?.dateFrom) sp.set('dateFrom', params.dateFrom);
    if (params?.dateTo) sp.set('dateTo', params.dateTo);
    if (params?.minAmount !== undefined && Number.isFinite(params.minAmount) && params.minAmount > 0) {
      sp.set('minAmount', String(params.minAmount));
    }
    if (params?.maxAmount !== undefined && Number.isFinite(params.maxAmount) && params.maxAmount > 0) {
      sp.set('maxAmount', String(params.maxAmount));
    }
    if (params?.page) sp.set('page', String(params.page));
    if (params?.limit) sp.set('limit', String(params.limit));
    const qs = sp.toString() ? `?${sp.toString()}` : '';
    return this.request(`/api/admin/payments${qs}`, { portalSlot: 'admin' });
  },

  async getAdminPaymentCounts(): Promise<{
    total: number;
    pending: number;
    approved: number;
    declined: number;
    rejected: number;
    refunded: number;
    pendingDeposits: number;
    pendingTotalKes: number;
    approvedTotalKes: number;
  }> {
    return this.request('/api/admin/payments/counts', { portalSlot: 'admin' });
  },

  async declineAdminPayment(
    paymentId: string,
    reason: string
  ): Promise<{
    payment: PaymentRecord;
    counts?: {
      total: number;
      pending: number;
      approved: number;
      declined: number;
      rejected: number;
      refunded: number;
      pendingDeposits: number;
      pendingTotalKes: number;
      approvedTotalKes: number;
    };
  }> {
    return this.request(`/api/admin/payments/${paymentId}/decline`, {
      method: 'POST',
      portalSlot: 'admin',
      body: JSON.stringify({ reason }),
    });
  },

  async refundAdminPayment(
    paymentId: string,
    payload: { amount: number; reason: string; adminPassword: string; idempotencyKey?: string }
  ): Promise<{
    payment: PaymentRecord;
    refundAmount: number;
    refundReference: string;
    counts?: {
      total: number;
      pending: number;
      approved: number;
      declined: number;
      rejected: number;
      refunded: number;
      pendingDeposits: number;
      pendingTotalKes: number;
      approvedTotalKes: number;
    };
  }> {
    return this.request(`/api/admin/payments/${paymentId}/refund`, {
      method: 'POST',
      portalSlot: 'admin',
      headers: payload.idempotencyKey ? { 'Idempotency-Key': payload.idempotencyKey } : undefined,
      body: JSON.stringify(payload),
    });
  },

  async getAdminPaymentsAudit(params?: {
    q?: string;
    type?: string;
    purpose?: string;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  }): Promise<{
    entries: Array<{
      id: string;
      type: string;
      fromWallet: string;
      toWallet: string;
      amount: number;
      paymentCode: string;
      purpose: string;
      purposeLabel: string;
      depositorName: string;
      depositorRole: string;
      approvingAdmin: string;
      relatedPaymentId: string | null;
      paymentStatus: string | null;
      description: string;
      timestampUtc: number;
      timestampUtcIso: string;
      timestampEat: string;
      eatDayKey: string;
    }>;
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    reconciliation: any;
  }> {
    const sp = new URLSearchParams();
    if (params?.q) sp.set('q', params.q);
    if (params?.type && params.type !== 'ALL') sp.set('type', params.type);
    if (params?.purpose && params.purpose !== 'ALL') sp.set('purpose', params.purpose);
    if (params?.from) sp.set('from', params.from);
    if (params?.to) sp.set('to', params.to);
    if (params?.page) sp.set('page', String(params.page));
    if (params?.limit) sp.set('limit', String(params.limit));
    const qs = sp.toString() ? `?${sp.toString()}` : '';
    return this.request(`/api/admin/payments/audit${qs}`, { portalSlot: 'admin' });
  },

  async exportAdminPaymentsAuditCsv(params?: {
    q?: string;
    type?: string;
    purpose?: string;
    from?: string;
    to?: string;
  }): Promise<string> {
    const sp = new URLSearchParams();
    if (params?.q) sp.set('q', params.q);
    if (params?.type && params.type !== 'ALL') sp.set('type', params.type);
    if (params?.purpose && params.purpose !== 'ALL') sp.set('purpose', params.purpose);
    if (params?.from) sp.set('from', params.from);
    if (params?.to) sp.set('to', params.to);
    const qs = sp.toString() ? `?${sp.toString()}` : '';
    const token = this.getToken('admin', '/api/admin/payments/audit/export');
    const res = await fetch(`${API_BASE_URL || ''}/api/admin/payments/audit/export${qs}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('Could not export Payments & Ledger Audit CSV.');
    return res.text();
  },

  async getAdminPaymentReconciliation(): Promise<{
    timestamp: number;
    totalWallets: number;
    mismatches: number;
    userWalletsSum: number;
    adminBalance: number;
    approvedDepositsCount: number;
    missingDepositLedgerCount: number;
    orphanDepositLedgerCount: number;
    missingDepositLedgerPaymentIds: string[];
    orphanDepositLedgerIds: string[];
    outboxPendingCount: number;
    totalAnomalies: number;
    wallets: Array<{
      email: string;
      storedBalance: number;
      ledgerBalance: number;
      difference: number;
      isMatched: boolean;
    }>;
  }> {
    return this.request('/api/admin/payments/reconciliation', { portalSlot: 'admin' });
  },

  async repairAdminPaymentReconciliation(): Promise<{
    repairedCount: number;
    actions: string[];
    reconciliation: any;
  }> {
    return this.request('/api/admin/payments/reconciliation/repair', {
      method: 'POST',
      portalSlot: 'admin',
      body: JSON.stringify({}),
    });
  },

  async getWalletReconciliation(): Promise<{
    timestamp: number;
    totalWallets: number;
    mismatches: number;
    userWalletsSum: number;
    adminBalance: number;
    wallets: Array<{
      email: string;
      storedBalance: number;
      ledgerBalance: number;
      difference: number;
      isMatched: boolean;
    }>;
  }> {
    return this.request('/api/admin/wallet/reconciliation');
  },

  async getAdminIncomeReport(): Promise<{
    tripDating: number;
    advertsRetained: number;
    subscriptions: number;
    promotions?: number;
    airbusPlus?: number;
    other: number;
    totalRevenue: number;
  }> {
    return this.request('/api/admin/wallet/income-report');
  },

  async getAdminWalletSummary(fiscalYear?: number): Promise<{
    currentEatYear: number;
    selectedFiscalYear: number;
    adminWalletBalance: number;
    revenueBalance?: number;
    serviceRevenueBalance?: number;
    depositsExcludedFromRevenue?: number;
    carryForwardBalance: number;
    yearToDate: {
      fiscalYear: number;
      approvedDeposits: number;
      serviceRevenue: number;
      revenueNet?: number;
      totalCredits: number;
      specialRefunds: number;
      netReported: number;
      transactionCount: number;
    };
    lifetime: {
      totalCredits: number;
      serviceRevenue?: number;
      serviceRevenueNet?: number;
      approvedDeposits?: number;
      totalSpecialRefunds: number;
      reconciledNet: number;
      transactionCount: number;
    };
    reconciliation: {
      mismatches: number;
      userWalletsSum: number;
      adminBalance: number;
    };
    archivesCount: number;
  }> {
    const qs = fiscalYear ? `?fiscalYear=${encodeURIComponent(String(fiscalYear))}` : '';
    return this.request(`/api/admin/wallet/summary${qs}`);
  },

  async getAdminWalletLedger(params?: {
    q?: string;
    purpose?: string;
    role?: string;
    sourceKind?: string;
    fiscalYear?: number;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  }): Promise<{
    entries: import('./types').AdminWalletEntry[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }> {
    const sp = new URLSearchParams();
    if (params?.q) sp.set('q', params.q);
    if (params?.purpose && params.purpose !== 'ALL') sp.set('purpose', params.purpose);
    if (params?.role && params.role !== 'ALL') sp.set('role', params.role);
    if (params?.sourceKind && params.sourceKind !== 'ALL') sp.set('sourceKind', params.sourceKind);
    if (params?.fiscalYear) sp.set('fiscalYear', String(params.fiscalYear));
    if (params?.from) sp.set('from', params.from);
    if (params?.to) sp.set('to', params.to);
    if (params?.page) sp.set('page', String(params.page));
    if (params?.limit) sp.set('limit', String(params.limit));
    const qs = sp.toString() ? `?${sp.toString()}` : '';
    return this.request(`/api/admin/wallet/ledger${qs}`);
  },

  async getAdminWalletTotals(params?: {
    granularity?: 'hour' | 'day' | 'month' | 'year';
    from?: string;
    to?: string;
    fiscalYear?: number;
  }): Promise<{
    granularity: 'hour' | 'day' | 'month' | 'year';
    timezone: string;
    periods: import('./types').AdminWalletRollupBucket[];
  }> {
    const sp = new URLSearchParams();
    if (params?.granularity) sp.set('granularity', params.granularity);
    if (params?.from) sp.set('from', params.from);
    if (params?.to) sp.set('to', params.to);
    if (params?.fiscalYear) sp.set('fiscalYear', String(params.fiscalYear));
    const qs = sp.toString() ? `?${sp.toString()}` : '';
    return this.request(`/api/admin/wallet/totals${qs}`);
  },

  async getAdminWalletBreakdown(params?: {
    from?: string;
    to?: string;
    fiscalYear?: number;
  }): Promise<{
    timezone: string;
    fiscalYear: number | null;
    grandTotal: number;
    breakdown: Record<import('./types').AdminWalletPurpose, { amount: number; count: number }>;
    revenueTotal?: number;
    revenueBreakdown?: Record<import('./types').AdminWalletPurpose, { amount: number; count: number }>;
    depositsTotal?: number;
    depositsCount?: number;
  }> {
    const sp = new URLSearchParams();
    if (params?.from) sp.set('from', params.from);
    if (params?.to) sp.set('to', params.to);
    if (params?.fiscalYear) sp.set('fiscalYear', String(params.fiscalYear));
    const qs = sp.toString() ? `?${sp.toString()}` : '';
    return this.request(`/api/admin/wallet/breakdown${qs}`);
  },

  async getAdminWalletArchives(): Promise<{ archives: import('./types').WalletYearArchive[] }> {
    return this.request('/api/admin/wallet/archives');
  },

  async getAdminWalletArchiveDetail(year: number): Promise<{ archive: import('./types').WalletYearArchive }> {
    return this.request(`/api/admin/wallet/archives/${encodeURIComponent(String(year))}`);
  },

  async runAdminWalletArchive(fiscalYear?: number): Promise<{ archive: import('./types').WalletYearArchive }> {
    return this.request('/api/admin/wallet/archives/run', {
      method: 'POST',
      body: JSON.stringify({ fiscalYear }),
    });
  },

  async exportAdminWalletCsv(params?: {
    q?: string;
    purpose?: string;
    role?: string;
    sourceKind?: string;
    fiscalYear?: number;
    from?: string;
    to?: string;
  }): Promise<string> {
    const sp = new URLSearchParams();
    if (params?.q) sp.set('q', params.q);
    if (params?.purpose && params.purpose !== 'ALL') sp.set('purpose', params.purpose);
    if (params?.role && params.role !== 'ALL') sp.set('role', params.role);
    if (params?.sourceKind && params.sourceKind !== 'ALL') sp.set('sourceKind', params.sourceKind);
    if (params?.fiscalYear) sp.set('fiscalYear', String(params.fiscalYear));
    if (params?.from) sp.set('from', params.from);
    if (params?.to) sp.set('to', params.to);
    const qs = sp.toString() ? `?${sp.toString()}` : '';
    const token = this.getToken('admin', '/api/admin/wallet/export');
    const res = await fetch(`${API_BASE_URL || ''}/api/admin/wallet/export${qs}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('Could not export Admin Wallet CSV.');
    return res.text();
  },

  async executeAdminWalletSpecialRefund(payload: {
    adminPassword: string;
    reason: string;
    caseReference: string;
    originalPaymentCode: string;
    amount: number;
  }): Promise<{
    entry: import('./types').AdminWalletEntry;
    adminBalance: number;
    reconciledNet: number;
  }> {
    return this.request('/api/admin/wallet/special-refund', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async geocode(
    query: string,
    strict = true
  ): Promise<{
    lat: number;
    lng: number;
    formattedAddress: string;
    county?: string;
    source?: string;
  }> {
    return this.request(`/api/geocode?q=${encodeURIComponent(query)}${strict ? '&strict=1' : ''}`);
  },

  async translateStay(
    stayId: string,
    payload: {
      targetLanguage: string;
      priceText?: string;
      bookingHoursText?: string;
    }
  ): Promise<{
    language: string;
    translated: StayTranslationFields;
    cached: boolean;
    isOriginal: boolean;
  }> {
    return this.request(`/api/stays/${encodeURIComponent(stayId)}/translate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async translateBatch(payload: {
    targetLanguage: string;
    texts: string[];
    protectedTokens?: string[];
  }): Promise<{
    language: string;
    isoCode?: string;
    rtl?: boolean;
    translations: Record<string, string>;
    engine?: string;
    requestId?: string;
    cacheHits?: number;
    cacheMisses?: number;
    failed?: boolean;
    failedTexts?: string[];
    error?: string | null;
  }> {
    return this.request('/api/translate/batch', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getMusicTracks(params?: { query?: string; genre?: string; page?: number; limit?: number }): Promise<{
    tracks: any[];
    total: number;
  }> {
    const sp = new URLSearchParams();
    if (params?.query) sp.set('q', params.query);
    if (params?.genre) sp.set('genre', params.genre);
    if (params?.page) sp.set('page', String(params.page));
    if (params?.limit) sp.set('limit', String(params.limit));
    return this.request(`/api/music/tracks?${sp.toString()}`);
  },

  async uploadMusicTrack(data: {
    title: string;
    artist?: string;
    genre?: string;
    audioUrl: string;
    duration?: number;
    licenceDeclaration: boolean;
  }): Promise<{ track: any }> {
    return this.request('/api/music/upload', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async generateStayAiShort(stayId: string): Promise<{ stay: any; shortStatus: 'ready' | 'processing' }> {
    return this.request(`/api/stays/${stayId}/ai-short`, {
      method: 'POST',
    });
  },

  async rejectPayment(paymentId: string, reason?: string): Promise<{ payment: PaymentRecord }> {
    return this.request(`/api/admin/payments/${paymentId}/reject`, {
      method: 'POST',
      portalSlot: 'admin',
      body: JSON.stringify({ reason }),
    });
  },

  // Subscriptions (Server Enforced)
  async getCurrentSubscription(slot?: PortalSlot): Promise<{
    activeSubscription: SubscriptionRecord | null;
    pendingSubscription: SubscriptionRecord | null;
    hostPlan: HostPlanStatus;
    wallet: number;
    availablePlans: any;
  }> {
    return this.request('/api/subscriptions/current', { portalSlot: slot });
  },

  async purchaseSubscription(data: {
    tier: StayCategory;
    billing: 'monthly' | 'annual';
    method: 'wallet' | 'mpesa';
    mpesaCode?: string;
  }): Promise<{ subscription: SubscriptionRecord; payment: PaymentRecord }> {
    return this.request('/api/subscriptions/purchase', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // Ad Slots (Advertise Here - Wallet Only)
  async createAdSlot(slotData: {
    title: string;
    description: string;
    linkUrl: string;
    thumbnailUrl: string;
    videoUrl?: string;
    durationDays: number;
    paymentMethod?: 'wallet';
  }): Promise<{ slot: AdSlot; payment: PaymentRecord }> {
    return this.request('/api/ads/slots', {
      method: 'POST',
      body: JSON.stringify({ ...slotData, paymentMethod: 'wallet' }),
    });
  },

  async getActiveAds(): Promise<{ ads: AdSlot[]; count: number }> {
    return this.request<{ ads: AdSlot[]; count: number }>('/api/ads/active');
  },

  // Social Stats: Follow, Likes, Views
  async toggleFollow(ownerId: string): Promise<{ isFollowing: boolean; followerCount: number; ownerEmail?: string }> {
    return this.request(`/api/owners/${encodeURIComponent(ownerId)}/follow`, {
      method: 'POST',
    });
  },

  async getOwnerFollowers(ownerId: string): Promise<{
    ownerEmail: string;
    followerCount: number;
    followers: Array<{
      followerEmail: string;
      name: string;
      username?: string;
      role?: string;
      followedAt: number;
    }>;
  }> {
    return this.request(`/api/owners/${encodeURIComponent(ownerId)}/followers`);
  },

  async getMyFollowing(): Promise<{
    followingCount: number;
    following: Array<{
      email: string;
      name: string;
      username?: string;
      role?: string;
      followedAt: number;
    }>;
  }> {
    return this.request('/api/users/me/following');
  },

  async toggleListingLike(stayId: string): Promise<{ isLiked: boolean; likesCount: number }> {
    return this.request(`/api/listings/${encodeURIComponent(stayId)}/like`, {
      method: 'POST',
    });
  },

  async recordListingView(stayId: string, sessionId?: string): Promise<{ recorded: boolean; viewsCount: number }> {
    return this.request(`/api/listings/${encodeURIComponent(stayId)}/view`, {
      method: 'POST',
      body: JSON.stringify({ sessionId: sessionId || getViewSessionId() }),
    });
  },

  async getListingStats(stayId: string): Promise<{
    followerCount: number;
    isFollowing: boolean;
    likesCount: number;
    isLiked: boolean;
    viewsCount: number;
  }> {
    return this.request(`/api/listings/${encodeURIComponent(stayId)}/stats`);
  },

  async reconcileEngagement(): Promise<any> {
    return this.request('/api/admin/engagement/reconcile', {
      method: 'POST',
      portalSlot: 'admin',
    });
  },

  async submitPayment(paymentData: {
    kind: 'plan' | 'wallet';
    tier?: string;
    amount: number;
    mpesaCode: string;
    period?: 'monthly' | 'annual';
  }): Promise<{ payment: PaymentRecord }> {
    return this.request<{ payment: PaymentRecord }>('/api/payments', {
      method: 'POST',
      body: JSON.stringify(paymentData),
    });
  },

  // Wishlist
  async getWishlist(slot?: PortalSlot): Promise<{ wishlist: string[]; stays: Stay[] }> {
    return this.request<{ wishlist: string[]; stays: Stay[] }>('/api/wishlist', { portalSlot: slot });
  },

  async toggleWishlist(stayId: string, slot?: PortalSlot): Promise<{ saved: boolean; wishlist: string[] }> {
    return this.request<{ saved: boolean; wishlist: string[] }>('/api/wishlist/toggle', {
      method: 'POST',
      portalSlot: slot,
      body: JSON.stringify({ stayId }),
    });
  },

  // Notifications (with delete and clear)
  async getNotifications(slot?: PortalSlot): Promise<{ notifications: NotificationItem[]; unreadCount: number }> {
    return this.request<{ notifications: NotificationItem[]; unreadCount: number }>('/api/notifications', {
      portalSlot: slot,
    });
  },

  async markNotificationsRead(slot?: PortalSlot): Promise<{ success: boolean }> {
    return this.request<{ success: boolean }>('/api/notifications/read', {
      method: 'POST',
      portalSlot: slot,
    });
  },

  async deleteNotification(id: string, slot?: PortalSlot): Promise<{ success: boolean }> {
    return this.request<{ success: boolean }>(`/api/notifications/${id}`, {
      method: 'DELETE',
      portalSlot: slot,
    });
  },

  async clearAllNotifications(slot?: PortalSlot): Promise<{ success: boolean }> {
    return this.request<{ success: boolean }>('/api/notifications', {
      method: 'DELETE',
      portalSlot: slot,
    });
  },

  // Support & Reports
  async submitTicket(email: string, message: string, subject?: string) {
    return this.request('/api/support/ticket', {
      method: 'POST',
      body: JSON.stringify({ email, message, subject }),
    });
  },

  async submitReport(stayId: string, reason: string, details?: string) {
    return this.request('/api/support/report', {
      method: 'POST',
      body: JSON.stringify({ stayId, reason, details }),
    });
  },

  // Admin
  async getAdminOverview(slot: PortalSlot = 'admin'): Promise<any> {
    return this.request('/api/admin/overview', { portalSlot: slot });
  },

  async verifyUser(email: string): Promise<{ user: User }> {
    return this.request(`/api/admin/users/${encodeURIComponent(email)}/verify`, {
      method: 'POST',
      portalSlot: 'admin',
    });
  },

  async updateUserAdminRole(email: string, role: 'admin' | 'owner' | 'guest'): Promise<{ user: User }> {
    return this.request(`/api/admin/users/${encodeURIComponent(email)}/role`, {
      method: 'POST',
      portalSlot: 'admin',
      body: JSON.stringify({ role }),
    });
  },

  async adjustHostPlan(hostEmail: string, tier: string, durationDays: number): Promise<any> {
    return this.request('/api/admin/plan', {
      method: 'POST',
      body: JSON.stringify({ hostEmail, tier, durationDays }),
    });
  },

  async getDormantOwners(): Promise<{ dormantOwners: DormantOwner[] }> {
    return this.request('/api/admin/dormant-owners');
  },

  async delistOwner(email: string): Promise<{ success: boolean; dormantOwners: DormantOwner[] }> {
    return this.request(`/api/admin/owners/${encodeURIComponent(email)}/delist`, {
      method: 'POST',
    });
  },

  async relistOwner(email: string): Promise<{ success: boolean; dormantOwners: DormantOwner[] }> {
    return this.request(`/api/admin/owners/${encodeURIComponent(email)}/relist`, {
      method: 'POST',
    });
  },

  // AI
  async findTripsAI(params: any): Promise<{ matches: Array<{ stay: Stay; matchReason: string }> }> {
    return this.request('/api/ai/trip-finder', {
      method: 'POST',
      body: JSON.stringify(params),
    });
  },

  async describeStayAI(params: any): Promise<{ description: string; highlights: string[] }> {
    return this.request('/api/ai/describe-stay', {
      method: 'POST',
      body: JSON.stringify(params),
    });
  },

  async clearNotifications(slot?: PortalSlot): Promise<{ success: boolean }> {
    return this.clearAllNotifications(slot);
  },

  // Dynamic Settings
  async getSettings(slot?: PortalSlot): Promise<{ settings: PlatformSettings }> {
    return this.request('/api/settings', { portalSlot: slot });
  },

  async updateSettings(partial: Partial<PlatformSettings>): Promise<{ settings: PlatformSettings }> {
    return this.request('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(partial),
    });
  },

  // Wallets & Ledger
  async getWallet(slot?: PortalSlot): Promise<{ wallet: WalletRecord; ledger: LedgerEntry[]; transactions?: any[] }> {
    return this.request('/api/wallet', { portalSlot: slot });
  },

  async getWalletTransactions(
    params?: { email?: string; scope?: 'all' | 'self' },
    slot?: PortalSlot
  ): Promise<{ transactions: any[] }> {
    const sp = new URLSearchParams();
    if (params?.email) sp.set('email', params.email);
    if (params?.scope) sp.set('scope', params.scope);
    const qs = sp.toString();
    return this.request(`/api/wallet/transactions${qs ? `?${qs}` : ''}`, { portalSlot: slot });
  },

  getWalletStreamUrl(slot?: PortalSlot): string {
    const token = this.getToken(slot) || '';
    const base = API_BASE_URL ? `${API_BASE_URL}/api/wallet/stream` : '/api/wallet/stream';
    return `${base}?token=${encodeURIComponent(token)}`;
  },

  async getAdminWallets(): Promise<{
    guestWallets: Array<{
      email: string;
      name: string;
      username: string;
      balance: number;
      holdBalance: number;
      available: number;
      lifetimeEarnings: number;
      lifetimeSpent: number;
      updatedAt: number;
    }>;
    hostWallets: Array<{
      email: string;
      name: string;
      username: string;
      balance: number;
      holdBalance: number;
      available: number;
      lifetimeEarnings: number;
      lifetimeSpent: number;
      updatedAt: number;
    }>;
    guestDeposits: PaymentRecord[];
    hostDeposits: PaymentRecord[];
  }> {
    return this.request('/api/admin/wallets');
  },

  async topupWallet(
    amount: number,
    mpesaCode: string,
    opts?: { phoneNumber?: string; phone?: string; purpose?: string; slot?: PortalSlot; idempotencyKey?: string }
  ): Promise<{ payment: PaymentRecord; message?: string }> {
    return this.request('/api/wallet/topup', {
      method: 'POST',
      portalSlot: opts?.slot,
      headers: opts?.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey } : undefined,
      body: JSON.stringify({
        amount,
        mpesaCode,
        ...(opts?.phone || opts?.phoneNumber ? { phone: opts.phone || opts.phoneNumber, phoneNumber: opts.phoneNumber || opts.phone } : {}),
        ...(opts?.purpose ? { purpose: opts.purpose } : {}),
        ...(opts?.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : {}),
      }),
    });
  },

  async submitMerchantDeposit(
    payload: {
      amount: number;
      mpesaCode: string;
      phone: string;
      purpose: string;
      proofUrl?: string;
      idempotencyKey?: string;
    },
    slot?: PortalSlot
  ): Promise<{ payment: PaymentRecord; walletBalance: number; message?: string }> {
    return this.request('/api/merchant/deposits', {
      method: 'POST',
      portalSlot: slot,
      headers: payload.idempotencyKey ? { 'Idempotency-Key': payload.idempotencyKey } : undefined,
      body: JSON.stringify(payload),
    });
  },

  async getMerchantDeposits(slot?: PortalSlot): Promise<{
    deposits: PaymentRecord[];
    walletBalance: number;
    unackedNotices: PaymentRecord[];
    counts: { pending: number; approved: number; declined: number; refunded: number };
  }> {
    return this.request('/api/merchant/deposits', { portalSlot: slot });
  },

  async ackMerchantDepositNotice(paymentId: string, slot?: PortalSlot): Promise<{ payment: PaymentRecord }> {
    return this.request(`/api/merchant/deposits/${encodeURIComponent(paymentId)}/ack`, {
      method: 'POST',
      portalSlot: slot,
      body: JSON.stringify({}),
    });
  },

  async requestWithdrawal(amount: number, destination: string): Promise<{ withdrawal: any }> {
    return this.request('/api/wallet/withdraw', {
      method: 'POST',
      body: JSON.stringify({ amount, destination }),
    });
  },

  async getAdminWithdrawals(): Promise<{ withdrawals: any[] }> {
    return this.request('/api/admin/withdrawals');
  },

  async approveWithdrawal(id: string): Promise<{ withdrawal: any }> {
    return this.request(`/api/admin/withdrawals/${id}/approve`, { method: 'POST' });
  },

  async rejectWithdrawal(id: string, reason?: string): Promise<{ withdrawal: any }> {
    return this.request(`/api/admin/withdrawals/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  async payPlanFromWallet(
    tier: StayCategory,
    period: 'monthly' | 'annual' = 'monthly'
  ): Promise<{ plan: HostPlanStatus; ledger: LedgerEntry; walletBalance: number }> {
    return this.request('/api/plans/wallet-pay', {
      method: 'POST',
      body: JSON.stringify({ tier, period }),
    });
  },

  // Posts
  async getPosts(
    filter?: { ownerEmail?: string; status?: PostStatus; type?: PostType },
    slot?: PortalSlot
  ): Promise<{ posts: Post[] }> {
    const params = new URLSearchParams();
    if (filter?.ownerEmail) params.set('ownerEmail', filter.ownerEmail);
    if (filter?.status) params.set('status', filter.status);
    if (filter?.type) params.set('type', filter.type);
    const qs = params.toString();
    return this.request(`/api/posts${qs ? '?' + qs : ''}`, { portalSlot: slot });
  },

  async getPostById(id: string): Promise<{ post: Post }> {
    return this.request(`/api/posts/${id}`);
  },

  async createPost(data: any): Promise<{ post: Post }> {
    return this.request('/api/posts', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async moderatePost(id: string, status: 'approved' | 'rejected' | 'removed', reason?: string): Promise<{ post: Post }> {
    return this.request(`/api/posts/${id}/moderate`, {
      method: 'POST',
      body: JSON.stringify({ status, reason }),
    });
  },

  async recordPostView(id: string, sessionId?: string): Promise<{ recorded: boolean; views?: number }> {
    return this.request(`/api/posts/${id}/view`, {
      method: 'POST',
      body: JSON.stringify({ sessionId: sessionId || getViewSessionId() }),
    });
  },

  // Ads
  async getAds(params?: { stayId?: string; status?: string; advertiserEmail?: string }, slot?: PortalSlot): Promise<{ ads: AdRequest[] }> {
    const sp = new URLSearchParams();
    if (params?.stayId) sp.set('stayId', params.stayId);
    if (params?.status) sp.set('status', params.status);
    if (params?.advertiserEmail) sp.set('advertiserEmail', params.advertiserEmail);
    const qs = sp.toString();
    return this.request(`/api/ads${qs ? '?' + qs : ''}`, { portalSlot: slot });
  },

  async createAd(
    data: any,
    slot?: PortalSlot
  ): Promise<{
    ad: AdRequest;
    walletBalance?: number;
    split?: { totalFee: number; adminShare: number; ownerShare: number };
    message?: string;
  }> {
    const headers: Record<string, string> = {};
    if (data?.idempotencyKey) {
      headers['Idempotency-Key'] = String(data.idempotencyKey);
    }
    return this.request('/api/ads', {
      method: 'POST',
      portalSlot: slot,
      headers,
      body: JSON.stringify(data),
    });
  },

  async approveAd(id: string, idempotencyKey?: string): Promise<{ ad: AdRequest; deduplicated?: boolean }> {
    const headers: Record<string, string> = {};
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    return this.request(`/api/ads/${id}/approve`, {
      method: 'POST',
      portalSlot: 'admin',
      headers,
      body: JSON.stringify(idempotencyKey ? { idempotencyKey } : {}),
    });
  },

  async rejectAd(id: string, reason: string): Promise<{ ad: AdRequest }> {
    return this.request(`/api/ads/${id}/reject`, {
      method: 'POST',
      portalSlot: 'admin',
      body: JSON.stringify({ reason }),
    });
  },

  async refundAd(
    id: string,
    reason: string,
    idempotencyKey?: string
  ): Promise<{
    ad: AdRequest;
    refund: any;
    adminBalance: number;
    ownerBalance: number;
    advertiserBalance: number;
    deduplicated?: boolean;
  }> {
    return this.request(`/api/admin/ads/${encodeURIComponent(id)}/refund`, {
      method: 'POST',
      portalSlot: 'admin',
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
      body: JSON.stringify({ reason, idempotencyKey }),
    });
  },

  async getAdvertRevenueReport(period: 'day' | 'week' | 'month' | 'all' = 'all'): Promise<{
    period: string;
    totals: {
      count: number;
      refundedCount: number;
      totalFeesCollected: number;
      totalAdminShare: number;
      totalOwnerShare: number;
      totalRefunded: number;
    };
    entries: any[];
    adverts?: any[];
    refunds: any[];
  }> {
    const raw: any = await this.request(
      `/api/admin/finance/advert-revenue?period=${encodeURIComponent(period)}`,
      { portalSlot: 'admin' }
    );
    const rawEntries = Array.isArray(raw?.entries)
      ? raw.entries
      : Array.isArray(raw?.adverts)
      ? raw.adverts
      : [];
    const entries = rawEntries.map((entry: any) => ({
      ...entry,
      stayId: entry?.stayId || entry?.carrierListingId || '',
      stayTitle: entry?.stayTitle || entry?.carrierListingTitle || entry?.carrierListingId || '',
      ownerEmail: entry?.ownerEmail || entry?.ownerId || entry?.ownerName || '',
    }));
    const rawTotals = raw?.totals || {};
    const bucket = rawTotals?.[period] || rawTotals?.all || rawTotals;
    const refundedEntries = entries.filter(
      (e: any) => Boolean(e?.refundedAt) || e?.status === 'refunded'
    );
    return {
      ...raw,
      period: raw?.period || period,
      totals: {
        ...rawTotals,
        count: typeof rawTotals?.count === 'number' ? rawTotals.count : Number(bucket?.advertCount ?? entries.length ?? 0),
        refundedCount:
          typeof rawTotals?.refundedCount === 'number'
            ? rawTotals.refundedCount
            : refundedEntries.length,
        totalFeesCollected:
          typeof rawTotals?.totalFeesCollected === 'number'
            ? rawTotals.totalFeesCollected
            : Number(bucket?.totalFees ?? 0),
        totalAdminShare:
          typeof rawTotals?.totalAdminShare === 'number'
            ? rawTotals.totalAdminShare
            : Number(bucket?.totalAdminShare ?? 0),
        totalOwnerShare:
          typeof rawTotals?.totalOwnerShare === 'number'
            ? rawTotals.totalOwnerShare
            : Number(bucket?.totalOwnerShare ?? 0),
        totalRefunded:
          typeof rawTotals?.totalRefunded === 'number'
            ? rawTotals.totalRefunded
            : Number(bucket?.totalRefunded ?? 0),
      },
      entries,
      adverts: Array.isArray(raw?.adverts) ? raw.adverts : entries,
      refunds: Array.isArray(raw?.refunds) ? raw.refunds : refundedEntries,
    };
  },

  async runAdvertPaymentCheck(): Promise<{
    checkedAt: number;
    totalAdverts: number;
    anomaliesCount: number;
    anomalies: any[];
    totalConservationOk: boolean;
  }> {
    const raw: any = await this.request('/api/admin/finance/advert-reconciliation', {
      method: 'POST',
      portalSlot: 'admin',
    });
    const anomalies = Array.isArray(raw?.anomalies) ? raw.anomalies : [];
    const anomaliesCount =
      typeof raw?.anomaliesCount === 'number'
        ? raw.anomaliesCount
        : typeof raw?.anomalyCount === 'number'
        ? raw.anomalyCount
        : anomalies.length;
    const totalAdverts =
      typeof raw?.totalAdverts === 'number'
        ? raw.totalAdverts
        : Number(raw?.checkedAdverts ?? 0);
    const totalConservationOk =
      typeof raw?.totalConservationOk === 'boolean'
        ? raw.totalConservationOk
        : typeof raw?.healthy === 'boolean'
        ? raw.healthy
        : anomaliesCount === 0 && Number(raw?.walletAnomalies ?? 0) === 0;
    return {
      ...raw,
      checkedAt: Number(raw?.checkedAt || Date.now()),
      totalAdverts,
      anomaliesCount,
      anomalies,
      totalConservationOk,
    };
  },

  async recordAdView(id: string): Promise<{ recorded: boolean }> {
    return this.request(`/api/ads/${id}/view`, { method: 'POST' });
  },

  async recordAdClick(id: string): Promise<{ recorded: boolean }> {
    return this.request(`/api/ads/${id}/click`, { method: 'POST' });
  },

  // Listing Promotions (KES 100/day visibility boost - Host Wallet Only)
  async purchasePromotion(
    listingId: string,
    days: number,
    idempotencyKey?: string,
    slot?: PortalSlot
  ): Promise<{ boost: BoostRecord; payment: PaymentRecord; walletBalance?: number; message: string }> {
    const headers: Record<string, string> = {};
    if (idempotencyKey) {
      headers['Idempotency-Key'] = idempotencyKey;
    }
    return this.request('/api/promotions/purchase', {
      method: 'POST',
      portalSlot: slot || 'owner',
      headers,
      body: JSON.stringify({ listingId, days, paymentMethod: 'wallet', idempotencyKey }),
    });
  },

  async getBoosts(slot?: PortalSlot): Promise<{ campaigns: BoostRecord[]; boosts: BoostRecord[] }> {
    return this.request('/api/promotions/campaigns', { portalSlot: slot });
  },

  async purchaseSponsorSlot(
    listingId: string,
    payload: {
      title: string;
      description?: string;
      linkUrl: string;
      thumbnailUrl?: string;
      durationDays: number;
      paymentMethod: 'wallet' | 'mpesa';
      mpesaCode?: string;
    }
  ): Promise<{ sponsorSlot: SponsorSlot; payment: PaymentRecord; message: string }> {
    return this.request(`/api/listings/${listingId}/sponsors`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getListingSponsorSlots(
    listingId: string
  ): Promise<{ slots: SponsorSlot[]; activeCount: number; maxSlots: number; isFull: boolean }> {
    return this.request(`/api/listings/${listingId}/sponsors`);
  },

  async promoteListing(
    stayId: string,
    days: number,
    idempotencyKey?: string
  ): Promise<{ stay: Stay; promotion: ListingPromotion; ledger: LedgerEntry; walletBalance: number }> {
    return this.request(`/api/listings/${stayId}/promote`, {
      method: 'POST',
      body: JSON.stringify({ days, idempotencyKey }),
    });
  },

  async getOwnerPromotions(slot?: PortalSlot): Promise<{ promotions: ListingPromotion[]; boosts?: BoostRecord[] }> {
    return this.request('/api/owner/promotions', { portalSlot: slot });
  },

  async recordPromoImpression(stayId: string): Promise<{ recorded: boolean }> {
    return this.request(`/api/listings/${stayId}/promo-impression`, { method: 'POST' });
  },

  async recordPromoClick(stayId: string): Promise<{ recorded: boolean }> {
    return this.request(`/api/listings/${stayId}/promo-click`, { method: 'POST' });
  },

  // Referrals
  async getReferralProfile(): Promise<{ profile: ReferralProfile; commissions: ReferralCommissionRecord[] }> {
    return this.request('/api/referrals/me');
  },

  async trackReferralClick(code: string): Promise<{ recorded: boolean }> {
    return this.request('/api/referrals/click', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
  },

  // Analytics
  async getPriceTrend(stayId: string): Promise<{ trend: StayPriceTrend }> {
    return this.request(`/api/analytics/price-trend/${stayId}`);
  },

  async getViralityReport(id: string): Promise<{ report: ViralityReport }> {
    return this.request(`/api/analytics/virality/${id}`);
  },

  // --- TRIP DATING: A Dating Services Near You ---
  async getTripDatingFeed(params?: {
    gender?: string;
    city?: string;
    search?: string;
    intention?: string;
    sessionId?: string;
    cursor?: string;
    limit?: number;
  }): Promise<{
    profiles: TripDatingProfile[];
    nextCursor?: string | null;
    hasMore?: boolean;
    totalCount?: number;
    availableCities?: string[];
  }> {
    const searchParams = new URLSearchParams();
    if (params?.gender && params.gender !== 'all') searchParams.set('gender', params.gender);
    if (params?.city && params.city !== 'all') searchParams.set('city', params.city);
    if (params?.search) searchParams.set('search', params.search);
    if (params?.intention && params.intention !== 'all') searchParams.set('intention', params.intention);
    if (params?.sessionId) searchParams.set('sessionId', params.sessionId);
    if (params?.cursor) searchParams.set('cursor', params.cursor);
    if (params?.limit) searchParams.set('limit', String(params.limit));
    const qs = searchParams.toString();
    return this.request(`/api/trip-dating/feed${qs ? '?' + qs : ''}`);
  },

  async getTripDatingCities(): Promise<{ cities: string[] }> {
    return this.request<{ cities: string[] }>('/api/trip-dating/cities');
  },

  async getTripDatingProfiles(params?: {
    gender?: string;
    city?: string;
    search?: string;
    intention?: string;
    sessionId?: string;
    cursor?: string;
    limit?: number;
  }): Promise<{
    profiles: TripDatingProfile[];
    nextCursor?: string | null;
    hasMore?: boolean;
    totalCount?: number;
    availableCities?: string[];
  }> {
    const searchParams = new URLSearchParams();
    if (params?.gender && params.gender !== 'all') searchParams.set('gender', params.gender);
    if (params?.city && params.city !== 'all') searchParams.set('city', params.city);
    if (params?.search) searchParams.set('search', params.search);
    if (params?.intention && params.intention !== 'all') searchParams.set('intention', params.intention);
    if (params?.sessionId) searchParams.set('sessionId', params.sessionId);
    if (params?.cursor) searchParams.set('cursor', params.cursor);
    if (params?.limit) searchParams.set('limit', String(params.limit));
    const qs = searchParams.toString();
    return this.request(`/api/trip-dating/profiles${qs ? '?' + qs : ''}`);
  },

  async getMyTripDatingSubmissions(sessionId?: string): Promise<{ profiles: TripDatingProfile[] }> {
    const qs = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
    return this.request<{ profiles: TripDatingProfile[] }>(`/api/trip-dating/my-submissions${qs}`);
  },

  async resubmitTripDatingProfile(
    id: string,
    data: Partial<TripDatingProfile> & { clientSessionId?: string }
  ): Promise<{ profile: TripDatingProfile; message: string }> {
    return this.request<{ profile: TripDatingProfile; message: string }>(
      `/api/trip-dating/profiles/${encodeURIComponent(id)}/resubmit`,
      {
        method: 'POST',
        body: JSON.stringify(data),
      }
    );
  },

  async unlockTripDating(
    profileId: string,
    clientSessionId?: string
  ): Promise<{
    unlock: TripDatingContactUnlock;
    walletBalance: number;
    remainingSeconds: number;
    expiresAt: number;
    unlockedPhone: string;
    message?: string;
  }> {
    return this.request('/api/trip-dating/unlock', {
      method: 'POST',
      body: JSON.stringify({ profileId, clientSessionId }),
    });
  },

  async getTripDatingProfile(id: string, sessionId?: string): Promise<{ profile: TripDatingProfile }> {
    const qs = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
    return this.request<{ profile: TripDatingProfile }>(`/api/trip-dating/profiles/${id}${qs}`);
  },

  async createTripDatingProfile(data: {
    fullName: string;
    phoneNumber: string;
    gender: string;
    age: number;
    dob?: string;
    city: string;
    city_custom?: string | null;
    location?: string;
    description: string;
    lookingFor?: string;
    datingIntention: string;
    photos: string[];
    primaryPhoto?: string;
    videos?: string[];
    videoDurations?: number[];
    videoThumbnails?: string[];
    videoUrl?: string;
    videoMediaId?: string;
    videoMediaIds?: string[];
    videoDuration?: number;
    videoThumbnail?: string;
    videoFilter?: string;
    videoTrimStart?: number;
    videoTrimEnd?: number;
    full_body_photo?: string;
    full_body_verified?: boolean;
    clientSessionId?: string;
  }): Promise<{ profile: TripDatingProfile; message: string }> {
    return this.request<{ profile: TripDatingProfile; message: string }>('/api/trip-dating/profiles', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async updateTripDatingProfile(id: string, data: Partial<TripDatingProfile>): Promise<{ profile: TripDatingProfile }> {
    return this.request<{ profile: TripDatingProfile }>(`/api/trip-dating/profiles/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  async likeTripDatingProfile(id: string): Promise<{ liked: boolean; totalLikes: number }> {
    return this.request<{ liked: boolean; totalLikes: number }>(`/api/trip-dating/profiles/${id}/like`, {
      method: 'POST',
    });
  },

  async viewTripDatingProfile(id: string, sessionId?: string): Promise<{ views: number; counted?: boolean }> {
    return this.request<{ views: number; counted?: boolean }>(`/api/trip-dating/profiles/${id}/view`, {
      method: 'POST',
      body: JSON.stringify({ sessionId: sessionId || getViewSessionId() }),
    });
  },

  async requestTripDatingContact(data: {
    profileId: string;
    payerPhone: string;
    transactionCode: string;
    clientSessionId: string;
  }): Promise<{ request: TripDatingPaymentRequest; message: string }> {
    return this.request<{ request: TripDatingPaymentRequest; message: string }>('/api/trip-dating/contact-requests', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async checkTripDatingContactStatus(profileId: string, sessionId?: string): Promise<{
    isUnlocked: boolean;
    remainingSeconds: number;
    unlockedPhone: string | null;
    expiresAt?: number;
  }> {
    const qs = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
    return this.request(`/api/trip-dating/contact-status/${profileId}${qs}`);
  },

  async reportTripDatingProfile(data: {
    profileId: string;
    profileName: string;
    reason: string;
    details?: string;
  }): Promise<{ success: boolean; message: string }> {
    return this.request<{ success: boolean; message: string }>('/api/trip-dating/reports', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // Admin Trip Dating Methods
  async getAdminTripDatingRequests(): Promise<{ requests: TripDatingPaymentRequest[] }> {
    return this.request('/api/admin/trip-dating/requests');
  },

  async approveAdminTripDatingRequest(id: string): Promise<{
    request: TripDatingPaymentRequest;
    unlock: TripDatingContactUnlock | null;
    message?: string;
  }> {
    return this.request(`/api/admin/trip-dating/requests/${id}/approve`, {
      method: 'POST',
    });
  },

  async rejectAdminTripDatingRequest(id: string, reason?: string): Promise<{ request: TripDatingPaymentRequest }> {
    return this.request(`/api/admin/trip-dating/requests/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  async moderateAdminTripDatingProfile(id: string, status: string, reason?: string): Promise<{ profile: TripDatingProfile }> {
    return this.request(`/api/admin/trip-dating/profiles/${id}/moderate`, {
      method: 'POST',
      body: JSON.stringify({ status, reason }),
    });
  },

  async getAdminTripDatingStats(): Promise<{ stats: TripDatingStats; profiles: TripDatingProfile[] }> {
    return this.request('/api/admin/trip-dating/stats');
  },

  async getAdminTripDatingCounts(): Promise<{ counts: TripDatingAdminCounts }> {
    return this.request<{ counts: TripDatingAdminCounts }>('/api/admin/trip-dating/counts', {
      portalSlot: 'admin',
    });
  },

  async getAdminTripDatingSubmissions(params?: {
    status?: string;
    page?: number;
    limit?: number;
  }): Promise<{
    submissions: TripDatingProfile[];
    counts: TripDatingAdminCounts;
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  }> {
    const sp = new URLSearchParams();
    if (params?.status) sp.set('status', params.status);
    if (params?.page) sp.set('page', String(params.page));
    if (params?.limit) sp.set('limit', String(params.limit));
    const qs = sp.toString();
    return this.request(`/api/admin/trip-dating/submissions${qs ? '?' + qs : ''}`);
  },

  async approveAdminTripDatingSubmission(id: string): Promise<{
    profile: TripDatingProfile;
    counts: TripDatingAdminCounts;
    alreadyApproved?: boolean;
  }> {
    return this.request(`/api/admin/trip-dating/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async declineAdminTripDatingSubmission(id: string, reason: string): Promise<{
    profile: TripDatingProfile;
    counts: TripDatingAdminCounts;
    alreadyDeclined?: boolean;
  }> {
    return this.request(`/api/admin/trip-dating/${encodeURIComponent(id)}/decline`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  // Media Removal (Host or Admin)
  async removeListingMedia(stayId: string, data: { mediaType: 'video' | 'photo'; photoUrl?: string; reason?: string }): Promise<{ stay: Stay }> {
    return this.request(`/api/listings/${stayId}/media/remove`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // Admin Listing Media Moderation
  async getAdminListingMedia(
    params: { type?: string; flaggedOnly?: boolean; search?: string } = {},
    slot: PortalSlot = 'admin'
  ): Promise<{ media: any[]; total: number }> {
    const qs = new URLSearchParams();
    if (params.type) qs.set('type', params.type);
    if (params.flaggedOnly) qs.set('flaggedOnly', 'true');
    if (params.search) qs.set('search', params.search);
    const qStr = qs.toString();
    return this.request(`/api/admin/listing-media${qStr ? `?${qStr}` : ''}`, { portalSlot: slot });
  },

  async adminRemoveStayMedia(stayId: string, data: { mediaType: 'video' | 'photo'; photoUrl?: string; reason?: string }): Promise<{ stay: Stay }> {
    return this.request(`/api/admin/stays/${stayId}/media/remove`, {
      method: 'POST',
      portalSlot: 'admin',
      body: JSON.stringify(data),
    });
  },

  async adminFlagStayMedia(stayId: string, data: { status: 'clean' | 'flagged' | 'under_review'; reason?: string }): Promise<{ stay: Stay }> {
    return this.request(`/api/admin/stays/${stayId}/media/flag`, {
      method: 'POST',
      portalSlot: 'admin',
      body: JSON.stringify(data),
    });
  },

  // Admin Full Listing Moderation
  async adminModerateStay(stayId: string, data: { action: 'approve' | 'reject' | 'suspend' | 'unsuspend' | 'delist' | 'relist' | 'delete'; reason?: string }): Promise<{ success: boolean; stay?: Stay }> {
    return this.request(`/api/admin/stays/${stayId}/moderate`, {
      method: 'POST',
      portalSlot: 'admin',
      body: JSON.stringify(data),
    });
  },

  // Admin Registered Users & Hosts (paginated & searchable, no password hashes)
  async getAdminUsers(params?: {
    role?: 'all' | 'guests' | 'guest' | 'hosts' | 'owner' | 'suspended';
    q?: string;
    page?: number;
    limit?: number;
  }): Promise<{
    users: User[];
    counts: { total: number; guests: number; hosts: number; suspended: number };
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  }> {
    const sp = new URLSearchParams();
    if (params?.role) sp.set('role', params.role);
    if (params?.q) sp.set('q', params.q);
    if (params?.page) sp.set('page', String(params.page));
    if (params?.limit) sp.set('limit', String(params.limit));
    const qs = sp.toString();
    return this.request(`/api/admin/users${qs ? `?${qs}` : ''}`, { portalSlot: 'admin' });
  },

  async getAdminAuthConsistency(): Promise<{ report: AuthConsistencyReport }> {
    return this.request('/api/admin/auth/consistency', { portalSlot: 'admin' });
  },

  async runAdminAuthRepair(dryRun = false): Promise<{ report: any }> {
    return this.request('/api/admin/auth/consistency/repair', {
      method: 'POST',
      portalSlot: 'admin',
      body: JSON.stringify({ dryRun }),
    });
  },

  async getAdminListingVisibilityGuard(): Promise<{ report: ListingVisibilityGuardReport }> {
    return this.request('/api/admin/listings/visibility-guard', { portalSlot: 'admin' });
  },

  async runAdminListingVisibilityGuardRepair(): Promise<{ report: ListingVisibilityGuardReport }> {
    return this.request('/api/admin/listings/visibility-guard/repair', {
      method: 'POST',
      portalSlot: 'admin',
    });
  },

  async issueAdminUserResetToken(email: string): Promise<{
    requested: boolean;
    expiresInMinutes: number;
    userEmail?: string;
    resetToken?: string;
  }> {
    return this.request(`/api/admin/users/${encodeURIComponent(email)}/reset-token`, {
      method: 'POST',
      portalSlot: 'admin',
    });
  },

  // Dedicated Admin Review Queue (oldest pending first)
  async getAdminReviewQueue(): Promise<{
    stays: Stay[];
    tripDating: TripDatingProfile[];
    counts: { stays: number; tripDating: number; total: number };
  }> {
    return this.request(`/api/admin/review-queue?_t=${Date.now()}`, { portalSlot: 'admin' });
  },

  async moderateReviewQueueStay(
    id: string,
    action: 'approve' | 'decline',
    admin_feedback?: string
  ): Promise<{ stay: Stay }> {
    return this.request(`/api/admin/review-queue/stays/${encodeURIComponent(id)}`, {
      method: 'POST',
      portalSlot: 'admin',
      body: JSON.stringify({ action, admin_feedback }),
    });
  },

  async moderateReviewQueueTripDating(
    id: string,
    action: 'approve' | 'decline',
    admin_feedback?: string
  ): Promise<{ profile: TripDatingProfile }> {
    return this.request(`/api/admin/review-queue/trip-dating/${encodeURIComponent(id)}`, {
      method: 'POST',
      portalSlot: 'admin',
      body: JSON.stringify({ action, admin_feedback }),
    });
  },

  getRealtimeFeedUrl(slot?: PortalSlot): string {
    const token = this.getToken(slot) || '';
    const base = API_BASE_URL ? `${API_BASE_URL}/api/realtime/feed` : '/api/realtime/feed';
    return token ? `${base}?token=${encodeURIComponent(token)}` : base;
  },

  async getMissedRealtimeFeed(since: number): Promise<{
    events: Array<{ id: string; type: 'stay' | 'trip_dating'; item: any; createdAt: number }>;
  }> {
    return this.request(`/api/realtime/feed/missed?since=${encodeURIComponent(String(since))}`);
  },

  // Admin Subscriptions Moderation
  async getAdminSubscriptions(): Promise<{ subscriptions: any[]; total: number }> {
    return this.request('/api/admin/subscriptions', { portalSlot: 'admin' });
  },

  async adminModerateSubscription(id: string, data: { action: 'approve' | 'reject' | 'extend' | 'revoke' | 'expire'; days?: number; reason?: string }): Promise<any> {
    return this.request(`/api/admin/subscriptions/${id}/moderate`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // Admin Adverts Moderation
  async adminModerateAd(id: string, data: { action: 'approve' | 'reject' | 'pause' | 'resume' | 'end'; reason?: string }): Promise<any> {
    return this.request(`/api/admin/ads/${id}/moderate`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // Admin Users & Hosts Moderation
  async adminModerateUser(email: string, data: { action: 'suspend' | 'reactivate' | 'verify'; reason?: string }): Promise<{ user: User }> {
    return this.request(`/api/admin/users/${encodeURIComponent(email)}/status`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // Admin Reports Moderation
  async getAdminReports(): Promise<{ reports: ListingReport[]; total: number }> {
    return this.request('/api/admin/reports');
  },

  async adminActionReport(id: string, data: { action: 'resolve' | 'dismiss' | 'penalize'; actionTaken?: string }): Promise<{ report: ListingReport }> {
    return this.request(`/api/admin/reports/${id}/action`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // Admin Reviews Moderation
  async getAdminReviews(): Promise<{ reviews: any[]; total: number }> {
    return this.request('/api/admin/reviews');
  },

  async adminModerateReview(id: string, data: { action: 'approve' | 'hide' | 'unhide' | 'delete' }): Promise<{ review: Review | null }> {
    return this.request(`/api/admin/reviews/${id}/moderate`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // Admin Audit Logs
  async getAdminAuditLogs(): Promise<{ logs: AuditLog[]; total: number }> {
    return this.request('/api/admin/audit-logs');
  },

  // Live Sync Polling
  async getLiveUpdates(slot?: PortalSlot): Promise<{
    timestamp: number;
    counts: {
      pendingPayments: number;
      pendingStays: number;
      flaggedMedia: number;
      pendingReports: number;
      unreadNotifs: number;
    };
  }> {
    return this.request('/api/live/updates', { portalSlot: slot });
  },

  // Manual M-Pesa Topup / Deposit
  async submitManualDeposit(data: { amountKes: number; mpesaCode: string; phoneNumber?: string }): Promise<any> {
    return this.request('/api/wallet/deposit', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // --- AIRBUS COLLECTIONS ---
  async getCollection(slug: string): Promise<{
    collection: string;
    locked: boolean;
    requiresVVVIP?: boolean;
    pendingApproval?: boolean;
    membership?: {
      isActive: boolean;
      status: string;
      startsAt?: number;
      expiresAt: number | null;
      daysRemaining: number;
    } | null;
    message?: string;
    stays: Stay[];
    guides?: LocalGuideProfile[];
    articles?: NeighborhoodArticle[];
    providers?: import('./types').LocalServiceProvider[];
    serviceRequests?: import('./types').PlusServiceRequest[];
  }> {
    return this.request(`/api/collections/${encodeURIComponent(slug)}`);
  },

  async subscribeBlackFriday(email: string): Promise<{ subscribed: boolean; alreadySubscribed: boolean; message: string }> {
    return this.request('/api/collections/black-friday/notify', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  async upgradeToVVVIP(data?: {
    method?: 'wallet';
    billing?: 'monthly' | 'annual';
  }): Promise<{
    user: User;
    pending?: boolean;
    payment?: PaymentRecord;
    walletBalance?: number;
    message: string;
  }> {
    return this.request('/api/collections/vvvip/upgrade', {
      method: 'POST',
      body: JSON.stringify({ billing: data?.billing || 'monthly', method: 'wallet' }),
    });
  },

  async getCollectionRowListings(
    id: string,
    params?: { cursor?: string; limit?: number }
  ): Promise<{
    collection: string;
    locked: boolean;
    requiresVVVIP?: boolean;
    stays: Stay[];
    nextCursor: string | null;
    hasMore: boolean;
    totalCount: number;
    message?: string;
  }> {
    const sp = new URLSearchParams();
    if (params?.cursor) sp.set('cursor', params.cursor);
    if (params?.limit) sp.set('limit', String(params.limit));
    const qs = sp.toString() ? `?${sp.toString()}` : '';
    return this.request(`/api/airbus/collections/${encodeURIComponent(id)}/listings${qs}`);
  },

  async getPlusServiceRequests(slot?: PortalSlot): Promise<{ requests: import('./types').PlusServiceRequest[] }> {
    return this.request('/api/collections/plus/service-requests', { portalSlot: slot });
  },

  async createPlusServiceRequest(
    requestText: string
  ): Promise<{ request: import('./types').PlusServiceRequest; message: string }> {
    return this.request('/api/collections/plus/service-requests', {
      method: 'POST',
      body: JSON.stringify({ requestText }),
    });
  },

  async linkPlusServiceRequest(
    id: string,
    payload: { providerName: string; providerContact: string; adminNote?: string }
  ): Promise<{ request: import('./types').PlusServiceRequest }> {
    return this.request(`/api/admin/plus/service-requests/${encodeURIComponent(id)}/link`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async registerLocalProvider(payload: {
    fullName: string;
    locationTown: string;
    category: import('./types').LocalProviderCategory;
    trainerDiscipline?: string;
    customServiceDescription?: string;
    description: string;
    contact: string;
    photoUrl: string;
  }): Promise<{ provider: import('./types').LocalServiceProvider; message: string }> {
    return this.request('/api/collections/local/providers', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getAdminLocalProviders(): Promise<{ providers: import('./types').LocalServiceProvider[] }> {
    return this.request('/api/admin/local-providers');
  },

  async pullDownLocalProvider(
    id: string,
    reason?: string
  ): Promise<{ provider: import('./types').LocalServiceProvider }> {
    return this.request(`/api/admin/local-providers/${encodeURIComponent(id)}/pull-down`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  async requestLocalGuide(data: {
    guideId: string;
    area?: string;
    dates?: string;
    notes?: string;
    guestEmail?: string;
    guestName?: string;
  }): Promise<{ request: any; guide: LocalGuideProfile; message: string }> {
    return this.request('/api/collections/local/request-guide', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // --- SHORTS / REELS AUTO-CREATION & AUDIO ---
  async getAudioLibrary(params?: {
    q?: string;
    genre?: string;
    mood?: string;
    trending?: boolean;
    page?: number;
    limit?: number;
  }): Promise<{ tracks: AudioTrack[]; licenses: AudioLicense[]; total: number }> {
    const sp = new URLSearchParams();
    if (params?.q) sp.set('q', params.q);
    if (params?.genre && params.genre !== 'All') sp.set('genre', params.genre);
    if (params?.mood && params.mood !== 'All') sp.set('mood', params.mood);
    if (params?.trending) sp.set('trending', 'true');
    if (params?.page) sp.set('page', String(params.page));
    if (params?.limit) sp.set('limit', String(params.limit));
    return this.request(`/api/audio/tracks?${sp.toString()}`);
  },

  async reportAudioTrack(trackId: string, reason: string, postId?: string): Promise<{ message: string }> {
    return this.request(`/api/audio/tracks/${encodeURIComponent(trackId)}/report`, {
      method: 'POST',
      body: JSON.stringify({ reason, postId }),
    });
  },

  async generateVoiceOverTTS(data: {
    script: string;
    voice?: string;
    language?: string;
    purpose?: 'short' | 'listing';
  }): Promise<{ audioUrl: string; durationSeconds: number }> {
    return this.request('/api/shorts/tts', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async uploadShortMedia(
    files: string[],
    kind: 'video' | 'photo' | 'audio',
    purpose?: 'short' | 'listing'
  ): Promise<{ urls: string[] }> {
    return this.request('/api/shorts/upload-media', {
      method: 'POST',
      body: JSON.stringify({ files, kind, purpose }),
    });
  },

  async createShortJob(data: {
    idempotencyKey?: string;
    stayId?: string;
    sourceType: 'video' | 'photo';
    sourceFiles: string[];
    autoCreateEnabled?: boolean;
    reviewBeforePosting?: boolean;
    autoCaptionsEnabled?: boolean;
    aspectCropMode?: 'smart_center' | 'blur_fill';
    trimStartSec?: number;
    trimEndSec?: number;
    caption?: string;
    hashtags?: string[];
    audioConfig?: Partial<ShortAudioConfig>;
  }): Promise<{ job: ShortJob; deduplicated: boolean; usage?: any }> {
    return this.request('/api/shorts/jobs', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async getShortJobs(slot?: PortalSlot): Promise<{ jobs: ShortJob[] }> {
    return this.request('/api/shorts/jobs', { portalSlot: slot });
  },

  async getShortJob(id: string): Promise<{ job: ShortJob }> {
    return this.request(`/api/shorts/jobs/${encodeURIComponent(id)}`);
  },

  async retryShortJob(id: string): Promise<{ job: ShortJob }> {
    return this.request(`/api/shorts/jobs/${encodeURIComponent(id)}/retry`, {
      method: 'POST',
    });
  },

  async publishDraftShort(
    jobId: string,
    updates?: {
      caption?: string;
      hashtags?: string[];
      captionsEnabled?: boolean;
      audioConfig?: Partial<ShortAudioConfig>;
    }
  ): Promise<{ job: ShortJob; post: Post }> {
    return this.request(`/api/shorts/jobs/${encodeURIComponent(jobId)}/publish`, {
      method: 'POST',
      body: JSON.stringify(updates || {}),
    });
  },

  async updateShortPost(
    postId: string,
    updates: {
      caption?: string;
      hashtags?: string[];
      captionsEnabled?: boolean;
      status?: PostStatus;
      audioConfig?: Partial<ShortAudioConfig>;
    }
  ): Promise<{ post: Post }> {
    return this.request(`/api/posts/${encodeURIComponent(postId)}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    });
  },

  async deleteShortPost(postId: string): Promise<{ deleted: boolean; stayId?: string }> {
    return this.request(`/api/posts/${encodeURIComponent(postId)}`, {
      method: 'DELETE',
    });
  },

  async getShortsTierConfig(): Promise<{ tiers: Record<string, any>; audioUpload: any }> {
    return this.request('/api/config/shorts-tiers');
  },

  async getListingShortsStatus(stayId: string): Promise<{
    stayId: string;
    usage: {
      used: number;
      limit: number;
      remaining: number;
      tier: StayCategory;
      isPlanActive: boolean;
      shortsAudioEnabled: boolean;
      listingAudioEnabled: boolean;
    };
    jobs: ShortJob[];
    shorts: Post[];
    listingAudio: ListingAudioConfig | null;
    listingAudioLocked: boolean;
  }> {
    return this.request(`/api/owner/listings/${encodeURIComponent(stayId)}/shorts-status`);
  },

  async saveListingAudio(
    stayId: string,
    payload: Partial<ListingAudioConfig>
  ): Promise<{ listingAudio: ListingAudioConfig; stay: Stay }> {
    return this.request(`/api/stays/${encodeURIComponent(stayId)}/audio`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async deleteListingAudio(stayId: string): Promise<{ success: boolean; stay: Stay }> {
    return this.request(`/api/stays/${encodeURIComponent(stayId)}/audio`, {
      method: 'DELETE',
    });
  },

  async recordShortAnalytics(
    shortId: string,
    event: 'view' | 'play' | 'replay' | 'click',
    intent?: ShortIntentType
  ): Promise<{ analytics: ShortAnalyticsRecord }> {
    return this.request(`/api/shorts/${encodeURIComponent(shortId)}/analytics`, {
      method: 'POST',
      body: JSON.stringify({ event, intent }),
    });
  },

  async getOwnerShortsAnalytics(slot?: PortalSlot): Promise<{ totals: any; byShort: any[] }> {
    return this.request('/api/owner/shorts-analytics', { portalSlot: slot });
  },

  async toggleLikePost(postId: string): Promise<{ liked: boolean; likes: number }> {
    return this.request(`/api/posts/${encodeURIComponent(postId)}/like`, {
      method: 'POST',
    });
  },

  async addPostComment(postId: string, text: string): Promise<{ comment: PostComment }> {
    return this.request(`/api/posts/${encodeURIComponent(postId)}/comments`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
  },

  async sharePost(postId: string): Promise<{ shares: number }> {
    return this.request(`/api/posts/${encodeURIComponent(postId)}/share`, {
      method: 'POST',
    });
  },

  async getShortsFeed(params?: { trackId?: string; ownerEmail?: string }): Promise<{ posts: Post[] }> {
    const sp = new URLSearchParams();
    if (params?.trackId) sp.set('trackId', params.trackId);
    if (params?.ownerEmail) sp.set('ownerEmail', params.ownerEmail);
    return this.request(`/api/shorts/feed?${sp.toString()}`);
  },
};

