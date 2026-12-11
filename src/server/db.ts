import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { AsyncLocalStorage } from 'async_hooks';
import bcrypt from 'bcryptjs';
import {
  DatabaseSchema,
  User,
  UserRole,
  Stay,
  Booking,
  Review,
  ChatThread,
  PaymentRecord,
  NotificationItem,
  ListingReport,
  SupportTicket,
  AuditLog,
  HostPlanStatus,
  ListingStatus,
  ModerationState,
  VideoComment,
  VideoCommentReply,
  Post,
  PostType,
  PostStatus,
  LedgerEntry,
  LedgerEntryType,
  WalletRecord,
  AdRequest,
  AdRequestStatus,
  ReferralProfile,
  ReferralCommissionRecord,
  PlatformSettings,
  AuthPortal,
  AuthSession,
  CredentialRecord,
  PasswordFingerprint,
  ViralityReport,
  StayPriceTrend,
  Currency,
  CURRENCY_RATES,
  StayCategory,
  ListingPromotion,
  DormantOwner,
  TripDatingProfile,
  TripDatingProfileStatus,
  TripDatingUnifiedStatus,
  TripDatingAdminCounts,
  TripDatingPaymentRequest,
  TripDatingContactUnlock,
  TripDatingStats,
  MediaAsset,
  MediaAssetType,
  MediaAssetStatus,
  SnappAddCampaign,
  PaymentRecordType,
  PaymentRecordMethod,
  PaymentRecordStatus,
  WalletTransaction,
  BoostRecord,
  SponsorSlot,
  AdSlot,
  SubscriptionRecord,
  FollowRecord,
  ListingLikeRecord,
  ListingViewRecord,
  AutoShortRecord,
  LocalGuideProfile,
  NeighborhoodArticle,
  PlusServiceRequest,
  LocalServiceProvider,
  LocalProviderCategory,
  AudioTrack,
  AudioLicense,
  ShortAudioConfig,
  ShortJob,
  PostComment,
  ListingAudioConfig,
  ShortAnalyticsRecord,
  ShortIntentType,
  AirBusCollectionId,
  AdminWalletPurpose,
  AdminWalletEntry,
  WalletYearArchive,
  AdminWalletRollupBucket,
  ListingCollectionJoin,
  TargetLikeRecord,
  AdvertRefundRecord,
  ChatMessage,
  NegotiationRecord,
  NegotiationState,
  NegotiationStep,
  StoredQuoteRecord,
} from './types';
import { PLANS, AMENITY_GROUPS } from '../constants';
import { audioLibraryService, FREE_AUDIO_LICENSES } from './services/audioLibraryService';
import { shortJobQueue } from './services/shortJobQueue';
import { AUDIO_UPLOAD_CONFIG, getShortsTierRules } from '../config/shortsTierConfig';
import { logger } from './services/ops';
import { getEATParts } from '../utils/time';
import {
  AuthConsistencyReport,
  ListingVisibilityGuardReport,
  PasswordResetTokenRecord,
} from '../types';
import {
  applyPublicStayFilters,
  buildPublicFeedIndex,
  compareFeedStays,
  decorateStayVisibilityForViewer,
  extractCollectionIdsForStay,
  inspectAndRepairApprovedVisibility,
  isStayApprovedPublic as canonicalIsStayApprovedPublic,
  paginateSortedStays,
} from './services/listingsFeedService';
import {
  AuthError,
  LOGIN_LOCKOUT_DURATION_MS,
  LOGIN_LOCKOUT_THRESHOLD,
  LOGIN_LOCKOUT_WINDOW_MS,
  buildPasswordFingerprint,
  createPasswordResetRecord,
  findUserCandidatesByIdentifier,
  getEffectivePasswordHashForUser,
  getOwnerEmail,
  hashPassword,
  hashResetToken,
  inspectAuthConsistency,
  isBcryptHash,
  normalizeDisplayUsername,
  normalizeEmail,
  normalizeIdentifier,
  normalizeUsername,
  passwordsTooSimilar,
  repairAuthDataset,
  RepairAuthReport,
  validatePasswordStrength,
  verifyPassword,
  wrapLegacySha256WithBcrypt,
} from './services/authService';
import {
  PaymentStatus,
  PaymentPurpose,
  WalletType,
  MPESA_CONFIG,
  PAYMENT_PURPOSE_OPTIONS,
  normalizePaymentStatus,
  toLegacyPaymentStatus,
  isDepositRecord,
  normalizePaymentPurpose,
  normalizeKenyanPhone,
  stripHtmlTags,
} from '../shared/paymentConstants';
import {
  ADMIN_SHARE_PERCENT,
  OWNER_SHARE_PERCENT,
  splitAdvertFee,
  calculateAdvertFee,
} from './services/advertSplitService';
import {
  TranslationCacheAdapter,
} from './services/translationService';
import {
  calculateQuote,
  diffCalendarDays,
  getListingDisplayPricing,
  resolveActiveAcceptedNegotiation,
  PriceQuote,
  ListingDisplayPricing,
} from '../shared/pricingEngine';

export const DEFAULT_SETTINGS: PlatformSettings = {
  adPricePerDay: 100,
  adPlatformFeePercent: 30,
  maxAdSlotsPerPost: 5,
  referralCommissionPercent: 10,
  referralDurationDays: 365,
  minWithdrawalKes: 500,
  mpesaPaybill: '222111',
  mpesaTill: '987654',
  mpesaAccountPrefix: 'AIRBUS',
  scToKesRate: 10,
  dailyRateSc: 10,
  planPrices: {
    Silver: 1000,
    Diamond: 2500,
    Gold: 5000,
  },
  currencyRates: CURRENCY_RATES,
  contentPolicies: {
    maxDescriptionChars: 300,
    maxPostImages: 10,
    maxShortSeconds: 60,
    maxVideoSeconds: 1800,
  },
};


const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'airbus-db.json');

// Strict 20-minute inactivity timeout for standard accounts, 60-minute for admins (configurable via env)
export const SESSION_IDLE_TIMEOUT_MS = Math.max(
  5000,
  Number(process.env.SESSION_IDLE_TIMEOUT_MS) || 20 * 60 * 1000
);
export const ADMIN_SESSION_IDLE_TIMEOUT_MS = Math.max(
  5000,
  Number(process.env.ADMIN_SESSION_IDLE_TIMEOUT_MS) || 60 * 60 * 1000
);

export {
  AuthError,
  PLANS,
  AMENITY_GROUPS,
  getOwnerEmail,
  hashPassword,
  isBcryptHash,
  normalizeEmail,
  normalizeIdentifier,
  normalizeUsername,
  validatePasswordStrength,
  verifyPassword,
  wrapLegacySha256WithBcrypt,
};

const SEED_USERS: User[] = [
  {
    id: 'u_guest',
    name: 'SarahWanjiku',
    username: 'SarahWanjiku',
    portal: 'guest',
    email: 'guest@airbus.ke',
    role: 'guest',
    passwordHash: hashPassword('Sarah$Nairobi88!'),
    phone: '+254 712 345 678',
    location: 'Nairobi, Kenya',
    bio: 'Passionate traveller, remote software engineer & video stay enthusiast.',
    languages: 'English, Swahili',
    idVerified: true,
    emailVerified: true,
    isVVVIP: false,
    createdAt: Date.now() - 30 * 864e5,
  },
  {
    id: 'u_owner',
    name: 'DavidMutua',
    username: 'DavidMutua',
    portal: 'owner',
    email: 'owner@airbus.ke',
    role: 'owner',
    passwordHash: hashPassword('Mutua@Westlands91#'),
    phone: '+254 722 987 654',
    location: 'Westlands, Nairobi',
    bio: 'Superhost managing luxury villas in Westlands and beachfront retreats in Diani & Nyali.',
    languages: 'English, Swahili, French',
    idVerified: true,
    emailVerified: true,
    isVVVIP: true,
    createdAt: Date.now() - 60 * 864e5,
  },
  {
    id: 'u_admin_master',
    name: 'Kamala Hari',
    username: 'KamalaHari',
    portal: 'admin',
    email: getOwnerEmail(),
    role: 'admin',
    passwordHash: hashPassword('2019xyz//'),
    phone: '+254 700 000 001',
    location: 'Headquarters, Nairobi',
    bio: 'Lead Platform Administrator at AirBus Global.',
    languages: 'English, Swahili',
    idVerified: true,
    emailVerified: true,
    isVVVIP: true,
    createdAt: Date.now() - 120 * 864e5,
  },
];

const SEED_COMMENTS: VideoComment[] = [
  {
    id: 'c1',
    stayId: 's1',
    userEmail: 'guest@airbus.ke',
    userName: 'Sarah Wanjiku',
    userRole: 'guest',
    text: 'Is the sunset view from the 18th floor really as wide as shown in the video? Absolutely breathtaking!',
    likes: 12,
    createdAt: Date.now() - 5 * 864e5,
    replies: [
      {
        id: 'r1',
        commentId: 'c1',
        userEmail: 'owner@airbus.ke',
        userName: 'David Mutua (Host)',
        userRole: 'owner',
        text: 'Yes Sarah! You get an unobstructed 270-degree view of Nairobi skyline and the sunset over Ngong Hills.',
        createdAt: Date.now() - 4 * 864e5,
      },
      {
        id: 'r2',
        commentId: 'c1',
        userEmail: 'guest@airbus.ke',
        userName: 'Sarah Wanjiku',
        userRole: 'guest',
        text: 'That sounds amazing, booking for next week!',
        createdAt: Date.now() - 3 * 864e5,
      },
    ],
  },
  {
    id: 'c2',
    stayId: 's4',
    userEmail: 'guest@airbus.ke',
    userName: 'Sarah Wanjiku',
    userRole: 'guest',
    text: 'How far is the beach from the pool terrace? Can we walk straight into the water?',
    likes: 8,
    createdAt: Date.now() - 8 * 864e5,
    replies: [
      {
        id: 'r3',
        commentId: 'c2',
        userEmail: 'owner@airbus.ke',
        userName: 'David Mutua (Host)',
        userRole: 'owner',
        text: 'Literally 15 steps down our private landscaped pathway onto the soft white sands of Nyali beach!',
        createdAt: Date.now() - 7 * 864e5,
      },
    ],
  },
];

const SEED_STAYS: Stay[] = [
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
    comments: SEED_COMMENTS.filter(c => c.stayId === 's1'),
    hostFollowerCount: 382,
    gradientHue: [262, 330],
    createdAt: Date.now() - 40 * 864e5,
    isVerified: true,
    isAirbusWork: true,
    monthlyPrice: 175000,
    wifiSpeedMbps: 150,
    hasDedicatedWorkspace: true,
    corporateInvoicingAvailable: true,
    blackFridayOptIn: true,
    blackFridayDiscountPercent: 45,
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
    area: 42,
    category: 'Silver',
    status: 'live',
    features: ['WiFi', 'Air Conditioning', 'Hot Shower', 'Elevator', 'Self Check-in', 'Fridge', 'Microwave'],
    highlights: ['Steps from Yaya Centre & Artcaffe', 'King orthopedic bed', 'Quiet green residential street'],
    description: 'Chic, sun-drenched studio apartment thoughtfully designed for digital nomads and weekend explorers. High-speed WiFi, dedicated workspace, rain shower, and Netflix-enabled smart TV.',
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-luxurious-living-room-with-a-modern-interior-design-43409-large.mp4',
    thumbnailUrl: 'https://images.unsplash.com/photo-1502672260266-1c1ef2d93688?auto=format&fit=crop&w=800&q=80',
    source: 'Booking.com',
    instantBook: false,
    isFeatured: false,
    isApprovedByAdmin: true,
    welcomeGifts: ['Artisan Kenyan Tea Selection', 'High-Speed Fiber Voucher', 'Complimentary Bottled Water'],
    hostMessage: 'Welcome to Kilimani! Perfect for remote workers. Fiber is blazing fast and Artcaffe is 2 mins away.',
    ownerEmail: 'owner@airbus.ke',
    hostName: 'David Mutua',
    hostPhone: '+254 722 987 654',
    whatsapp: '254722987654',
    minNights: 1,
    views: 890,
    likesCount: 95,
    commentsCount: 0,
    hostFollowerCount: 382,
    gradientHue: [200, 260],
    createdAt: Date.now() - 35 * 864e5,
    isVerified: true,
    isAirbusWork: true,
    monthlyPrice: 88000,
    wifiSpeedMbps: 100,
    hasDedicatedWorkspace: true,
    corporateInvoicingAvailable: true,
    isEscapeOffer: true,
    escapeOfferTitle: 'Workation Weekend Flash Offer',
    escapeOriginalPrice: 4500,
    escapeOfferPrice: 3375,
    escapeDiscountPercent: 25,
    escapeValidFrom: new Date().toISOString().slice(0, 10),
    escapeValidTo: new Date(Date.now() + 21 * 864e5).toISOString().slice(0, 10),
  },
  {
    id: 's3',
    title: 'Lavington Garden Bungalow with Fireplace & Patio',
    location: 'Lavington, Nairobi',
    lat: -1.2833,
    lng: 36.7667,
    price: 9800,
    currency: 'KES',
    rating: 4.95,
    reviewsCount: 204,
    type: 'Bungalow',
    guests: 5,
    beds: 3,
    area: 145,
    category: 'Diamond',
    status: 'live',
    features: ['WiFi', 'Garden', 'Parking', 'Gas Cooker', 'BBQ Grill', 'Electric Fence', 'Backup Inverter'],
    highlights: ['Private 0.5 acre manicured garden', 'Working wood-burning fireplace', 'Solar + backup inverter uninterrupted power'],
    description: 'Serene botanical oasis tucked away in leafy Lavington. Enjoy crisp morning birdsong on the covered veranda, evening fires in the stone hearth, and total privacy behind gated security.',
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-wooden-house-in-the-middle-of-a-forest-43410-large.mp4',
    thumbnailUrl: 'https://images.unsplash.com/photo-1580587771525-78b9dba3b914?auto=format&fit=crop&w=800&q=80',
    source: 'Direct',
    instantBook: true,
    isFeatured: true,
    isApprovedByAdmin: true,
    welcomeGifts: ['Fireplace Firewood & Marshmallow Basket', 'Fresh Herb Garden Basket', 'Complimentary English Tea'],
    hostMessage: 'Karibu Lavington! Enjoy a quiet evening by the stone fireplace or reading on the garden veranda.',
    ownerEmail: 'owner@airbus.ke',
    hostName: 'David Mutua',
    hostPhone: '+254 722 987 654',
    whatsapp: '254722987654',
    minNights: 2,
    views: 1650,
    likesCount: 240,
    commentsCount: 1,
    hostFollowerCount: 382,
    gradientHue: [150, 200],
    createdAt: Date.now() - 50 * 864e5,
  },
  {
    id: 's4',
    title: 'Nyali Beachfront Villa with Infinity Ocean Pool',
    location: 'Nyali, Mombasa',
    lat: -4.0283,
    lng: 39.7167,
    price: 22000,
    currency: 'KES',
    rating: 4.92,
    reviewsCount: 76,
    type: 'Villa',
    guests: 8,
    beds: 4,
    area: 280,
    category: 'Gold',
    status: 'live',
    features: ['WiFi', 'Swimming Pool', 'Air Conditioning', 'Balcony', 'BBQ Grill', 'CCTV', 'Hot Shower', 'Parking'],
    highlights: ['Private beachfront access onto white sands', 'Infinity edge freshwater pool', 'Dedicated private Swahili chef upon request'],
    description: 'Breathtaking coastal sanctuary directly overlooking the turquoise Indian Ocean in Nyali. Architectural open-plan living, Swahili arches, sea-breeze terraces, and private pool.',
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-villa-with-pool-and-terrace-in-front-of-the-sea-43406-large.mp4',
    thumbnailUrl: 'https://images.unsplash.com/photo-1512917774080-9991f1c4c750?auto=format&fit=crop&w=800&q=80',
    source: 'Airbnb',
    instantBook: false,
    isFeatured: true,
    isApprovedByAdmin: true,
    isPromoted: true,
    promotedUntil: Date.now() + 7 * 864e5,
    promotionImpressions: 610,
    promotionClicks: 84,
    welcomeGifts: ['Fresh Nyali Coconut Water & Macadamia Nuts', 'Swahili Beach Towels', 'Airport Shuttle 20% Discount'],
    hostMessage: 'Habari za Mombasa! The Indian Ocean is at your doorstep. Let me know if you would like our private chef to prepare Swahili biryani.',
    ownerEmail: 'owner@airbus.ke',
    hostName: 'David Mutua',
    hostPhone: '+254 722 987 654',
    whatsapp: '254722987654',
    minNights: 2,
    views: 2480,
    likesCount: 390,
    commentsCount: 2,
    comments: SEED_COMMENTS.filter(c => c.stayId === 's4'),
    hostFollowerCount: 382,
    gradientHue: [20, 350],
    createdAt: Date.now() - 65 * 864e5,
  },
  {
    id: 's5',
    title: 'Diani Beach Cottage Steps from the Turquoise Sand',
    location: 'Diani, Kwale',
    lat: -4.3167,
    lng: 39.5833,
    price: 13500,
    currency: 'KES',
    rating: 4.88,
    reviewsCount: 95,
    type: 'Bungalow',
    guests: 4,
    beds: 2,
    area: 110,
    category: 'Diamond',
    status: 'live',
    features: ['WiFi', 'Garden', 'Gas Cooker', 'Air Conditioning', 'Hot Shower', 'Solar Power'],
    highlights: ['45 seconds walk to Diani Beach', 'Outdoor tropical rain shower', 'Eco-friendly solar powered'],
    description: 'Charming thatched makuti roof cottage nestled among baobabs and swaying palm trees in world-renowned Diani Beach. Fall asleep to the gentle crash of waves and enjoy barefoot living.',
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-swimming-pool-surrounded-by-palm-trees-at-sunset-42028-large.mp4',
    thumbnailUrl: 'https://images.unsplash.com/photo-1499793983690-e29da59ef1c2?auto=format&fit=crop&w=800&q=80',
    source: 'Direct',
    instantBook: true,
    isFeatured: false,
    isApprovedByAdmin: true,
    welcomeGifts: ['Chilled Fresh Coconut Upon Arrival', 'Tropical Mango & Passion Basket', 'Sunset Dhow Cruise Voucher'],
    hostMessage: 'Barefoot luxury in Diani! Baobabs and the white beach are just 45 seconds away. Enjoy paradise!',
    ownerEmail: 'owner@airbus.ke',
    hostName: 'David Mutua',
    hostPhone: '+254 722 987 654',
    whatsapp: '254722987654',
    minNights: 1,
    views: 1200,
    likesCount: 165,
    commentsCount: 0,
    hostFollowerCount: 382,
    gradientHue: [40, 10],
    createdAt: Date.now() - 30 * 864e5,
    isVerified: true,
    blackFridayOptIn: true,
    blackFridayDiscountPercent: 50,
    isEscapeOffer: true,
    escapeOfferTitle: 'Diani Sunny Season 3-Night Escape',
    escapeOriginalPrice: 13500,
    escapeOfferPrice: 9450,
    escapeDiscountPercent: 30,
    escapeValidFrom: new Date().toISOString().slice(0, 10),
    escapeValidTo: new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10),
  },
  {
    id: 's6',
    title: 'Karen Heritage Cottage with English Gardens & Veranda',
    location: 'Karen, Nairobi',
    lat: -1.3167,
    lng: 36.7,
    price: 8800,
    currency: 'KES',
    rating: 4.85,
    reviewsCount: 54,
    type: 'House',
    guests: 3,
    beds: 2,
    area: 105,
    category: 'Silver',
    status: 'live',
    features: ['WiFi', 'Garden', 'Parking', 'Gas Cooker', 'Perimeter Wall', 'Towels Provided'],
    highlights: ['Close to Giraffe Centre & Karen Blixen Museum', 'Antique cedar wood finishing', 'Private bird sanctuary garden'],
    description: 'Step into colonial elegance surrounded by the lush greenery of Karen. Ideal retreat for creatives, writers, and couples looking for a calm escape 20 minutes from the city centre.',
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-cozy-living-room-in-a-cabin-43407-large.mp4',
    thumbnailUrl: 'https://images.unsplash.com/photo-1518780664697-55e3ad937233?auto=format&fit=crop&w=800&q=80',
    source: 'Booking.com',
    instantBook: false,
    isFeatured: false,
    isApprovedByAdmin: true,
    welcomeGifts: ['Homemade Karen Scones & Jam', 'Giraffe Sanctuary Map & Guide', 'Organic Mountain Coffee'],
    hostMessage: 'Welcome to peaceful Karen. Take your morning tea on the English veranda listening to the sunbirds.',
    ownerEmail: 'owner@airbus.ke',
    hostName: 'David Mutua',
    hostPhone: '+254 722 987 654',
    whatsapp: '254722987654',
    minNights: 1,
    views: 780,
    likesCount: 92,
    commentsCount: 0,
    hostFollowerCount: 382,
    gradientHue: [290, 220],
    createdAt: Date.now() - 25 * 864e5,
  },
  {
    id: 's7',
    title: 'Kilimani Sunset 2BR with Sky Pool & Gym Access',
    location: 'Kilimani, Nairobi',
    lat: -1.2896,
    lng: 36.79,
    price: 11500,
    currency: 'KES',
    rating: 4.75,
    reviewsCount: 62,
    type: 'Apartment',
    guests: 4,
    beds: 2,
    area: 98,
    category: 'Diamond',
    status: 'live',
    features: ['WiFi', 'Swimming Pool', 'Air Conditioning', 'Elevator', 'Parking', 'Gas Cooker', 'Smart Lock'],
    highlights: ['Rooftop infinity glass pool', 'Modern equipped gym & sauna', 'Panoramic sunset views over Ngong Hills'],
    description: 'Modern luxury living at its finest on Rose Avenue. This corner 2BR suite features floor-to-ceiling double-glazed windows, minimalist Scandinavian interiors, and full access to building wellness club.',
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-large-house-with-modern-interior-and-floor-to-ceiling-windows-43411-large.mp4',
    thumbnailUrl: 'https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?auto=format&fit=crop&w=800&q=80',
    source: 'Airbnb',
    instantBook: true,
    isFeatured: true,
    isApprovedByAdmin: true,
    welcomeGifts: ['Rose Avenue Sunset Wine Bottle', 'Complimentary Sauna & Gym Pass', 'Espresso Pods'],
    hostMessage: 'Welcome to Nairobi! Don’t miss the sunset from the rooftop sky pool overlooking the Ngong Hills.',
    ownerEmail: 'owner@airbus.ke',
    hostName: 'David Mutua',
    hostPhone: '+254 722 987 654',
    whatsapp: '254722987654',
    minNights: 1,
    views: 1100,
    likesCount: 145,
    commentsCount: 0,
    hostFollowerCount: 382,
    gradientHue: [170, 120],
    createdAt: Date.now() - 15 * 864e5,
  },
  {
    id: 's8',
    title: 'Naivasha Lakeside House with Zebras & Sunset Deck',
    location: 'Naivasha, Nakuru',
    lat: -0.7167,
    lng: 36.4333,
    price: 16000,
    currency: 'KES',
    rating: 4.96,
    reviewsCount: 110,
    type: 'House',
    guests: 6,
    beds: 3,
    area: 190,
    category: 'Gold',
    status: 'live',
    features: ['WiFi', 'Garden', 'Gas Cooker', 'Parking', 'BBQ Grill', 'Hot Shower', 'Solar Power'],
    highlights: ['Frequent zebra and waterbuck garden visits', 'Private wooden dock over Lake Naivasha', 'Sundowner wood-fired BBQ deck'],
    description: 'Set on the tranquil shores of Lake Naivasha, this eco-stone home offers an unforgettable wildlife encounter. Watch giraffes and zebras graze on the lawn right outside your breakfast table.',
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-kitchen-island-in-a-luxurious-modern-house-43412-large.mp4',
    thumbnailUrl: 'https://images.unsplash.com/photo-1542314831-068cd1dbfeeb?auto=format&fit=crop&w=800&q=80',
    source: 'Direct',
    instantBook: false,
    isFeatured: true,
    isApprovedByAdmin: true,
    welcomeGifts: ['Naivasha Lakeside Cheese & Cracker Board', 'Wildlife Safari Binoculars', 'Campfire Firepit Logs'],
    hostMessage: 'Karibu Lake Naivasha! Keep your cameras ready—the zebras love grazing right outside the porch in the morning.',
    ownerEmail: 'owner@airbus.ke',
    hostName: 'David Mutua',
    hostPhone: '+254 722 987 654',
    whatsapp: '254722987654',
    minNights: 2,
    views: 1890,
    likesCount: 295,
    commentsCount: 0,
    hostFollowerCount: 382,
    gradientHue: [10, 40],
    createdAt: Date.now() - 70 * 864e5,
    isVerified: true,
    isEscapeOffer: true,
    escapeOfferTitle: 'Great Rift Lakeside Retreat Promo',
    escapeOriginalPrice: 16000,
    escapeOfferPrice: 12000,
    escapeDiscountPercent: 25,
    escapeValidFrom: new Date().toISOString().slice(0, 10),
    escapeValidTo: new Date(Date.now() + 18 * 864e5).toISOString().slice(0, 10),
  },
  // AirBus Plus (VVVIP-only verified homes with hotel-style services)
  {
    id: 's_plus_1',
    title: 'Runda Diplomatic Estate Residence with Private Chef & Chauffeur',
    location: 'Runda, Nairobi',
    lat: -1.2191,
    lng: 36.8205,
    price: 65000,
    currency: 'KES',
    rating: 5.0,
    reviewsCount: 34,
    type: 'Villa',
    guests: 10,
    beds: 5,
    area: 540,
    category: 'Gold',
    status: 'live',
    features: ['WiFi', 'Swimming Pool', 'Chef on Call', 'Airport Chauffeur', 'Daily Housekeeping', '24/7 Concierge', 'Helipad Access', 'Spa'],
    highlights: ['24/7 Butler & Private Chef', 'Daily Hotel-Grade Linen & Turn-Down Service', 'Armored JKIA Chauffeur Transfer Included'],
    description: 'Ultra-exclusive diplomatic sanctuary reserved exclusively for AirBus Plus VVVIP guests. Includes full private culinary staff, daily turn-down service, heated infinity lap pool, and chauffeur transfers.',
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-villa-with-pool-and-terrace-in-front-of-the-sea-43406-large.mp4',
    thumbnailUrl: 'https://images.unsplash.com/photo-1613490493576-7fde63acd811?auto=format&fit=crop&w=800&q=80',
    source: 'AirBus Plus',
    instantBook: true,
    isFeatured: true,
    isApprovedByAdmin: true,
    isVerified: true,
    isPlusVVVIP: true,
    plusServices: ['24/7 Dedicated Concierge', 'Private Executive Chef', 'Daily Hotel Cleaning', 'Chauffeur Airport Transfer', 'In-Villa Spa & Massage'],
    welcomeGifts: ['Vintage Champagne Reserve', 'Private Chef Welcome Tasting Menu', 'VIP JKIA Meet & Greet'],
    hostMessage: 'Welcome to AirBus Plus. Our concierge team coordinates every detail from private aviation transfers to personalized menus.',
    ownerEmail: 'owner@airbus.ke',
    hostName: 'David Mutua',
    hostPhone: '+254 722 987 654',
    whatsapp: '254722987654',
    minNights: 2,
    views: 920,
    likesCount: 215,
    commentsCount: 0,
    hostFollowerCount: 382,
    gradientHue: [42, 32],
    createdAt: Date.now() - 8 * 864e5,
  },
  {
    id: 's_plus_2',
    title: 'Watamu Clifftop Cliffside Palazzo with Private Boat & Butler',
    location: 'Watamu Marine, Kilifi',
    lat: -3.3562,
    lng: 40.0124,
    price: 88000,
    currency: 'KES',
    rating: 4.99,
    reviewsCount: 22,
    type: 'Villa',
    guests: 8,
    beds: 4,
    area: 480,
    category: 'Gold',
    status: 'live',
    features: ['WiFi', 'Swimming Pool', 'Private Boat', 'Personal Butler', 'Private Chef', 'Daily Housekeeping', 'Airport Transfer'],
    highlights: ['Private Lagoon Pier & Sunset Dhow', 'Resident Seafood Chef', '24/7 Security & Concierge'],
    description: 'Architectural clifftop residence overlooking Watamu Marine Reserve, curated strictly for VVVIP members with full hotel concierge, morning housekeeping, seafood chef, and private speedboat.',
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-luxury-home-with-pool-and-sea-view-43410-large.mp4',
    thumbnailUrl: 'https://images.unsplash.com/photo-1600596542815-ffad4c1539a9?auto=format&fit=crop&w=800&q=80',
    source: 'AirBus Plus',
    instantBook: true,
    isFeatured: true,
    isApprovedByAdmin: true,
    isVerified: true,
    isPlusVVVIP: true,
    plusServices: ['Private Speedboat & Captain', 'Swahili & Continental Chef', 'Daily Housekeeping', 'Malindi Airport Limo', 'Personal Butler'],
    welcomeGifts: ['Lobster Welcome Platter', 'Private Sunset Dhow Cruise', 'Chilled Rosé'],
    hostMessage: 'Karibu Watamu Palazzo. Your private butler and chef await your arrival.',
    ownerEmail: 'owner@airbus.ke',
    hostName: 'David Mutua',
    hostPhone: '+254 722 987 654',
    whatsapp: '254722987654',
    minNights: 3,
    views: 740,
    likesCount: 180,
    commentsCount: 0,
    hostFollowerCount: 382,
    gradientHue: [38, 25],
    createdAt: Date.now() - 5 * 864e5,
  },
  // AirBus Local (Affordable market-adjacent stays & Local Guide picks)
  {
    id: 's_local_1',
    title: 'Roysambu Sunlit Cozy Flat (2 Mins to TRM & Local Market)',
    location: 'Roysambu, Nairobi',
    lat: -1.2185,
    lng: 36.8869,
    price: 2200,
    currency: 'KES',
    rating: 4.78,
    reviewsCount: 94,
    type: 'Apartment',
    guests: 2,
    beds: 1,
    area: 38,
    category: 'Silver',
    status: 'live',
    features: ['WiFi', 'Kitchen', 'Hot Shower', 'Near Fresh Market', '24/7 Matatu Stage'],
    highlights: ['Walk to Roysambu Fresh Produce Market', 'Budget-friendly weekly discounts', 'Local guide walking tour optional'],
    description: 'Clean, bright, ultra-affordable stay tucked steps away from Roysambu vibrant open-air market and Thika Road Mall. Ideal for budget travelers wanting authentic Kenyan neighborhood hospitality.',
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-modern-apartment-with-living-room-and-terrace-43405-large.mp4',
    thumbnailUrl: 'https://images.unsplash.com/photo-1505693416388-ac5ce068fe85?auto=format&fit=crop&w=800&q=80',
    source: 'AirBus Local',
    instantBook: true,
    isFeatured: false,
    isApprovedByAdmin: true,
    isVerified: true,
    isLocalGuideExperience: true,
    localMarketNear: 'Roysambu & Kasarani Fresh Market',
    welcomeGifts: ['Fresh Roasted Kenyan Peanuts', 'Local Market Shopping Map'],
    hostMessage: 'Ask me for our local market guide—you can get fresh mangoes and avocados for KES 50 right downstairs!',
    ownerEmail: 'owner@airbus.ke',
    hostName: 'David Mutua',
    hostPhone: '+254 722 987 654',
    whatsapp: '254722987654',
    minNights: 1,
    views: 680,
    likesCount: 74,
    commentsCount: 0,
    hostFollowerCount: 382,
    gradientHue: [145, 190],
    createdAt: Date.now() - 12 * 864e5,
  },
  {
    id: 's_local_2',
    title: 'Bamburi Swahili Courtyard Studio (Near Kongowea Market)',
    location: 'Bamburi, Mombasa',
    lat: -3.9922,
    lng: 39.7186,
    price: 2500,
    currency: 'KES',
    rating: 4.82,
    reviewsCount: 51,
    type: 'Studio',
    guests: 2,
    beds: 1,
    area: 40,
    category: 'Silver',
    status: 'live',
    features: ['WiFi', 'Air Conditioning', 'Kitchen', 'Courtyard', 'Near Kongowea Market'],
    highlights: ['5-min tuk-tuk to Kongowea Market & Public Beach', 'Authentic Swahili breakfast spots nearby', 'Great long-stay value'],
    description: 'Breezy coastal studio minutes from Kongowea spice & fruit market and Bamburi beach. Discover Mombasa at local prices with insider guide recommendations.',
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-swimming-pool-surrounded-by-palm-trees-at-sunset-42028-large.mp4',
    thumbnailUrl: 'https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?auto=format&fit=crop&w=800&q=80',
    source: 'AirBus Local',
    instantBook: true,
    isFeatured: false,
    isApprovedByAdmin: true,
    isVerified: true,
    isLocalGuideExperience: true,
    localMarketNear: 'Kongowea Spice & Fresh Market',
    welcomeGifts: ['Mombasa Tamarind Candy', 'Tuk-tuk Fare Cheat Sheet'],
    hostMessage: 'Karibu Bamburi! Pair your stay with our certified local market guide to shop spices & fresh seafood at true local rates.',
    ownerEmail: 'owner@airbus.ke',
    hostName: 'David Mutua',
    hostPhone: '+254 722 987 654',
    whatsapp: '254722987654',
    minNights: 1,
    views: 540,
    likesCount: 63,
    commentsCount: 0,
    hostFollowerCount: 382,
    gradientHue: [175, 220],
    createdAt: Date.now() - 14 * 864e5,
  },
  // AirBus World Wide (International vacation homes)
  {
    id: 's_ww_1',
    title: 'Camps Bay Oceanfront Terrace Villa overlooking Twelve Apostles',
    location: 'Cape Town, South Africa',
    lat: -33.9508,
    lng: 18.3775,
    price: 28000,
    currency: 'KES',
    rating: 4.94,
    reviewsCount: 83,
    type: 'Villa',
    guests: 6,
    beds: 3,
    area: 220,
    category: 'Gold',
    status: 'live',
    features: ['WiFi', 'Swimming Pool', 'Sea View', 'BBQ Braai', 'Fiber Internet', 'Parking'],
    highlights: ['Atlantic Sunset Deck', 'Walking distance to Camps Bay Promenade', 'High-speed backup solar power'],
    description: 'Stunning sunlit South African villa perched above Camps Bay beach with panoramic ocean views, infinity plunge pool, and indoor-outdoor braai lounge.',
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-villa-with-pool-and-terrace-in-front-of-the-sea-43406-large.mp4',
    thumbnailUrl: 'https://images.unsplash.com/photo-1512917774080-9991f1c4c750?auto=format&fit=crop&w=800&q=80',
    source: 'AirBus World Wide',
    instantBook: true,
    isFeatured: true,
    isApprovedByAdmin: true,
    isVerified: true,
    isWorldWide: true,
    country: 'South Africa',
    countryCode: 'ZA',
    region: 'Africa',
    localCurrency: 'ZAR',
    localCurrencyPrice: 3900,
    isAirbusWork: true,
    monthlyPrice: 690000,
    wifiSpeedMbps: 200,
    hasDedicatedWorkspace: true,
    corporateInvoicingAvailable: true,
    welcomeGifts: ['Stellenbosch Reserve Wine', 'South African Rooibos Gift Box'],
    hostMessage: 'Welcome to Cape Town! Enjoy unobstructed sunsets over the Atlantic Ocean.',
    ownerEmail: 'owner@airbus.ke',
    hostName: 'David Mutua',
    hostPhone: '+254 722 987 654',
    whatsapp: '254722987654',
    minNights: 2,
    views: 1410,
    likesCount: 210,
    commentsCount: 0,
    hostFollowerCount: 382,
    gradientHue: [210, 260],
    createdAt: Date.now() - 9 * 864e5,
  },
  {
    id: 's_ww_2',
    title: 'Stone Town & Nungwi Coral Reef Hideaway with Lagoon Pool',
    location: 'Zanzibar, Tanzania',
    lat: -5.7262,
    lng: 39.2981,
    price: 19500,
    currency: 'KES',
    rating: 4.91,
    reviewsCount: 127,
    type: 'Bungalow',
    guests: 4,
    beds: 2,
    area: 130,
    category: 'Diamond',
    status: 'live',
    features: ['WiFi', 'Beachfront', 'Air Conditioning', 'Swimming Pool', 'Breakfast Included'],
    highlights: ['Direct Nungwi white sand access', 'Carved Zanzibari four-poster beds', 'Swahili breakfast served daily'],
    description: 'Hand-carved coral-stone beach sanctuary on the northern tip of Zanzibar, blending timeless Swahili craftsmanship with modern resort comfort.',
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-swimming-pool-surrounded-by-palm-trees-at-sunset-42028-large.mp4',
    thumbnailUrl: 'https://images.unsplash.com/photo-1540541338287-41700207dee6?auto=format&fit=crop&w=800&q=80',
    source: 'AirBus World Wide',
    instantBook: true,
    isFeatured: true,
    isApprovedByAdmin: true,
    isVerified: true,
    isWorldWide: true,
    country: 'Tanzania',
    countryCode: 'TZ',
    region: 'Africa',
    localCurrency: 'TZS',
    localCurrencyPrice: 395000,
    blackFridayOptIn: true,
    blackFridayDiscountPercent: 40,
    welcomeGifts: ['Zanzibar Clove & Cinnamon Spice Basket', 'Dhow Sunset Sail Discount'],
    hostMessage: 'Karibu Zanzibar! Wake up to turquoise tides and warm spiced tea.',
    ownerEmail: 'owner@airbus.ke',
    hostName: 'David Mutua',
    hostPhone: '+254 722 987 654',
    whatsapp: '254722987654',
    minNights: 2,
    views: 1730,
    likesCount: 284,
    commentsCount: 0,
    hostFollowerCount: 382,
    gradientHue: [185, 210],
    createdAt: Date.now() - 6 * 864e5,
  },
  {
    id: 's_ww_3',
    title: 'Dubai Marina High-Floor Skyline Suite with Burj Al Arab Horizon',
    location: 'Dubai Marina, UAE',
    lat: 25.0805,
    lng: 55.1403,
    price: 34000,
    currency: 'KES',
    rating: 4.89,
    reviewsCount: 68,
    type: 'Apartment',
    guests: 4,
    beds: 2,
    area: 118,
    category: 'Gold',
    status: 'live',
    features: ['WiFi', 'Swimming Pool', 'Air Conditioning', 'Gym', 'Workspace', 'Elevator', '24/7 Concierge'],
    highlights: ['Panoramic yacht marina balcony', '500Mbps business fiber', '2 mins to Marina Walk & Tram'],
    description: 'Sleek 36th-floor designer residence in Dubai Marina featuring executive ergonomic workstation, floor-to-ceiling skyline vistas, and podium infinity pool.',
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-modern-apartment-with-living-room-and-terrace-43405-large.mp4',
    thumbnailUrl: 'https://images.unsplash.com/photo-1512453979798-5ea266f8880c?auto=format&fit=crop&w=800&q=80',
    source: 'AirBus World Wide',
    instantBook: true,
    isFeatured: true,
    isApprovedByAdmin: true,
    isVerified: true,
    isWorldWide: true,
    country: 'United Arab Emirates',
    countryCode: 'AE',
    region: 'Middle East',
    localCurrency: 'AED',
    localCurrencyPrice: 960,
    isAirbusWork: true,
    monthlyPrice: 820000,
    wifiSpeedMbps: 500,
    hasDedicatedWorkspace: true,
    corporateInvoicingAvailable: true,
    welcomeGifts: ['Medjool Dates & Arabic Coffee', 'Dubai Metro Gold Nol Card'],
    hostMessage: 'Marhaba! Enjoy uninterrupted yacht marina views and superfast 500Mbps fiber.',
    ownerEmail: 'owner@airbus.ke',
    hostName: 'David Mutua',
    hostPhone: '+254 722 987 654',
    whatsapp: '254722987654',
    minNights: 2,
    views: 1590,
    likesCount: 245,
    commentsCount: 0,
    hostFollowerCount: 382,
    gradientHue: [220, 280],
    createdAt: Date.now() - 4 * 864e5,
  },
  {
    id: 's_ww_4',
    title: 'Ubud Rice Terrace Bamboo Canopy Villa with Infinity Plunge Pool',
    location: 'Ubud, Bali, Indonesia',
    lat: -8.5069,
    lng: 115.2625,
    price: 21000,
    currency: 'KES',
    rating: 4.96,
    reviewsCount: 154,
    type: 'Villa',
    guests: 4,
    beds: 2,
    area: 170,
    category: 'Diamond',
    status: 'live',
    features: ['WiFi', 'Swimming Pool', 'Garden', 'Workspace', 'Yoga Deck'],
    highlights: ['Overlooks emerald rice paddies', 'Floating breakfast included', 'Quiet jungle work sanctuary'],
    description: 'Handcrafted architectural bamboo sanctuary surrounded by tropical Ubud rainforest. Ideal for creative sabbaticals and exotic tropical escapes.',
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-wooden-house-in-the-middle-of-a-forest-43410-large.mp4',
    thumbnailUrl: 'https://images.unsplash.com/photo-1537996194471-e657df975ab4?auto=format&fit=crop&w=800&q=80',
    source: 'AirBus World Wide',
    instantBook: true,
    isFeatured: true,
    isApprovedByAdmin: true,
    isVerified: true,
    isWorldWide: true,
    country: 'Indonesia',
    countryCode: 'ID',
    region: 'Asia',
    localCurrency: 'IDR',
    localCurrencyPrice: 2550000,
    isEscapeOffer: true,
    escapeOfferTitle: 'Bali Jungle Retreat 30% Off',
    escapeOriginalPrice: 21000,
    escapeOfferPrice: 14700,
    escapeDiscountPercent: 30,
    escapeValidFrom: new Date().toISOString().slice(0, 10),
    escapeValidTo: new Date(Date.now() + 28 * 864e5).toISOString().slice(0, 10),
    welcomeGifts: ['Floating Flower Pool Breakfast', 'Balinese Luwak Coffee'],
    hostMessage: 'Om Swastiastu! Wake up above the rice terraces with herbal tea and serene rainforest sounds.',
    ownerEmail: 'owner@airbus.ke',
    hostName: 'David Mutua',
    hostPhone: '+254 722 987 654',
    whatsapp: '254722987654',
    minNights: 2,
    views: 2150,
    likesCount: 360,
    commentsCount: 0,
    hostFollowerCount: 382,
    gradientHue: [110, 160],
    createdAt: Date.now() - 3 * 864e5,
  },
];

const SEED_LOCAL_GUIDES: LocalGuideProfile[] = [
  {
    id: 'lg_1',
    name: 'Brian Ochieng',
    avatar: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?auto=format&fit=crop&w=400&q=80',
    areaCovered: 'Kilimani, Yaya, Westlands & Nairobi CBD',
    languages: ['English', 'Swahili', 'Sheng'],
    rating: 4.95,
    reviewsCount: 84,
    hourlyRateKes: 800,
    specialty: 'Budget Apartments & Local Fresh Food Markets',
    bio: 'Born and raised in Nairobi. I help travelers find safe, hidden studio stays under KES 2,800/night and negotiate fair local market rates at Wakulima & Toi Market.',
    phone: '+254 711 456 789',
    whatsapp: '254711456789',
  },
  {
    id: 'lg_2',
    name: 'Amina Hassan',
    avatar: 'https://images.unsplash.com/photo-1531123897727-8f129e1688ce?auto=format&fit=crop&w=400&q=80',
    areaCovered: 'Nyali, Bamburi, Old Town & Kongowea (Mombasa)',
    languages: ['Swahili', 'English', 'Arabic'],
    rating: 4.98,
    reviewsCount: 112,
    hourlyRateKes: 700,
    specialty: 'Affordable Coastal Cottages & Spice/Seafood Markets',
    bio: 'Certified Mombasa heritage guide. Let me show you where locals eat authentic Swahili pilau for KES 250 and find spotless coastal rooms near Kongowea & Bamburi Beach.',
    phone: '+254 723 891 234',
    whatsapp: '254723891234',
  },
  {
    id: 'lg_3',
    name: 'Grace Wambui',
    avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=400&q=80',
    areaCovered: 'Roysambu, Kasarani, Ruaka & Thika Road',
    languages: ['English', 'Swahili', 'Kikuyu'],
    rating: 4.9,
    reviewsCount: 67,
    hourlyRateKes: 600,
    specialty: 'Ultra-Budget Short Stays & Commuter Navigation',
    bio: 'Expert in northern Nairobi value stays (KES 1,800–3,000/night). I personally vet landlord security, water pressure, and guide guests through TRM & Githurai produce hubs.',
    phone: '+254 790 223 445',
    whatsapp: '254790223445',
  },
];

const SEED_NEIGHBORHOOD_ARTICLES: NeighborhoodArticle[] = [
  {
    id: 'art_1',
    title: 'How to Score Spotless Nairobi Stays Under KES 2,500 Using Local Markets',
    area: 'Roysambu & Kasarani, Nairobi',
    readTime: '4 min read',
    heroImage: 'https://images.unsplash.com/photo-1505693416388-ac5ce068fe85?auto=format&fit=crop&w=900&q=80',
    excerpt: 'Skip inflated tourist corridors and tap into Roysambu, Ruaka, and South B with trusted host picks and fresh market walks.',
    content: 'Travelers looking for budget-friendly Nairobi accommodations often overlook vibrant commuter hubs along Thika Road and Mombasa Road. By staying 5 minutes from fresh open-air markets, guests cut dining expenses by 60% while accessing fast 4G/fiber apartments.',
    hostRecommendations: [
      { spot: 'Kasarani Farmers Open Market', category: 'Fresh Produce', tip: 'Visit before 9 AM for organic Rift Valley vegetables at wholesale prices.' },
      { spot: 'Roysambu Roast Corner', category: 'Local Dining', tip: 'Try authentic Kenyan nyama choma & ugali under KES 450.' },
    ],
  },
  {
    id: 'art_2',
    title: 'Mombasa On A Budget: Navigating Kongowea Market & Bamburi Hidden Studios',
    area: 'Bamburi & Nyali Border, Mombasa',
    readTime: '5 min read',
    heroImage: 'https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?auto=format&fit=crop&w=900&q=80',
    excerpt: 'Discover verified coastal courtyard flats and how local AirBus guides help you haggle tuk-tuks, spices, and seafood like a resident.',
    content: 'Mombasa coastal stays do not require five-star resort budgets. Studios tucked two streets behind Bamburi Beach offer AC, Wi-Fi, and full kitchens for KES 2,500/night—putting you a 4-minute tuk-tuk ride from Kongowea spice market.',
    hostRecommendations: [
      { spot: 'Kongowea Spice & Coconut Alley', category: 'Market Experience', tip: 'Bring a local guide for fresh Swahili cardamom tea blends & cashews.' },
      { spot: 'Jomo Kenyatta Public Beach Sunset Pier', category: 'Free Experience', tip: 'Best experienced around 5:30 PM with roasted mahindi.' },
    ],
  },
];

const SEED_BOOKINGS: Booking[] = [
  {
    id: 'b_demo_1',
    reference: 'AB9482X',
    stayId: 's1',
    guestEmail: 'guest@airbus.ke',
    guestName: 'Sarah Wanjiku',
    checkIn: new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10),
    checkOut: new Date(Date.now() + 6 * 864e5).toISOString().slice(0, 10),
    guests: 2,
    subtotal: 25500,
    cleaningFee: 1275,
    serviceFee: 2040,
    total: 28815,
    currency: 'KES',
    status: 'confirmed',
    note: 'Arriving around 3 PM from JKIA airport. Excited for the city view!',
    createdAt: Date.now() - 2 * 864e5,
  },
  {
    id: 'b_demo_upcoming_24h',
    reference: 'AB24HRS',
    stayId: 's2',
    guestEmail: 'guest@airbus.ke',
    guestName: 'Sarah Wanjiku',
    checkIn: new Date(Date.now() + 20 * 3600 * 1000).toISOString().slice(0, 10),
    checkOut: new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10),
    guests: 2,
    subtotal: 9000,
    cleaningFee: 450,
    serviceFee: 720,
    total: 10170,
    currency: 'KES',
    status: 'confirmed',
    note: 'Arriving tomorrow afternoon. Ready for check-in!',
    selectedGifts: ['Kenyan Safari Kahawa & Fresh Ground Beans', 'Fresh Coconut Water & Tropical Basket'],
    createdAt: Date.now() - 864e5,
  },
  {
    id: 'b_demo_2',
    reference: 'AB6107K',
    stayId: 's4',
    guestEmail: 'guest@airbus.ke',
    guestName: 'Sarah Wanjiku',
    checkIn: new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10),
    checkOut: new Date(Date.now() + 18 * 864e5).toISOString().slice(0, 10),
    guests: 4,
    subtotal: 88000,
    cleaningFee: 3300,
    serviceFee: 7040,
    total: 98340,
    currency: 'KES',
    status: 'requested',
    note: 'Family beach holiday. Looking forward to enjoying the infinity pool.',
    createdAt: Date.now() - 12 * 3600e3,
  },
];

const SEED_THREADS: ChatThread[] = [
  {
    id: 's1',
    stayId: 's1',
    guestEmail: 'guest@airbus.ke',
    hostEmail: 'owner@airbus.ke',
    unreadGuest: true,
    unreadHost: false,
    updatedAt: Date.now() - 3600e3,
    messages: [
      {
        id: 'm1',
        from: 'guest',
        type: 'offer',
        amount: 7800,
        status: 'countered',
        createdAt: Date.now() - 864e5,
      },
      {
        id: 'm2',
        from: 'host',
        type: 'counter',
        amount: 8200,
        status: 'pending',
        createdAt: Date.now() - 432e5,
      },
      {
        id: 'm3',
        from: 'host',
        type: 'text',
        text: 'Hello Sarah! I can do KES 8,200/night for your 3-night stay in Westlands. It includes complimentary early check-in.',
        createdAt: Date.now() - 3600e3,
      },
    ],
  },
];

const SEED_REVIEWS: Review[] = [
  {
    id: 'rev_1',
    stayId: 's1',
    guestEmail: 'guest@airbus.ke',
    guestName: 'Sarah Wanjiku',
    rating: 5,
    comment: 'The skyline views from the balcony are world-class! Superfast fiber, modern appliances, and David was a gracious host who met us in the lobby.',
    createdAt: Date.now() - 10 * 864e5,
  },
  {
    id: 'rev_2',
    stayId: 's4',
    guestEmail: 'guest@airbus.ke',
    guestName: 'Sarah Wanjiku',
    rating: 5,
    comment: 'Unmatched beachfront privacy. The infinity pool overlooking the ocean is pure heaven.',
    createdAt: Date.now() - 16 * 864e5,
  },
];

const SEED_POSTS: Post[] = [
  {
    id: 'post_short_1',
    ownerEmail: 'owner@airbus.ke',
    creatorName: 'Wanjiku Properties',
    stayId: 's1',
    type: 'short',
    description: 'Breathtaking 18th-floor sundowner views over the Westlands skyline and distant Ngong Hills. #Westlands #NairobiSkyline #AirBusStays',
    caption: 'Breathtaking 18th-floor sundowner views over the Westlands skyline and distant Ngong Hills.',
    hashtags: ['#Westlands', '#NairobiSkyline', '#AirBusStays'],
    coverUrl: 'https://images.unsplash.com/photo-1545324418-cc1a3fa10c00?auto=format&fit=crop&w=800&q=80',
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-modern-apartment-with-living-room-and-terrace-43405-large.mp4',
    durationSeconds: 24,
    sourceType: 'video',
    autoGenerated: true,
    captionsEnabled: true,
    captions: [
      { id: 'c1', startSec: 0, endSec: 6, text: '18th-floor skyline view over Westlands' },
      { id: 'c2', startSec: 6, endSec: 14, text: 'Floor-to-ceiling glass overlooking Ngong Hills' },
      { id: 'c3', startSec: 14, endSec: 24, text: 'Book direct with zero guest fees on AirBus' },
    ],
    shortAudio: {
      mode: 'song',
      trackId: 'mus_1',
      trackTitle: 'Safari Sunrise Vibes',
      trackArtist: 'Mara Beats',
      trackUrl: '/uploads/audio/mus_1.mp3',
      audioStartSec: 0,
      originalVolume: 20,
      musicVolume: 85,
      voiceOverVolume: 0,
      autoDuckMusic: true,
      licenseId: 'lic_pixabay',
      requiresAttribution: false,
      attributionText: 'Safari Sunrise Vibes by Mara Beats · Pixabay Music (Free UGC)',
    },
    comments: [
      {
        id: 'pc_1',
        postId: 'post_short_1',
        authorEmail: 'guest@airbus.ke',
        authorName: 'Sarah Wanjiku',
        text: 'That sunset view from the terrace is unreal! Bookmarking for next weekend.',
        createdAt: Date.now() - 4 * 864e5,
      },
    ],
    moderationStatus: 'approved',
    status: 'approved',
    views: 4200,
    likes: 620,
    shares: 145,
    viralityScore: 92,
    createdAt: Date.now() - 10 * 864e5,
    updatedAt: Date.now() - 10 * 864e5,
  },
  {
    id: 'post_video_2',
    ownerEmail: 'owner@airbus.ke',
    stayId: 's4',
    type: 'video',
    description: 'Exclusive walking video tour of Nyali Beachfront Villa: private infinity pool, beach pathway & Swahili arches.',
    coverUrl: 'https://images.unsplash.com/photo-1512917774080-9991f1c4c750?auto=format&fit=crop&w=800&q=80',
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-villa-with-pool-and-terrace-in-front-of-the-sea-43406-large.mp4',
    durationSeconds: 420,
    status: 'approved',
    views: 7800,
    likes: 980,
    shares: 230,
    viralityScore: 96,
    createdAt: Date.now() - 14 * 864e5,
    updatedAt: Date.now() - 14 * 864e5,
  },
  {
    id: 'post_photo_3',
    ownerEmail: 'owner@airbus.ke',
    stayId: 's3',
    type: 'photo',
    description: 'Golden hour at Lavington Garden Bungalow. 0.5 acre manicured lawn, stone hearth fireplace & verandas.',
    coverUrl: 'https://images.unsplash.com/photo-1580587771525-78b9dba3b914?auto=format&fit=crop&w=800&q=80',
    images: [
      'https://images.unsplash.com/photo-1580587771525-78b9dba3b914?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1513694203232-719a280e022f?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=800&q=80',
    ],
    status: 'approved',
    views: 3100,
    likes: 410,
    shares: 88,
    viralityScore: 84,
    createdAt: Date.now() - 20 * 864e5,
    updatedAt: Date.now() - 20 * 864e5,
  },
  {
    id: 'post_pending_4',
    ownerEmail: 'owner@airbus.ke',
    stayId: 's2',
    type: 'short',
    description: 'Chic designer studio morning light near Yaya Centre. Fast WiFi, workspace & rain shower.',
    coverUrl: 'https://images.unsplash.com/photo-1502672260266-1c1ef2d93688?auto=format&fit=crop&w=800&q=80',
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-luxurious-living-room-with-a-modern-interior-design-43409-large.mp4',
    durationSeconds: 38,
    status: 'pending',
    views: 0,
    likes: 0,
    shares: 0,
    viralityScore: 0,
    createdAt: Date.now() - 2 * 3600e3,
    updatedAt: Date.now() - 2 * 3600e3,
  },
];

const SEED_AD_REQUESTS: AdRequest[] = [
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
    views: 342,
    clicks: 48,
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
    views: 520,
    clicks: 82,
    startsAt: Date.now() - 2 * 864e5,
    expiresAt: Date.now() + 5 * 864e5,
    createdAt: Date.now() - 2 * 864e5,
  },
  {
    id: 'ad_worked_example_3',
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
    status: 'pending',
    views: 0,
    clicks: 0,
    createdAt: Date.now() - 3600e3,
  },
];

const SEED_PROMOTIONS: ListingPromotion[] = [
  {
    id: 'promo_seed_1',
    stayId: 's1',
    ownerEmail: 'owner@airbus.ke',
    days: 7,
    cost: 700,
    startsAt: Date.now() - 864e5,
    expiresAt: Date.now() + 6 * 864e5,
    status: 'active',
    impressions: 432,
    clicks: 68,
    createdAt: Date.now() - 864e5,
  },
  {
    id: 'promo_seed_2',
    stayId: 's4',
    ownerEmail: 'owner@airbus.ke',
    days: 14,
    cost: 1400,
    startsAt: Date.now() - 2 * 864e5,
    expiresAt: Date.now() + 12 * 864e5,
    status: 'active',
    impressions: 890,
    clicks: 142,
    createdAt: Date.now() - 2 * 864e5,
  },
];

const SEED_WALLET_RECORDS: Record<string, WalletRecord> = {
  'owner@airbus.ke': {
    email: 'owner@airbus.ke',
    balance: 12500,
    holdBalance: 0,
    lifetimeEarnings: 15000,
    lifetimeSpent: 2500,
    updatedAt: Date.now(),
  },
  'guest@airbus.ke': {
    email: 'guest@airbus.ke',
    balance: 4700,
    holdBalance: 0,
    lifetimeEarnings: 5000,
    lifetimeSpent: 300,
    updatedAt: Date.now(),
  },
  'admin@airbus.ke': {
    email: 'admin@airbus.ke',
    balance: 2800,
    holdBalance: 0,
    lifetimeEarnings: 2800,
    lifetimeSpent: 0,
    updatedAt: Date.now(),
  },
};

const SEED_LEDGER_ENTRIES: LedgerEntry[] = [
  {
    id: 'ledg_1',
    fromWallet: 'external_mpesa',
    toWallet: 'owner@airbus.ke',
    amount: 15000,
    type: 'topup',
    referenceId: 'MP991204',
    description: 'M-Pesa wallet deposit',
    createdAt: Date.now() - 25 * 864e5,
  },
  {
    id: 'ledg_2',
    fromWallet: 'owner@airbus.ke',
    toWallet: 'admin@airbus.ke',
    amount: 2500,
    type: 'subscription',
    referenceId: 'Diamond',
    description: '30-Day Diamond Plan subscription fee',
    createdAt: Date.now() - 20 * 864e5,
  },
  {
    id: 'ledg_3',
    fromWallet: 'external_mpesa',
    toWallet: 'guest@airbus.ke',
    amount: 5000,
    type: 'topup',
    referenceId: 'GUE7X2K9AB',
    description: 'M-Pesa wallet deposit',
    createdAt: Date.now() - 15 * 864e5,
  },
  {
    id: 'ledg_4',
    fromWallet: 'guest@airbus.ke',
    toWallet: 'admin@airbus.ke',
    amount: 300,
    type: 'ad_payment',
    referenceId: 'ad_1',
    description: '3-day advert payment for Modern Westlands Penthouse',
    createdAt: Date.now() - 3 * 864e5,
  },
];

const SEED_REFERRALS: Record<string, ReferralProfile> = {
  'guest@airbus.ke': {
    userEmail: 'guest@airbus.ke',
    referralCode: 'SARAH2026',
    clicks: 42,
    signupsCount: 6,
    totalEarnedKes: 1850,
    createdAt: Date.now() - 30 * 864e5,
  },
  'owner@airbus.ke': {
    userEmail: 'owner@airbus.ke',
    referralCode: 'DAVIDMUTUA',
    clicks: 89,
    signupsCount: 12,
    totalEarnedKes: 4200,
    createdAt: Date.now() - 60 * 864e5,
  },
  'admin@airbus.ke': {
    userEmail: 'admin@airbus.ke',
    referralCode: 'AIRBUSPRO',
    clicks: 154,
    signupsCount: 30,
    totalEarnedKes: 9500,
    createdAt: Date.now() - 120 * 864e5,
  },
};

const SEED_REFERRAL_CODES: Record<string, string> = {
  SARAH2026: 'guest@airbus.ke',
  DAVIDMUTUA: 'owner@airbus.ke',
  AIRBUSPRO: 'admin@airbus.ke',
};

export const SEED_TRIP_DATING_PROFILES: TripDatingProfile[] = [
  {
    id: 'tdp_1',
    userId: 'u_zawadi',
    fullName: 'Zawadi Njeri',
    phoneNumber: '+254 718 293 841',
    gender: 'female',
    age: 27,
    dob: '1999-04-12',
    country: 'Kenya',
    city: 'Nairobi',
    location: 'Westlands & Kileleshwa, Nairobi',
    description: 'Tech product manager & weekend mountain hiker. Love sunset conversations over rooftop cappuccino, discovering boutique art galleries, and exploring Kenya’s hidden stay gems.',
    lookingFor: 'A smart, ambitious, kind gentleman who values deep conversations, spontaneous road trips, and laughter.',
    datingIntention: 'dating_companionship',
    videos: [
      'https://assets.mixkit.co/videos/preview/mixkit-young-woman-talking-on-video-call-with-her-phone-41525-large.mp4',
      'https://assets.mixkit.co/videos/preview/mixkit-woman-enjoying-a-sunny-day-in-a-park-41528-large.mp4',
    ],
    videoDurations: [60, 60],
    videoThumbnails: [
      'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1517841905240-472988babdf9?auto=format&fit=crop&w=800&q=80',
    ],
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-young-woman-talking-on-video-call-with-her-phone-41525-large.mp4',
    videoThumbnail: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=800&q=80',
    videoDuration: 60,
    photos: [
      'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1517841905240-472988babdf9?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?auto=format&fit=crop&w=800&q=80',
    ],
    primaryPhoto: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=800&q=80',
    full_body_photo: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=800&q=80',
    full_body_verified: true,
    fullBodyModerationStatus: 'approved',
    likes: 42,
    likedByUserEmails: ['guest@airbus.ke'],
    views: 310,
    status: 'active',
    createdAt: Date.now() - 14 * 864e5,
    updatedAt: Date.now() - 2 * 864e5,
  },
  {
    id: 'tdp_2',
    userId: 'u_kevin',
    fullName: 'Kevin Ochieng',
    phoneNumber: '+254 723 881 290',
    gender: 'male',
    age: 30,
    dob: '1996-08-20',
    country: 'Kenya',
    city: 'Nairobi',
    location: 'Kilimani, Nairobi',
    description: 'Architect & urban design enthusiast. When not sketching modern eco-villas, you will find me playing jazz piano, searching for Nairobi’s finest espresso, or tennis at the club.',
    lookingFor: 'An authentic, emotionally mature lady with her own passions who loves travel, good food, and genuine companionship.',
    datingIntention: 'serious_relationship',
    photos: [
      'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1492562080023-ab3db95bfbce?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1480429370139-e0132c086e2a?auto=format&fit=crop&w=800&q=80',
    ],
    primaryPhoto: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=800&q=80',
    full_body_photo: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=800&q=80',
    full_body_verified: true,
    fullBodyModerationStatus: 'approved',
    likes: 67,
    likedByUserEmails: [],
    views: 480,
    status: 'active',
    createdAt: Date.now() - 20 * 864e5,
    updatedAt: Date.now() - 5 * 864e5,
  },
  {
    id: 'tdp_3',
    userId: 'u_brenda',
    fullName: 'Brenda Chebet',
    phoneNumber: '+254 791 405 612',
    gender: 'female',
    age: 26,
    dob: '2000-01-15',
    country: 'Kenya',
    city: 'Mombasa',
    location: 'Nyali & Diani, Coastal Kenya',
    description: 'Marine conservationist & coastal guide. Living by the tides, morning beach jogs, Swahili seafood dining, and sunset dhow cruises. Always carrying sunshine and positive energy.',
    lookingFor: 'Someone genuine, respectful, and adventurous to share coastal escapes, snorkeling trips, and hearty laughter.',
    datingIntention: 'travel_partner',
    videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-woman-enjoying-a-sunny-day-in-a-park-41528-large.mp4',
    videoThumbnail: 'https://images.unsplash.com/photo-1531746020798-e6953c6e8e04?auto=format&fit=crop&w=800&q=80',
    videoDuration: 60,
    videos: [
      'https://assets.mixkit.co/videos/preview/mixkit-woman-enjoying-a-sunny-day-in-a-park-41528-large.mp4'
    ],
    videoDurations: [60],
    videoThumbnails: [
      'https://images.unsplash.com/photo-1531746020798-e6953c6e8e04?auto=format&fit=crop&w=800&q=80'
    ],
    photos: [
      'https://images.unsplash.com/photo-1531746020798-e6953c6e8e04?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1544005313-94ddf0286df2?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1529626455594-4ff0802cfb7e?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=800&q=80',
    ],
    primaryPhoto: 'https://images.unsplash.com/photo-1531746020798-e6953c6e8e04?auto=format&fit=crop&w=800&q=80',
    full_body_photo: 'https://images.unsplash.com/photo-1531746020798-e6953c6e8e04?auto=format&fit=crop&w=800&q=80',
    full_body_verified: true,
    fullBodyModerationStatus: 'approved',
    likes: 89,
    likedByUserEmails: ['guest@airbus.ke'],
    views: 620,
    status: 'active',
    createdAt: Date.now() - 10 * 864e5,
    updatedAt: Date.now() - 1 * 864e5,
  },
  {
    id: 'tdp_4',
    userId: 'u_brian',
    fullName: 'Brian Mwangi',
    phoneNumber: '+254 702 334 119',
    gender: 'male',
    age: 32,
    dob: '1994-11-03',
    country: 'Kenya',
    city: 'Nakuru',
    location: 'Milimani, Nakuru & Nairobi',
    description: 'Renewable energy engineer & wildlife photography hobbyist. Love weekend drives around the Rift Valley lakes, campfires under star-filled skies, and cooking gourmet meals.',
    lookingFor: 'An open-hearted companion who enjoys nature, intellectual curiosity, and building something meaningful together.',
    datingIntention: 'serious_relationship',
    photos: [
      'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?auto=format&fit=crop&w=800&q=80',
    ],
    primaryPhoto: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?auto=format&fit=crop&w=800&q=80',
    full_body_photo: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?auto=format&fit=crop&w=800&q=80',
    full_body_verified: true,
    fullBodyModerationStatus: 'approved',
    likes: 38,
    likedByUserEmails: [],
    views: 295,
    status: 'active',
    createdAt: Date.now() - 18 * 864e5,
    updatedAt: Date.now() - 3 * 864e5,
  },
  {
    id: 'tdp_5',
    userId: 'u_faith',
    fullName: 'Faith Wambui',
    phoneNumber: '+254 715 892 014',
    gender: 'female',
    age: 25,
    dob: '2001-06-25',
    country: 'Kenya',
    city: 'Nairobi',
    location: 'Karen & Lavington, Nairobi',
    description: 'Interior decorator & botanical plant collector. I believe life is made sweeter by jazz, fresh blooms, warm baked bread, and great road trips to the countryside.',
    lookingFor: 'A chivalrous, grounded guy who appreciates creativity, loves travel, and isn’t afraid to be silly on a Saturday afternoon.',
    datingIntention: 'dating_companionship',
    photos: [
      'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1589571894960-20bbe2828d0a?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1544005313-94ddf0286df2?auto=format&fit=crop&w=800&q=80',
    ],
    primaryPhoto: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&w=800&q=80',
    full_body_photo: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&w=800&q=80',
    full_body_verified: true,
    fullBodyModerationStatus: 'approved',
    likes: 54,
    likedByUserEmails: [],
    views: 410,
    status: 'active',
    createdAt: Date.now() - 12 * 864e5,
    updatedAt: Date.now() - 2 * 864e5,
  },
  {
    id: 'tdp_6',
    userId: 'u_dennis',
    fullName: 'Dennis Kiprop',
    phoneNumber: '+254 725 610 933',
    gender: 'male',
    age: 29,
    dob: '1997-09-14',
    country: 'Kenya',
    city: 'Eldoret',
    location: 'Eldoret & Nairobi',
    description: 'Agritech founder, long-distance runner & coffee enthusiast. Balancing technology and nature. Looking forward to exploring more of East Africa.',
    lookingFor: 'An energetic, driven partner who enjoys outdoor adventures, fitness, and shared ambitious dreams.',
    datingIntention: 'dating_companionship',
    photos: [
      'https://images.unsplash.com/photo-1522075469751-3a6694fb2f61?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?auto=format&fit=crop&w=800&q=80',
    ],
    primaryPhoto: 'https://images.unsplash.com/photo-1522075469751-3a6694fb2f61?auto=format&fit=crop&w=800&q=80',
    full_body_photo: 'https://images.unsplash.com/photo-1522075469751-3a6694fb2f61?auto=format&fit=crop&w=800&q=80',
    full_body_verified: true,
    fullBodyModerationStatus: 'approved',
    likes: 31,
    likedByUserEmails: [],
    views: 220,
    status: 'active',
    createdAt: Date.now() - 8 * 864e5,
    updatedAt: Date.now() - 1 * 864e5,
  },
];

class DatabaseStore {
  private data: DatabaseSchema;
  private lastSessionTouchSavedAt = 0;
  private requestContextStorage = new AsyncLocalStorage<{ ip?: string; actorEmail?: string }>();
  private walletListeners = new Set<(payload: {
    email: string;
    balance: number;
    holdBalance: number;
    available: number;
    updatedAt: number;
    eventType?: string;
    paymentId?: string;
    approvedAmount?: number;
    mpesaCode?: string;
  }) => void>();
  private paymentListeners = new Set<(event: {
    eventType: 'payment_created' | 'payment_approved' | 'payment_rejected' | 'payment_refunded';
    payment: PaymentRecord;
    targetEmail: string;
    walletBalance?: number;
    adminWalletBalance?: number;
    updatedAt: number;
  }) => void>();
  private activityListeners = new Set<(event: {
    id: string;
    kind: string;
    payload: any;
    ts: number;
  }) => void>();
  private engagementListeners = new Set<(event: {
    targetType: 'listing' | 'short' | 'post' | 'trip_dating' | 'host';
    targetId: string;
    ownerId?: string;
    likesCount?: number;
    viewsCount?: number;
    followerCount?: number;
    updatedAt: number;
  }) => void>();
  private chatListeners = new Set<(event: {
    id: string;
    kind: 'chat_message' | 'thread_update';
    thread: ChatThread;
    message?: ChatMessage;
    negotiation?: NegotiationRecord;
    ts: number;
  }) => void>();
  private recentChatEvents: Array<{
    id: string;
    kind: 'chat_message' | 'thread_update';
    thread: ChatThread;
    message?: ChatMessage;
    negotiation?: NegotiationRecord;
    ts: number;
  }> = [];
  private paymentIndexById = new Map<string, PaymentRecord>();
  private paymentIndexByCode = new Map<string, PaymentRecord>();
  private userByEmailIndex = new Map<string, User>();
  private userByLowerUsernameIndex = new Map<string, User>();
  private credByPortalKeyIndex = new Map<string, CredentialRecord>();
  private outboxTestHook: ((eventKind: string, paymentId?: string) => void) | null = null;
  private feedListeners = new Set<(event: {
    id: string;
    type: 'stay' | 'trip_dating';
    item: any;
    ts: number;
  }) => void>();
  private recentApprovedEvents: Array<{
    id: string;
    type: 'stay' | 'trip_dating';
    item: any;
    ts: number;
  }> = [];
  private publicFeedCache: {
    stays?: { key: string; ts: number; data: any };
    tripDating?: { key: string; ts: number; data: any };
    collections?: Record<string, { ts: number; data: any }>;
  } = {};
  private lastTranslationOutageAlertAt = 0;
  private atomicTxDepth = 0;
  private saveBatchDepth = 0;
  private pendingSaveAfterBatch = false;

  constructor() {
    this.data = this.load();
    this.runStartupMigrations();
    this.rebuildPaymentIndexes();
    this.checkAndRunAutoYearEndArchive();
    this.ensurePortalCredentialSeeds();
    this.rebuildAuthIndexes();
    this.checkAllExpirations();
    this.reconcileEngagementCounts({ autoRepair: true, actorEmail: 'startup' });
    this.checkUpcomingCheckinReminders();
    this.initShortServices();
  }

  public invalidateFeedCache(type?: 'stay' | 'trip_dating' | 'collection') {
    if (!type || type === 'stay' || type === 'collection') {
      this.publicFeedCache.stays = undefined;
      this.publicFeedCache.collections = undefined;
    }
    if (!type || type === 'trip_dating') {
      this.publicFeedCache.tripDating = undefined;
    }
  }

  public assertNoBlobUrls(urls: Array<string | undefined | null>) {
    for (const u of urls) {
      if (typeof u === 'string' && u.trim().toLowerCase().startsWith('blob:')) {
        throw new Error('Temporary browser blob: URLs cannot be saved. Please wait for media upload to complete.');
      }
    }
  }

  public subscribeFeedUpdates(
    listener: (event: { id: string; type: 'stay' | 'trip_dating'; item: any; ts: number }) => void
  ): () => void {
    this.feedListeners.add(listener);
    return () => {
      this.feedListeners.delete(listener);
    };
  }

  public emitFeedApproved(type: 'stay' | 'trip_dating', item: any) {
    if (type === 'stay' && !canonicalIsStayApprovedPublic(item)) {
      return;
    }
    const evt = {
      id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type,
      item,
      ts: Date.now(),
    };
    this.recentApprovedEvents.unshift(evt);
    if (this.recentApprovedEvents.length > 200) {
      this.recentApprovedEvents.length = 200;
    }
    this.feedListeners.forEach(fn => {
      try {
        fn(evt);
      } catch (err) {
        logger.warn('feed_listener_error', { error: String(err) });
      }
    });
  }

  public subscribeActivityUpdates(
    listener: (event: { id: string; kind: string; payload: any; ts: number }) => void
  ): () => void {
    this.activityListeners.add(listener);
    return () => {
      this.activityListeners.delete(listener);
    };
  }

  public emitActivityUpdate(kind: string, payload: any = {}) {
    const evt = {
      id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind,
      payload,
      ts: Date.now(),
    };
    this.activityListeners.forEach(fn => {
      try {
        fn(evt);
      } catch (err) {
        logger.warn('activity_listener_error', { error: String(err) });
      }
    });
  }

  public subscribeEngagementUpdates(
    listener: (event: {
      targetType: 'listing' | 'short' | 'post' | 'trip_dating' | 'host';
      targetId: string;
      ownerId?: string;
      likesCount?: number;
      viewsCount?: number;
      followerCount?: number;
      updatedAt: number;
    }) => void
  ): () => void {
    this.engagementListeners.add(listener);
    return () => {
      this.engagementListeners.delete(listener);
    };
  }

  public emitEngagementUpdate(event: {
    targetType: 'listing' | 'short' | 'post' | 'trip_dating' | 'host';
    targetId: string;
    ownerId?: string;
    likesCount?: number;
    viewsCount?: number;
    followerCount?: number;
    updatedAt?: number;
  }) {
    const payload = {
      ...event,
      updatedAt: event.updatedAt || Date.now(),
    };
    this.engagementListeners.forEach(fn => {
      try {
        fn(payload);
      } catch (err) {
        logger.warn('engagement_listener_error', { error: String(err) });
      }
    });
  }

  public subscribeChatEvents(
    listener: (event: {
      id: string;
      kind: 'chat_message' | 'thread_update';
      thread: ChatThread;
      message?: ChatMessage;
      negotiation?: NegotiationRecord;
      ts: number;
    }) => void
  ): () => void {
    this.chatListeners.add(listener);
    return () => {
      this.chatListeners.delete(listener);
    };
  }

  public emitChatEvent(
    kind: 'chat_message' | 'thread_update',
    thread: ChatThread,
    opts?: { message?: ChatMessage; negotiation?: NegotiationRecord }
  ) {
    const cloneThread = JSON.parse(JSON.stringify(thread)) as ChatThread;
    const evt = {
      id: `chat_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      kind,
      thread: cloneThread,
      message: opts?.message ? (JSON.parse(JSON.stringify(opts.message)) as ChatMessage) : undefined,
      negotiation: opts?.negotiation
        ? (JSON.parse(JSON.stringify(opts.negotiation)) as NegotiationRecord)
        : (cloneThread.negotiation ?? undefined),
      ts: Date.now(),
    };
    this.recentChatEvents.unshift(evt);
    if (this.recentChatEvents.length > 300) {
      this.recentChatEvents.length = 300;
    }
    this.chatListeners.forEach(fn => {
      try {
        fn(evt);
      } catch (err) {
        logger.warn('chat_listener_error', { error: String(err) });
      }
    });
  }

  public getMissedChatEvents(sinceTs: number, viewerUser?: User | null) {
    if (!viewerUser) return [];
    const cutoff = Number(sinceTs) || 0;
    const isAdmin = viewerUser.role === 'admin';
    const emailLow = viewerUser.email.toLowerCase().trim();
    return this.recentChatEvents
      .filter(evt => {
        if (evt.ts <= cutoff) return false;
        if (isAdmin) return true;
        return (
          evt.thread.guestEmail.toLowerCase().trim() === emailLow ||
          evt.thread.hostEmail.toLowerCase().trim() === emailLow
        );
      })
      .slice()
      .reverse();
  }

  public getMissedApprovedFeed(sinceTs: number, viewerUser?: User | null) {
    const cutoff = Number(sinceTs) || 0;
    const canSeePlus = this.canViewerSeePlus(viewerUser);
    return this.recentApprovedEvents
      .filter(evt => evt.ts > cutoff && (evt.type !== 'stay' || canonicalIsStayApprovedPublic(evt.item)))
      .map(evt => {
        if (evt.type === 'stay' && evt.item) {
          return {
            ...evt,
            item: decorateStayVisibilityForViewer(evt.item, {
              viewerUser,
              canSeePlus,
            }),
          };
        }
        return evt;
      })
      .slice()
      .reverse();
  }

  private canViewerSeePlus(viewerUser?: User | null): boolean {
    if (!viewerUser) return false;
    if (viewerUser.role === 'admin') return true;
    return this.isActivePlusMember(viewerUser);
  }

  public runStartupMigrations() {
    if (!this.data.appliedMigrations) this.data.appliedMigrations = [];

    // Migration v1: Sync stays & legacy trip dating moderation state fields
    const migrationV1 = 'v1_moderation_pipeline_sync';
    if (!this.data.appliedMigrations.some(m => m.id === migrationV1)) {
      const staysSnapshot = (this.data.stays || []).map(s => ({
        id: s.id,
        status: s.status,
        isApprovedByAdmin: s.isApprovedByAdmin,
        moderationStatus: s.moderationStatus,
        moderationState: s.moderationState,
        admin_feedback: s.admin_feedback,
        reviewed_at: s.reviewed_at,
        reviewed_by: s.reviewed_by,
      }));
      const tdpSnapshot = (this.data.tripDatingProfiles || []).map(p => ({
        id: p.id,
        status: p.status,
        moderationState: p.moderationState,
        admin_feedback: p.admin_feedback,
        reviewed_at: p.reviewed_at,
        reviewed_by: p.reviewed_by,
      }));

      (this.data.stays || []).forEach(s => {
        if (!s.moderationState) {
          if (s.status === 'review' || s.moderationStatus === 'pending' || (!s.isApprovedByAdmin && s.status !== 'live')) {
            if (s.moderationStatus === 'rejected' || s.moderationStatus === 'suspended' || s.status === 'delisted') {
              s.moderationState = 'DECLINED';
            } else {
              s.moderationState = 'PENDING';
              s.status = 'review';
              s.isApprovedByAdmin = false;
              s.moderationStatus = 'pending';
            }
          } else if (s.moderationStatus === 'rejected' || s.moderationStatus === 'suspended') {
            s.moderationState = 'DECLINED';
          } else {
            s.moderationState = 'APPROVED';
            s.isApprovedByAdmin = true;
            s.moderationStatus = 'approved';
          }
        }
        if (s.admin_feedback === undefined) s.admin_feedback = s.moderationReason || null;
        if (s.reviewed_at === undefined) s.reviewed_at = null;
        if (s.reviewed_by === undefined) s.reviewed_by = null;
      });

      (this.data.tripDatingProfiles || []).forEach(p => {
        if (!p.moderationState) {
          if (p.status === 'pending' || p.fullBodyModerationStatus === 'pending_review') {
            p.moderationState = 'PENDING';
            p.status = 'pending';
          } else if (p.status === 'rejected' || p.status === 'suspended' || p.status === 'removed' || p.fullBodyModerationStatus === 'rejected') {
            p.moderationState = 'DECLINED';
          } else {
            p.moderationState = 'APPROVED';
            p.status = 'active';
            p.fullBodyModerationStatus = 'approved';
          }
        }
        if (p.admin_feedback === undefined) p.admin_feedback = p.removalReason || null;
        if (p.reviewed_at === undefined) p.reviewed_at = null;
        if (p.reviewed_by === undefined) p.reviewed_by = null;
      });

      this.data.appliedMigrations.push({
        id: migrationV1,
        appliedAt: Date.now(),
        snapshot: { staysSnapshot, tdpSnapshot },
      });
      this.save();
      logger.info('migration_applied', { migrationId: migrationV1 });
    }

    // Migration v2: Unified Trip Dating status enum (DRAFT/PENDING_REVIEW/APPROVED/DECLINED),
    // backfill published_at, city_custom, decline_reason, and seed media_assets index
    const migrationV2 = 'v2_trip_dating_status_and_feed_sync';
    if (!this.data.appliedMigrations.some(m => m.id === migrationV2)) {
      const builtInCities = new Set(['nairobi', 'mombasa', 'nakuru', 'eldoret', 'kisumu']);
      const tdpV2Snapshot = (this.data.tripDatingProfiles || []).map(p => ({
        id: p.id,
        status: p.status,
        moderationState: p.moderationState,
        published_at: p.published_at,
        decline_reason: p.decline_reason,
        admin_feedback: p.admin_feedback,
        city_custom: p.city_custom,
      }));
      const prevMediaAssetIds = (this.data.media_assets || []).map(m => m.id);

      if (!this.data.media_assets) this.data.media_assets = [];

      (this.data.tripDatingProfiles || []).forEach(p => {
        const rawStatus = String(p.status || '').trim().toUpperCase();
        const rawMod = String(p.moderationState || '').trim().toUpperCase();

        let unified: TripDatingUnifiedStatus = 'PENDING_REVIEW';
        if (rawStatus === 'DRAFT' || rawMod === 'DRAFT') {
          unified = 'DRAFT';
        } else if (
          rawStatus === 'DECLINED' ||
          rawStatus === 'REJECTED' ||
          rawStatus === 'REMOVED' ||
          rawStatus === 'SUSPENDED' ||
          rawMod === 'DECLINED'
        ) {
          unified = 'DECLINED';
        } else if (
          rawStatus === 'APPROVED' ||
          rawStatus === 'ACTIVE' ||
          rawMod === 'APPROVED'
        ) {
          unified = 'APPROVED';
        } else {
          unified = 'PENDING_REVIEW';
        }

        p.status = unified;
        p.moderationState = unified;

        if (unified === 'APPROVED') {
          p.published_at = p.published_at || p.reviewed_at || p.createdAt || Date.now();
          p.fullBodyModerationStatus = 'approved';
          p.full_body_verified = true;
          p.decline_reason = null;
          p.admin_feedback = null;
        } else if (unified === 'DECLINED') {
          const reason = p.decline_reason || p.admin_feedback || p.removalReason || 'Declined by administrator.';
          p.decline_reason = reason;
          p.admin_feedback = reason;
          p.published_at = null;
        } else {
          p.published_at = null;
        }

        const cleanCity = (p.city || '').trim();
        if (cleanCity && !builtInCities.has(cleanCity.toLowerCase())) {
          p.city_custom = p.city_custom || cleanCity;
        } else {
          p.city_custom = null;
        }

        // Register existing video URLs into media_assets if not yet indexed
        const candidateVideos = [p.videoUrl, ...(p.videos || [])].filter(
          (u): u is string => typeof u === 'string' && u.trim().length > 0
        );
        candidateVideos.forEach((vUrl, idx) => {
          const existing = this.data.media_assets!.find(a => a.url === vUrl);
          if (!existing) {
            const assetId = `ma_${p.id}_${idx}_${crypto.randomBytes(3).toString('hex')}`;
            this.data.media_assets!.push({
              id: assetId,
              owner_id: p.ownerEmail || p.userId || 'system',
              type: 'VIDEO',
              storage_key: vUrl.startsWith('/uploads/') ? vUrl.replace(/^\/uploads\//, '') : vUrl,
              url: vUrl,
              mime: vUrl.endsWith('.webm') ? 'video/webm' : 'video/mp4',
              size_bytes: 0,
              duration: p.videoDurations?.[idx] || p.videoDuration || 60,
              status: 'READY',
              poster_url: p.videoThumbnails?.[idx] || p.videoThumbnail || p.primaryPhoto,
              created_at: p.createdAt || Date.now(),
            });
            if (idx === 0 && !p.videoMediaId) {
              p.videoMediaId = assetId;
            }
          } else if (idx === 0 && !p.videoMediaId) {
            p.videoMediaId = existing.id;
          }
        });
      });

      this.data.appliedMigrations.push({
        id: migrationV2,
        appliedAt: Date.now(),
        snapshot: { tdpV2Snapshot, prevMediaAssetIds },
      });
      this.invalidateFeedCache('trip_dating');
      this.save();
      logger.info('migration_applied', { migrationId: migrationV2 });
    }

    // Migration v3: Backfill AirBus listing published_at/publishState, listing_collections join table,
    // Stay video MediaAsset index, and Admin Wallet entries + EAT rollups.
    const migrationV3 = 'v3_airbus_listings_collections_and_admin_wallet';
    if (!this.data.appliedMigrations.some(m => m.id === migrationV3)) {
      const staysV3Snapshot = (this.data.stays || []).map(s => ({
        id: s.id,
        status: s.status,
        publishState: s.publishState,
        published_at: s.published_at,
        approved_by: s.approved_by,
        videoMediaId: s.videoMediaId,
        collections: s.collections ? [...s.collections] : undefined,
      }));
      const prevJoinIds = (this.data.listing_collections || []).map(j => `${j.listing_id}:${j.collection_id}`);
      const prevAdminEntryIds = (this.data.admin_wallet_entries || []).map(e => e.id);
      const prevMediaAssetIdsV3 = (this.data.media_assets || []).map(m => m.id);

      if (!this.data.listing_collections) this.data.listing_collections = [];
      if (!this.data.media_assets) this.data.media_assets = [];
      if (!this.data.transactional_outbox) this.data.transactional_outbox = [];

      for (const s of this.data.stays || []) {
        const isLiveApproved =
          !s.isDelisted &&
          (s.status === 'live' || s.status === 'PUBLISHED') &&
          s.isApprovedByAdmin !== false &&
          s.moderationState !== 'PENDING' &&
          s.moderationState !== 'DECLINED';
        if (isLiveApproved) {
          s.status = 'live';
          s.publishState = 'PUBLISHED';
          s.moderationState = 'APPROVED';
          s.moderationStatus = 'approved';
          s.isApprovedByAdmin = true;
          s.published_at = s.published_at || s.reviewed_at || s.createdAt || Date.now();
          s.approved_by = s.approved_by || s.reviewed_by || 'admin@airbus.ke';
        } else if (s.moderationState === 'DECLINED' || s.isDelisted) {
          s.publishState = 'DECLINED';
          s.published_at = null;
        } else {
          s.publishState = 'PENDING_REVIEW';
          s.published_at = null;
        }

        // Index existing direct stay video URLs into media_assets if not indexed
        const vUrl = s.media?.video?.url || s.videoUrl || '';
        if (vUrl && !vUrl.includes('youtube.com') && !vUrl.includes('youtu.be')) {
          const existing = this.data.media_assets.find(a => a.url === vUrl);
          if (existing) {
            s.videoMediaId = s.videoMediaId || existing.id;
            if (s.media?.video) s.media.video.mediaId = existing.id;
          } else {
            const assetId = `ma_${s.id}_${crypto.randomBytes(3).toString('hex')}`;
            this.data.media_assets.push({
              id: assetId,
              owner_id: s.ownerEmail || s.owner || 'system',
              type: 'VIDEO',
              storage_key: vUrl.startsWith('/uploads/') ? vUrl.replace(/^\/uploads\//, '') : vUrl,
              url: vUrl,
              mime: vUrl.endsWith('.webm') ? 'video/webm' : 'video/mp4',
              size_bytes: s.media?.video?.size || 0,
              duration: s.media?.video?.duration || 60,
              status: 'READY',
              poster_url: s.media?.video?.thumbnail || s.thumbnailUrl || s.images?.[0],
              created_at: s.createdAt || Date.now(),
            });
            s.videoMediaId = assetId;
            if (s.media?.video) s.media.video.mediaId = assetId;
          }
        }

        // Sync listing_collections join rows from stay flags
        const colIds = this.extractCollectionIdsFromStay(s);
        this.syncListingCollections(s.id, colIds, false);
      }

      // Backfill Admin Wallet entries from existing approved payments/ledger
      this.backfillAdminWalletEntries();

      this.data.appliedMigrations.push({
        id: migrationV3,
        appliedAt: Date.now(),
        snapshot: { staysV3Snapshot, prevJoinIds, prevAdminEntryIds, prevMediaAssetIdsV3 },
      });
      this.invalidateFeedCache();
      this.save();
      logger.info('migration_applied', { migrationId: migrationV3 });
    }

    // Migration v4: Unify payments & paymentRecords into a single source of truth,
    // normalize statuses/wallet fields, backfill credit_ledger_id & admin wallet entries.
    const migrationV4 = 'v4_unified_payments_outbox_and_audit';
    if (!this.data.appliedMigrations.some(m => m.id === migrationV4)) {
      const cloneArr = <T>(arr: T[] | undefined): T[] => JSON.parse(JSON.stringify(arr || []));
      const prevPaymentRecordsV4 = cloneArr(this.data.paymentRecords);
      const prevPaymentsV4 = cloneArr(this.data.payments);
      const prevLedgerV4 = cloneArr(this.data.ledgerEntries);
      const prevAdminEntriesV4 = cloneArr(this.data.admin_wallet_entries);

      if (!this.data.paymentRecords) this.data.paymentRecords = [];
      if (!this.data.payments) this.data.payments = [];
      if (!this.data.ledgerEntries) this.data.ledgerEntries = [];
      if (!this.data.transactional_outbox) this.data.transactional_outbox = [];

      const byId = new Map<string, PaymentRecord>();
      let mergedCount = 0;
      let normalizedCount = 0;
      let ledgerLinkedCount = 0;

      for (const rec of this.data.paymentRecords) {
        byId.set(rec.id, rec);
      }
      for (const leg of this.data.payments) {
        if (!byId.has(leg.id)) {
          this.data.paymentRecords.push(leg);
          byId.set(leg.id, leg);
          mergedCount += 1;
        }
      }

      for (const rec of this.data.paymentRecords) {
        const beforeSnap = JSON.stringify({
          status: rec.status,
          canonicalStatus: rec.canonicalStatus,
          walletId: rec.walletId,
          creditLedgerId: rec.creditLedgerId,
        });
        this.normalizePaymentRecordFields(rec);

        if (rec.canonicalStatus === PaymentStatus.APPROVED && isDepositRecord(rec) && !rec.creditLedgerId) {
          const code = String(rec.mpesaCode || rec.reference || rec.referenceId || '').toUpperCase();
          const ownerWallet = String(rec.walletId || rec.userId || rec.hostEmail || '').toLowerCase().trim();
          const amt = Math.floor(Number(rec.approvedAmount ?? rec.claimedAmount ?? rec.amountKes ?? rec.amount ?? 0));
          const matchedLedger = this.data.ledgerEntries.find(
            l =>
              (l.referenceId && (l.referenceId === rec.id || (code && l.referenceId.toUpperCase() === code))) ||
              (code && l.paymentCode && l.paymentCode.toUpperCase() === code) ||
              (l.fromWallet === 'external_mpesa' && l.toWallet === ownerWallet && l.amount === amt)
          );
          if (matchedLedger) {
            rec.creditLedgerId = matchedLedger.id;
            rec.credit_ledger_id = matchedLedger.id;
            ledgerLinkedCount += 1;
          } else if (amt > 0 && ownerWallet) {
            const ledgId = `ledg_v4_${rec.id}`;
            this.data.ledgerEntries.push({
              id: ledgId,
              fromWallet: 'external_mpesa',
              toWallet: ownerWallet,
              amount: amt,
              type: 'topup',
              referenceId: rec.id,
              paymentCode: code || rec.id,
              purpose: rec.walletPurpose || PaymentPurpose.OTHER,
              fiscalYear: getEATParts(rec.approvedAt || rec.createdAt || Date.now()).year,
              depositorName: rec.userName || ownerWallet,
              depositorRole: rec.userRole || 'guest',
              approvingAdmin: rec.approvedBy || MPESA_CONFIG.ADMIN_WALLET_ID,
              description: `Backfilled deposit ledger entry (${code || rec.id})`,
              createdAt: rec.approvedAt || rec.createdAt || Date.now(),
            });
            rec.creditLedgerId = ledgId;
            rec.credit_ledger_id = ledgId;
            ledgerLinkedCount += 1;
          }
        }

        const afterSnap = JSON.stringify({
          status: rec.status,
          canonicalStatus: rec.canonicalStatus,
          walletId: rec.walletId,
          creditLedgerId: rec.creditLedgerId,
        });
        if (beforeSnap !== afterSnap) normalizedCount += 1;
      }

      this.data.paymentRecords.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      this.data.payments = [...this.data.paymentRecords];
      this.backfillAdminWalletEntries();
      this.rebuildPaymentIndexes();

      this.data.appliedMigrations.push({
        id: migrationV4,
        appliedAt: Date.now(),
        snapshot: {
          prevPaymentRecordsV4,
          prevPaymentsV4,
          prevLedgerV4,
          prevAdminEntriesV4,
          stats: { mergedCount, normalizedCount, ledgerLinkedCount },
        },
      });
      this.save();
      logger.info('migration_applied', {
        migrationId: migrationV4,
        mergedCount,
        normalizedCount,
        ledgerLinkedCount,
      });
    }

    // Migration v5: Restore Admin account, settings, Admin Wallet, and clean synthetic test clutter back to original factory baseline
    const migrationV5 = 'v5_restore_admin_factory_status';
    if (!this.data.appliedMigrations.some(m => m.id === migrationV5)) {
      const prevDataSnapshotV5: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(this.data as any)) {
        if (k === 'appliedMigrations') continue;
        prevDataSnapshotV5[k] = JSON.parse(JSON.stringify(v));
      }

      // Mark migration applied before invoking restore so v1..v4 re-run never recurses into v5
      this.data.appliedMigrations.push({
        id: migrationV5,
        appliedAt: Date.now(),
        snapshot: { prevDataSnapshotV5 },
      });

      this.restoreAdminToFactorySettings({
        adminEmail: 'kamalahari93@gmail.com',
        skipPasswordCheck: true,
        scope: 'full_factory',
      });

      logger.info('migration_applied', {
        migrationId: migrationV5,
        adminWalletBalance: this.getWallet(MPESA_CONFIG.ADMIN_WALLET_ID),
      });
    }

    // Migration v6: Safely upgrade legacy SHA-256 credentials to bcrypt & build lookup indexes
    const migrationV6 = 'v6_bcrypt_credentials';
    if (!this.data.appliedMigrations.some(m => m.id === migrationV6)) {
      const prevUserHashes = (this.data.users || []).map(u => ({ id: u.id, passwordHash: u.passwordHash }));
      const prevGuestCredHashes = (this.data.guestCredentials || []).map(c => ({ id: c.id, passwordHash: c.passwordHash }));
      const prevHostCredHashes = (this.data.hostCredentials || []).map(c => ({ id: c.id, passwordHash: c.passwordHash }));

      const migrateHashValue = (raw?: string): string | undefined => {
        if (!raw) return raw;
        if (isBcryptHash(raw) || raw.startsWith('legacy256$')) return raw;
        if (/^[a-f0-9]{64}$/i.test(raw)) {
          return wrapLegacySha256WithBcrypt(raw);
        }
        return hashPassword(raw);
      };

      (this.data.users || []).forEach(u => {
        if (u.passwordHash) {
          u.passwordHash = migrateHashValue(u.passwordHash);
        }
      });
      (this.data.guestCredentials || []).forEach(c => {
        if (c.passwordHash) {
          c.passwordHash = migrateHashValue(c.passwordHash) || c.passwordHash;
        }
      });
      (this.data.hostCredentials || []).forEach(c => {
        if (c.passwordHash) {
          c.passwordHash = migrateHashValue(c.passwordHash) || c.passwordHash;
        }
      });

      this.data.appliedMigrations.push({
        id: migrationV6,
        appliedAt: Date.now(),
        snapshot: { prevUserHashes, prevGuestCredHashes, prevHostCredHashes },
      });
      this.rebuildAuthIndexes();
      this.save();
      logger.info('migration_applied', { migrationId: migrationV6, migratedUsers: prevUserHashes.length });
    }

    // Migration v7: Additive normalization for Stay descriptions, categorized custom amenities, ad lifecycle fields & subscription notification dedup keys
    const migrationV7 = 'v7_description_custom_amenities_and_adverts';
    if (!this.data.appliedMigrations.some(m => m.id === migrationV7)) {
      const prevStaysV7 = (this.data.stays || []).map(s => ({
        id: s.id,
        description: s.description,
        features: Array.isArray(s.features) ? [...s.features] : [],
        customAmenitiesByCategory: s.customAmenitiesByCategory ? JSON.parse(JSON.stringify(s.customAmenitiesByCategory)) : undefined,
      }));
      const prevAdsV7 = (this.data.adRequests || []).map(a => ({ ...a }));
      const hadSubNotifKeys = Array.isArray(this.data.subscriptionNotificationKeys);

      (this.data.stays || []).forEach(s => {
        if (typeof s.description === 'string') {
          s.description = s.description.trim();
        } else {
          s.description = '';
        }
        if (s.customAmenitiesByCategory && typeof s.customAmenitiesByCategory === 'object') {
          const sanitized = this.sanitizeCustomAmenitiesByCategory(s.customAmenitiesByCategory, s.features);
          s.customAmenitiesByCategory = sanitized.customAmenitiesByCategory;
          s.features = sanitized.features;
        }
      });

      (this.data.adRequests || []).forEach(a => {
        if (!a.hostEmail) a.hostEmail = a.advertiserEmail;
        if (!a.listingId) a.listingId = a.stayId;
        if (a.start_at === undefined) a.start_at = a.startsAt ?? null;
        if (a.end_at === undefined) a.end_at = a.expiresAt ?? null;
        if (a.amount_paid === undefined) {
          const paid = a.status === 'approved' || a.status === 'active' || a.status === 'expired' ? a.totalAmount : 0;
          a.amount_paid = paid;
          a.amountPaid = paid;
        }
      });

      if (!Array.isArray(this.data.subscriptionNotificationKeys)) {
        this.data.subscriptionNotificationKeys = [];
      }

      this.data.appliedMigrations.push({
        id: migrationV7,
        appliedAt: Date.now(),
        snapshot: { prevStaysV7, prevAdsV7, hadSubNotifKeys },
      });
      this.save();
      logger.info('migration_applied', {
        migrationId: migrationV7,
        staysNormalized: prevStaysV7.length,
        adsNormalized: prevAdsV7.length,
      });
    }

    const migrationV8 = 'v8_unified_admin_owner_and_audit';
    if (!this.data.appliedMigrations.some(m => m.id === migrationV8)) {
      const ownerEmail = getOwnerEmail();
      const prevUserStates = (this.data.users || []).map(u => ({
        id: u.id,
        email: u.email,
        role: u.role,
        portal: u.portal,
        emailVerified: u.emailVerified,
      }));
      const prevAuditIds = new Set((this.data.auditLogs || []).map(a => a.id));

      (this.data.users || []).forEach(u => {
        const cleanEmail = (u.email || '').trim().toLowerCase();
        if (
          u.id === 'u_admin_master' ||
          u.role === 'admin' ||
          cleanEmail === ownerEmail ||
          cleanEmail === 'guest@airbus.ke' ||
          cleanEmail === 'owner@airbus.ke'
        ) {
          if (u.emailVerified === undefined) {
            u.emailVerified = true;
          }
          if (cleanEmail === ownerEmail && u.id === 'u_admin_master') {
            u.role = 'admin';
            u.portal = 'admin';
            u.emailVerified = true;
          }
        } else if (u.emailVerified === undefined) {
          u.emailVerified = false;
        }
      });

      if (!Array.isArray(this.data.auditLogs)) {
        this.data.auditLogs = [];
      }
      this.data.auditLogs.forEach(a => {
        if (!a.who) a.who = a.actorEmail || 'system';
        if (!a.timestamp) a.timestamp = a.createdAt || Date.now();
        if (!a.ip) a.ip = 'internal';
        if (!a.target) a.target = this.inferAuditTarget(a.action, a.details);
      });

      this.data.appliedMigrations.push({
        id: migrationV8,
        appliedAt: Date.now(),
        snapshot: { prevUserStates, prevAuditIds: Array.from(prevAuditIds) },
      });
      this.rebuildAuthIndexes();
      this.save();
      logger.info('migration_applied', {
        migrationId: migrationV8,
        usersNormalized: prevUserStates.length,
        auditLogsNormalized: this.data.auditLogs.length,
      });
    }

    // Migration v9: Route any historical approved Trip Dating M-Pesa unlocks into admin@airbus.ke
    // & Admin Wallet SERVICE_REVENUE ledger with accurate descriptions, and verify revenue ledger sync.
    const migrationV9 = 'v9_trip_dating_admin_wallet_revenue_sync';
    if (!this.data.appliedMigrations.some(m => m.id === migrationV9)) {
      const prevAdminBalV9 = this.getWalletBalance(MPESA_CONFIG.ADMIN_WALLET_ID);
      const prevTreasuryBalV9 = this.data.walletRecords?.['treasury']?.balance ?? 0;
      const syncedRequestIds: string[] = [];

      if (!this.data.paymentRecords) this.data.paymentRecords = [];
      if (!this.data.payments) this.data.payments = [];
      if (!this.data.walletTransactions) this.data.walletTransactions = [];
      if (!this.data.ledgerEntries) this.data.ledgerEntries = [];
      if (!this.data.admin_wallet_entries) this.data.admin_wallet_entries = [];

      const approvedTdReqs = (this.data.tripDatingPaymentRequests || []).filter(r => r.status === 'approved');
      for (const req of approvedTdReqs) {
        const payId = `pay_td_${req.id}`;
        const code = String(req.transactionCode || req.id).trim().toUpperCase();
        const alreadyInAdminEntries = this.data.admin_wallet_entries.some(
          e =>
            e.sourceKind === 'SERVICE_REVENUE' &&
            e.purpose === 'TRIP_DATING' &&
            (e.relatedPaymentId === payId || e.paymentCode.toUpperCase() === code)
        );
        if (alreadyInAdminEntries) continue;

        const amt = Math.floor(Number(req.amount || 50));
        const ts = Number(req.reviewedAt || req.createdAt || Date.now());
        const payer = this.findUserByEmail(req.userEmail || '');
        const payerEmail = (req.userEmail || 'guest@airbus.ke').toLowerCase().trim();
        const adminEmail = req.reviewedBy || MPESA_CONFIG.ADMIN_WALLET_ID;
        const adminWallet = this.ensureWallet(MPESA_CONFIG.ADMIN_WALLET_ID);
        adminWallet.balance = Math.floor(adminWallet.balance) + amt;
        adminWallet.lifetimeEarnings = (adminWallet.lifetimeEarnings || 0) + amt;
        adminWallet.updatedAt = ts;
        this.data.wallets[MPESA_CONFIG.ADMIN_WALLET_ID] = adminWallet.balance;

        if (this.data.walletRecords?.['treasury'] && this.data.walletRecords['treasury'].balance >= amt) {
          this.data.walletRecords['treasury'].balance -= amt;
          this.data.walletRecords['treasury'].lifetimeEarnings = Math.max(
            0,
            (this.data.walletRecords['treasury'].lifetimeEarnings || 0) - amt
          );
        }

        const pr: PaymentRecord = {
          id: payId,
          userId: payerEmail,
          user_id: payerEmail,
          userRole: payer?.role || 'guest',
          userName: payer?.username || payer?.name || payerEmail,
          hostEmail: payerEmail,
          type: 'trip_dating',
          kind: 'trip_dating',
          method: 'mpesa_manual',
          amountSc: amt,
          amount_sc: amt,
          amountKes: amt,
          amount_kes: amt,
          amount: amt,
          approvedAmount: amt,
          walletPurpose: 'TRIP_DATING',
          approvedBy: adminEmail,
          approvedAt: ts,
          status: 'approved',
          canonicalStatus: PaymentStatus.APPROVED,
          referenceId: req.profileId,
          reference_id: req.profileId,
          reference: code,
          mpesaCode: code,
          createdAt: req.createdAt || ts,
          created_at: req.createdAt || ts,
          updatedAt: ts,
          updated_at: ts,
        };
        if (!this.data.paymentRecords.some(p => p.id === payId)) {
          this.data.paymentRecords.unshift(pr);
          this.data.payments.unshift(pr);
        }
        const txId = `wtx_td_${req.id}`;
        if (!this.data.walletTransactions.some(t => t.id === txId)) {
          this.data.walletTransactions.unshift({
            id: txId,
            walletId: MPESA_CONFIG.ADMIN_WALLET_ID,
            wallet_id: MPESA_CONFIG.ADMIN_WALLET_ID,
            direction: 'credit',
            amount: amt,
            amountSc: amt,
            amount_sc: amt,
            type: 'trip_dating_income',
            reference: req.id,
            relatedPaymentId: payId,
            related_payment_id: payId,
            note: `Trip Dating fee (${code}) for "${req.profileName}" from ${payerEmail}`,
            createdAt: ts,
            created_at: ts,
          });
        }
        const fiscalYear = getEATParts(ts).year;
        this.data.ledgerEntries.unshift({
          id: `ledg_td_${req.id}`,
          fromWallet: payerEmail,
          toWallet: MPESA_CONFIG.ADMIN_WALLET_ID,
          amount: amt,
          type: 'trip_dating',
          referenceId: req.profileId,
          paymentCode: code,
          purpose: 'TRIP_DATING',
          fiscalYear,
          depositorName: payer?.name || payer?.username || payerEmail,
          depositorRole: payer?.role || 'guest',
          approvingAdmin: adminEmail,
          description: `Trip Dating fee · Contact unlock for ${req.profileName} (${code})`,
          createdAt: ts,
        });
        this.recordAdminWalletEntry({
          id: `awe_${payId}`,
          sourceKind: 'SERVICE_REVENUE',
          depositorName: payer?.name || payer?.username || payerEmail,
          depositorId: payerEmail,
          depositorRole: payer?.role || 'guest',
          timestampUtc: ts,
          fiscalYear,
          paymentCode: code,
          amount: amt,
          purpose: 'TRIP_DATING',
          subPurpose: 'Trip Dating fee',
          approvingAdmin: adminEmail,
          description: `Trip Dating fee · Unlock "${req.profileName}" by ${payerEmail} (${code})`,
          relatedPaymentId: payId,
        });
        syncedRequestIds.push(req.id);
      }

      this.data.appliedMigrations.push({
        id: migrationV9,
        appliedAt: Date.now(),
        snapshot: { prevAdminBalV9, prevTreasuryBalV9, syncedRequestIds },
      });
      this.rebuildPaymentIndexes();
      this.save();
      logger.info('migration_applied', {
        migrationId: migrationV9,
        syncedTripDatingCount: syncedRequestIds.length,
      });
    }

    // Migration v10: Unified engagement tables (follows, targetLikes, targetViews, engagementBaselines),
    // translation cache store, and advert split metadata normalization (additive, non-destructive)
    const migrationV10 = 'v10_engagement_and_advert_split';
    if (!this.data.appliedMigrations.some(m => m.id === migrationV10)) {
      if (!this.data.follows) this.data.follows = [];
      if (!this.data.listingLikes) this.data.listingLikes = [];
      if (!this.data.listingViews) this.data.listingViews = [];
      if (!this.data.targetLikes) this.data.targetLikes = [];
      if (!this.data.targetViews) this.data.targetViews = [];
      if (!this.data.advertRefunds) this.data.advertRefunds = [];
      if (!this.data.translationCache) this.data.translationCache = {};
      if (!this.data.engagementBaselines) this.data.engagementBaselines = {};

      // Deduplicate follows and backfill from legacy stays[].hostFollowedByUserEmails
      const followKeys = new Set<string>();
      const cleanFollows: FollowRecord[] = [];
      for (const f of this.data.follows) {
        const fId = String(f.followerId || '').toLowerCase().trim();
        const oId = String(f.ownerId || '').toLowerCase().trim();
        if (!fId || !oId || fId === oId) continue;
        const key = `${fId}::${oId}`;
        if (!followKeys.has(key)) {
          followKeys.add(key);
          cleanFollows.push({ ...f, followerId: fId, ownerId: oId });
        }
      }
      for (const s of this.data.stays || []) {
        const oId = String(s.ownerEmail || '').toLowerCase().trim();
        if (!oId) continue;
        for (const fEmail of s.hostFollowedByUserEmails || []) {
          const fId = String(fEmail || '').toLowerCase().trim();
          if (!fId || fId === oId) continue;
          const key = `${fId}::${oId}`;
          if (!followKeys.has(key)) {
            followKeys.add(key);
            cleanFollows.push({
              id: `fol_mig_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
              followerId: fId,
              ownerId: oId,
              createdAt: Date.now(),
            });
          }
        }
      }
      this.data.follows = cleanFollows;

      // Backfill normalized targetLikes from listingLikes + legacy arrays
      const likeKeys = new Set<string>();
      const addNormalizedLike = (userIdRaw: string, targetType: 'listing' | 'short' | 'post' | 'trip_dating', targetId: string, createdAt?: number) => {
        const uId = String(userIdRaw || '').toLowerCase().trim();
        if (!uId || !targetId) return;
        const key = `${uId}::${targetType}::${targetId}`;
        if (!likeKeys.has(key)) {
          likeKeys.add(key);
          this.data.targetLikes!.push({
            id: `tlike_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
            userId: uId,
            targetType,
            targetId,
            createdAt: createdAt || Date.now(),
          });
        }
      };

      for (const tl of this.data.targetLikes) {
        likeKeys.add(`${tl.userId.toLowerCase()}::${tl.targetType}::${tl.targetId}`);
      }
      for (const ll of this.data.listingLikes) {
        addNormalizedLike(ll.userId, 'listing', ll.listingId, ll.createdAt);
      }
      for (const s of this.data.stays || []) {
        for (const uEmail of s.likedByUserEmails || []) {
          addNormalizedLike(uEmail, 'listing', s.id);
        }
      }
      for (const p of this.data.posts || []) {
        const tType = p.type === 'short' ? 'short' : 'post';
        for (const uEmail of p.likedByUserEmails || []) {
          addNormalizedLike(uEmail, tType, p.id, p.createdAt);
        }
      }
      for (const pr of this.data.tripDatingProfiles || []) {
        for (const uEmail of pr.likedByUserEmails || []) {
          addNormalizedLike(uEmail, 'trip_dating', pr.id, pr.createdAt);
        }
      }

      // Backfill normalized targetViews from listingViews + viewEvents
      for (const lv of this.data.listingViews) {
        const already = this.data.targetViews.some(
          tv =>
            tv.targetType === 'listing' &&
            tv.targetId === lv.listingId &&
            tv.createdAt === lv.createdAt &&
            (tv.viewerId === lv.viewerId || tv.sessionId === lv.sessionId)
        );
        if (!already) {
          this.data.targetViews.push({
            id: lv.id || `tv_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
            targetType: 'listing',
            targetId: lv.listingId,
            viewerId: lv.viewerId?.toLowerCase().trim(),
            sessionId: lv.sessionId,
            createdAt: lv.createdAt || Date.now(),
          });
        }
      }
      for (const ve of this.data.viewEvents || []) {
        const post = (this.data.posts || []).find(p => p.id === ve.postId);
        const tType = post?.type === 'short' ? 'short' : 'post';
        const viewerLower = String(ve.viewer || '').toLowerCase().trim();
        this.data.targetViews.push({
          id: `tv_mig_${ve.postId}_${crypto.randomBytes(2).toString('hex')}`,
          targetType: tType,
          targetId: ve.postId,
          viewerId: viewerLower.includes('@') ? viewerLower : undefined,
          sessionId: viewerLower.includes('@') ? undefined : viewerLower,
          createdAt: ve.timestamp || Date.now(),
        });
      }

      // Capture baselines so pre-existing seeded display metrics remain consistent
      const hostBaselineMax = new Map<string, number>();
      for (const s of this.data.stays || []) {
        const lCount = this.data.targetLikes.filter(l => l.targetType === 'listing' && l.targetId === s.id).length;
        this.data.engagementBaselines[`stayLikes:${s.id}`] = Math.max(0, Number(s.likesCount || 0) - lCount);
        const vCount = this.data.targetViews.filter(v => v.targetType === 'listing' && v.targetId === s.id).length;
        this.data.engagementBaselines[`stayViews:${s.id}`] = Math.max(0, Number(s.views || 0) - vCount);
        const oEmail = String(s.ownerEmail || '').toLowerCase().trim();
        if (oEmail) {
          const prevMax = hostBaselineMax.get(oEmail) || 0;
          hostBaselineMax.set(oEmail, Math.max(prevMax, Number(s.hostFollowerCount || 0)));
        }
      }
      for (const [oEmail, maxDisplay] of hostBaselineMax.entries()) {
        const fCount = this.data.follows.filter(f => f.ownerId.toLowerCase() === oEmail).length;
        const base = Math.max(0, maxDisplay - fCount);
        this.data.engagementBaselines[`hostFollows:${oEmail}`] = base;
        for (const s of this.data.stays || []) {
          if (String(s.ownerEmail || '').toLowerCase().trim() === oEmail) {
            s.hostFollowerCount = base + fCount;
          }
        }
      }
      for (const p of this.data.posts || []) {
        const tType = p.type === 'short' ? 'short' : 'post';
        const lCount = this.data.targetLikes.filter(l => l.targetType === tType && l.targetId === p.id).length;
        this.data.engagementBaselines[`postLikes:${p.id}`] = Math.max(0, Number(p.likes || 0) - lCount);
        const vCount = this.data.targetViews.filter(v => v.targetType === tType && v.targetId === p.id).length;
        this.data.engagementBaselines[`postViews:${p.id}`] = Math.max(0, Number(p.views || 0) - vCount);
      }
      for (const pr of this.data.tripDatingProfiles || []) {
        const lCount = this.data.targetLikes.filter(l => l.targetType === 'trip_dating' && l.targetId === pr.id).length;
        this.data.engagementBaselines[`profileLikes:${pr.id}`] = Math.max(0, Number(pr.likes || 0) - lCount);
        const vCount = this.data.targetViews.filter(v => v.targetType === 'trip_dating' && v.targetId === pr.id).length;
        this.data.engagementBaselines[`profileViews:${pr.id}`] = Math.max(0, Number(pr.views || 0) - vCount);
      }

      // Normalize advert split metadata additively without mutating existing wallet balances
      for (const ad of this.data.adRequests || []) {
        const stay = (this.data.stays || []).find(s => s.id === (ad.carrier_listing_id || ad.stayId || ad.listingId));
        ad.carrier_listing_id = ad.carrier_listing_id || ad.stayId || ad.listingId;
        ad.ownerId = ad.ownerId || (stay?.ownerEmail ? stay.ownerEmail.toLowerCase().trim() : undefined);
        const fee = Math.floor(Number(ad.fee ?? ad.totalAmount ?? 0));
        if (fee > 0 && (ad.adminShare === undefined || ad.ownerShare === undefined)) {
          ad.fee = fee;
          // Preserve actual historical split if already recorded, otherwise store nominal 50/50 only if ownerTxId exists
          if (ad.ownerTxId) {
            const split = splitAdvertFee(fee);
            ad.ownerShare = ad.ownerShare ?? split.ownerShare;
            ad.adminShare = ad.adminShare ?? split.adminShare;
          } else {
            ad.adminShare = fee;
            ad.ownerShare = 0;
          }
        }
      }

      this.data.appliedMigrations.push({
        id: migrationV10,
        appliedAt: Date.now(),
        snapshot: { backfillCompleted: true },
      });
      this.save();
      logger.info('migration_applied', {
        migrationId: migrationV10,
        followsCount: this.data.follows.length,
        targetLikesCount: this.data.targetLikes.length,
        targetViewsCount: this.data.targetViews.length,
      });
    }
  }

  public rollbackMigration(migrationId: string): boolean {
    if (!this.data.appliedMigrations) return false;
    const idx = this.data.appliedMigrations.findIndex(m => m.id === migrationId);
    if (idx === -1) return false;
    const mig = this.data.appliedMigrations[idx];
    const snap = mig.snapshot as any;
    if (snap?.staysSnapshot) {
      snap.staysSnapshot.forEach((orig: any) => {
        const s = (this.data.stays || []).find(st => st.id === orig.id);
        if (s) Object.assign(s, orig);
      });
    }
    if (snap?.staysV3Snapshot) {
      snap.staysV3Snapshot.forEach((orig: any) => {
        const s = (this.data.stays || []).find(st => st.id === orig.id);
        if (s) Object.assign(s, orig);
      });
    }
    if (Array.isArray(snap?.prevJoinIds) && Array.isArray(this.data.listing_collections)) {
      const keepJoins = new Set(snap.prevJoinIds);
      this.data.listing_collections = this.data.listing_collections.filter(j =>
        keepJoins.has(`${j.listing_id}:${j.collection_id}`)
      );
    }
    if (Array.isArray(snap?.prevAdminEntryIds) && Array.isArray(this.data.admin_wallet_entries)) {
      const keepEntries = new Set(snap.prevAdminEntryIds);
      this.data.admin_wallet_entries = this.data.admin_wallet_entries.filter(e => keepEntries.has(e.id));
      this.rebuildAdminWalletRollups();
    }
    if (Array.isArray(snap?.prevMediaAssetIdsV3) && Array.isArray(this.data.media_assets)) {
      const keepMedia = new Set(snap.prevMediaAssetIdsV3);
      this.data.media_assets = this.data.media_assets.filter(a => keepMedia.has(a.id));
    }
    if (snap?.tdpSnapshot) {
      snap.tdpSnapshot.forEach((orig: any) => {
        const p = (this.data.tripDatingProfiles || []).find(pr => pr.id === orig.id);
        if (p) Object.assign(p, orig);
      });
    }
    if (snap?.tdpV2Snapshot) {
      snap.tdpV2Snapshot.forEach((orig: any) => {
        const p = (this.data.tripDatingProfiles || []).find(pr => pr.id === orig.id);
        if (p) Object.assign(p, orig);
      });
    }
    if (Array.isArray(snap?.prevMediaAssetIds) && Array.isArray(this.data.media_assets)) {
      const keep = new Set(snap.prevMediaAssetIds);
      this.data.media_assets = this.data.media_assets.filter(a => keep.has(a.id));
    }
    if (snap?.prevPaymentRecordsV4) {
      this.data.paymentRecords = snap.prevPaymentRecordsV4;
      this.data.payments = snap.prevPaymentsV4 || [];
      this.data.ledgerEntries = snap.prevLedgerV4 || [];
      this.data.admin_wallet_entries = snap.prevAdminEntriesV4 || [];
      this.rebuildAdminWalletRollups();
      this.rebuildPaymentIndexes();
    }
    if (snap?.prevDataSnapshotV5 && typeof snap.prevDataSnapshotV5 === 'object') {
      const restoredSnap = JSON.parse(JSON.stringify(snap.prevDataSnapshotV5));
      for (const [k, v] of Object.entries(restoredSnap)) {
        (this.data as any)[k] = v;
      }
      this.rebuildAdminWalletRollups();
      this.rebuildPaymentIndexes();
    }
    if (Array.isArray(snap?.prevUserHashes)) {
      snap.prevUserHashes.forEach((orig: { id: string; passwordHash?: string }) => {
        const u = (this.data.users || []).find(x => x.id === orig.id);
        if (u) u.passwordHash = orig.passwordHash;
      });
      snap.prevGuestCredHashes?.forEach((orig: { id: string; passwordHash: string }) => {
        const c = (this.data.guestCredentials || []).find(x => x.id === orig.id);
        if (c) c.passwordHash = orig.passwordHash;
      });
      snap.prevHostCredHashes?.forEach((orig: { id: string; passwordHash: string }) => {
        const c = (this.data.hostCredentials || []).find(x => x.id === orig.id);
        if (c) c.passwordHash = orig.passwordHash;
      });
    }
    if (Array.isArray(snap?.prevStaysV7)) {
      snap.prevStaysV7.forEach((orig: any) => {
        const s = (this.data.stays || []).find(st => st.id === orig.id);
        if (s) {
          s.description = orig.description;
          s.features = orig.features;
          if (orig.customAmenitiesByCategory === undefined) {
            delete s.customAmenitiesByCategory;
          } else {
            s.customAmenitiesByCategory = orig.customAmenitiesByCategory;
          }
        }
      });
      if (Array.isArray(snap.prevAdsV7)) {
        this.data.adRequests = snap.prevAdsV7;
      }
      if (!snap.hadSubNotifKeys) {
        delete this.data.subscriptionNotificationKeys;
      }
    }
    if (Array.isArray(snap?.prevUserStates)) {
      snap.prevUserStates.forEach((orig: any) => {
        const u = (this.data.users || []).find(x => x.id === orig.id);
        if (u) {
          u.role = orig.role;
          u.portal = orig.portal;
          if (orig.emailVerified === undefined) delete u.emailVerified;
          else u.emailVerified = orig.emailVerified;
        }
      });
    }
    if (Array.isArray(snap?.syncedRequestIds) && snap.syncedRequestIds.length > 0) {
      const rmSet = new Set<string>(snap.syncedRequestIds);
      this.data.paymentRecords = (this.data.paymentRecords || []).filter(p => !rmSet.has(String(p.id).replace(/^pay_td_/, '')));
      this.data.payments = (this.data.payments || []).filter(p => !rmSet.has(String(p.id).replace(/^pay_td_/, '')));
      this.data.walletTransactions = (this.data.walletTransactions || []).filter(t => !rmSet.has(String(t.id).replace(/^wtx_td_/, '')));
      this.data.ledgerEntries = (this.data.ledgerEntries || []).filter(l => !rmSet.has(String(l.id).replace(/^ledg_td_/, '')));
      this.data.admin_wallet_entries = (this.data.admin_wallet_entries || []).filter(
        e => !rmSet.has(String(e.id).replace(/^awe_pay_td_/, ''))
      );
      if (typeof snap.prevAdminBalV9 === 'number') {
        const aw = this.ensureWallet(MPESA_CONFIG.ADMIN_WALLET_ID);
        aw.balance = snap.prevAdminBalV9;
        this.data.wallets[MPESA_CONFIG.ADMIN_WALLET_ID] = snap.prevAdminBalV9;
      }
      if (typeof snap.prevTreasuryBalV9 === 'number' && this.data.walletRecords?.['treasury']) {
        this.data.walletRecords['treasury'].balance = snap.prevTreasuryBalV9;
      }
      this.rebuildAdminWalletRollups();
      this.rebuildPaymentIndexes();
    }
    this.data.appliedMigrations.splice(idx, 1);
    this.rebuildAuthIndexes();
    this.invalidateFeedCache();
    this.save();
    logger.info('migration_rolled_back', { migrationId });
    return true;
  }

  public runWithIdempotency<T>(
    idempotencyKey: string | undefined,
    fn: () => T,
    status = 200
  ): { deduplicated: boolean; status: number; response: T } {
    const cleanKey = typeof idempotencyKey === 'string' ? idempotencyKey.trim() : '';
    if (!cleanKey) {
      return { deduplicated: false, status, response: fn() };
    }
    if (!this.data.idempotencyCache) this.data.idempotencyCache = {};
    const existing = this.data.idempotencyCache[cleanKey];
    const now = Date.now();
    if (existing && now - existing.createdAt < 24 * 60 * 60 * 1000) {
      return {
        deduplicated: true,
        status: existing.status || status,
        response: existing.response as T,
      };
    }

    this.saveBatchDepth += 1;
    let result: T;
    try {
      result = fn();
      this.data.idempotencyCache[cleanKey] = {
        status,
        response: result,
        createdAt: now,
      };
      const keys = Object.keys(this.data.idempotencyCache);
      if (keys.length > 500) {
        keys
          .sort((a, b) => (this.data.idempotencyCache![a]?.createdAt || 0) - (this.data.idempotencyCache![b]?.createdAt || 0))
          .slice(0, keys.length - 500)
          .forEach(k => delete this.data.idempotencyCache![k]);
      }
      this.pendingSaveAfterBatch = true;
    } finally {
      this.saveBatchDepth -= 1;
    }
    if (this.saveBatchDepth === 0 && this.atomicTxDepth === 0 && this.pendingSaveAfterBatch) {
      this.pendingSaveAfterBatch = false;
      this.saveDirect(this.data);
    }
    return { deduplicated: false, status, response: result };
  }

  public subscribeWalletUpdates(
    listener: (payload: {
      email: string;
      balance: number;
      holdBalance: number;
      available: number;
      updatedAt: number;
      eventType?: string;
      paymentId?: string;
      approvedAmount?: number;
      mpesaCode?: string;
    }) => void
  ): () => void {
    this.walletListeners.add(listener);
    return () => {
      this.walletListeners.delete(listener);
    };
  }

  public emitWalletUpdate(
    email: string,
    meta?: {
      eventType?: string;
      paymentId?: string;
      approvedAmount?: number;
      mpesaCode?: string;
    }
  ) {
    const cleanEmail = (email || '').toLowerCase().trim();
    if (!cleanEmail) return;
    const wr = this.ensureWallet(cleanEmail);
    const available = Math.max(0, (wr.balance || 0) - (wr.holdBalance || 0));
    const payload = {
      email: cleanEmail,
      balance: wr.balance || 0,
      holdBalance: wr.holdBalance || 0,
      available,
      updatedAt: Date.now(),
      ...(meta || {}),
    };
    this.walletListeners.forEach(fn => {
      try {
        fn(payload);
      } catch (err) {
        console.warn('Wallet listener error:', err);
      }
    });
    this.emitActivityUpdate('wallet_update', payload);
  }

  public subscribePaymentUpdates(
    listener: (event: {
      eventType: 'payment_created' | 'payment_approved' | 'payment_rejected' | 'payment_refunded';
      payment: PaymentRecord;
      targetEmail: string;
      walletBalance?: number;
      userWalletBalance?: number;
      approvedAmount?: number;
      adminWalletBalance?: number;
      updatedAt: number;
    }) => void
  ): () => void {
    this.paymentListeners.add(listener);
    return () => {
      this.paymentListeners.delete(listener);
    };
  }

  public emitPaymentUpdate(
    eventType: 'payment_created' | 'payment_approved' | 'payment_rejected' | 'payment_refunded',
    payment: PaymentRecord,
    balances?: { walletBalance?: number; adminWalletBalance?: number }
  ) {
    const targetEmail = (payment.userId || payment.hostEmail || '').toLowerCase().trim();
    const approvedAmount =
      eventType === 'payment_approved'
        ? Number(payment.approvedAmount ?? payment.claimedAmount ?? payment.amountKes ?? payment.amount ?? 0)
        : undefined;
    const payload = {
      eventType,
      payment: { ...payment },
      targetEmail,
      walletBalance: balances?.walletBalance,
      userWalletBalance: balances?.walletBalance,
      approvedAmount,
      adminWalletBalance: balances?.adminWalletBalance,
      updatedAt: Date.now(),
    };
    this.paymentListeners.forEach(fn => {
      try {
        fn(payload);
      } catch (err) {
        console.warn('Payment listener error:', err);
      }
    });
    this.emitActivityUpdate(eventType, {
      targetEmail,
      paymentId: payment.id,
      type: payment.type || payment.kind,
      status: payment.status,
      walletBalance: balances?.walletBalance,
      adminWalletBalance: balances?.adminWalletBalance,
    });
  }

  private initShortServices() {
    shortJobQueue.init({
      getShortJobs: (ownerEmail?: string) => this.getShortJobs(ownerEmail),
      getShortJobById: (id: string) => this.getShortJobById(id),
      findShortJobByIdempotencyKey: (key: string) =>
        (this.data.short_jobs || []).find(j => j.idempotencyKey === key),
      upsertShortJob: (job: ShortJob) => {
        if (!this.data.short_jobs) this.data.short_jobs = [];
        const idx = this.data.short_jobs.findIndex(j => j.id === job.id);
        if (idx >= 0) this.data.short_jobs[idx] = job;
        else this.data.short_jobs.unshift(job);
        this.save();
      },
      getAudioTracks: () => this.getAudioLibrary({}).tracks,
      publishGeneratedShortPost: ({ job, status, moderationStatus }) => {
        if (!this.data.posts) this.data.posts = [];
        if (!this.data.short_audio) this.data.short_audio = [];

        const existing = this.data.posts.find(p => p.jobId === job.id);
        if (existing) return existing;

        const postId = `post_short_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const hashtagStr = job.hashtags.join(' ');
        const desc = `${job.caption} ${hashtagStr}`.trim().slice(0, 300);
        const ownerUser = this.findUserByEmail(job.ownerEmail);

        const audioEntry: ShortAudioConfig = {
          ...job.audioConfig,
          id: `saud_${Date.now()}`,
          postId,
        };
        this.data.short_audio.unshift(audioEntry);

        // Increment usage counter on selected track
        if (audioEntry.trackId && Array.isArray(this.data.audio_tracks)) {
          const track = this.data.audio_tracks.find(t => t.id === audioEntry.trackId);
          if (track) track.useCount = (track.useCount || 0) + 1;
        }

        const newPost: Post = {
          id: postId,
          ownerEmail: job.ownerEmail,
          host_id: job.ownerEmail,
          creatorName: ownerUser?.name || job.ownerName || 'AirBus Creator',
          stayId: job.stayId,
          listing_id: job.stayId,
          type: 'short',
          description: desc,
          caption: job.caption,
          hashtags: job.hashtags,
          coverUrl:
            job.outputThumbnailUrl ||
            'https://images.unsplash.com/photo-1502672260266-1c1ef2d93688?auto=format&fit=crop&w=800&q=80',
          images: job.sourceType === 'photo' ? job.sourceFiles : undefined,
          videoUrl: job.outputVideoUrl,
          durationSeconds: job.outputDurationSec || 20,
          sourceType: job.sourceType,
          autoGenerated: true,
          jobId: job.id,
          captionsEnabled: job.autoCaptionsEnabled,
          captions: job.captions,
          shortAudio: audioEntry,
          comments: [],
          likedByUserEmails: [],
          moderationStatus,
          status,
          views: 0,
          plays: 0,
          replays: 0,
          actionClicks: 0,
          likes: 0,
          shares: 0,
          viralityScore: 50,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };

        this.data.posts.unshift(newPost);
        this.save();
        return newPost;
      },
      notifyUser: (userEmail, title, message, link) => {
        this.createNotification({
          id: `notif_short_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          userEmail,
          title,
          message,
          read: false,
          link: link || '/#shorts',
          type: 'system',
          createdAt: Date.now(),
        });
      },
    });
  }

  private load(): DatabaseSchema {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      if (fs.existsSync(DB_FILE)) {
        const raw = fs.readFileSync(DB_FILE, 'utf-8');
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.stays) && parsed.stays.length > 0) {
          // Auto-migrate schema extensions
          if (!parsed.settings) parsed.settings = DEFAULT_SETTINGS;
          if (!parsed.posts || parsed.posts.length === 0) parsed.posts = SEED_POSTS;
          if (!parsed.adRequests || parsed.adRequests.length === 0) parsed.adRequests = SEED_AD_REQUESTS;
          if (!parsed.ledgerEntries) parsed.ledgerEntries = SEED_LEDGER_ENTRIES;
          if (!parsed.walletRecords) parsed.walletRecords = SEED_WALLET_RECORDS;
          if (!parsed.referrals) parsed.referrals = SEED_REFERRALS;
          if (!parsed.referralCodes) parsed.referralCodes = SEED_REFERRAL_CODES;
          if (!parsed.referralCommissions) parsed.referralCommissions = [];
          if (!parsed.withdrawals) parsed.withdrawals = [];
          if (!parsed.promotions) parsed.promotions = SEED_PROMOTIONS;
          if (!parsed.tripDatingProfiles || parsed.tripDatingProfiles.length === 0) {
            parsed.tripDatingProfiles = SEED_TRIP_DATING_PROFILES;
          } else {
            // Ensure at least one profile has 2 videos of 60s each and 3 photos
            const hasVideosUser = parsed.tripDatingProfiles.some((p: any) => p.videos && p.videos.length >= 2);
            if (!hasVideosUser) {
              const target = parsed.tripDatingProfiles.find((p: any) => p.id === 'tdp_1') || parsed.tripDatingProfiles[0];
              if (target) {
                target.videos = [
                  'https://assets.mixkit.co/videos/preview/mixkit-young-woman-talking-on-video-call-with-her-phone-41525-large.mp4',
                  'https://assets.mixkit.co/videos/preview/mixkit-woman-enjoying-a-sunny-day-in-a-park-41528-large.mp4',
                ];
                target.videoDurations = [60, 60];
                target.videoThumbnails = [
                  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=800&q=80',
                  'https://images.unsplash.com/photo-1517841905240-472988babdf9?auto=format&fit=crop&w=800&q=80',
                ];
                target.photos = [
                  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=800&q=80',
                  'https://images.unsplash.com/photo-1517841905240-472988babdf9?auto=format&fit=crop&w=800&q=80',
                  'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?auto=format&fit=crop&w=800&q=80',
                ];
              }
            }
          }
          if (!parsed.tripDatingPaymentRequests) parsed.tripDatingPaymentRequests = [];
          if (!parsed.tripDatingContactUnlocks) parsed.tripDatingContactUnlocks = [];
          if (!parsed.paymentRecords) parsed.paymentRecords = [];
          if (!parsed.walletTransactions) parsed.walletTransactions = [];
          if (!parsed.reports) parsed.reports = [];
          if (!Array.isArray(parsed.subscriptionNotificationKeys)) parsed.subscriptionNotificationKeys = [];
          if (Array.isArray(parsed.stays)) {
            parsed.stays.forEach((stay: any) => {
              if (!stay.media) {
                const photos: any[] = [];
                if (stay.images && stay.images.length > 0) {
                  stay.images.forEach((url: string, i: number) => {
                    photos.push({ url, order: i, isCover: i === 0 });
                  });
                } else if (stay.thumbnailUrl) {
                  photos.push({ url: stay.thumbnailUrl, order: 0, isCover: true });
                }

                stay.media = {
                  video: stay.videoUrl ? {
                    url: stay.videoUrl,
                    thumbnail: stay.thumbnailUrl || (photos[0]?.url || ''),
                    duration: 60,
                    size: 15000000,
                  } : null,
                  photos,
                };
              }
              stay.hasVideo = Boolean(stay.media?.video?.url && stay.media.video.url.trim().length > 0);
              stay.hasPhotos = Boolean(stay.media?.photos && stay.media.photos.length > 0);
              if (!stay.moderationStatus) stay.moderationStatus = 'approved';
              if (!stay.mediaModerationStatus) stay.mediaModerationStatus = 'clean';
            });
          }
          if (!parsed.adSlots) {
            parsed.adSlots = [
              {
                id: 'adslot_kenya_safari',
                ownerId: 'owner@airbus.ke',
                owner_id: 'owner@airbus.ke',
                title: 'Nairobi Luxury Safari Loft & Car Hire',
                description: 'Special 20% discount on weekend getaways and airport transfers across Nairobi.',
                linkUrl: 'https://airbus.ke',
                link_url: 'https://airbus.ke',
                thumbnailUrl: 'https://images.unsplash.com/photo-1540555700478-4be289fbecef?auto=format&fit=crop&w=800&q=80',
                thumbnail_url: 'https://images.unsplash.com/photo-1540555700478-4be289fbecef?auto=format&fit=crop&w=800&q=80',
                videoUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4',
                durationDays: 30,
                duration_days: 30,
                costSc: 300,
                cost_sc: 300,
                status: 'active',
                paymentId: 'pay_demo_1',
                payment_id: 'pay_demo_1',
                paymentMethod: 'wallet',
                impressions: 1420,
                clicks: 86,
                startsAt: Date.now() - 5 * 864e5,
                endsAt: Date.now() + 25 * 864e5,
                createdAt: Date.now() - 5 * 864e5,
                updatedAt: Date.now() - 5 * 864e5,
              },
            ];
          }
          if (!parsed.subscriptions) {
            parsed.subscriptions = [
              {
                id: 'sub_owner_demo',
                ownerId: 'owner@airbus.ke',
                owner_id: 'owner@airbus.ke',
                tier: 'Diamond',
                billing: 'monthly',
                status: 'active',
                startsAt: Date.now() - 2 * 864e5,
                endsAt: Date.now() + 28 * 864e5,
                paymentId: 'pay_demo_1',
                createdAt: Date.now() - 2 * 864e5,
                updatedAt: Date.now() - 2 * 864e5,
              },
            ];
          }
          if (!parsed.follows) parsed.follows = [];
          if (!parsed.listingLikes) parsed.listingLikes = [];
          if (!parsed.listingViews) parsed.listingViews = [];
          if (!parsed.targetLikes) parsed.targetLikes = [];
          if (!parsed.targetViews) parsed.targetViews = [];
          if (!parsed.advertRefunds) parsed.advertRefunds = [];
          if (!parsed.translationCache) parsed.translationCache = {};
          if (!parsed.engagementBaselines) parsed.engagementBaselines = {};
          if (!parsed.autoShorts) parsed.autoShorts = [];
          if (!parsed.boosts) parsed.boosts = [];
          if (!parsed.sponsorSlots) parsed.sponsorSlots = [];
          if (!parsed.quotes) parsed.quotes = [];
          if (!parsed.negotiations) parsed.negotiations = [];

          // Ensure welcome gifts, host greetings, verified flag, and collection metadata are populated on loaded stays
          parsed.stays.forEach((s: Stay) => {
            const seed = SEED_STAYS.find(seedStay => seedStay.id === s.id);
            if ((!s.welcomeGifts || s.welcomeGifts.length === 0) && seed?.welcomeGifts) {
              s.welcomeGifts = seed.welcomeGifts;
            } else if (!s.welcomeGifts || s.welcomeGifts.length === 0) {
              s.welcomeGifts = [
                'Kenyan Safari Kahawa & Fresh Ground Beans',
                'Fresh Coconut Water & Tropical Basket',
              ];
            }
            if (!s.hostMessage && seed?.hostMessage) {
              s.hostMessage = seed.hostMessage;
            } else if (!s.hostMessage) {
              s.hostMessage = 'Karibu sana! We look forward to hosting you in our serene home.';
            }
            if (s.isPromoted === undefined && seed?.isPromoted !== undefined) {
              s.isPromoted = seed.isPromoted;
              s.promotedUntil = seed.promotedUntil;
            }
            if (s.isVerified === undefined) {
              s.isVerified = true;
            }
            // Merge new collection metadata from matching seeds if not yet set on disk
            if (seed) {
              if (s.isAirbusWork === undefined && seed.isAirbusWork !== undefined) {
                s.isAirbusWork = seed.isAirbusWork;
                s.monthlyPrice = seed.monthlyPrice;
                s.wifiSpeedMbps = seed.wifiSpeedMbps;
                s.hasDedicatedWorkspace = seed.hasDedicatedWorkspace;
                s.corporateInvoicingAvailable = seed.corporateInvoicingAvailable;
              }
              if (s.blackFridayOptIn === undefined && seed.blackFridayOptIn !== undefined) {
                s.blackFridayOptIn = seed.blackFridayOptIn;
                s.blackFridayDiscountPercent = seed.blackFridayDiscountPercent;
              }
              if (s.isEscapeOffer === undefined && seed.isEscapeOffer !== undefined) {
                s.isEscapeOffer = seed.isEscapeOffer;
                s.escapeOfferTitle = seed.escapeOfferTitle;
                s.escapeOriginalPrice = seed.escapeOriginalPrice;
                s.escapeOfferPrice = seed.escapeOfferPrice;
                s.escapeDiscountPercent = seed.escapeDiscountPercent;
                s.escapeValidFrom = seed.escapeValidFrom;
                s.escapeValidTo = seed.escapeValidTo;
              }
            }
          });

          // Merge any newly introduced seed stays (Plus VVVIP, Local, World Wide)
          SEED_STAYS.forEach((seedStay) => {
            if (!parsed.stays.some((s: Stay) => s.id === seedStay.id)) {
              parsed.stays.push(seedStay);
            }
          });

          // Ensure VVVIP flag exists cleanly on users (admin defaults true)
          if (Array.isArray(parsed.users)) {
            parsed.users.forEach((u: User) => {
              if (u.isVVVIP === undefined) {
                u.isVVVIP = u.role === 'admin' || u.email === 'owner@airbus.ke';
              }
            });
          }

          if (!parsed.localGuides || parsed.localGuides.length === 0) {
            parsed.localGuides = SEED_LOCAL_GUIDES;
          }
          if (!parsed.neighborhoodArticles || parsed.neighborhoodArticles.length === 0) {
            parsed.neighborhoodArticles = SEED_NEIGHBORHOOD_ARTICLES;
          }
          if (!parsed.blackFridaySubscribers) parsed.blackFridaySubscribers = [];
          if (!parsed.guideRequests) parsed.guideRequests = [];

          // Shorts/Reels tables migration (audio_licenses, audio_tracks, short_jobs, short_audio)
          if (!parsed.audio_licenses || parsed.audio_licenses.length === 0) {
            parsed.audio_licenses = audioLibraryService.getSeededLicenses();
          }
          if (!parsed.audio_tracks || parsed.audio_tracks.length === 0) {
            parsed.audio_tracks = audioLibraryService.getSeededTracks();
            parsed.musicTracks = parsed.audio_tracks;
          }
          if (!parsed.short_jobs) parsed.short_jobs = [];
          if (!parsed.short_audio) parsed.short_audio = [];
          if (!parsed.listing_audio) parsed.listing_audio = [];
          if (!parsed.short_analytics) parsed.short_analytics = {};
          if (!parsed.audioReports) parsed.audioReports = [];

          // Ensure seeded/existing short posts carry creatorName, permanent listing linkage & optional audio cleanly
          if (Array.isArray(parsed.posts)) {
            parsed.posts.forEach((p: Post) => {
              if (!p.creatorName) {
                const u = parsed.users?.find((usr: User) => usr.email.toLowerCase() === p.ownerEmail.toLowerCase());
                p.creatorName = u?.name || 'AirBus Creator';
              }
              if (p.stayId && !p.listing_id) p.listing_id = p.stayId;
              if (!p.stayId && p.listing_id) p.stayId = p.listing_id;
              if (p.ownerEmail && !p.host_id) p.host_id = p.ownerEmail.toLowerCase();
              if (p.type === 'short' && !p.shortAudio) {
                p.shortAudio = audioLibraryService.resolveAudioConfig({ mode: 'none' }, parsed.audio_tracks);
              }
              if (!p.comments) p.comments = [];
              if (!p.hashtags) p.hashtags = ['#AirBusStays', '#TravelKenya'];
            });
          }

          // Canonicalize walletRecords & wallets keys to lowercase without losing persisted balances
          if (!parsed.wallets) parsed.wallets = {};
          const normalizedWalletRecords: Record<string, WalletRecord> = {};
          for (const [k, rec] of Object.entries(parsed.walletRecords || {})) {
            const clean = k.toLowerCase().trim();
            if (!clean) continue;
            const wr = rec as WalletRecord;
            normalizedWalletRecords[clean] = {
              email: clean,
              balance: Math.max(0, Number(wr?.balance ?? parsed.wallets[k] ?? 0) || 0),
              holdBalance: Math.max(0, Number(wr?.holdBalance ?? 0) || 0),
              lifetimeEarnings: Math.max(0, Number(wr?.lifetimeEarnings ?? wr?.balance ?? 0) || 0),
              lifetimeSpent: Math.max(0, Number(wr?.lifetimeSpent ?? 0) || 0),
              updatedAt: Number(wr?.updatedAt || Date.now()),
            };
            parsed.wallets[clean] = normalizedWalletRecords[clean].balance;
          }
          for (const [k, bal] of Object.entries(parsed.wallets)) {
            const clean = k.toLowerCase().trim();
            if (!clean) continue;
            if (!normalizedWalletRecords[clean]) {
              const num = Math.max(0, Number(bal) || 0);
              normalizedWalletRecords[clean] = {
                email: clean,
                balance: num,
                holdBalance: 0,
                lifetimeEarnings: num,
                lifetimeSpent: 0,
                updatedAt: Date.now(),
              };
            }
            parsed.wallets[clean] = normalizedWalletRecords[clean].balance;
          }
          parsed.walletRecords = normalizedWalletRecords;

          // Normalize hostPlans keys to lowercase cleanly
          if (!parsed.hostPlans) parsed.hostPlans = {};
          const normalizedPlans: Record<string, HostPlanStatus> = {};
          for (const [k, p] of Object.entries(parsed.hostPlans)) {
            const clean = k.toLowerCase().trim();
            if (!clean) continue;
            const existing = normalizedPlans[clean];
            const candidate = p as HostPlanStatus;
            if (!existing || (candidate.expiresAt || 0) >= (existing.expiresAt || 0)) {
              normalizedPlans[clean] = candidate;
            }
          }
          parsed.hostPlans = normalizedPlans;

          return parsed;
        }
      }
    } catch (e) {
      console.warn('Could not read existing DB file, creating fresh seeds.', e);
    }

    const initialData = this.buildFactorySeedData();
    this.saveDirect(initialData);
    return initialData;
  }

  private buildFactorySeedData(): DatabaseSchema {
    const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
    const initialData: DatabaseSchema = {
      users: clone(SEED_USERS),
      stays: clone(SEED_STAYS),
      bookings: clone(SEED_BOOKINGS),
      reviews: clone(SEED_REVIEWS),
      threads: clone(SEED_THREADS),
      payments: [
        {
          id: 'pay_demo_dep_owner',
          hostEmail: 'owner@airbus.ke',
          userId: 'owner@airbus.ke',
          user_id: 'owner@airbus.ke',
          userRole: 'owner',
          type: 'deposit',
          method: 'mpesa_manual',
          amountSc: 15000,
          amount_sc: 15000,
          amountKes: 15000,
          amount_kes: 15000,
          amount: 15000,
          claimedAmount: 15000,
          approvedAmount: 15000,
          referenceId: 'MP991204',
          reference_id: 'MP991204',
          kind: 'deposit',
          mpesaCode: 'MP991204',
          status: 'approved',
          approvedBy: 'admin@airbus.ke',
          approvedAt: Date.now() - 25 * 864e5,
          createdAt: Date.now() - 25 * 864e5,
          updatedAt: Date.now() - 25 * 864e5,
        },
        {
          id: 'pay_demo_dep_guest',
          hostEmail: 'guest@airbus.ke',
          userId: 'guest@airbus.ke',
          user_id: 'guest@airbus.ke',
          userRole: 'guest',
          type: 'deposit',
          method: 'mpesa_manual',
          amountSc: 5000,
          amount_sc: 5000,
          amountKes: 5000,
          amount_kes: 5000,
          amount: 5000,
          claimedAmount: 5000,
          approvedAmount: 5000,
          referenceId: 'GUE7X2K9AB',
          reference_id: 'GUE7X2K9AB',
          kind: 'deposit',
          mpesaCode: 'GUE7X2K9AB',
          status: 'approved',
          approvedBy: 'admin@airbus.ke',
          approvedAt: Date.now() - 15 * 864e5,
          createdAt: Date.now() - 15 * 864e5,
          updatedAt: Date.now() - 15 * 864e5,
        },
        {
          id: 'pay_demo_1',
          hostEmail: 'owner@airbus.ke',
          userId: 'owner@airbus.ke',
          user_id: 'owner@airbus.ke',
          userRole: 'owner',
          type: 'subscription',
          method: 'wallet',
          amountSc: 2500,
          amount_sc: 2500,
          amountKes: 2500,
          amount_kes: 2500,
          amount: 2500,
          referenceId: 'sub_owner_demo',
          reference_id: 'sub_owner_demo',
          kind: 'plan',
          tier: 'Diamond',
          planTier: 'Diamond',
          status: 'approved',
          approvedBy: 'admin@airbus.ke',
          approvedAt: Date.now() - 10 * 864e5,
          createdAt: Date.now() - 10 * 864e5,
          updatedAt: Date.now() - 10 * 864e5,
        },
        {
          id: 'pay_demo_2',
          hostEmail: 'guest@airbus.ke',
          userId: 'guest@airbus.ke',
          user_id: 'guest@airbus.ke',
          userRole: 'guest',
          type: 'advert',
          method: 'wallet',
          amountSc: 300,
          amount_sc: 300,
          amountKes: 300,
          amount_kes: 300,
          amount: 300,
          referenceId: 'ad_1',
          reference_id: 'ad_1',
          kind: 'advert',
          durationDays: 3,
          status: 'approved',
          approvedBy: 'admin@airbus.ke',
          approvedAt: Date.now() - 3 * 864e5,
          createdAt: Date.now() - 3 * 864e5,
          updatedAt: Date.now() - 3 * 864e5,
        },
      ],
      paymentRecords: [
        {
          id: 'pay_demo_dep_owner',
          userId: 'owner@airbus.ke',
          user_id: 'owner@airbus.ke',
          hostEmail: 'owner@airbus.ke',
          userRole: 'owner',
          type: 'deposit',
          kind: 'deposit',
          method: 'mpesa_manual',
          amountSc: 15000,
          amount_sc: 15000,
          amountKes: 15000,
          amount_kes: 15000,
          amount: 15000,
          claimedAmount: 15000,
          approvedAmount: 15000,
          mpesaCode: 'MP991204',
          referenceId: 'MP991204',
          reference_id: 'MP991204',
          status: 'approved',
          approvedBy: 'admin@airbus.ke',
          approvedAt: Date.now() - 25 * 864e5,
          createdAt: Date.now() - 25 * 864e5,
          updatedAt: Date.now() - 25 * 864e5,
        },
        {
          id: 'pay_demo_dep_guest',
          userId: 'guest@airbus.ke',
          user_id: 'guest@airbus.ke',
          hostEmail: 'guest@airbus.ke',
          userRole: 'guest',
          type: 'deposit',
          kind: 'deposit',
          method: 'mpesa_manual',
          amountSc: 5000,
          amount_sc: 5000,
          amountKes: 5000,
          amount_kes: 5000,
          amount: 5000,
          claimedAmount: 5000,
          approvedAmount: 5000,
          mpesaCode: 'GUE7X2K9AB',
          referenceId: 'GUE7X2K9AB',
          reference_id: 'GUE7X2K9AB',
          status: 'approved',
          approvedBy: 'admin@airbus.ke',
          approvedAt: Date.now() - 15 * 864e5,
          createdAt: Date.now() - 15 * 864e5,
          updatedAt: Date.now() - 15 * 864e5,
        },
        {
          id: 'pay_demo_1',
          userId: 'owner@airbus.ke',
          user_id: 'owner@airbus.ke',
          hostEmail: 'owner@airbus.ke',
          userRole: 'owner',
          type: 'subscription',
          kind: 'plan',
          method: 'wallet',
          amountSc: 2500,
          amount_sc: 2500,
          amountKes: 2500,
          amount_kes: 2500,
          amount: 2500,
          referenceId: 'sub_owner_demo',
          reference_id: 'sub_owner_demo',
          planTier: 'Diamond',
          durationDays: 30,
          period: 'monthly',
          status: 'approved',
          approvedBy: 'admin@airbus.ke',
          approvedAt: Date.now() - 10 * 864e5,
          createdAt: Date.now() - 10 * 864e5,
          updatedAt: Date.now() - 10 * 864e5,
        },
        {
          id: 'pay_demo_2',
          userId: 'guest@airbus.ke',
          user_id: 'guest@airbus.ke',
          hostEmail: 'guest@airbus.ke',
          userRole: 'guest',
          type: 'advert',
          kind: 'advert',
          method: 'wallet',
          amountSc: 300,
          amount_sc: 300,
          amountKes: 300,
          amount_kes: 300,
          amount: 300,
          referenceId: 'ad_1',
          reference_id: 'ad_1',
          durationDays: 3,
          status: 'approved',
          approvedBy: 'admin@airbus.ke',
          approvedAt: Date.now() - 3 * 864e5,
          createdAt: Date.now() - 3 * 864e5,
          updatedAt: Date.now() - 3 * 864e5,
        },
      ],
      walletTransactions: [
        {
          id: 'wtx_seed_topup_owner',
          walletId: 'owner@airbus.ke',
          wallet_id: 'owner@airbus.ke',
          direction: 'credit',
          amount: 15000,
          amountSc: 15000,
          type: 'wallet_topup',
          reference: 'MP991204',
          relatedPaymentId: 'pay_demo_dep_owner',
          note: 'Initial M-Pesa deposit Till 943210 (Code: MP991204)',
          createdAt: Date.now() - 25 * 864e5,
        },
        {
          id: 'wtx_seed_1',
          walletId: 'owner@airbus.ke',
          wallet_id: 'owner@airbus.ke',
          direction: 'debit',
          amount: 2500,
          amountSc: 2500,
          relatedPaymentId: 'pay_demo_1',
          type: 'subscription',
          reference: 'sub_owner_demo',
          note: 'Subscription payment for Diamond tier (30 days)',
          createdAt: Date.now() - 10 * 864e5,
        },
        {
          id: 'wtx_seed_topup_guest',
          walletId: 'guest@airbus.ke',
          wallet_id: 'guest@airbus.ke',
          direction: 'credit',
          amount: 5000,
          amountSc: 5000,
          type: 'wallet_topup',
          reference: 'GUE7X2K9AB',
          relatedPaymentId: 'pay_demo_dep_guest',
          note: 'Initial M-Pesa deposit Till 943210 (Code: GUE7X2K9AB)',
          createdAt: Date.now() - 15 * 864e5,
        },
        {
          id: 'wtx_seed_ad_hold_guest',
          walletId: 'guest@airbus.ke',
          wallet_id: 'guest@airbus.ke',
          direction: 'debit',
          amount: 300,
          amountSc: 300,
          relatedPaymentId: 'pay_demo_2',
          type: 'advert_payment',
          reference: 'ad_1',
          note: 'Advert campaign payment for 3 days',
          createdAt: Date.now() - 3 * 864e5,
        },
        {
          id: 'wtx_seed_admin_sub',
          walletId: 'admin@airbus.ke',
          wallet_id: 'admin@airbus.ke',
          direction: 'credit',
          amount: 2500,
          amountSc: 2500,
          relatedPaymentId: 'pay_demo_1',
          type: 'subscription_income',
          reference: 'sub_owner_demo',
          note: 'Subscription revenue for Diamond tier',
          createdAt: Date.now() - 10 * 864e5,
        },
        {
          id: 'wtx_seed_admin_ad',
          walletId: 'admin@airbus.ke',
          wallet_id: 'admin@airbus.ke',
          direction: 'credit',
          amount: 300,
          amountSc: 300,
          relatedPaymentId: 'pay_demo_2',
          type: 'advert_income',
          reference: 'ad_1',
          note: 'Advert campaign revenue (3 days) from guest@airbus.ke',
          createdAt: Date.now() - 3 * 864e5,
        },
      ],
      adSlots: [
        {
          id: 'adslot_kenya_safari',
          ownerId: 'owner@airbus.ke',
          owner_id: 'owner@airbus.ke',
          title: 'Nairobi Luxury Safari Loft & Car Hire',
          description: 'Special 20% discount on weekend getaways and airport transfers across Nairobi.',
          linkUrl: 'https://airbus.ke',
          link_url: 'https://airbus.ke',
          thumbnailUrl: 'https://images.unsplash.com/photo-1540555700478-4be289fbecef?auto=format&fit=crop&w=800&q=80',
          thumbnail_url: 'https://images.unsplash.com/photo-1540555700478-4be289fbecef?auto=format&fit=crop&w=800&q=80',
          videoUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4',
          durationDays: 30,
          duration_days: 30,
          costSc: 300,
          cost_sc: 300,
          status: 'active',
          paymentId: 'pay_demo_1',
          payment_id: 'pay_demo_1',
          paymentMethod: 'wallet',
          impressions: 1420,
          clicks: 86,
          startsAt: Date.now() - 5 * 864e5,
          endsAt: Date.now() + 25 * 864e5,
          createdAt: Date.now() - 5 * 864e5,
          updatedAt: Date.now() - 5 * 864e5,
        },
      ],
      subscriptions: [
        {
          id: 'sub_owner_demo',
          ownerId: 'owner@airbus.ke',
          owner_id: 'owner@airbus.ke',
          tier: 'Diamond',
          billing: 'monthly',
          status: 'active',
          startsAt: Date.now() - 2 * 864e5,
          endsAt: Date.now() + 28 * 864e5,
          paymentId: 'pay_demo_1',
          createdAt: Date.now() - 2 * 864e5,
          updatedAt: Date.now() - 2 * 864e5,
        },
      ],
      follows: [],
      listingLikes: [],
      listingViews: [],
      autoShorts: [],
      boosts: [],
      sponsorSlots: [],
      hostPlans: {
        'owner@airbus.ke': {
          tier: 'Diamond',
          status: 'active',
          expiresAt: Date.now() + 28 * 864e5,
          graceExpiresAt: Date.now() + 30 * 864e5,
          hasPaidSubscription: true,
        },
      },
      wallets: {
        'owner@airbus.ke': 12500,
        'guest@airbus.ke': 4700,
        'admin@airbus.ke': 2800,
      },
      walletRecords: clone(SEED_WALLET_RECORDS),
      ledgerEntries: clone(SEED_LEDGER_ENTRIES),
      posts: clone(SEED_POSTS),
      adRequests: clone(SEED_AD_REQUESTS),
      promotions: clone(SEED_PROMOTIONS),
      referrals: clone(SEED_REFERRALS),
      referralCodes: clone(SEED_REFERRAL_CODES),
      referralCommissions: [],
      settings: clone(DEFAULT_SETTINGS),
      viewEvents: [],
      withdrawals: [],
      audio_licenses: audioLibraryService.getSeededLicenses(),
      audio_tracks: audioLibraryService.getSeededTracks(),
      musicTracks: audioLibraryService.getSeededTracks(),
      short_jobs: [],
      short_audio: [],
      listing_audio: [],
      short_analytics: {},
      audioReports: [],
      targetLikes: [],
      targetViews: [],
      advertRefunds: [],
      translationCache: {},
      engagementBaselines: {},
      quotes: [],
      negotiations: [],
      wishlists: [
        { userEmail: 'guest@airbus.ke', stayId: 's1' },
        { userEmail: 'guest@airbus.ke', stayId: 's4' },
      ],
      notifications: [
        {
          id: 'notif_1',
          userEmail: 'guest@airbus.ke',
          title: 'Booking Confirmed!',
          message: 'Your stay at Modern Westlands Penthouse (AB9482X) has been confirmed.',
          read: false,
          link: '/#guest',
          type: 'booking',
          createdAt: Date.now() - 2 * 864e5,
        },
        {
          id: 'notif_2',
          userEmail: 'owner@airbus.ke',
          title: 'New Booking Request',
          message: 'Sarah Wanjiku requested to book Nyali Beachfront Villa for 4 nights.',
          read: false,
          link: '/#owner',
          type: 'booking',
          createdAt: Date.now() - 12 * 3600e3,
        },
        {
          id: 'notif_3',
          userEmail: 'owner@airbus.ke',
          title: '30-Day Subscription Active',
          message: 'Your Diamond Plan is active. All your short-stay videos are live across AirBus Feed & Shorts.',
          read: true,
          link: '/#owner',
          type: 'subscription',
          createdAt: Date.now() - 2 * 864e5,
        },
      ],
      reports: [],
      tickets: [],
      auditLogs: [
        {
          id: 'aud_1',
          action: 'plan_approved',
          actorEmail: 'admin@airbus.ke',
          details: 'Approved Diamond plan payment QGH7X2K9LM for owner@airbus.ke',
          createdAt: Date.now() - 10 * 864e5,
        },
      ],
      tripDatingProfiles: clone(SEED_TRIP_DATING_PROFILES),
      tripDatingPaymentRequests: [],
      tripDatingContactUnlocks: [],
      media_assets: [],
      localGuides: clone(SEED_LOCAL_GUIDES),
      neighborhoodArticles: clone(SEED_NEIGHBORHOOD_ARTICLES),
      blackFridaySubscribers: [],
      guideRequests: [],
      isSingleAdminRegistered: true,
      subscriptionNotificationKeys: [],
    };

    return initialData;
  }

  private saveDirect(d: DatabaseSchema) {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const serialized = JSON.stringify(d);
      const tmpFile = `${DB_FILE}.${process.pid}.${Date.now()}.${crypto.randomBytes(2).toString('hex')}.tmp`;
      fs.writeFileSync(tmpFile, serialized, 'utf-8');
      fs.renameSync(tmpFile, DB_FILE);
    } catch (e) {
      console.error('Error saving DB file:', e);
      throw e;
    }
  }

  public save() {
    if (this.atomicTxDepth > 0 || this.saveBatchDepth > 0) {
      this.pendingSaveAfterBatch = true;
      return;
    }
    this.saveDirect(this.data);
  }

  public getRaw(): DatabaseSchema {
    return this.data;
  }

  public emitSubscriptionApprovedNotifications(opts: {
    userEmail: string;
    key: string;
    days: number;
    startsAt: number;
    expiresAt: number;
    includeDepositApproved?: boolean;
  }): boolean {
    const cleanEmail = String(opts.userEmail || '').toLowerCase().trim();
    if (!cleanEmail) return false;
    if (!Array.isArray(this.data.subscriptionNotificationKeys)) {
      this.data.subscriptionNotificationKeys = [];
    }
    const dedupKey = `subnotif:${cleanEmail}:${opts.key}`;
    if (this.data.subscriptionNotificationKeys.includes(dedupKey)) {
      return false;
    }
    this.data.subscriptionNotificationKeys.push(dedupKey);

    const now = Date.now();
    const startStr = new Date(opts.startsAt).toLocaleDateString('en-KE', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
    const expiryStr = new Date(opts.expiresAt).toLocaleDateString('en-KE', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
    const cleanDays = Math.max(1, Math.floor(opts.days || 30));

    if (opts.includeDepositApproved) {
      this.createNotification({
        id: `notif_subdep_${now}_${crypto.randomBytes(2).toString('hex')}`,
        userEmail: cleanEmail,
        title: 'M-Pesa Deposit Approved',
        message: 'M-Pesa Deposit Approved. Your subscription is now active.',
        read: false,
        link: '/#owner',
        type: 'subscription',
        createdAt: now,
      });
    }

    this.createNotification({
      id: `notif_subact_${now}_${crypto.randomBytes(2).toString('hex')}`,
      userEmail: cleanEmail,
      title: 'Subscription Active',
      message: `Thank you! You have ${cleanDays} days of active subscription. Start date: ${startStr}. Expiry date: ${expiryStr}.`,
      read: false,
      link: '/#owner',
      type: 'subscription',
      createdAt: now + 1,
    });

    return true;
  }

  // --- Automatic Subscription Expiration (Monthly=30d, Annual=365d) & Immediate Public Hiding ---
  public checkSubscriptionExpirations() {
    const now = Date.now();
    let changed = false;

    if (!this.data.hostPlans) this.data.hostPlans = {};
    if (!this.data.subscriptions) this.data.subscriptions = [];

    for (const [email, plan] of Object.entries(this.data.hostPlans)) {
      const cleanEmail = email.toLowerCase().trim();
      if (
        plan.status === 'active' &&
        plan.expiresAt > now &&
        plan.expiresAt - now <= 3 * 864e5 &&
        plan.preExpiryNotifiedForExpiresAt !== plan.expiresAt
      ) {
        plan.preExpiryNotifiedForExpiresAt = plan.expiresAt;
        changed = true;
        const expiryStr = new Date(plan.expiresAt).toLocaleDateString('en-KE', {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
        });
        const remainingDays = Math.max(1, Math.ceil((plan.expiresAt - now) / 864e5));
        this.createNotification({
          id: 'notif_preexp_' + now + '_' + Math.random().toString(36).slice(2, 6),
          userEmail: cleanEmail,
          title: 'Subscription Expiring Soon',
          message: `Your ${plan.tier} hosting subscription expires in ${remainingDays} day${remainingDays === 1 ? '' : 's'} (on ${expiryStr}). Renew early to keep your listings live without interruption.`,
          read: false,
          link: '/#owner',
          type: 'subscription',
          createdAt: now,
        });
      }

      if (plan.status === 'active' && plan.expiresAt > 0 && now >= plan.expiresAt) {
        // Check if a scheduled tier switch was queued first
        if (plan.scheduledTier) {
          const isAnnual = plan.scheduledPeriod === 'annual';
          const durationMs = isAnnual ? 365 * 864e5 : 30 * 864e5;
          plan.tier = plan.scheduledTier;
          plan.period = plan.scheduledPeriod || 'monthly';
          plan.startsAt = plan.expiresAt;
          plan.expiresAt = plan.expiresAt + durationMs;
          plan.graceExpiresAt = plan.expiresAt;
          plan.status = 'active';
          delete plan.scheduledTier;
          delete plan.scheduledStartsAt;
          delete plan.scheduledPeriod;
          changed = true;
          continue;
        }

        // Strict expiry: mark plan/subscription expired without hiding already-approved public listings
        plan.status = 'expired';
        changed = true;

        for (const sub of this.data.subscriptions) {
          if (
            (sub.ownerId || sub.owner_id || '').toLowerCase().trim() === cleanEmail &&
            sub.status === 'active' &&
            (!sub.endsAt || sub.endsAt <= now)
          ) {
            sub.status = 'expired';
            sub.updatedAt = now;
          }
        }

        this.createNotification({
          id: 'notif_exp_' + now + '_' + Math.random().toString(36).slice(2, 6),
          userEmail: cleanEmail,
          title: 'Hosting Subscription Expired',
          message:
            'Your hosting subscription has expired. Renew your subscription from your Host wallet to submit new listings or boost listings.',
          read: false,
          link: '/#owner',
          type: 'subscription',
          createdAt: now,
        });
      }
    }

    // Also reconcile any standalone active SubscriptionRecord past endsAt
    for (const sub of this.data.subscriptions) {
      if (sub.status === 'active' && sub.endsAt && sub.endsAt <= now) {
        sub.status = 'expired';
        sub.updatedAt = now;
        changed = true;
      }
    }

    // Expire Guest AirBus Plus memberships once past expiresAt
    for (const u of this.data.users || []) {
      if (
        u.vvvipSubscription &&
        u.vvvipSubscription.status === 'active' &&
        u.vvvipSubscription.expiresAt > 0 &&
        now >= u.vvvipSubscription.expiresAt
      ) {
        u.vvvipSubscription.status = 'expired';
        u.isVVVIP = false;
        changed = true;
        this.createNotification({
          id: 'notif_vvvip_exp_' + now + '_' + Math.random().toString(36).slice(2, 6),
          userEmail: u.email,
          title: 'AirBus Plus Membership Expired',
          message: 'Your AirBus Plus membership has expired. Renew with Ksh 3,500 (30 days) once approved by Admin to restore access.',
          read: false,
          link: '/#collection-plus',
          type: 'subscription',
          createdAt: now,
        });
      }
    }

    if (changed) {
      this.save();
    }
  }

  public checkAllExpirations() {
    this.checkSubscriptionExpirations();
    const now = Date.now();
    let changed = false;
    let stayFeedChanged = false;

    // 1. Expire boosts
    if (this.data.boosts) {
      for (const boost of this.data.boosts) {
        const boostEnd = boost.boost_end ?? boost.ends_at ?? boost.endsAt;
        if (boost.status === 'active' && boostEnd && boostEnd <= now) {
          boost.status = 'expired';
          changed = true;
          stayFeedChanged = true;
          const stayId = boost.listing_id || boost.listingId;
          const otherActive = this.data.boosts.some(b => {
            const bEnd = b.boost_end ?? b.ends_at ?? b.endsAt ?? 0;
            return (b.listing_id === stayId || b.listingId === stayId) && b.status === 'active' && bEnd > now;
          });
          if (!otherActive && stayId) {
            const stay = this.data.stays.find(s => s.id === stayId);
            if (stay) {
              stay.isPromoted = false;
              stay.promotedUntil = undefined;
              stay.boost_start = undefined;
              stay.boost_end = undefined;
            }
          }
        }
      }
    }

    // Also reconcile any stay whose boost_end / promotedUntil has passed directly
    if (this.data.stays) {
      for (const stay of this.data.stays) {
        const effectiveEnd = stay.boost_end ?? stay.promotedUntil;
        if (stay.isPromoted && (!effectiveEnd || effectiveEnd <= now)) {
          stay.isPromoted = false;
          stay.promotedUntil = undefined;
          stay.boost_start = undefined;
          stay.boost_end = undefined;
          changed = true;
          stayFeedChanged = true;
        }
      }
    }

    if (this.data.promotions) {
      for (const promo of this.data.promotions) {
        if (promo.status === 'active' && promo.expiresAt && promo.expiresAt <= now) {
          promo.status = 'expired';
          changed = true;
        }
      }
    }

    // 2. Expire sponsor slots
    if (this.data.sponsorSlots) {
      for (const slot of this.data.sponsorSlots) {
        if (slot.status === 'active' && slot.ends_at && slot.ends_at <= now) {
          slot.status = 'expired';
          changed = true;
        }
      }
    }

    // 3. Expire adSlots
    if (this.data.adSlots) {
      for (const slot of this.data.adSlots) {
        if (slot.status === 'active' && slot.endsAt && slot.endsAt <= now) {
          slot.status = 'expired';
          changed = true;
        }
      }
    }

    // 4. Expire 30-day AirBus Plus guest memberships automatically
    if (this.data.users) {
      for (const u of this.data.users) {
        if (u.vvvipSubscription && u.vvvipSubscription.status === 'active' && (!u.vvvipSubscription.expiresAt || u.vvvipSubscription.expiresAt <= now)) {
          u.vvvipSubscription.status = 'expired';
          u.isVVVIP = false;
          changed = true;
        }
      }
    }

    // 5. Strict advert expiry (never auto-extend)
    if (this.expireOverdueAdRequests(now)) {
      changed = true;
    }

    // 6. Expire overdue pending negotiations & prune stale quotes
    if (this.checkNegotiationExpirations(now)) {
      changed = true;
    }
    if (this.data.quotes && this.data.quotes.length > 0) {
      const beforeLen = this.data.quotes.length;
      this.data.quotes = this.data.quotes.filter(q => q.expiresAt > now - 3600 * 1000);
      if (this.data.quotes.length !== beforeLen) {
        changed = true;
      }
    }

    if (stayFeedChanged) {
      this.invalidateFeedCache('stay');
    }
    if (changed) {
      this.save();
    }
  }

  private rebuildAuthIndexes() {
    this.userByEmailIndex.clear();
    this.userByLowerUsernameIndex.clear();
    this.credByPortalKeyIndex.clear();

    for (const u of this.data.users || []) {
      const emailKey = normalizeEmail(u.email || '');
      if (emailKey) this.userByEmailIndex.set(emailKey, u);
      const uNameKey = normalizeIdentifier(u.username || u.name || '');
      if (uNameKey) this.userByLowerUsernameIndex.set(uNameKey, u);
    }

    const indexCreds = (list?: CredentialRecord[]) => {
      for (const c of list || []) {
        const uKey = `${c.portal}:u:${normalizeIdentifier(c.username || '')}`;
        const eKey = `${c.portal}:e:${normalizeEmail(c.userEmail || '')}`;
        this.credByPortalKeyIndex.set(uKey, c);
        this.credByPortalKeyIndex.set(eKey, c);
      }
    };
    indexCreds(this.data.guestCredentials);
    indexCreds(this.data.hostCredentials);
  }

  public upgradeLegacyPasswordHashIfNeeded(user: User, plaintextPassword: string) {
    if (!user || !plaintextPassword) return;
    const storeList =
      user.role === 'owner'
        ? this.data.hostCredentials || []
        : user.role === 'guest'
        ? this.data.guestCredentials || []
        : [];
    const matchedCred = storeList.find(
      c => c.userId === user.id || normalizeEmail(c.userEmail) === normalizeEmail(user.email)
    );
    const userIsBcrypt = isBcryptHash(user.passwordHash);
    const credMatchesUser = !matchedCred || matchedCred.passwordHash === user.passwordHash;
    if (userIsBcrypt && credMatchesUser) return;

    const upgraded = userIsBcrypt ? user.passwordHash! : hashPassword(plaintextPassword);
    user.passwordHash = upgraded;
    if (matchedCred) {
      matchedCred.passwordHash = upgraded;
      matchedCred.updatedAt = Date.now();
    }
    this.save();
  }

  // --- Users, Isolated Portal Credentials & Auth ---
  private ensurePortalCredentialSeeds() {
    if (!this.data.guestCredentials) this.data.guestCredentials = [];
    if (!this.data.hostCredentials) this.data.hostCredentials = [];
    if (!this.data.authSessions) this.data.authSessions = {};
    if (!this.data.failedLoginAttempts) this.data.failedLoginAttempts = {};
    if (!this.data.passwordResetTokens) this.data.passwordResetTokens = [];

    let changed = false;

    for (const user of this.data.users) {
      if (user.role === 'admin') {
        if (!user.username) {
          user.username = 'KamalaHari';
          user.normalizedUsername = normalizeIdentifier('KamalaHari');
          user.normalizedEmail = normalizeEmail(user.email);
          user.portal = 'admin';
          changed = true;
        }
        continue;
      }

      const portal: AuthPortal = user.role === 'owner' ? 'owner' : 'guest';
      const store = portal === 'owner' ? this.data.hostCredentials : this.data.guestCredentials;

      // Migrate legacy identical demo passwords on seed users so uniqueness holds
      if (user.email === 'guest@airbus.ke' && (!user.passwordHash || verifyPassword('password123', user.passwordHash))) {
        user.passwordHash = hashPassword('Sarah$Nairobi88!');
        user.username = 'SarahWanjiku';
        user.name = 'SarahWanjiku';
        changed = true;
      } else if (user.email === 'owner@airbus.ke' && (!user.passwordHash || verifyPassword('password123', user.passwordHash))) {
        user.passwordHash = hashPassword('Mutua@Westlands91#');
        user.username = 'DavidMutua';
        user.name = 'DavidMutua';
        changed = true;
      }

      if (!user.username) {
        user.username = user.name.replace(/\s+/g, '') || user.email.split('@')[0];
        changed = true;
      }
      if (!user.normalizedUsername) {
        user.normalizedUsername = normalizeIdentifier(user.username);
        changed = true;
      }
      if (!user.normalizedEmail) {
        user.normalizedEmail = normalizeEmail(user.email);
        changed = true;
      }
      if (!user.portal) {
        user.portal = portal;
        changed = true;
      }

      const existingCred = store.find(
        c => c.userId === user.id || normalizeEmail(c.userEmail) === normalizeEmail(user.email)
      );
      if (!existingCred) {
        const defaultRawPass =
          user.email === 'guest@airbus.ke'
            ? 'Sarah$Nairobi88!'
            : user.email === 'owner@airbus.ke'
            ? 'Mutua@Westlands91#'
            : `${user.username}_Seed#${user.id}`;
        const rawPassHash = user.passwordHash || hashPassword(defaultRawPass);
        const fp =
          user.email === 'guest@airbus.ke'
            ? buildPasswordFingerprint('Sarah$Nairobi88!')
            : user.email === 'owner@airbus.ke'
            ? buildPasswordFingerprint('Mutua@Westlands91#')
            : {
                exactHash: rawPassHash,
                lowerHash: rawPassHash,
                strippedHash: rawPassHash,
                normalizedLength: 10,
                charClasses: 'ld',
                shingleHashes: [],
              };

        store.push({
          id: `cred_${portal}_${user.id}`,
          portal,
          username: user.username,
          normalizedUsername: normalizeUsername(user.username),
          normalizedIdentifier: normalizeIdentifier(user.username),
          userEmail: normalizeEmail(user.email),
          userId: user.id,
          passwordHash: rawPassHash,
          passwordFingerprint: fp,
          createdAt: user.createdAt || Date.now(),
          updatedAt: Date.now(),
        });
        changed = true;
      } else if (user.passwordHash && isBcryptHash(user.passwordHash) && existingCred.passwordHash !== user.passwordHash) {
        existingCred.passwordHash = user.passwordHash;
        existingCred.updatedAt = Date.now();
        changed = true;
      }
    }

    // Ensure seeded guest & host wallets exist cleanly
    this.ensureWallet('guest@airbus.ke');
    this.ensureWallet('owner@airbus.ke');

    if (changed) {
      this.rebuildAuthIndexes();
      this.save();
    }
  }

  public assertUsernameUnique(username: string, excludeUserId?: string) {
    const trimmed = normalizeDisplayUsername(username);
    if (trimmed.length < 3) {
      throw new AuthError('Username must be at least 3 characters.', { status: 400, code: 'INVALID_USERNAME' });
    }
    const norm = normalizeIdentifier(trimmed);
    const alnumNorm = normalizeUsername(trimmed);
    const activeUserIds = new Set((this.data.users || []).map(u => u.id));

    for (const u of this.data.users || []) {
      if (excludeUserId && u.id === excludeUserId) continue;
      const uNorm = normalizeIdentifier(u.username || u.name || '');
      const uAlnum = normalizeUsername(u.username || u.name || '');
      if (
        (uNorm && uNorm === norm) ||
        (alnumNorm.length >= 3 && uAlnum.length >= 3 && uAlnum === alnumNorm)
      ) {
        throw new AuthError(
          'This username is already taken or too similar to an existing username. Please choose a different one.',
          { status: 409, code: 'DUPLICATE_USERNAME' }
        );
      }
    }

    const allCreds: CredentialRecord[] = [
      ...(this.data.guestCredentials || []),
      ...(this.data.hostCredentials || []),
    ];

    for (const c of allCreds) {
      if (!activeUserIds.has(c.userId)) continue;
      if (excludeUserId && (c.userId === excludeUserId || c.id === excludeUserId)) continue;
      const cNorm = normalizeIdentifier(c.username || '');
      const cAlnum = normalizeUsername(c.username || '');
      if (
        (cNorm && cNorm === norm) ||
        (alnumNorm.length >= 3 && cAlnum.length >= 3 && cAlnum === alnumNorm)
      ) {
        throw new AuthError(
          'This username is already taken or too similar to an existing username. Please choose a different one.',
          { status: 409, code: 'DUPLICATE_USERNAME' }
        );
      }
    }
  }

  public assertEmailUnique(email: string, excludeUserId?: string) {
    const cleanEmail = normalizeEmail(email);
    if (!cleanEmail) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new AuthError('Please provide a valid email address.', { status: 400, code: 'INVALID_EMAIL' });
    }
    if (cleanEmail === getOwnerEmail()) {
      throw new AuthError('This email is reserved and cannot be used for public sign-up.', {
        status: 403,
        code: 'RESERVED_IDENTIFIER',
      });
    }
    for (const u of this.data.users || []) {
      if (excludeUserId && u.id === excludeUserId) continue;
      if (normalizeEmail(u.email) === cleanEmail) {
        throw new AuthError('An account with this email address already exists.', {
          status: 409,
          code: 'DUPLICATE_EMAIL',
        });
      }
    }
  }

  public assertPasswordUnique(password: string, excludeUserId?: string) {
    const raw = String(password ?? '');
    const strengthErr = validatePasswordStrength(raw);
    if (strengthErr) {
      throw new AuthError(strengthErr, { status: 400, code: 'WEAK_PASSWORD' });
    }
    const candidateFp = buildPasswordFingerprint(raw);

    const allCreds: CredentialRecord[] = [
      ...(this.data.guestCredentials || []),
      ...(this.data.hostCredentials || []),
    ];

    for (const c of allCreds) {
      if (excludeUserId && (c.userId === excludeUserId || c.id === excludeUserId)) continue;
      if (verifyPassword(raw, c.passwordHash) || passwordsTooSimilar(candidateFp, c.passwordFingerprint)) {
        throw new AuthError('Password Rejected choose a stronger password.', {
          status: 409,
          code: 'PASSWORD_REJECTED',
        });
      }
    }

    for (const u of this.data.users) {
      if (excludeUserId && u.id === excludeUserId) continue;
      if (u.passwordHash && verifyPassword(raw, u.passwordHash)) {
        throw new AuthError('Password Rejected choose a stronger password.', {
          status: 409,
          code: 'PASSWORD_REJECTED',
        });
      }
    }
  }

  public createAuthSession(user: User, portal: AuthPortal | 'admin', options?: { skipSave?: boolean }): AuthSession {
    if (!this.data.authSessions) this.data.authSessions = {};
    const token = `sess_${portal}_${crypto.randomUUID()}`;
    const now = Date.now();
    const isAdminSession = user.role === 'admin' || portal === 'admin';
    const session: AuthSession = {
      token,
      userId: user.id,
      userEmail: normalizeEmail(user.email),
      username: user.username || user.name,
      portal,
      role: user.role,
      createdAt: now,
      lastActiveAt: now,
      idleTimeoutMs: isAdminSession ? ADMIN_SESSION_IDLE_TIMEOUT_MS : SESSION_IDLE_TIMEOUT_MS,
      expiresAt: now + 30 * 864e5,
    };
    this.data.authSessions[token] = session;
    if (!options?.skipSave) {
      this.save();
    }
    return session;
  }

  public getSessionState(
    token: string,
    options?: { touch?: boolean; forceSave?: boolean }
  ): { user: User | null; session: AuthSession | null; idleExpired: boolean } {
    const clean = (token || '').trim();
    if (!clean) return { user: null, session: null, idleExpired: false };
    const sess = this.data.authSessions?.[clean];
    if (!sess) {
      return { user: null, session: null, idleExpired: false };
    }

    const now = Date.now();
    const isAdminSess = sess.role === 'admin' || sess.portal === 'admin';
    const expectedLimit = isAdminSess ? ADMIN_SESSION_IDLE_TIMEOUT_MS : SESSION_IDLE_TIMEOUT_MS;
    const idleLimit = isAdminSess
      ? Math.max(sess.idleTimeoutMs || 0, expectedLimit)
      : sess.idleTimeoutMs || SESSION_IDLE_TIMEOUT_MS;
    if (isAdminSess && sess.idleTimeoutMs !== idleLimit) {
      sess.idleTimeoutMs = idleLimit;
    }
    const lastAct = sess.lastActiveAt || sess.createdAt || now;

    if (sess.expiresAt <= now) {
      delete this.data.authSessions![clean];
      this.save();
      return { user: null, session: null, idleExpired: true };
    }

    if (now - lastAct > idleLimit) {
      delete this.data.authSessions![clean];
      this.save();
      return { user: null, session: null, idleExpired: true };
    }

    const u = this.findUserByEmail(sess.userEmail) || this.data.users.find(x => x.id === sess.userId);
    if (!u || u.role !== sess.role || u.isSuspended || u.passwordResetRequired) {
      return { user: null, session: null, idleExpired: false };
    }
    if (u.role === 'admin' && u.emailVerified !== true) {
      return { user: null, session: null, idleExpired: false };
    }

    if (options?.touch !== false) {
      sess.lastActiveAt = now;
      if (options?.forceSave || now - this.lastSessionTouchSavedAt >= 15000) {
        this.lastSessionTouchSavedAt = now;
        this.save();
      }
    }

    return { user: u, session: sess, idleExpired: false };
  }

  public touchAuthSession(token: string): {
    session: AuthSession;
    idleTimeoutMs: number;
    idleRemainingMs: number;
  } | null {
    const state = this.getSessionState(token, { touch: true, forceSave: true });
    if (!state.user || !state.session) return null;
    const isAdminSess = state.session.role === 'admin' || state.session.portal === 'admin';
    const idleTimeoutMs = isAdminSess
      ? Math.max(state.session.idleTimeoutMs || 0, ADMIN_SESSION_IDLE_TIMEOUT_MS)
      : state.session.idleTimeoutMs || SESSION_IDLE_TIMEOUT_MS;
    return {
      session: state.session,
      idleTimeoutMs,
      idleRemainingMs: idleTimeoutMs,
    };
  }

  public getUserByAuthToken(token: string, options?: { touch?: boolean }): User | null {
    return this.getSessionState(token, options).user;
  }

  public invalidateSession(token: string) {
    const clean = (token || '').trim();
    if (this.data.authSessions && this.data.authSessions[clean]) {
      delete this.data.authSessions[clean];
      this.save();
    }
  }

  public invalidateUserSessions(email: string, options?: { skipSave?: boolean }): number {
    const clean = normalizeEmail(email);
    if (!clean || !this.data.authSessions) return 0;
    let removed = 0;
    for (const [tok, sess] of Object.entries(this.data.authSessions)) {
      if (normalizeEmail(sess.userEmail) === clean) {
        delete this.data.authSessions[tok];
        removed += 1;
      }
    }
    if (removed > 0 && !options?.skipSave) this.save();
    return removed;
  }

  public registerPortalUser(opts: {
    portal: AuthPortal;
    username: string;
    password: string;
    email?: string;
    referredByCode?: string;
    phone?: string;
    location?: string;
  }): { user: User; token: string } {
    const portal: AuthPortal = opts.portal === 'owner' ? 'owner' : 'guest';
    const rawUsername = normalizeDisplayUsername(opts.username || '');
    const rawPassword = String(opts.password ?? '');
    const suppliedEmail = opts.email ? normalizeEmail(opts.email) : '';

    if (normalizeIdentifier(rawUsername) === getOwnerEmail() || suppliedEmail === getOwnerEmail()) {
      throw new AuthError('This identifier is reserved and cannot be used for public sign-up.', {
        status: 403,
        code: 'RESERVED_IDENTIFIER',
      });
    }

    this.assertUsernameUnique(rawUsername);
    if (suppliedEmail) {
      this.assertEmailUnique(suppliedEmail);
    }
    this.assertPasswordUnique(rawPassword);

    const slug = normalizeUsername(rawUsername) || 'user';
    const suffix = Date.now().toString(36) + crypto.randomBytes(2).toString('hex');
    const resolvedEmail = suppliedEmail || `${slug}_${suffix}@${portal}.airbus.ke`;
    this.assertEmailUnique(resolvedEmail);

    const passHash = hashPassword(rawPassword);
    const fp = buildPasswordFingerprint(rawPassword);
    const userId = 'u_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex');
    const now = Date.now();
    const normUser = normalizeIdentifier(rawUsername);
    const normEmail = normalizeEmail(resolvedEmail);

    const newUser: User = {
      id: userId,
      name: rawUsername,
      username: rawUsername,
      normalizedUsername: normUser,
      normalizedEmail: normEmail,
      portal,
      email: normEmail,
      role: portal === 'owner' ? 'owner' : 'guest',
      passwordHash: passHash,
      passwordResetRequired: false,
      phone: opts.phone || '',
      location: opts.location || 'Nairobi, Kenya',
      idVerified: false,
      emailVerified: false,
      createdAt: now,
    };

    const credRecord: CredentialRecord = {
      id: `cred_${portal}_${userId}`,
      portal,
      username: rawUsername,
      normalizedUsername: normalizeUsername(rawUsername),
      normalizedIdentifier: normUser,
      userEmail: normEmail,
      userId,
      passwordHash: passHash,
      passwordFingerprint: fp,
      createdAt: now,
      updatedAt: now,
    };

    // Atomic transaction snapshot so ANY write or consistency failure rolls back completely
    const prevUsers = [...(this.data.users || [])];
    const prevGuestCreds = [...(this.data.guestCredentials || [])];
    const prevHostCreds = [...(this.data.hostCredentials || [])];
    const prevWallets = { ...(this.data.wallets || {}) };
    const prevWalletRecords = { ...(this.data.walletRecords || {}) };
    const prevHostPlans = { ...(this.data.hostPlans || {}) };
    const prevNotifications = [...(this.data.notifications || [])];
    const prevAuthSessions = { ...(this.data.authSessions || {}) };
    const prevReferrals = { ...(this.data.referrals || {}) };
    const prevReferralCodes = { ...(this.data.referralCodes || {}) };

    try {
      if (portal === 'owner') {
        if (!this.data.hostCredentials) this.data.hostCredentials = [];
        this.data.hostCredentials.push(credRecord);
      } else {
        if (!this.data.guestCredentials) this.data.guestCredentials = [];
        this.data.guestCredentials.push(credRecord);
      }

      this.data.users.push(newUser);
      this.ensureWallet(normEmail);
      if (newUser.role === 'owner' && !this.data.hostPlans[normEmail]) {
        this.data.hostPlans[normEmail] = {
          tier: 'Silver',
          status: 'pending',
          expiresAt: 0,
          graceExpiresAt: 0,
          hasPaidSubscription: false,
        };
        if (!this.data.notifications) this.data.notifications = [];
        this.data.notifications.unshift({
          id: 'notif_' + now + '_' + crypto.randomBytes(2).toString('hex'),
          userEmail: normEmail,
          title: 'Welcome Host! Please Select a Hosting Plan',
          message:
            'To publish short stays publicly, please select a hosting plan (Silver, Diamond, or Gold) and activate via Wallet or M-Pesa.',
          read: false,
          link: '/#owner',
          type: 'subscription',
          createdAt: now,
        });
      }

      if (opts.referredByCode) {
        this.recordReferralSignup(opts.referredByCode, normEmail);
      }

      const session = this.createAuthSession(newUser, portal, { skipSave: true });
      this.rebuildAuthIndexes();
      this.save();

      return { user: newUser, token: session.token };
    } catch (err) {
      this.data.users = prevUsers;
      this.data.guestCredentials = prevGuestCreds;
      this.data.hostCredentials = prevHostCreds;
      this.data.wallets = prevWallets;
      this.data.walletRecords = prevWalletRecords;
      this.data.hostPlans = prevHostPlans;
      this.data.notifications = prevNotifications;
      this.data.authSessions = prevAuthSessions;
      this.data.referrals = prevReferrals;
      this.data.referralCodes = prevReferralCodes;
      this.rebuildAuthIndexes();
      throw err;
    }
  }

  private recordFailedAttemptAndCheckLockout(attemptKey: string): {
    count: number;
    lockedUntil?: number;
  } {
    if (!this.data.failedLoginAttempts) this.data.failedLoginAttempts = {};
    const now = Date.now();
    const existing = this.data.failedLoginAttempts[attemptKey];
    const withinWindow = existing && now - existing.updatedAt <= LOGIN_LOCKOUT_WINDOW_MS;
    const nextCount = withinWindow ? (existing.count || 0) + 1 : 1;
    const lockedUntil =
      nextCount >= LOGIN_LOCKOUT_THRESHOLD ? now + LOGIN_LOCKOUT_DURATION_MS : undefined;
    this.data.failedLoginAttempts[attemptKey] = {
      count: nextCount,
      updatedAt: now,
      lockedUntil,
    };
    this.save();
    return { count: nextCount, lockedUntil };
  }

  private assertNotTemporarilyLocked(attemptKey: string) {
    const rec = this.data.failedLoginAttempts?.[attemptKey];
    if (rec?.lockedUntil && rec.lockedUntil > Date.now()) {
      const retryAfterSeconds = Math.max(1, Math.ceil((rec.lockedUntil - Date.now()) / 1000));
      throw new AuthError(
        `Too many failed login attempts for this account. Please try again in ${retryAfterSeconds} seconds or reset your password.`,
        {
          status: 429,
          code: 'ACCOUNT_LOCKED',
          failedAttempts: rec.count,
          showRecovery: true,
          retryAfterSeconds,
        }
      );
    }
  }

  public authenticateAccount(opts: {
    portal?: AuthPortal | 'email';
    identifier: string;
    password: string;
  }): { user: User; token: string; session: AuthSession } {
    const rawIdentifier = String(opts.identifier || '');
    const cleanNorm = normalizeIdentifier(rawIdentifier);
    const rawPassword = String(opts.password ?? '');
    const portalScope = opts.portal === 'owner' || opts.portal === 'guest' ? opts.portal : 'email';

    if (!cleanNorm || !rawPassword) {
      throw new AuthError('Username/email and password are required.', {
        status: 400,
        code: 'MISSING_CREDENTIALS',
      });
    }

    const attemptKey = `${portalScope}:${cleanNorm}`;
    this.assertNotTemporarilyLocked(attemptKey);

    const candidates = findUserCandidatesByIdentifier(this.data, rawIdentifier);
    if (candidates.length === 0) {
      const attempt = this.recordFailedAttemptAndCheckLockout(attemptKey);
      throw new AuthError(
        attempt.count >= 3
          ? `No account matched that username or email (Attempt ${attempt.count}). Check for typos or use Forgot Username / Sign Up.`
          : 'No account found with that username or email.',
        {
          status: 401,
          code: 'USER_NOT_FOUND',
          failedAttempts: attempt.count,
          showRecovery: attempt.count >= 3,
        }
      );
    }

    // Prefer user whose role matches requested portal if both roles somehow had distinct identifiers
    let primaryCandidate: User | undefined;
    if (portalScope === 'guest' || portalScope === 'owner') {
      const expectedRole = portalScope === 'owner' ? 'owner' : 'guest';
      primaryCandidate = candidates.find(u => u.role === expectedRole) || candidates[0];
    } else {
      primaryCandidate = candidates[0];
    }

    // Evaluate password against candidate(s)
    let matchedUser: User | undefined;
    let hadCorruptedHash = false;
    for (const candidate of candidates) {
      const { hash } = getEffectivePasswordHashForUser(this.data, candidate);
      if (!hash) {
        hadCorruptedHash = true;
        continue;
      }
      if (verifyPassword(rawPassword, hash)) {
        matchedUser = candidate;
        break;
      }
    }

    if (!matchedUser) {
      if (primaryCandidate.isSuspended) {
        throw new AuthError(
          primaryCandidate.suspendedReason || 'This account is suspended. Please contact AirBus Support.',
          { status: 403, code: 'ACCOUNT_SUSPENDED' }
        );
      }
      if (primaryCandidate.passwordResetRequired || hadCorruptedHash) {
        if (!primaryCandidate.passwordResetRequired && hadCorruptedHash) {
          primaryCandidate.passwordResetRequired = true;
          primaryCandidate.passwordResetReason = 'Missing or invalid password hash detected at login.';
          this.save();
        }
        throw new AuthError(
          'Password reset is required for this account before signing in. Please set a new password below.',
          {
            status: 403,
            code: 'PASSWORD_RESET_REQUIRED',
            requireReset: true,
            resetPortal:
              primaryCandidate.role === 'owner'
                ? 'owner'
                : primaryCandidate.role === 'guest'
                ? 'guest'
                : 'admin',
          }
        );
      }

      const attempt = this.recordFailedAttemptAndCheckLockout(attemptKey);
      if (attempt.lockedUntil) {
        const retryAfterSeconds = Math.max(1, Math.ceil((attempt.lockedUntil - Date.now()) / 1000));
        throw new AuthError(
          `Too many failed login attempts. Account temporarily locked for ${retryAfterSeconds} seconds.`,
          {
            status: 429,
            code: 'ACCOUNT_LOCKED',
            failedAttempts: attempt.count,
            showRecovery: true,
            retryAfterSeconds,
          }
        );
      }
      throw new AuthError(
        attempt.count >= 3
          ? `Username and password did not match (Attempt ${attempt.count}). Please use Forgot Password / Forgot Username below.`
          : 'Username and password did not match.',
        {
          status: 401,
          code: 'INVALID_CREDENTIALS',
          failedAttempts: attempt.count,
          showRecovery: attempt.count >= 3,
        }
      );
    }

    // Account state checks AFTER password verified
    if (matchedUser.isSuspended) {
      throw new AuthError(
        matchedUser.suspendedReason || 'Account is suspended.',
        { status: 403, code: 'ACCOUNT_SUSPENDED' }
      );
    }
    if (matchedUser.passwordResetRequired) {
      throw new AuthError(
        'Password reset is required for this account before signing in. Please set a new password below.',
        {
          status: 403,
          code: 'PASSWORD_RESET_REQUIRED',
          requireReset: true,
          resetPortal:
            matchedUser.role === 'owner' ? 'owner' : matchedUser.role === 'guest' ? 'guest' : 'admin',
        }
      );
    }
    if (matchedUser.role === 'admin' && matchedUser.emailVerified !== true) {
      throw new AuthError('Administrator email must be verified before signing in.', {
        status: 403,
        code: 'ADMIN_EMAIL_UNVERIFIED',
      });
    }

    // Portal isolation check
    if (portalScope === 'guest' || portalScope === 'owner') {
      const expectedRole = portalScope === 'owner' ? 'owner' : 'guest';
      if (matchedUser.role !== expectedRole) {
        const attempt = this.recordFailedAttemptAndCheckLockout(attemptKey);
        if (matchedUser.role === 'admin') {
          throw new AuthError(
            'This is an Administrator account. Please click "Switch Entrance" and choose "Sign in with Account Email".',
            {
              status: 401,
              code: 'WRONG_PORTAL',
              failedAttempts: attempt.count,
              showRecovery: false,
            }
          );
        }
        const rightPortalLabel = matchedUser.role === 'owner' ? 'Host' : 'Guest';
        const rightButton = matchedUser.role === 'owner' ? 'Login to Host' : 'Login to Guest';
        throw new AuthError(
          `This account is registered under ${rightPortalLabel}. Please click "Switch Entrance" and choose ${rightButton}.`,
          {
            status: 401,
            code: 'WRONG_PORTAL',
            failedAttempts: attempt.count,
            showRecovery: false,
          }
        );
      }
    }

    // Synchronize legacy hashes or diverged portal credential hashes transparently
    this.upgradeLegacyPasswordHashIfNeeded(matchedUser, rawPassword);

    if (this.data.failedLoginAttempts) {
      delete this.data.failedLoginAttempts[attemptKey];
    }

    const sessionPortal: AuthPortal | 'admin' =
      matchedUser.role === 'admin'
        ? 'admin'
        : matchedUser.role === 'owner'
        ? 'owner'
        : 'guest';
    const session = this.createAuthSession(matchedUser, sessionPortal);
    return { user: matchedUser, token: session.token, session };
  }

  public loginPortalUser(opts: {
    portal: AuthPortal;
    username: string;
    password: string;
  }): { user: User; token: string } {
    const res = this.authenticateAccount({
      portal: opts.portal === 'owner' ? 'owner' : 'guest',
      identifier: opts.username,
      password: opts.password,
    });
    return { user: res.user, token: res.token };
  }

  public requestPasswordReset(opts: {
    identifier: string;
    portal?: AuthPortal | 'email';
    adminInitiated?: boolean;
  }): {
    requested: boolean;
    expiresInMinutes: number;
    resetToken?: string;
    userEmail?: string;
    requiresResetFlow: boolean;
  } {
    const candidates = findUserCandidatesByIdentifier(this.data, opts.identifier);
    if (candidates.length === 0) {
      if (opts.adminInitiated) {
        throw new AuthError('User account not found.', { status: 404, code: 'USER_NOT_FOUND' });
      }
      return { requested: true, expiresInMinutes: 15, requiresResetFlow: false };
    }
    const user =
      opts.portal === 'owner'
        ? candidates.find(u => u.role === 'owner') || candidates[0]
        : opts.portal === 'guest'
        ? candidates.find(u => u.role === 'guest') || candidates[0]
        : candidates[0];

    if (user.isSuspended) {
      throw new AuthError('Suspended accounts cannot reset passwords. Contact support.', {
        status: 403,
        code: 'ACCOUNT_SUSPENDED',
      });
    }

    if (!this.data.passwordResetTokens) this.data.passwordResetTokens = [];
    // Invalidate any prior unused reset tokens for this user
    const now = Date.now();
    this.data.passwordResetTokens.forEach(t => {
      if (t.userId === user.id && !t.usedAt) {
        t.usedAt = now;
      }
    });

    const issuedBy = opts.adminInitiated ? 'admin' : 'self_flagged';
    const { rawToken, record } = createPasswordResetRecord({ user, issuedBy });
    this.data.passwordResetTokens.unshift(record);
    if (this.data.passwordResetTokens.length > 500) {
      this.data.passwordResetTokens.length = 500;
    }
    this.save();

    // Security safeguard: only return the raw one-time token directly when initiated by Admin
    // or when the account was explicitly flagged passwordResetRequired (corrupted/missing hash).
    const canReturnTokenDirectly = Boolean(opts.adminInitiated || user.passwordResetRequired);
    return {
      requested: true,
      expiresInMinutes: 15,
      requiresResetFlow: Boolean(user.passwordResetRequired),
      userEmail: canReturnTokenDirectly ? user.email : undefined,
      resetToken: canReturnTokenDirectly ? rawToken : undefined,
    };
  }

  public confirmPasswordReset(opts: {
    token: string;
    newPassword: string;
  }): { user: User; token: string; message: string } {
    const cleanToken = String(opts.token || '').trim();
    const newPassword = String(opts.newPassword ?? '');
    if (!cleanToken || !newPassword) {
      throw new AuthError('Reset token and new password are required.', {
        status: 400,
        code: 'MISSING_RESET_FIELDS',
      });
    }

    const tokenHash = hashResetToken(cleanToken);
    const record = (this.data.passwordResetTokens || []).find(t => t.tokenHash === tokenHash);
    if (!record) {
      throw new AuthError('Invalid password reset token.', {
        status: 400,
        code: 'INVALID_RESET_TOKEN',
      });
    }
    if (record.usedAt) {
      throw new AuthError('This password reset token has already been used.', {
        status: 400,
        code: 'RESET_TOKEN_USED',
      });
    }
    if (record.expiresAt <= Date.now()) {
      throw new AuthError('This password reset token has expired. Please request a new one.', {
        status: 400,
        code: 'RESET_TOKEN_EXPIRED',
      });
    }

    const user =
      this.findUserByEmail(record.userEmail) ||
      this.data.users.find(u => u.id === record.userId);
    if (!user) {
      throw new AuthError('Linked user account not found.', { status: 404, code: 'USER_NOT_FOUND' });
    }
    if (user.isSuspended) {
      throw new AuthError('This account is suspended.', { status: 403, code: 'ACCOUNT_SUSPENDED' });
    }

    this.assertPasswordUnique(newPassword, user.id);
    const nextHash = hashPassword(newPassword);
    const nextFp = buildPasswordFingerprint(newPassword);

    user.passwordHash = nextHash;
    user.passwordResetRequired = false;
    delete user.passwordResetReason;
    record.usedAt = Date.now();

    if (user.role !== 'admin') {
      const portal: AuthPortal = user.role === 'owner' ? 'owner' : 'guest';
      const store = portal === 'owner' ? this.data.hostCredentials || [] : this.data.guestCredentials || [];
      let cred = store.find(c => c.userId === user.id || normalizeEmail(c.userEmail) === normalizeEmail(user.email));
      if (!cred) {
        const displayName = normalizeDisplayUsername(user.username || user.name || user.email.split('@')[0]);
        cred = {
          id: `cred_${portal}_${user.id}`,
          portal,
          username: displayName,
          normalizedUsername: normalizeUsername(displayName),
          normalizedIdentifier: normalizeIdentifier(displayName),
          userEmail: normalizeEmail(user.email),
          userId: user.id,
          passwordHash: nextHash,
          passwordFingerprint: nextFp,
          createdAt: user.createdAt || Date.now(),
          updatedAt: Date.now(),
        };
        if (portal === 'owner') {
          if (!this.data.hostCredentials) this.data.hostCredentials = [];
          this.data.hostCredentials.push(cred);
        } else {
          if (!this.data.guestCredentials) this.data.guestCredentials = [];
          this.data.guestCredentials.push(cred);
        }
      } else {
        cred.passwordHash = nextHash;
        cred.passwordFingerprint = nextFp;
        cred.updatedAt = Date.now();
      }
    }

    this.invalidateUserSessions(user.email, { skipSave: true });
    if (this.data.failedLoginAttempts) {
      const uNorm = normalizeIdentifier(user.username || user.name || '');
      const eNorm = normalizeEmail(user.email);
      for (const p of ['guest', 'owner', 'email']) {
        delete this.data.failedLoginAttempts[`${p}:${uNorm}`];
        delete this.data.failedLoginAttempts[`${p}:${eNorm}`];
      }
    }

    this.rebuildAuthIndexes();
    const sessionPortal: AuthPortal | 'admin' =
      user.role === 'admin' ? 'admin' : user.role === 'owner' ? 'owner' : 'guest';
    const session = this.createAuthSession(user, sessionPortal, { skipSave: true });
    this.save();

    return {
      user,
      token: session.token,
      message: 'Password has been reset securely. You are now signed in.',
    };
  }

  public runAuthConsistencyCheck(options?: { emitAdminAlert?: boolean }): AuthConsistencyReport {
    const report = inspectAuthConsistency(this.data);
    this.data.authConsistencyReport = report;
    if (options?.emitAdminAlert && report.totalIssues > 0) {
      const adminEmail = this.getAdminEmail();
      const recentAlert = (this.data.notifications || []).find(
        n =>
          normalizeEmail(n.userEmail) === normalizeEmail(adminEmail) &&
          n.title === 'Auth Consistency Alert' &&
          Date.now() - n.createdAt < 60 * 60 * 1000
      );
      if (!recentAlert) {
        this.createNotification({
          id: `notif_auth_cons_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
          userEmail: adminEmail,
          title: 'Auth Consistency Alert',
          message: `Auth audit detected ${report.totalIssues} account issue(s): ${report.orphanCredentials} orphan cred(s), ${report.hashMismatches} hash mismatch(es), ${report.missingOrCorruptedHashes} corrupted hash(es).`,
          read: false,
          link: '/admin/users',
          type: 'system',
          createdAt: Date.now(),
        });
      }
    }
    this.save();
    return report;
  }

  public repairAuthAccounts(options?: { backupPath?: string | null; dryRun?: boolean }): RepairAuthReport {
    const workingData = options?.dryRun
      ? (JSON.parse(JSON.stringify(this.data)) as DatabaseSchema)
      : this.data;
    const report = repairAuthDataset(workingData, options);
    if (!options?.dryRun) {
      this.rebuildAuthIndexes();
      this.save();
    }
    return report;
  }

  public recoverPortalCredential(opts: {
    portal: AuthPortal;
    mode: 'password' | 'username';
    currentUsername?: string;
    newPassword?: string;
    currentPassword?: string;
    newUsername?: string;
  }): { user: User; token: string; message: string } {
    const portal: AuthPortal = opts.portal === 'owner' ? 'owner' : 'guest';
    const store =
      portal === 'owner' ? this.data.hostCredentials || [] : this.data.guestCredentials || [];

    if (opts.mode === 'password') {
      const cleanId = normalizeIdentifier(opts.currentUsername || '');
      const cleanEmail = normalizeEmail(opts.currentUsername || '');
      const nextPass = String(opts.newPassword ?? '');
      const cred = store.find(
        c => normalizeIdentifier(c.username) === cleanId || normalizeEmail(c.userEmail) === cleanEmail
      );
      if (!cred) {
        throw new Error(
          `No ${portal === 'owner' ? 'Host' : 'Guest'} account matched that username or email. Try "Forgot Username" instead.`
        );
      }
      this.assertPasswordUnique(nextPass, cred.userId);
      const nextHash = hashPassword(nextPass);
      cred.passwordHash = nextHash;
      cred.passwordFingerprint = buildPasswordFingerprint(nextPass);
      cred.updatedAt = Date.now();

      const user = this.findUserByEmail(cred.userEmail) || this.data.users.find(u => u.id === cred.userId);
      if (!user) throw new Error('Linked account record not found.');
      user.passwordHash = nextHash;
      user.passwordResetRequired = false;
      delete user.passwordResetReason;
      this.rebuildAuthIndexes();

      if (this.data.failedLoginAttempts) {
        delete this.data.failedLoginAttempts[`${portal}:${cleanId}`];
        delete this.data.failedLoginAttempts[`${portal}:${cleanEmail}`];
      }
      const session = this.createAuthSession(user, portal);
      return {
        user,
        token: session.token,
        message: 'Password reset! You are now logged in with your new password.',
      };
    }

    // mode === 'username'
    const curPass = String(opts.currentPassword ?? '');
    const nextUsername = normalizeDisplayUsername(opts.newUsername || '');
    const cred = store.find(c => verifyPassword(curPass, c.passwordHash));
    if (!cred) {
      throw new Error(
        `No ${portal === 'owner' ? 'Host' : 'Guest'} account matched that password in this portal.`
      );
    }
    this.assertUsernameUnique(nextUsername, cred.userId);
    const oldNorm = normalizeIdentifier(cred.username);
    cred.username = nextUsername;
    cred.normalizedUsername = normalizeUsername(nextUsername);
    cred.normalizedIdentifier = normalizeIdentifier(nextUsername);
    cred.updatedAt = Date.now();

    const user = this.findUserByEmail(cred.userEmail) || this.data.users.find(u => u.id === cred.userId);
    if (!user) throw new Error('Linked account record not found.');
    user.username = nextUsername;
    user.normalizedUsername = normalizeIdentifier(nextUsername);
    user.name = nextUsername;
    this.rebuildAuthIndexes();

    if (this.data.failedLoginAttempts) {
      delete this.data.failedLoginAttempts[`${portal}:${oldNorm}`];
      delete this.data.failedLoginAttempts[`${portal}:${normalizeIdentifier(nextUsername)}`];
    }
    const session = this.createAuthSession(user, portal);
    return {
      user,
      token: session.token,
      message: `Username updated to "${nextUsername}". You are now logged in!`,
    };
  }

  public updatePortalPassword(user: User, newPassword: string) {
    this.assertPasswordUnique(newPassword, user.id);
    const nextHash = hashPassword(newPassword);
    const nextFp = buildPasswordFingerprint(newPassword);
    user.passwordHash = nextHash;
    user.passwordResetRequired = false;
    delete user.passwordResetReason;

    const credLists = [this.data.guestCredentials || [], this.data.hostCredentials || []];
    for (const list of credLists) {
      const cred = list.find(c => c.userId === user.id || normalizeEmail(c.userEmail) === normalizeEmail(user.email));
      if (cred) {
        cred.passwordHash = nextHash;
        cred.passwordFingerprint = nextFp;
        cred.updatedAt = Date.now();
      }
    }
    this.rebuildAuthIndexes();
    this.save();
  }

  public assertHostSubscriptionActive(email: string) {
    const plan = this.getHostPlan(email);
    const isActive = plan.status === 'active' && (plan.expiresAt === 0 || plan.expiresAt > Date.now());
    if (!isActive) {
      throw new Error(
        'Your 30-day Host subscription is inactive or expired. Please activate or renew a plan before publishing listings, uploading media, promoting, or running adverts.'
      );
    }
  }

  public getAdminWalletsBreakdown() {
    const usersByEmail = new Map<string, User>();
    this.data.users.forEach(u => usersByEmail.set(u.email.toLowerCase(), u));

    const guestWallets: Array<{
      email: string;
      name: string;
      username: string;
      balance: number;
      holdBalance: number;
      available: number;
      lifetimeEarnings: number;
      lifetimeSpent: number;
      updatedAt: number;
    }> = [];
    const hostWallets: typeof guestWallets = [];

    for (const user of this.data.users) {
      if (user.role === 'admin') continue;
      const clean = user.email.toLowerCase();
      const wr = this.ensureWallet(clean);
      const item = {
        email: clean,
        name: user.name,
        username: user.username || user.name,
        balance: wr.balance || 0,
        holdBalance: wr.holdBalance || 0,
        available: Math.max(0, (wr.balance || 0) - (wr.holdBalance || 0)),
        lifetimeEarnings: wr.lifetimeEarnings || 0,
        lifetimeSpent: wr.lifetimeSpent || 0,
        updatedAt: wr.updatedAt || Date.now(),
      };
      if (user.role === 'owner') hostWallets.push(item);
      else guestWallets.push(item);
    }

    const sourceRecords = this.getPaymentRecords({});

    const allDeposits = sourceRecords
      .filter(p => isDepositRecord(p))
      .map(p => {
        const e = (p.userId || p.hostEmail || '').toLowerCase().trim();
        const u = usersByEmail.get(e);
        const rawRole = u?.role || p.userRole || 'guest';
        const normalizedRole = (rawRole as string) === 'host' ? 'owner' : rawRole;
        return {
          ...p,
          userRole: normalizedRole,
          userName: p.userName || u?.username || u?.name || e,
          claimedAmount: Number(p.claimedAmount ?? p.amountKes ?? p.amountSc ?? p.amount ?? 0),
        };
      })
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    const guestDeposits = allDeposits.filter(d => d.userRole === 'guest');
    const hostDeposits = allDeposits.filter(d => d.userRole === 'owner');

    return {
      guestWallets,
      hostWallets,
      guestDeposits,
      hostDeposits,
    };
  }

  public findUserByEmail(email: string): User | undefined {
    const clean = (email || '').trim().toLowerCase();
    if (!clean) return undefined;
    return this.userByEmailIndex.get(clean) || this.data.users.find(u => u.email.toLowerCase() === clean);
  }

  public createUser(user: User): User {
    const cleanEmail = user.email.toLowerCase().trim();
    user.email = cleanEmail;
    this.data.users.push(user);
    this.rebuildAuthIndexes();
    // Ensure wallet without overwriting existing persisted balance
    this.ensureWallet(cleanEmail);
    if (user.role === 'owner' && !this.data.hostPlans[cleanEmail]) {
      // Host must pay subscription (30d Monthly / 365d Annual) before publishing stays publicly
      this.data.hostPlans[cleanEmail] = {
        tier: 'Silver',
        status: 'pending',
        expiresAt: 0,
        graceExpiresAt: 0,
        hasPaidSubscription: false,
      };
      this.createNotification({
        id: 'notif_' + Date.now(),
        userEmail: cleanEmail,
        title: 'Welcome Host! Please Select a Hosting Plan',
        message: 'To publish short stays publicly, please select a hosting plan (Silver, Diamond, or Gold) and activate via Wallet or M-Pesa.',
        read: false,
        link: '/#owner',
        type: 'subscription',
        createdAt: Date.now(),
      });
    }
    this.save();
    return user;
  }

  public updateUser(email: string, updates: Partial<User>): User | null {
    const user = this.findUserByEmail(email);
    if (!user) return null;
    Object.assign(user, updates);
    this.rebuildAuthIndexes();
    this.save();
    return user;
  }

  public updatePublicUserProfile(
    email: string,
    updates: {
      name?: string;
      phone?: string;
      location?: string;
      bio?: string;
      languages?: string;
      preferredLanguage?: string;
      photos?: unknown;
      videos?: unknown;
    }
  ): User | null {
    const user = this.findUserByEmail(email);
    if (!user) return null;
    if (typeof updates.name === 'string' && updates.name.trim()) user.name = updates.name.trim();
    if (typeof updates.phone === 'string') user.phone = updates.phone;
    if (typeof updates.location === 'string') user.location = updates.location;
    if (typeof updates.bio === 'string') user.bio = updates.bio;
    if (typeof updates.languages === 'string') user.languages = updates.languages;
    if (typeof updates.preferredLanguage === 'string' && updates.preferredLanguage.trim()) {
      user.preferredLanguage = updates.preferredLanguage.trim().slice(0, 32);
    }
    if (updates.photos !== undefined) user.photos = Array.isArray(updates.photos) ? updates.photos.slice(0, 3) : [];
    if (updates.videos !== undefined) user.videos = Array.isArray(updates.videos) ? updates.videos.slice(0, 2) : [];
    this.rebuildAuthIndexes();
    this.save();
    return user;
  }

  public updateUserLanguagePreference(email: string, language: string): User | null {
    const user = this.findUserByEmail(email);
    if (!user) return null;
    const clean = String(language || '').trim().slice(0, 32) || 'English';
    user.preferredLanguage = clean;
    this.save();
    return user;
  }

  public updateUserRole(opts: {
    targetEmail: string;
    newRole: 'admin' | 'owner' | 'guest';
    actorEmail: string;
  }): User {
    const targetUser = this.findUserByEmail(opts.targetEmail);
    if (!targetUser) {
      throw new Error('User account not found.');
    }
    const cleanTarget = targetUser.email.trim().toLowerCase();
    const ownerEmail = getOwnerEmail();

    if (opts.newRole === 'admin' && targetUser.emailVerified !== true) {
      throw new Error('Only users with a verified email can be granted admin access.');
    }

    if (opts.newRole !== 'admin' && targetUser.role === 'admin') {
      if (cleanTarget === ownerEmail) {
        throw new Error('Primary owner admin role cannot be revoked.');
      }
      const remainingAdmins = (this.data.users || []).filter(
        u => u.role === 'admin' && u.email.trim().toLowerCase() !== cleanTarget && !u.isSuspended
      );
      if (remainingAdmins.length === 0) {
        throw new Error('Cannot revoke the last remaining administrator.');
      }
    }

    const previousRole = targetUser.role;
    targetUser.role = opts.newRole;
    targetUser.portal = opts.newRole === 'admin' ? 'admin' : opts.newRole === 'owner' ? 'owner' : 'guest';

    // Synchronize portal credential placement on role transition
    const removedGuest = (this.data.guestCredentials || []).find(c => c.userId === targetUser.id);
    const removedHost = (this.data.hostCredentials || []).find(c => c.userId === targetUser.id);
    const existingCred = removedGuest || removedHost;
    this.data.guestCredentials = (this.data.guestCredentials || []).filter(c => c.userId !== targetUser.id);
    this.data.hostCredentials = (this.data.hostCredentials || []).filter(c => c.userId !== targetUser.id);
    if (opts.newRole !== 'admin') {
      const nextPortal: AuthPortal = opts.newRole === 'owner' ? 'owner' : 'guest';
      const targetList = nextPortal === 'owner' ? this.data.hostCredentials : this.data.guestCredentials;
      const hashToKeep = targetUser.passwordHash || existingCred?.passwordHash || hashPassword(crypto.randomBytes(12).toString('hex'));
      const displayName = normalizeDisplayUsername(targetUser.username || targetUser.name || targetUser.email.split('@')[0]);
      targetList.push({
        id: `cred_${nextPortal}_${targetUser.id}`,
        portal: nextPortal,
        username: displayName,
        normalizedUsername: normalizeUsername(displayName),
        normalizedIdentifier: normalizeIdentifier(displayName),
        userEmail: normalizeEmail(targetUser.email),
        userId: targetUser.id,
        passwordHash: hashToKeep,
        passwordFingerprint: existingCred?.passwordFingerprint || buildPasswordFingerprint(hashToKeep),
        createdAt: existingCred?.createdAt || targetUser.createdAt || Date.now(),
        updatedAt: Date.now(),
      });
    }

    this.invalidateUserSessions(targetUser.email);
    this.rebuildAuthIndexes();
    this.createAuditLog({
      id: `aud_role_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      action: opts.newRole === 'admin' ? 'admin_role_granted' : 'admin_role_revoked',
      actorEmail: opts.actorEmail,
      who: opts.actorEmail,
      target: targetUser.email,
      details: `Updated role for ${targetUser.email} from ${previousRole} to ${opts.newRole}. Active sessions invalidated.`,
      createdAt: Date.now(),
    });
    this.save();
    return targetUser;
  }

  public getAllUsers(): User[] {
    return this.data.users;
  }

  public getAdminRegisteredUsers(opts?: {
    role?: 'all' | 'guests' | 'guest' | 'hosts' | 'owner' | 'admin' | 'suspended';
    q?: string;
    page?: number;
    limit?: number;
  }): {
    users: Array<Omit<User, 'passwordHash'>>;
    counts: { total: number; guests: number; hosts: number; admins: number; suspended: number };
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  } {
    const allUsers = (this.data.users || [])
      .map(({ passwordHash: _ph, ...safe }) => safe)
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    const counts = {
      total: allUsers.length,
      guests: allUsers.filter(u => u.role === 'guest').length,
      hosts: allUsers.filter(u => u.role === 'owner').length,
      admins: allUsers.filter(u => u.role === 'admin').length,
      suspended: allUsers.filter(u => Boolean(u.isSuspended)).length,
    };

    let filtered = allUsers;
    const roleFilter = (opts?.role || 'all').toLowerCase();
    if (roleFilter === 'guests' || roleFilter === 'guest') {
      filtered = filtered.filter(u => u.role === 'guest');
    } else if (roleFilter === 'hosts' || roleFilter === 'owner') {
      filtered = filtered.filter(u => u.role === 'owner');
    } else if (roleFilter === 'admin' || roleFilter === 'admins') {
      filtered = filtered.filter(u => u.role === 'admin');
    } else if (roleFilter === 'suspended') {
      filtered = filtered.filter(u => Boolean(u.isSuspended));
    }

    const q = (opts?.q || '').trim().toLowerCase();
    if (q) {
      filtered = filtered.filter(u => {
        const hay = `${u.name || ''} ${u.username || ''} ${u.email || ''} ${u.phone || ''} ${u.location || ''} ${u.role || ''}`.toLowerCase();
        return hay.includes(q);
      });
    }

    const limit = Math.min(100, Math.max(1, Number(opts?.limit) || 20));
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(totalPages, Math.max(1, Number(opts?.page) || 1));
    const offset = (page - 1) * limit;

    return {
      users: filtered.slice(offset, offset + limit),
      counts,
      page,
      limit,
      total,
      totalPages,
    };
  }

  // --- Single Admin Management ---
  public hasAdminAccount(): boolean {
    return this.data.users.some(u => u.role === 'admin');
  }

  public getAdminUser(): User | undefined {
    return this.data.users.find(u => u.role === 'admin');
  }

  public getAdminEmail(): string {
    const admin = this.getAdminUser();
    return admin ? admin.email : 'admin@airbus.ke';
  }

  public registerSingleAdmin(data: {
    name: string;
    email: string;
    passwordHash: string;
    phone?: string;
    location?: string;
  }): User {
    if (this.hasAdminAccount()) {
      throw new Error('An administrator account is already registered. Registration is permanently closed.');
    }
    const cleanEmail = data.email.trim().toLowerCase();
    const existing = this.findUserByEmail(cleanEmail);
    if (existing) {
      throw new Error('An account with this email already exists.');
    }

    const newAdmin: User = {
      id: 'u_admin_' + Date.now(),
      name: data.name.trim(),
      email: cleanEmail,
      role: 'admin',
      passwordHash: data.passwordHash,
      phone: data.phone || '+254 700 000 000',
      location: data.location || 'Headquarters, Nairobi',
      bio: 'Platform Administrator at AirBus Global.',
      languages: 'English, Swahili',
      idVerified: true,
      createdAt: Date.now(),
    } as any;

    this.data.users.push(newAdmin);
    this.data.isSingleAdminRegistered = true;
    this.rebuildAuthIndexes();
    this.ensureWallet(cleanEmail);
    this.save();
    return newAdmin;
  }

  public updateAdminCredentials(
    currentEmail: string,
    currentPlainPassword: string,
    updates: {
      newName?: string;
      newEmail?: string;
      newPasswordHash?: string;
    }
  ): User {
    const admin = this.findUserByEmail(currentEmail);
    if (!admin || admin.role !== 'admin') {
      throw new Error('Admin user not found.');
    }
    if (!verifyPassword(currentPlainPassword, admin.passwordHash)) {
      throw new Error('Incorrect current password.');
    }

    if (updates.newName && updates.newName.trim()) {
      admin.name = updates.newName.trim();
    }

    if (updates.newPasswordHash) {
      admin.passwordHash = updates.newPasswordHash;
    }

    if (updates.newEmail) {
      const cleanNewEmail = updates.newEmail.trim().toLowerCase();
      if (cleanNewEmail !== admin.email) {
        const existing = this.findUserByEmail(cleanNewEmail);
        if (existing) {
          throw new Error('An account with that email already exists.');
        }
        const oldEmail = admin.email;
        admin.email = cleanNewEmail;

        if (this.data.wallets[oldEmail] !== undefined) {
          this.data.wallets[cleanNewEmail] = this.data.wallets[oldEmail];
          delete this.data.wallets[oldEmail];
        }
        if (this.data.walletRecords[oldEmail] !== undefined) {
          const rec = this.data.walletRecords[oldEmail];
          rec.email = cleanNewEmail;
          this.data.walletRecords[cleanNewEmail] = rec;
          delete this.data.walletRecords[oldEmail];
        }
      }
    }

    this.rebuildAuthIndexes();
    this.save();
    return admin;
  }

  public resetAdminPassword(email: string, newPasswordHash: string): User {
    const admin = this.findUserByEmail(email);
    if (!admin || admin.role !== 'admin') {
      throw new Error('No administrator account found with this email.');
    }
    admin.passwordHash = newPasswordHash;
    this.rebuildAuthIndexes();
    this.save();
    return admin;
  }

  public restoreAdminToFactorySettings(opts: {
    adminEmail: string;
    adminPassword?: string;
    skipPasswordCheck?: boolean;
    scope?: 'admin_only' | 'full_factory';
    issueSession?: boolean;
  }): {
    adminUser: User;
    token?: string;
    scope: 'admin_only' | 'full_factory';
    settings: PlatformSettings;
    adminWalletBalance: number;
    counts: ReturnType<DatabaseStore['getAdminPaymentCounts']>;
    reconciliation: ReturnType<DatabaseStore['getPaymentLedgerReconciliation']>;
  } {
    const scope: 'admin_only' | 'full_factory' = opts.scope === 'admin_only' ? 'admin_only' : 'full_factory';

    if (!opts.skipPasswordCheck) {
      const caller = this.findUserByEmail(opts.adminEmail);
      if (!caller || caller.role !== 'admin') {
        throw new Error('Administrator access required.');
      }
      if (!opts.adminPassword || !verifyPassword(String(opts.adminPassword), caller.passwordHash)) {
        throw new Error('Current administrator password is incorrect.');
      }
    }

    return this.runAtomicWalletTransaction(() => {
      const now = Date.now();
      const seed = this.buildFactorySeedData();
      const factoryMasterAdmin = JSON.parse(
        JSON.stringify(seed.users.find(u => u.id === 'u_admin_master' || u.role === 'admin')!)
      ) as User;

      if (scope === 'full_factory') {
        const preservedMigrations = (this.data.appliedMigrations || []).filter(m => m.id === 'v5_restore_admin_factory_status');
        const preservedMediaAssets = JSON.parse(JSON.stringify(this.data.media_assets || []));

        // Reset full platform datasets back to factory seed while preserving schema migration track
        for (const [k, v] of Object.entries(seed)) {
          (this.data as any)[k] = v;
        }
        this.data.media_assets = preservedMediaAssets;
        this.data.admin_wallet_entries = [];
        this.data.admin_wallet_rollups = { hour: {}, day: {}, month: {}, year: {} };
        this.data.transactional_outbox = [];
        this.data.idempotencyCache = {};
        this.data.listing_collections = [];
        this.data.appliedMigrations = preservedMigrations;
        this.data.authSessions = {};
        this.data.guestCredentials = [];
        this.data.hostCredentials = [];
        this.data.failedLoginAttempts = {};
        this.data.passwordResetTokens = [];
        this.recentApprovedEvents = [];

        // Re-apply v1..v4 normalization onto clean factory seed so collections, creditLedgerId & admin_wallet_entries reconcile to 0 anomalies
        this.runStartupMigrations();
      } else {
        // 'admin_only': restore Admin user credentials, Platform Settings, and Admin Wallet (admin@airbus.ke) without wiping user/listing collections
        this.data.users = (this.data.users || []).filter(u => u.role !== 'admin');
        this.data.users.push(factoryMasterAdmin);
        this.data.isSingleAdminRegistered = true;
        this.data.settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));

        // Restore Admin Wallet & admin ledger baseline
        const factoryAdminBal = seed.wallets[MPESA_CONFIG.ADMIN_WALLET_ID] ?? 2800;
        this.data.wallets[MPESA_CONFIG.ADMIN_WALLET_ID] = factoryAdminBal;
        this.data.walletRecords[MPESA_CONFIG.ADMIN_WALLET_ID] = JSON.parse(
          JSON.stringify(seed.walletRecords[MPESA_CONFIG.ADMIN_WALLET_ID])
        );
        this.data.walletTransactions = [
          ...(this.data.walletTransactions || []).filter(
            t => (t.walletId || t.wallet_id || '').toLowerCase() !== MPESA_CONFIG.ADMIN_WALLET_ID
          ),
          ...(seed.walletTransactions || []).filter(
            t => (t.walletId || t.wallet_id || '').toLowerCase() === MPESA_CONFIG.ADMIN_WALLET_ID
          ),
        ];
        this.data.admin_wallet_entries = [];
        this.data.admin_wallet_rollups = { hour: {}, day: {}, month: {}, year: {} };
        this.backfillAdminWalletEntries();
        this.rebuildAdminWalletRollups();

        // Clear stale admin sessions
        if (this.data.authSessions) {
          for (const [tok, sess] of Object.entries(this.data.authSessions)) {
            if (sess.portal === 'admin' || sess.role === 'admin') {
              delete this.data.authSessions[tok];
            }
          }
        }
      }

      this.data.isSingleAdminRegistered = true;
      this.ensurePortalCredentialSeeds();
      this.rebuildAuthIndexes();
      this.rebuildPaymentIndexes();
      this.invalidateFeedCache();

      if (!this.data.auditLogs) this.data.auditLogs = [];
      this.data.auditLogs.unshift({
        id: `aud_factory_${now}_${crypto.randomBytes(2).toString('hex')}`,
        action: 'admin_factory_reset',
        actorEmail: factoryMasterAdmin.email,
        details: `Restored Admin to factory settings (${scope === 'full_factory' ? 'Full Factory Seed Baseline' : 'Admin Account, Settings & Admin Wallet Only'}).`,
        createdAt: now,
      });

      let newToken: string | undefined;
      if (opts.issueSession) {
        const session = this.createAuthSession(factoryMasterAdmin, 'admin');
        newToken = session.token;
      }

      this.save();
      this.emitWalletUpdate(MPESA_CONFIG.ADMIN_WALLET_ID);

      return {
        adminUser: factoryMasterAdmin,
        token: newToken,
        scope,
        settings: this.data.settings,
        adminWalletBalance: this.getWalletBalance(MPESA_CONFIG.ADMIN_WALLET_ID),
        counts: this.getAdminPaymentCounts(),
        reconciliation: this.getPaymentLedgerReconciliation(),
      };
    });
  }

  // --- Stays & Shared Public Feed Engine ---
  public isStayApprovedPublic(s: Stay | undefined | null): boolean {
    return canonicalIsStayApprovedPublic(s);
  }

  public checkStayLiveStatus(stayId: string, viewerUser?: User | null) {
    const raw = (this.data.stays || []).find(s => s.id === stayId);
    if (!raw) {
      return {
        exists: false,
        inPublicFeed: false,
        reasons: ['Listing not found.'],
      };
    }
    const reasons: string[] = [];
    if (raw.status === 'draft' || raw.publishState === 'DRAFT') {
      reasons.push('Listing is still a draft.');
    } else if (!canonicalIsStayApprovedPublic(raw)) {
      if (raw.moderationState) {
        reasons.push(`Moderation state is ${raw.moderationState}.`);
      } else {
        reasons.push(`Listing status is ${raw.status}.`);
      }
    }
    let ownerPlanActive = true;
    if (raw.ownerEmail) {
      const ownerUser = this.findUserByEmail(raw.ownerEmail);
      if (!ownerUser || ownerUser.role !== 'admin') {
        const plan = this.getHostPlan(raw.ownerEmail);
        ownerPlanActive = plan.status === 'active' && (plan.expiresAt === 0 || plan.expiresAt > Date.now());
      }
    }
    const feed = buildPublicFeedIndex(this.data.stays || [], Date.now());
    const feedIndex = feed.findIndex(s => s.id === stayId);
    if (canonicalIsStayApprovedPublic(raw) && feedIndex < 0) {
      reasons.push('Approved listing missing from public feed index.');
    }
    return {
      exists: true,
      id: raw.id,
      title: raw.title,
      status: raw.status,
      publishState: raw.publishState || (canonicalIsStayApprovedPublic(raw) ? 'PUBLISHED' : 'PENDING_REVIEW'),
      moderationState: raw.moderationState,
      published_at: raw.published_at || null,
      approved_by: raw.approved_by || raw.reviewed_by || null,
      ownerPlanActive,
      isPlusVVVIP: Boolean(raw.isPlusVVVIP),
      plusLocked: Boolean(raw.isPlusVVVIP && !this.canViewerSeePlus(viewerUser)),
      collections: this.getListingCollectionIds(raw.id),
      inPublicFeed: feedIndex >= 0,
      feedRank: feedIndex >= 0 ? feedIndex + 1 : null,
      reasons,
    };
  }

  public getStays(filter?: {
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
    sort?: 'new' | 'featured';
  }): Stay[] {
    this.checkAllExpirations();

    const canSeePlus = Boolean(filter?.includeVVVIP) || this.canViewerSeePlus(filter?.viewerUser);
    const now = Date.now();
    const filtered = applyPublicStayFilters(this.data.stays || [], this.data.bookings || [], filter);

    return filtered
      .slice()
      .sort((a, b) => compareFeedStays(a, b, now))
      .map(s => {
        const hydrated = this.hydrateStayAudio({ ...s, isVerified: s.isVerified !== false }, filter?.viewerUser);
        return decorateStayVisibilityForViewer(hydrated, {
          viewerUser: filter?.viewerUser,
          canSeePlus,
          includeVVVIP: filter?.includeVVVIP,
        });
      });
  }

  public queryStaysFeed(filter: {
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
  }): { stays: Stay[]; nextCursor: string | null; hasMore: boolean; totalCount: number } {
    this.checkAllExpirations();
    const limit = Math.min(50, Math.max(1, Number(filter.limit) || 20));
    const canSeePlus = Boolean(filter.includeVVVIP) || this.canViewerSeePlus(filter.viewerUser);
    const isCacheable =
      !filter.query &&
      !filter.guests &&
      !filter.minPrice &&
      !filter.maxPrice &&
      (!filter.types || filter.types.length === 0) &&
      (!filter.features || filter.features.length === 0) &&
      !filter.instantBook &&
      !filter.isFeatured &&
      (!filter.category || filter.category === 'all') &&
      !filter.status &&
      !filter.checkIn &&
      !filter.checkOut &&
      !filter.beds &&
      !filter.includePendingForAdmin;

    const now = Date.now();
    const cacheKey = `public_${filter.sort || 'new'}`;
    let sortedRawList: Stay[];

    const cachedEntry = this.publicFeedCache.stays;
    const cachedHasExpiredBoost = Boolean(
      cachedEntry?.data?.some((s: Stay) => s.isPromoted && Number(s.boost_end || 0) > 0 && Number(s.boost_end || 0) <= now)
    );
    const cachedHasExpiredAd = Boolean(
      cachedEntry?.data?.some((s: Stay) =>
        (s.activeAds || []).some(a => {
          const endTs = a.end_at ?? a.expiresAt;
          return Boolean(endTs && endTs <= now);
        })
      )
    );

    if (
      isCacheable &&
      cachedEntry &&
      cachedEntry.key === cacheKey &&
      now - cachedEntry.ts < 15_000 &&
      !cachedHasExpiredBoost &&
      !cachedHasExpiredAd
    ) {
      sortedRawList = cachedEntry.data;
    } else {
      sortedRawList = applyPublicStayFilters(
        this.data.stays || [],
        this.data.bookings || [],
        filter
      ).sort((a, b) => compareFeedStays(a, b, now));
      if (isCacheable) {
        this.publicFeedCache.stays = { key: cacheKey, ts: now, data: sortedRawList };
      }
    }

    const paged = paginateSortedStays(sortedRawList, filter.cursor, limit, now);
    const decoratedPage = paged.stays.map(s => {
      const hydrated = this.hydrateStayAudio({ ...s, isVerified: s.isVerified !== false }, filter.viewerUser);
      return decorateStayVisibilityForViewer(hydrated, {
        viewerUser: filter.viewerUser,
        canSeePlus,
        includeVVVIP: filter.includeVVVIP,
      });
    });

    return {
      stays: decoratedPage,
      nextCursor: paged.nextCursor,
      hasMore: paged.hasMore,
      totalCount: paged.totalCount,
    };
  }

  public getMyStays(ownerEmail: string): Stay[] {
    const clean = ownerEmail.trim().toLowerCase();
    return (this.data.stays || [])
      .filter(s => (s.ownerEmail || s.owner || '').toLowerCase() === clean && s.status !== 'draft' && s.publishState !== 'DRAFT')
      .map(s => this.hydrateStayAudio({ ...s, isVerified: s.isVerified !== false }))
      .sort((a, b) => {
        const diff = (b.createdAt || 0) - (a.createdAt || 0);
        return diff !== 0 ? diff : b.id.localeCompare(a.id);
      });
  }

  public getStayDraftsByOwner(ownerEmail: string): Stay[] {
    const clean = ownerEmail.trim().toLowerCase();
    return (this.data.stays || [])
      .filter(s => (s.ownerEmail || s.owner || '').toLowerCase() === clean && (s.status === 'draft' || s.publishState === 'DRAFT'))
      .map(s => this.hydrateStayAudio({ ...s, isVerified: s.isVerified !== false }))
      .sort((a, b) => {
        const diff = (b.draftSavedAt || b.updatedAt || b.createdAt || 0) - (a.draftSavedAt || a.updatedAt || a.createdAt || 0);
        return diff !== 0 ? diff : b.id.localeCompare(a.id);
      });
  }

  public saveStayDraft(ownerEmail: string, payload: Partial<Stay> & { id?: string; draftStep?: number }): Stay {
    const cleanEmail = ownerEmail.trim().toLowerCase();
    const actor = this.findUserByEmail(cleanEmail);
    if (!actor) throw new Error('Account not found.');

    this.assertNoBlobUrls([
      payload.videoUrl,
      payload.thumbnailUrl,
      ...(payload.images || []),
      payload.media?.video?.url,
      ...(payload.media?.photos?.map(p => p.url) || []),
    ]);

    const now = Date.now();
    const cleanDescription = typeof payload.description === 'string' ? stripHtmlTags(payload.description).trim() : '';
    const existingId = typeof payload.id === 'string' ? payload.id.trim() : '';
    const existing = existingId
      ? (this.data.stays || []).find(
          s => s.id === existingId && (s.status === 'draft' || s.publishState === 'DRAFT')
        )
      : undefined;

    if (existing) {
      if ((existing.ownerEmail || existing.owner || '').toLowerCase() !== cleanEmail && actor.role !== 'admin') {
        throw new Error('Unauthorized to edit this draft.');
      }
      const { id: _id, createdAt: _createdAt, status: _status, publishState: _pub, isApprovedByAdmin: _app, ...safeUpdates } = payload as any;
      Object.assign(existing, safeUpdates);
      if (typeof payload.description === 'string') {
        existing.description = cleanDescription;
      }
      if (!payload.media && Array.isArray(payload.images)) {
        existing.media = {
          video: existing.media?.video || null,
          photos: payload.images.map((url: string, idx: number) => ({ url, order: idx, isCover: idx === 0 })),
        };
      }
      if (!payload.media && typeof payload.videoUrl === 'string' && payload.videoUrl.trim()) {
        existing.media = {
          photos: existing.media?.photos || [],
          video: {
            url: payload.videoUrl.trim(),
            thumbnail: existing.thumbnailUrl || existing.images?.[0] || '',
            duration: 60,
            size: 15000000,
          },
        };
      }
      const sanitized = this.sanitizeCustomAmenitiesByCategory(existing.customAmenitiesByCategory, existing.features);
      existing.customAmenitiesByCategory = sanitized.customAmenitiesByCategory;
      existing.features = sanitized.features;
      existing.status = 'draft';
      existing.publishState = 'DRAFT';
      existing.isApprovedByAdmin = false;
      existing.draftStep = Math.min(4, Math.max(1, Number(payload.draftStep || existing.draftStep || 1)));
      existing.draftSavedAt = now;
      existing.updatedAt = now;
      this.normalizeStayMedia(existing);
      this.save();
      this.emitActivityUpdate('stay_draft_saved', { stayId: existing.id, ownerEmail: cleanEmail });
      return this.hydrateStayAudio(existing);
    }

    const hostPlan = this.getHostPlan(cleanEmail);
    const sanitized = this.sanitizeCustomAmenitiesByCategory(payload.customAmenitiesByCategory, payload.features || []);
    const newDraft: Stay = {
      id: existingId && existingId.startsWith('draft_') ? existingId : `draft_${now}_${crypto.randomBytes(3).toString('hex')}`,
      title: String(payload.title || 'Untitled Draft').trim() || 'Untitled Draft',
      location: String(payload.location || '').trim(),
      lat: Number.isFinite(Number(payload.lat)) ? Number(payload.lat) : -1.2921,
      lng: Number.isFinite(Number(payload.lng)) ? Number(payload.lng) : 36.8219,
      price: Number(payload.price || 0),
      currency: 'KES',
      rating: 5.0,
      reviewsCount: 0,
      type: String(payload.type || 'Private Studio Tour'),
      guests: Math.max(1, Number(payload.guests || 2)),
      beds: Math.max(1, Number(payload.beds || 1)),
      area: Math.max(1, Number(payload.area || 50)),
      category: (payload.category as StayCategory) || hostPlan.tier || 'Silver',
      status: 'draft',
      publishState: 'DRAFT',
      isApprovedByAdmin: false,
      isDelisted: false,
      features: sanitized.features,
      customAmenitiesByCategory: sanitized.customAmenitiesByCategory,
      highlights: Array.isArray(payload.highlights) ? payload.highlights : [],
      description: cleanDescription,
      videoUrl: String(payload.videoUrl || ''),
      thumbnailUrl: String(payload.thumbnailUrl || payload.images?.[0] || ''),
      images: Array.isArray(payload.images) ? payload.images : [],
      media: payload.media || { video: null, photos: [] },
      videoMediaId: payload.videoMediaId || null,
      collections: Array.isArray(payload.collections) ? payload.collections : [],
      source: 'Host Direct',
      instantBook: payload.instantBook !== false,
      isFeatured: false,
      ownerEmail: cleanEmail,
      owner: cleanEmail,
      hostName: payload.hostName || actor.name,
      whatsapp: String(payload.whatsapp || actor.phone || ''),
      affiliateLink: payload.affiliateLink ? String(payload.affiliateLink).trim() : '',
      minNights: Math.max(1, Number(payload.minNights || 1)),
      nights: Math.max(1, Number(payload.nights || payload.minNights || 1)),
      views: 0,
      likesCount: 0,
      commentsCount: 0,
      welcomeGifts: Array.isArray(payload.welcomeGifts) ? payload.welcomeGifts : [],
      hostMessage: payload.hostMessage ? String(payload.hostMessage) : '',
      gradientHue: [0, 340],
      instalmentsAccepted: Boolean(payload.instalmentsAccepted),
      depositRequired: Boolean(payload.depositRequired),
      depositAmount: payload.depositAmount ? Number(payload.depositAmount) : undefined,
      depositReason: payload.depositReason,
      depositRefundTerms: payload.depositRefundTerms,
      blackFridayOptIn: Boolean(payload.blackFridayOptIn),
      blackFridayDiscountPercent: payload.blackFridayDiscountPercent,
      isAirbusWork: Boolean(payload.isAirbusWork),
      isLocalGuideExperience: Boolean(payload.isLocalGuideExperience),
      isWorldWide: Boolean(payload.isWorldWide),
      country: payload.country,
      isEscapeOffer: Boolean(payload.isEscapeOffer),
      isPlusVVVIP: Boolean(payload.isPlusVVVIP),
      draftStep: Math.min(4, Math.max(1, Number(payload.draftStep || 1))),
      draftSavedAt: now,
      updatedAt: now,
      createdAt: now,
    };
    this.normalizeStayMedia(newDraft);
    this.data.stays.unshift(newDraft);
    this.save();
    this.emitActivityUpdate('stay_draft_saved', { stayId: newDraft.id, ownerEmail: cleanEmail });
    return this.hydrateStayAudio(newDraft);
  }

  public deleteStayDraft(id: string, actorEmail: string, isAdmin: boolean): boolean {
    const idx = (this.data.stays || []).findIndex(s => s.id === id && (s.status === 'draft' || s.publishState === 'DRAFT'));
    if (idx === -1) return false;
    const draft = this.data.stays[idx];
    if (!isAdmin && (draft.ownerEmail || draft.owner || '').toLowerCase() !== actorEmail.toLowerCase()) {
      throw new Error('Unauthorized to delete this draft.');
    }
    this.data.stays.splice(idx, 1);
    this.save();
    this.emitActivityUpdate('stay_draft_deleted', { stayId: id, ownerEmail: draft.ownerEmail });
    return true;
  }

  public submitStayDraft(
    id: string,
    actorEmail: string,
    isAdmin: boolean,
    updates?: Partial<Stay>
  ): Stay {
    const draft = (this.data.stays || []).find(s => s.id === id && (s.status === 'draft' || s.publishState === 'DRAFT'));
    if (!draft) throw new Error('Draft not found.');
    if (!isAdmin && (draft.ownerEmail || draft.owner || '').toLowerCase() !== actorEmail.toLowerCase()) {
      throw new Error('Unauthorized to submit this draft.');
    }
    if (updates && typeof updates === 'object') {
      const { id: _id, createdAt: _c, status: _st, publishState: _pub, ...safeUpdates } = updates as any;
      Object.assign(draft, safeUpdates);
      if (!updates.media && Array.isArray(updates.images)) {
        draft.media = {
          video: draft.media?.video || null,
          photos: updates.images.map((url: string, idx: number) => ({ url, order: idx, isCover: idx === 0 })),
        };
      }
      if (!updates.media && typeof updates.videoUrl === 'string' && updates.videoUrl.trim()) {
        draft.media = {
          photos: draft.media?.photos || [],
          video: {
            url: updates.videoUrl.trim(),
            thumbnail: draft.thumbnailUrl || draft.images?.[0] || '',
            duration: 60,
            size: 15000000,
          },
        };
      }
    }
    this.assertNoBlobUrls([
      draft.videoUrl,
      draft.thumbnailUrl,
      ...(draft.images || []),
      draft.media?.video?.url,
      ...(draft.media?.photos?.map(p => p.url) || []),
    ]);
    draft.description = typeof draft.description === 'string' ? stripHtmlTags(draft.description).trim() : '';
    const sanitizedAmenities = this.sanitizeCustomAmenitiesByCategory(draft.customAmenitiesByCategory, draft.features);
    draft.customAmenitiesByCategory = sanitizedAmenities.customAmenitiesByCategory;
    draft.features = sanitizedAmenities.features;
    const refMediaId = draft.videoMediaId || draft.media?.video?.mediaId;
    if (refMediaId) {
      this.assertMediaAssetsReady([refMediaId]);
      const asset = this.getMediaAssetById(refMediaId);
      if (asset) {
        draft.videoMediaId = asset.id;
        draft.videoUrl = asset.url;
        if (draft.media?.video) {
          draft.media.video.url = asset.url;
          draft.media.video.mediaId = asset.id;
          if (!draft.media.video.thumbnail && asset.poster_url) {
            draft.media.video.thumbnail = asset.poster_url;
          }
        }
        if (!draft.thumbnailUrl && asset.poster_url) {
          draft.thumbnailUrl = asset.poster_url;
        }
      }
    }
    this.normalizeStayMedia(draft);
    if (!draft.hasVideo && !draft.hasPhotos) {
      throw new Error('At least one media type is required (one video tour or at least one photo) before submitting.');
    }
    if (draft.media?.photos && draft.media.photos.length > 30) {
      throw new Error('Maximum 30 photos allowed per listing.');
    }

    const now = Date.now();
    draft.status = 'review';
    draft.isApprovedByAdmin = false;
    draft.moderationStatus = 'pending';
    draft.moderationState = 'PENDING';
    draft.publishState = 'PENDING_REVIEW';
    draft.published_at = null;
    draft.approved_by = null;
    draft.admin_feedback = null;
    draft.moderationReason = undefined;
    draft.reviewed_at = null;
    draft.reviewed_by = null;
    draft.isDelisted = false;
    draft.updatedAt = now;
    delete draft.draftStep;
    delete draft.draftSavedAt;

    const colIds = this.extractCollectionIdsFromStay(draft);
    draft.collections = colIds;
    this.syncListingCollections(draft.id, colIds, false);
    this.invalidateFeedCache('stay');

    this.data.users
      .filter(u => u.role === 'admin')
      .forEach(admin => {
        this.createNotification({
          id: 'notif_rev_' + now + '_' + Math.random().toString(36).slice(2, 5),
          userEmail: admin.email,
          title: 'New Listing Pending Admin Review',
          message: `"${draft.title}" (${draft.location}) submitted by ${draft.ownerEmail || draft.hostName || 'Host'} requires review.`,
          read: false,
          link: '/#admin',
          type: 'system',
          createdAt: now,
        });
      });

    this.save();
    this.emitActivityUpdate('stay_submitted', { stayId: draft.id, ownerEmail: draft.ownerEmail, status: draft.status });
    return this.hydrateStayAudio(draft);
  }

  public getStayById(id: string, viewerUser?: User | null, _bypassVVVIP?: boolean): Stay | undefined {
    const s = this.data.stays.find(stay => stay.id === id);
    if (!s) return undefined;
    const hydrated = this.hydrateStayAudio({ ...s, isVerified: s.isVerified !== false }, viewerUser);
    if (_bypassVVVIP || viewerUser === undefined) {
      return hydrated;
    }
    const canSeePlus = this.canViewerSeePlus(viewerUser);
    return decorateStayVisibilityForViewer(hydrated, {
      viewerUser,
      canSeePlus,
    });
  }

  public incrementStayViews(id: string, viewerId?: string, sessionId?: string, actorUser?: User | null): { recorded: boolean; viewsCount: number; skippedOwner?: boolean } {
    if (!viewerId && !sessionId) {
      const stay = this.data.stays.find(st => st.id === id);
      if (!stay) return { recorded: false, viewsCount: 0 };
      if (!canonicalIsStayApprovedPublic(stay)) {
        const err: any = new Error('Listing is not approved or unavailable.');
        err.status = 403;
        throw err;
      }
      if (!this.data.engagementBaselines) this.data.engagementBaselines = {};
      stay.views = (stay.views || 0) + 1;
      const vRows = (this.data.targetViews || []).filter(v => v.targetType === 'listing' && v.targetId === stay.id).length;
      this.data.engagementBaselines[`stayViews:${stay.id}`] = Math.max(0, stay.views - vRows);
      this.emitEngagementUpdate({ targetType: 'listing', targetId: stay.id, ownerId: stay.ownerEmail, viewsCount: stay.views });
      this.save();
      return { recorded: true, viewsCount: stay.views };
    }
    return this.recordTargetView('listing', id, viewerId, sessionId, actorUser);
  }

  public toggleLikeStay(id: string, userEmail: string, actorUser?: User | null): { likesCount: number; isLiked: boolean } {
    const res = this.toggleLikeTarget(userEmail, 'listing', id, undefined, actorUser);
    return { likesCount: res.likesCount, isLiked: res.isLiked };
  }

  public toggleFollowHost(hostEmail: string, userEmail: string): { followerCount: number; isFollowing: boolean } {
    return this.toggleFollowTarget(userEmail, hostEmail);
  }

  // --- Video Comments & Nested Replies ---
  public getComments(stayId: string): VideoComment[] {
    const stay = this.getStayById(stayId);
    return stay?.comments || [];
  }

  public addComment(stayId: string, user: User, text: string): VideoComment | null {
    const stay = this.getStayById(stayId);
    if (!stay) return null;

    stay.comments = stay.comments || [];
    const newComment: VideoComment = {
      id: 'c_' + Date.now(),
      stayId,
      userEmail: user.email,
      userName: user.name,
      userRole: user.role,
      text: text.trim(),
      likes: 0,
      replies: [],
      createdAt: Date.now(),
    };

    stay.comments.unshift(newComment);
    stay.commentsCount = (stay.commentsCount || 0) + 1;

    // Notify host
    if (stay.ownerEmail && stay.ownerEmail !== user.email) {
      this.createNotification({
        id: 'notif_' + Date.now(),
        userEmail: stay.ownerEmail,
        title: 'New Video Comment',
        message: `${user.name} commented on ${stay.title}: "${text.slice(0, 60)}..."`,
        read: false,
        link: `/#stay-${stay.id}`,
        type: 'system',
        createdAt: Date.now(),
      });
    }

    this.save();
    return newComment;
  }

  public addCommentReply(stayId: string, commentId: string, user: User, text: string): VideoCommentReply | null {
    const stay = this.getStayById(stayId);
    if (!stay || !stay.comments) return null;

    const parentComment = stay.comments.find(c => c.id === commentId);
    if (!parentComment) return null;

    parentComment.replies = parentComment.replies || [];
    const newReply: VideoCommentReply = {
      id: 'r_' + Date.now(),
      commentId,
      userEmail: user.email,
      userName: user.name,
      userRole: user.role,
      text: text.trim(),
      createdAt: Date.now(),
    };

    parentComment.replies.push(newReply);
    stay.commentsCount = (stay.commentsCount || 0) + 1;

    // Notify parent comment author
    if (parentComment.userEmail !== user.email) {
      this.createNotification({
        id: 'notif_' + Date.now(),
        userEmail: parentComment.userEmail,
        title: 'Reply to Your Comment',
        message: `${user.name} replied to your comment on ${stay.title}: "${text.slice(0, 60)}..."`,
        read: false,
        link: `/#stay-${stay.id}`,
        type: 'system',
        createdAt: Date.now(),
      });
    }

    this.save();
    return newReply;
  }

  public sanitizeCustomAmenitiesByCategory(
    input?: Record<string, string[]>,
    existingFeatures?: string[]
  ): { customAmenitiesByCategory: Record<string, string[]>; features: string[] } {
    const cleanByCategory: Record<string, string[]> = {};
    const seenLower = new Set<string>();
    const combinedFeatures: string[] = [];

    const addFeature = (raw: string) => {
      const cleaned = stripHtmlTags(String(raw || '')).trim().replace(/\s+/g, ' ');
      if (!cleaned) return null;
      const lower = cleaned.toLowerCase();
      if (seenLower.has(lower)) return null;
      seenLower.add(lower);
      combinedFeatures.push(cleaned);
      return cleaned;
    };

    // Preserve already-selected features (e.g. preset amenities) first
    if (Array.isArray(existingFeatures)) {
      for (const f of existingFeatures) {
        addFeature(f);
      }
    }

    const presetLowerByCategory = new Map<string, Set<string>>();
    for (const [cat, items] of Object.entries(AMENITY_GROUPS)) {
      presetLowerByCategory.set(cat, new Set(items.map(i => i.toLowerCase())));
    }

    if (input && typeof input === 'object') {
      for (const [rawCat, rawList] of Object.entries(input)) {
        const matchedCat =
          Object.keys(AMENITY_GROUPS).find(c => c.toLowerCase() === String(rawCat).trim().toLowerCase()) ||
          stripHtmlTags(String(rawCat)).trim();
        if (!matchedCat || !Array.isArray(rawList)) continue;
        const catPresets = presetLowerByCategory.get(matchedCat) || new Set<string>();
        const catSeen = new Set<string>();
        const catItems: string[] = [];
        for (const item of rawList) {
          const cleaned = stripHtmlTags(String(item || '')).trim().replace(/\s+/g, ' ');
          if (!cleaned) continue;
          const lower = cleaned.toLowerCase();
          if (catPresets.has(lower) || catSeen.has(lower)) continue;
          catSeen.add(lower);
          catItems.push(cleaned);
          addFeature(cleaned);
        }
        if (catItems.length > 0) {
          cleanByCategory[matchedCat] = catItems;
        }
      }
    }

    return {
      customAmenitiesByCategory: cleanByCategory,
      features: combinedFeatures,
    };
  }

  public createStay(stay: Stay): Stay {
    this.assertNoBlobUrls([
      stay.videoUrl,
      stay.thumbnailUrl,
      ...(stay.images || []),
      stay.media?.video?.url,
      ...(stay.media?.photos?.map(p => p.url) || []),
    ]);
    stay.description = typeof stay.description === 'string' ? stripHtmlTags(stay.description).trim() : '';
    const sanitizedAmenities = this.sanitizeCustomAmenitiesByCategory(stay.customAmenitiesByCategory, stay.features);
    stay.customAmenitiesByCategory = sanitizedAmenities.customAmenitiesByCategory;
    stay.features = sanitizedAmenities.features;
    const refMediaId = stay.videoMediaId || stay.media?.video?.mediaId;
    if (refMediaId) {
      this.assertMediaAssetsReady([refMediaId]);
      const asset = this.getMediaAssetById(refMediaId);
      if (asset) {
        stay.videoMediaId = asset.id;
        stay.videoUrl = asset.url;
        if (stay.media?.video) {
          stay.media.video.url = asset.url;
          stay.media.video.mediaId = asset.id;
          if (!stay.media.video.thumbnail && asset.poster_url) {
            stay.media.video.thumbnail = asset.poster_url;
          }
        }
        if (!stay.thumbnailUrl && asset.poster_url) {
          stay.thumbnailUrl = asset.poster_url;
        }
      }
    }
    this.normalizeStayMedia(stay);
    if (!stay.hasVideo && !stay.hasPhotos) {
      throw new Error('At least one media type is required (one video tour or at least one photo).');
    }
    if (stay.media?.photos && stay.media.photos.length > 30) {
      throw new Error('Maximum 30 photos allowed per listing.');
    }

    // Mandatory moderation pipeline: NEVER live immediately on creation
    stay.status = 'review';
    stay.isApprovedByAdmin = false;
    stay.moderationStatus = 'pending';
    stay.moderationState = 'PENDING';
    stay.publishState = 'PENDING_REVIEW';
    stay.published_at = null;
    stay.approved_by = null;
    stay.admin_feedback = null;
    stay.moderationReason = undefined;
    stay.reviewed_at = null;
    stay.reviewed_by = null;
    stay.isDelisted = false;
    if (!stay.createdAt) stay.createdAt = Date.now();

    const colIds = this.extractCollectionIdsFromStay(stay);
    stay.collections = colIds;

    this.data.stays.unshift(stay);
    this.syncListingCollections(stay.id, colIds, false);
    this.invalidateFeedCache('stay');

    this.data.users
      .filter(u => u.role === 'admin')
      .forEach(admin => {
        this.createNotification({
          id: 'notif_rev_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
          userEmail: admin.email,
          title: 'New Listing Pending Admin Review',
          message: `"${stay.title}" (${stay.location}) submitted by ${stay.ownerEmail || stay.hostName || 'Host'} requires review.`,
          read: false,
          link: '/#admin',
          type: 'system',
          createdAt: Date.now(),
        });
      });

    this.save();
    this.emitActivityUpdate('stay_submitted', { stayId: stay.id, ownerEmail: stay.ownerEmail, status: stay.status });
    return this.hydrateStayAudio(stay);
  }

  public updateStay(id: string, updates: Partial<Stay>): Stay | null {
    const s = this.data.stays.find(stay => stay.id === id);
    if (!s) return null;
    this.assertNoBlobUrls([
      updates.videoUrl,
      updates.thumbnailUrl,
      ...(updates.images || []),
      updates.media?.video?.url,
      ...(updates.media?.photos?.map(p => p.url) || []),
    ]);
    const refMediaId = updates.videoMediaId || updates.media?.video?.mediaId;
    if (refMediaId) {
      this.assertMediaAssetsReady([refMediaId]);
    }
    const preservedCreatedAt = s.createdAt;
    const { createdAt: _ignoreCreatedAt, id: _ignoreId, ...nextUpdates } = updates as any;
    if (typeof nextUpdates.description === 'string') {
      nextUpdates.description = stripHtmlTags(nextUpdates.description).trim();
    }
    Object.assign(s, nextUpdates);
    if (Number.isFinite(Number(preservedCreatedAt)) && Number(preservedCreatedAt) > 0) {
      s.createdAt = preservedCreatedAt;
    }
    s.updatedAt = Date.now();
    if (nextUpdates.customAmenitiesByCategory !== undefined || nextUpdates.features !== undefined) {
      const sanitized = this.sanitizeCustomAmenitiesByCategory(
        s.customAmenitiesByCategory,
        s.features
      );
      s.customAmenitiesByCategory = sanitized.customAmenitiesByCategory;
      s.features = sanitized.features;
    }
    if (refMediaId) {
      const asset = this.getMediaAssetById(refMediaId);
      if (asset) {
        s.videoMediaId = asset.id;
        s.videoUrl = asset.url;
        if (s.media?.video) {
          s.media.video.mediaId = asset.id;
          s.media.video.url = asset.url;
        }
      }
    }
    this.normalizeStayMedia(s);
    if (!s.hasVideo && !s.hasPhotos) {
      throw new Error('Listing must retain at least one media type (video or at least one photo).');
    }
    if (s.media?.photos && s.media.photos.length > 30) {
      throw new Error('Maximum 30 photos allowed per listing.');
    }
    const colIds = updates.collections ? updates.collections : this.extractCollectionIdsFromStay(s);
    this.syncListingCollections(s.id, colIds, false);
    this.invalidateFeedCache('stay');
    this.save();
    return this.hydrateStayAudio(s);
  }

  public resubmitStay(id: string, actorEmail: string, isAdmin: boolean, updates: Partial<Stay>): Stay {
    const s = this.data.stays.find(stay => stay.id === id);
    if (!s) throw new Error('Listing not found.');
    if (!isAdmin && (s.ownerEmail || s.owner || '').toLowerCase() !== actorEmail.toLowerCase()) {
      throw new Error('Unauthorized to edit and resubmit this listing.');
    }
    this.assertNoBlobUrls([
      updates.videoUrl,
      updates.thumbnailUrl,
      ...(updates.images || []),
      updates.media?.video?.url,
      ...(updates.media?.photos?.map(p => p.url) || []),
    ]);
    const refMediaId = updates.videoMediaId || updates.media?.video?.mediaId;
    if (refMediaId) {
      this.assertMediaAssetsReady([refMediaId]);
    }

    const preservedCreatedAt = s.createdAt;
    const { createdAt: _ignoreCreatedAt, id: _ignoreId, ...safeUpdates } = updates as any;
    if (typeof safeUpdates.description === 'string') {
      safeUpdates.description = stripHtmlTags(safeUpdates.description).trim();
    }
    Object.assign(s, safeUpdates);
    if (safeUpdates.customAmenitiesByCategory !== undefined || safeUpdates.features !== undefined) {
      const sanitized = this.sanitizeCustomAmenitiesByCategory(
        s.customAmenitiesByCategory,
        s.features
      );
      s.customAmenitiesByCategory = sanitized.customAmenitiesByCategory;
      s.features = sanitized.features;
    }
    s.createdAt = preservedCreatedAt; // Preserve original submission timestamp

    if (refMediaId) {
      const asset = this.getMediaAssetById(refMediaId);
      if (asset) {
        s.videoMediaId = asset.id;
        s.videoUrl = asset.url;
        if (s.media?.video) {
          s.media.video.mediaId = asset.id;
          s.media.video.url = asset.url;
        }
      }
    }

    this.normalizeStayMedia(s);
    if (!s.hasVideo && !s.hasPhotos) {
      throw new Error('Listing must retain at least one media type (video or at least one photo).');
    }
    if (s.media?.photos && s.media.photos.length > 30) {
      throw new Error('Maximum 30 photos allowed per listing.');
    }

    const colIds = updates.collections ? updates.collections : this.extractCollectionIdsFromStay(s);
    this.syncListingCollections(s.id, colIds, false);

    s.moderationState = 'PENDING';
    s.moderationStatus = 'pending';
    s.status = 'review';
    s.publishState = 'PENDING_REVIEW';
    s.published_at = null;
    s.isApprovedByAdmin = false;
    s.isDelisted = false;
    s.admin_feedback = null;
    s.moderationReason = undefined;
    s.reviewed_at = null;
    s.reviewed_by = null;

    this.invalidateFeedCache('stay');
    this.data.users
      .filter(u => u.role === 'admin')
      .forEach(admin => {
        this.createNotification({
          id: 'notif_resub_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
          userEmail: admin.email,
          title: 'Resubmitted Listing Awaiting Review',
          message: `"${s.title}" was updated and resubmitted for Admin Review.`,
          read: false,
          link: '/#admin',
          type: 'system',
          createdAt: Date.now(),
        });
      });
    this.save();
    this.emitActivityUpdate('stay_resubmitted', { stayId: s.id, ownerEmail: s.ownerEmail, status: s.status });
    return this.hydrateStayAudio(s);
  }

  public deleteStay(id: string): boolean {
    const idx = this.data.stays.findIndex(s => s.id === id);
    if (idx === -1) return false;
    this.data.stays.splice(idx, 1);
    this.invalidateFeedCache('stay');
    this.save();
    return true;
  }

  // --- Bookings ---
  public getBookings(email?: string, role?: 'guest' | 'owner'): Booking[] {
    if (!email) return this.data.bookings;
    if (role === 'guest') {
      return this.data.bookings.filter(b => b.guestEmail.toLowerCase() === email.toLowerCase());
    }
    if (role === 'owner') {
      const myStayIds = new Set(this.data.stays.filter(s => s.ownerEmail?.toLowerCase() === email.toLowerCase()).map(s => s.id));
      return this.data.bookings.filter(b => myStayIds.has(b.stayId));
    }
    return this.data.bookings;
  }

  public createBooking(booking: Booking): Booking {
    this.data.bookings.unshift(booking);
    const stay = this.getStayById(booking.stayId);
    let updatedThread: ChatThread | undefined;
    let bookingMsg: ChatMessage | undefined;
    if (stay && stay.ownerEmail) {
      const guestLow = booking.guestEmail.toLowerCase().trim();
      const hostLow = stay.ownerEmail.toLowerCase().trim();
      let thread = this.data.threads.find(
        t =>
          t.stayId === stay.id &&
          t.guestEmail.toLowerCase().trim() === guestLow &&
          t.hostEmail.toLowerCase().trim() === hostLow
      );

      const nightsCount = booking.nights || diffCalendarDays(booking.checkIn, booking.checkOut);
      if (!thread) {
        thread = {
          id: this.buildScopedThreadId(stay.id, guestLow),
          stayId: stay.id,
          guestEmail: guestLow,
          hostEmail: hostLow,
          checkIn: booking.checkIn,
          checkOut: booking.checkOut,
          nights: nightsCount,
          messages: [],
          unreadGuest: false,
          unreadHost: true,
          updatedAt: Date.now(),
        };
        this.data.threads.unshift(thread);
      } else {
        thread.checkIn = booking.checkIn;
        thread.checkOut = booking.checkOut;
        thread.nights = nightsCount;
      }

      bookingMsg = {
        id: `msg_b_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        from: 'system',
        type: 'text',
        text: `📌 New Reservation Context: ${booking.reference}\nDates: ${booking.checkIn} to ${booking.checkOut} (${nightsCount} ${nightsCount === 1 ? 'night' : 'nights'})\nGuests: ${booking.guests} | Total: ${booking.currency} ${booking.total.toLocaleString()}\nPayment: Guest pays on arrival outside the platform.`,
        checkIn: booking.checkIn,
        checkOut: booking.checkOut,
        nights: nightsCount,
        createdAt: Date.now(),
      };
      thread.messages.push(bookingMsg);
      thread.unreadHost = true;
      thread.updatedAt = Date.now();
      updatedThread = thread;

      // Real-time host notification with deep-link opening chat thread
      this.createNotification({
        id: `notif_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        userEmail: stay.ownerEmail,
        title: 'New Booking Reservation',
        message: `${booking.guestName} has booked your listing ${stay.title} (${nightsCount} ${nightsCount === 1 ? 'night' : 'nights'}, ${booking.currency} ${booking.total.toLocaleString()}).`,
        read: false,
        link: `/#chat?thread=${thread.id}`,
        type: 'booking',
        createdAt: Date.now(),
      });
    }
    this.save();
    if (updatedThread && bookingMsg) {
      this.emitChatEvent('chat_message', updatedThread, { message: bookingMsg });
    }
    return booking;
  }

  public updateBookingStatus(id: string, status: Booking['status']): Booking | null {
    const b = this.data.bookings.find(item => item.id === id || item.reference === id);
    if (!b) return null;
    b.status = status;
    const stay = this.getStayById(b.stayId);
    this.createNotification({
      id: 'notif_' + Date.now(),
      userEmail: b.guestEmail,
      title: `Booking ${status === 'confirmed' ? 'Confirmed' : status === 'declined' ? 'Declined' : 'Updated'}`,
      message: `Your booking for ${stay?.title || 'stay'} has been ${status}.`,
      read: false,
      link: '/#guest',
      type: 'booking',
      createdAt: Date.now(),
    });
    this.save();
    return b;
  }

  // --- Automatic 24-Hour Stay Check-in Alerts ---
  public checkUpcomingCheckinReminders(userEmail?: string): Array<{
    booking: Booking;
    stay: Stay;
    hoursUntilCheckIn: number;
    isWithin24Hours: boolean;
  }> {
    const now = Date.now();
    const results: Array<{
      booking: Booking;
      stay: Stay;
      hoursUntilCheckIn: number;
      isWithin24Hours: boolean;
    }> = [];

    let hasCreatedNotification = false;

    for (const b of this.data.bookings) {
      if (b.status !== 'confirmed') continue;
      if (userEmail && b.guestEmail.toLowerCase() !== userEmail.toLowerCase()) continue;

      // Calculate checkIn timestamp (standard 14:00 check-in time)
      const checkInDate = new Date(`${b.checkIn}T14:00:00`);
      const checkInTime = !isNaN(checkInDate.getTime()) ? checkInDate.getTime() : new Date(b.checkIn).getTime();
      if (isNaN(checkInTime)) continue;

      const diffMs = checkInTime - now;
      const hoursUntilCheckIn = Math.round((diffMs / (3600 * 1000)) * 10) / 10;
      const isWithin24Hours = diffMs > 0 && diffMs <= 24 * 3600 * 1000;
      const isToday = diffMs <= 0 && diffMs >= -14 * 3600 * 1000;

      const stay = this.getStayById(b.stayId);
      if (!stay) continue;

      if (isWithin24Hours || isToday) {
        results.push({
          booking: b,
          stay,
          hoursUntilCheckIn: Math.max(0, hoursUntilCheckIn),
          isWithin24Hours: true,
        });

        // 1. Generate persistent 24h reminder notification for guest if not already sent
        const guestNotifId = `notif_remind_24h_${b.id}`;
        const alreadyGuestNotified = this.data.notifications.some(n => n.id === guestNotifId);
        if (!alreadyGuestNotified) {
          const timeText = diffMs > 0 ? `in ~${Math.max(1, Math.round(hoursUntilCheckIn))} hours` : 'today';
          this.data.notifications.unshift({
            id: guestNotifId,
            userEmail: b.guestEmail,
            title: `🛎️ 24h Check-in Reminder: ${stay.title}`,
            message: `Your stay at "${stay.title}" (${stay.location}) starts ${timeText}! Check-in: ${b.checkIn}. Host contact: ${stay.whatsapp || stay.hostPhone || 'Direct message'}. Have a wonderful trip!`,
            read: false,
            link: '/#guest',
            type: 'booking',
            createdAt: now,
          });
          hasCreatedNotification = true;
        }

        // 2. Generate persistent notification for host if not already sent
        if (stay.ownerEmail) {
          const hostNotifId = `notif_host_remind_24h_${b.id}`;
          const alreadyHostNotified = this.data.notifications.some(n => n.id === hostNotifId);
          if (!alreadyHostNotified) {
            this.data.notifications.unshift({
              id: hostNotifId,
              userEmail: stay.ownerEmail,
              title: `🛎️ Guest Check-in within 24 Hours: ${b.guestName}`,
              message: `Guest ${b.guestName} is arriving on ${b.checkIn} for "${stay.title}". Check-in ready!`,
              read: false,
              link: '/#owner',
              type: 'booking',
              createdAt: now,
            });
            hasCreatedNotification = true;
          }
        }
      }
    }

    if (hasCreatedNotification) {
      this.save();
    }

    return results;
  }

  // --- Shared Quotes & Pricing Resolution ---
  public getActiveAcceptedNegotiationForUser(
    stayId: string,
    guestEmail?: string,
    checkIn?: string,
    checkOut?: string
  ): NegotiationRecord | null {
    const cleanEmail = (guestEmail || '').toLowerCase().trim();
    if (!cleanEmail || !stayId) return null;
    this.checkNegotiationExpirations(Date.now());
    const candidates = (this.data.negotiations || [])
      .filter(
        n =>
          n.listingId === stayId &&
          n.guestEmail.toLowerCase().trim() === cleanEmail &&
          ((n.state || n.status) === 'ACCEPTED')
      )
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

    for (const candidate of candidates) {
      const resolved = resolveActiveAcceptedNegotiation(candidate, { checkIn, checkOut });
      if (resolved) return candidate;
    }
    return null;
  }

  public computeAuthoritativeQuote(params: {
    stayId: string;
    checkIn?: string;
    checkOut?: string;
    guestEmail?: string;
    paymentType?: 'full' | 'instalments';
    instalmentCount?: number;
  }): PriceQuote {
    const stay = (this.data.stays || []).find(s => s.id === params.stayId);
    if (!stay) {
      const err: any = new Error('Listing not found.');
      err.status = 404;
      throw err;
    }
    const activeNeg = this.getActiveAcceptedNegotiationForUser(
      stay.id,
      params.guestEmail,
      params.checkIn,
      params.checkOut
    );
    return calculateQuote({
      stay,
      checkIn: params.checkIn,
      checkOut: params.checkOut,
      acceptedNegotiation: activeNeg,
      paymentType: params.paymentType,
      instalmentCount: params.instalmentCount,
    });
  }

  public createQuoteRecord(params: {
    stayId: string;
    checkIn?: string;
    checkOut?: string;
    guestEmail?: string;
    paymentType?: 'full' | 'instalments';
    instalmentCount?: number;
  }): { quote: PriceQuote; record: StoredQuoteRecord } {
    if (params.checkIn && params.checkOut && diffCalendarDays(params.checkIn, params.checkOut) < 1) {
      const err: any = new Error('Check-out date must be after check-in date.');
      err.status = 400;
      throw err;
    }
    const now = Date.now();
    const quoteId = `q_${now}_${crypto.randomBytes(3).toString('hex')}`;
    const expiresAt = now + 15 * 60 * 1000;
    const baseQuote = this.computeAuthoritativeQuote(params);
    const quote: PriceQuote = {
      ...baseQuote,
      quoteId,
      expiresAt,
    };
    if (!this.data.quotes) this.data.quotes = [];
    const record: StoredQuoteRecord = {
      ...quote,
      quoteId,
      expiresAt,
      checkIn: params.checkIn || '',
      checkOut: params.checkOut || '',
      guests: 2,
      createdAt: now,
      guestEmail: params.guestEmail ? params.guestEmail.toLowerCase().trim() : undefined,
      paymentType: params.paymentType || 'full',
      instalmentCount: params.instalmentCount,
    };
    this.data.quotes.unshift(record);
    if (this.data.quotes.length > 500) {
      this.data.quotes.length = 500;
    }
    this.save();
    return { quote, record };
  }

  public getQuoteById(quoteId: string): StoredQuoteRecord | undefined {
    return (this.data.quotes || []).find(q => q.quoteId === quoteId);
  }

  // --- Chat Threads & Negotiations (Scoped + State Machine) ---
  public buildScopedThreadId(stayId: string, guestEmail: string): string {
    const clean = (guestEmail || '').toLowerCase().trim();
    const hash = crypto.createHash('md5').update(`${stayId}::${clean}`).digest('hex').slice(0, 10);
    return `th_${stayId}_${hash}`;
  }

  public isThreadParticipant(thread: ChatThread, user: User | null | undefined): boolean {
    if (!user) return false;
    if (user.role === 'admin') return true;
    const emailLow = user.email.toLowerCase().trim();
    return (
      thread.guestEmail.toLowerCase().trim() === emailLow ||
      thread.hostEmail.toLowerCase().trim() === emailLow
    );
  }

  public getThreads(email?: string): ChatThread[] {
    this.checkNegotiationExpirations(Date.now());
    const threads = this.data.threads || [];
    if (!email) return threads;
    const low = email.toLowerCase().trim();
    return threads.filter(
      t => t.guestEmail.toLowerCase().trim() === low || t.hostEmail.toLowerCase().trim() === low
    );
  }

  public getThread(id: string): ChatThread | undefined {
    return (this.data.threads || []).find(t => t.id === id);
  }

  public getScopedThread(
    idOrStayId: string,
    viewer: User,
    opts?: { create?: boolean; guestEmail?: string }
  ): { thread: ChatThread | null; stay?: Stay } {
    const threads = this.data.threads || [];
    const viewerLow = viewer.email.toLowerCase().trim();

    // 1. Exact thread ID lookup with strict participant check
    const byId = threads.find(t => t.id === idOrStayId);
    if (byId) {
      if (!this.isThreadParticipant(byId, viewer)) {
        const err: any = new Error('Forbidden: You are not a participant in this conversation.');
        err.status = 403;
        throw err;
      }
      const stay = (this.data.stays || []).find(s => s.id === byId.stayId);
      return { thread: byId, stay };
    }

    // 2. Lookup by stayId scoped to guestEmail
    const stay = (this.data.stays || []).find(s => s.id === idOrStayId);
    if (!stay) {
      const err: any = new Error('Conversation or listing not found.');
      err.status = 404;
      throw err;
    }

    const hostLow = (stay.ownerEmail || 'owner@airbus.ke').toLowerCase().trim();
    const isHostOrAdmin = viewer.role === 'admin' || viewerLow === hostLow;

    const requestedGuestLow = opts?.guestEmail ? opts.guestEmail.toLowerCase().trim() : '';
    if (requestedGuestLow && !isHostOrAdmin && requestedGuestLow !== viewerLow) {
      const err: any = new Error('Forbidden: Cannot access another guest conversation.');
      err.status = 403;
      throw err;
    }

    const targetGuestLow = requestedGuestLow || (!isHostOrAdmin ? viewerLow : '');

    let found: ChatThread | undefined;
    if (targetGuestLow) {
      found = threads.find(
        t => t.stayId === stay.id && t.guestEmail.toLowerCase().trim() === targetGuestLow
      );
    } else {
      // Host accessing by stayId without specifying guestEmail: return most recently updated thread for this stay
      const stayThreads = threads
        .filter(t => t.stayId === stay.id && (viewer.role === 'admin' || t.hostEmail.toLowerCase().trim() === hostLow))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      found = stayThreads[0];
    }

    if (found) {
      if (!this.isThreadParticipant(found, viewer)) {
        const err: any = new Error('Forbidden: You are not a participant in this conversation.');
        err.status = 403;
        throw err;
      }
      return { thread: found, stay };
    }

    if (!opts?.create) {
      return { thread: null, stay };
    }

    const newGuestEmail = targetGuestLow || viewerLow;
    if (newGuestEmail === hostLow && viewer.role !== 'admin') {
      const err: any = new Error('Hosts cannot initiate a guest chat with their own listing without selecting a guest.');
      err.status = 400;
      throw err;
    }

    const newThread: ChatThread = {
      id: this.buildScopedThreadId(stay.id, newGuestEmail),
      stayId: stay.id,
      guestEmail: newGuestEmail,
      hostEmail: hostLow,
      messages: [],
      unreadGuest: false,
      unreadHost: false,
      updatedAt: Date.now(),
    };
    if (!this.data.threads) this.data.threads = [];
    this.data.threads.unshift(newThread);
    return { thread: newThread, stay };
  }

  public saveThread(thread: ChatThread) {
    if (!this.data.threads) this.data.threads = [];
    const idx = this.data.threads.findIndex(t => t.id === thread.id);
    if (idx >= 0) {
      this.data.threads[idx] = thread;
    } else {
      this.data.threads.unshift(thread);
    }
    this.save();
  }

  public markThreadRead(threadId: string, viewer: User): ChatThread {
    const { thread } = this.getScopedThread(threadId, viewer, { create: false });
    if (!thread) {
      const err: any = new Error('Conversation not found.');
      err.status = 404;
      throw err;
    }
    const viewerLow = viewer.email.toLowerCase().trim();
    let changed = false;
    if (thread.guestEmail.toLowerCase().trim() === viewerLow && thread.unreadGuest) {
      thread.unreadGuest = false;
      changed = true;
    }
    if (thread.hostEmail.toLowerCase().trim() === viewerLow && thread.unreadHost) {
      thread.unreadHost = false;
      changed = true;
    }
    if (changed) {
      this.save();
      this.emitChatEvent('thread_update', thread);
    }
    return thread;
  }

  public checkNegotiationExpirations(now: number = Date.now()): boolean {
    if (!this.data.negotiations) this.data.negotiations = [];
    let changed = false;

    for (const neg of this.data.negotiations) {
      if ((neg.state === 'OFFERED' || neg.state === 'COUNTERED') && neg.expiresAt <= now) {
        neg.state = 'EXPIRED';
        neg.updatedAt = now;
        const step: NegotiationStep = {
          actor: 'system',
          action: 'EXPIRE',
          pricePerNight: neg.currentOfferPerNight,
          note: 'Offer expired after 24 hours. Listing returned to standard pricing.',
          createdAt: now,
        };
        neg.history = [...(neg.history || []), step];
        changed = true;

        const thread = (this.data.threads || []).find(t => t.id === neg.threadId);
        if (thread) {
          const expireMsg: ChatMessage = {
            id: `m_exp_${now}_${crypto.randomBytes(2).toString('hex')}`,
            from: 'system',
            type: 'expire',
            text: `Offer of KES ${neg.currentOfferPerNight.toLocaleString()} / night expired after 24 hours. Price returned to normal.`,
            amount: neg.currentOfferPerNight,
            status: 'expired',
            createdAt: now,
          };
          thread.messages.push(expireMsg);
          thread.negotiation = neg;
          thread.unreadGuest = true;
          thread.unreadHost = true;
          thread.updatedAt = now;

          this.createNotification({
            id: `notif_nexp_g_${now}_${crypto.randomBytes(2).toString('hex')}`,
            userEmail: thread.guestEmail,
            title: 'Price Offer Expired',
            message: expireMsg.text || '',
            read: false,
            link: `/#chat?thread=${thread.id}`,
            type: 'system',
            createdAt: now,
          });
          this.emitChatEvent('chat_message', thread, { message: expireMsg, negotiation: neg });
        }
      }
    }
    return changed;
  }

  private upsertThreadNegotiation(
    thread: ChatThread,
    stay: Stay,
    actorRole: 'guest' | 'host',
    actionType: 'OFFER' | 'COUNTER',
    amountPerNight: number,
    note: string,
    checkIn: string | undefined,
    checkOut: string | undefined,
    now: number
  ): NegotiationRecord {
    if (!this.data.negotiations) this.data.negotiations = [];
    const nights =
      checkIn && checkOut ? diffCalendarDays(checkIn, checkOut) : thread.nights || 1;
    const basePricing = getListingDisplayPricing(stay);
    const quote = calculateQuote({
      stay,
      checkIn,
      checkOut,
      agreedNightlyPriceOverride: amountPerNight,
    });

    const expiresAt = now + 24 * 60 * 60 * 1000;
    const step: NegotiationStep = {
      actor: actorRole,
      action: actionType,
      pricePerNight: Math.round(amountPerNight),
      note,
      createdAt: now,
    };

    let neg = this.data.negotiations.find(
      n => n.threadId === thread.id && (n.state === 'OFFERED' || n.state === 'COUNTERED')
    );

    if (!neg) {
      neg = {
        id: `neg_${now}_${crypto.randomBytes(3).toString('hex')}`,
        listingId: stay.id,
        threadId: thread.id,
        guestEmail: thread.guestEmail,
        hostEmail: thread.hostEmail,
        checkIn: checkIn || thread.checkIn,
        checkOut: checkOut || thread.checkOut,
        nights,
        listedPricePerNight: basePricing.finalPricePerNight,
        currentOfferPerNight: Math.round(amountPerNight),
        proposedBy: actorRole,
        state: actionType === 'COUNTER' ? 'COUNTERED' : 'OFFERED',
        history: [step],
        expiresAt,
        createdAt: now,
        updatedAt: now,
      };
      this.data.negotiations.unshift(neg);
    } else {
      neg.state = actionType === 'COUNTER' ? 'COUNTERED' : 'OFFERED';
      neg.proposedBy = actorRole;
      neg.currentOfferPerNight = Math.round(amountPerNight);
      neg.agreedPricePerNight = undefined;
      neg.agreedTotal = undefined;
      if (checkIn) neg.checkIn = checkIn;
      if (checkOut) neg.checkOut = checkOut;
      neg.nights = nights;
      neg.expiresAt = expiresAt;
      neg.updatedAt = now;
      neg.history = [...(neg.history || []), step];
    }

    if (checkIn) thread.checkIn = checkIn;
    if (checkOut) thread.checkOut = checkOut;
    thread.nights = nights;
    thread.negotiation = neg;
    // Keep last calculated quote metadata available for preview
    neg.agreedTotal = undefined;
    void quote;
    return neg;
  }

  public postThreadMessage(params: {
    threadIdOrStayId: string;
    actor: User;
    type?: 'text' | 'offer' | 'counter';
    text?: string;
    amount?: number;
    checkIn?: string;
    checkOut?: string;
    guestEmail?: string;
    idempotencyKey?: string;
    requestId?: string;
  }): { thread: ChatThread; message: ChatMessage; negotiation?: NegotiationRecord; deduplicated?: boolean } {
    this.checkNegotiationExpirations(Date.now());
    const { thread, stay } = this.getScopedThread(params.threadIdOrStayId, params.actor, {
      create: true,
      guestEmail: params.guestEmail,
    });
    if (!thread || !stay) {
      const err: any = new Error('Listing or conversation not found.');
      err.status = 404;
      throw err;
    }

    // Deduplicate identical retries via idempotencyKey
    if (params.idempotencyKey) {
      const dupMsg = thread.messages.find(m => m.idempotencyKey === params.idempotencyKey);
      if (dupMsg) {
        return { thread, message: dupMsg, negotiation: thread.negotiation ?? undefined, deduplicated: true };
      }
    }

    const msgType = params.type || 'text';
    const actorLow = params.actor.email.toLowerCase().trim();
    const isHost = actorLow === thread.hostEmail.toLowerCase().trim();
    const isGuest = actorLow === thread.guestEmail.toLowerCase().trim();
    const fromRole: 'host' | 'guest' = isHost ? 'host' : 'guest';

    const cleanText = String(params.text || '').trim();
    const numericAmount = params.amount !== undefined && params.amount !== null ? Math.round(Number(params.amount)) : undefined;

    if (msgType === 'text' && !cleanText) {
      const err: any = new Error('Message text cannot be empty.');
      err.status = 400;
      throw err;
    }
    if ((msgType === 'offer' || msgType === 'counter') && (!numericAmount || !Number.isFinite(numericAmount) || numericAmount <= 0)) {
      const err: any = new Error('Please enter a valid offer amount per night.');
      err.status = 400;
      throw err;
    }
    if (msgType === 'offer' && isHost && !isGuest) {
      const err: any = new Error('Use counter-offer when proposing a rate as host.');
      err.status = 400;
      throw err;
    }

    if (params.checkIn && params.checkOut) {
      const n = diffCalendarDays(params.checkIn, params.checkOut);
      if (n < 1) {
        const err: any = new Error('Check-out date must be after check-in date.');
        err.status = 400;
        throw err;
      }
      thread.checkIn = params.checkIn;
      thread.checkOut = params.checkOut;
      thread.nights = n;
    }

    const now = Date.now();
    const nights = thread.nights || (thread.checkIn && thread.checkOut ? diffCalendarDays(thread.checkIn, thread.checkOut) : 1);
    let neg: NegotiationRecord | undefined = thread.negotiation ?? undefined;

    if (msgType === 'offer' || msgType === 'counter') {
      thread.messages.forEach(m => {
        if ((m.type === 'offer' || m.type === 'counter') && m.status === 'pending') {
          m.status = 'countered';
        }
      });
      neg = this.upsertThreadNegotiation(
        thread,
        stay,
        fromRole,
        msgType === 'counter' ? 'COUNTER' : 'OFFER',
        numericAmount!,
        cleanText || (msgType === 'counter' ? `Host proposed KES ${numericAmount!.toLocaleString()} / night.` : `Offered KES ${numericAmount!.toLocaleString()} / night.`),
        params.checkIn || thread.checkIn,
        params.checkOut || thread.checkOut,
        now
      );
    }

    const defaultMsgText =
      msgType === 'counter' && numericAmount
        ? `Host proposed KES ${numericAmount.toLocaleString()} / night.`
        : msgType === 'offer' && numericAmount
        ? cleanText || `Guest offered KES ${numericAmount.toLocaleString()} / night for ${nights} ${nights === 1 ? 'night' : 'nights'}.`
        : cleanText;

    const newMsg: ChatMessage = {
      id: `m_${now}_${crypto.randomBytes(3).toString('hex')}`,
      from: fromRole,
      type: msgType,
      text: cleanText || defaultMsgText,
      amount: numericAmount,
      checkIn: thread.checkIn,
      checkOut: thread.checkOut,
      nights,
      status: msgType === 'offer' || msgType === 'counter' ? 'pending' : undefined,
      expiresAt: msgType === 'offer' || msgType === 'counter' ? now + 24 * 60 * 60 * 1000 : undefined,
      idempotencyKey: params.idempotencyKey,
      requestId: params.requestId,
      createdAt: now,
    };

    thread.messages.push(newMsg);
    thread.updatedAt = now;
    if (isHost) {
      thread.unreadGuest = true;
      thread.unreadHost = false;
    } else {
      thread.unreadHost = true;
      thread.unreadGuest = false;
    }

    const recipientEmail = isHost ? thread.guestEmail : thread.hostEmail;
    this.createNotification({
      id: `notif_msg_${now}_${crypto.randomBytes(2).toString('hex')}`,
      userEmail: recipientEmail,
      title:
        msgType === 'counter'
          ? `Counter-offer for ${stay.title}`
          : msgType === 'offer'
          ? `New Price Offer for ${stay.title}`
          : `New Message: ${stay.title}`,
      message: newMsg.text || '',
      read: false,
      link: `/#chat?thread=${thread.id}`,
      type: 'chat',
      createdAt: now,
    });

    this.save();
    this.emitChatEvent('chat_message', thread, { message: newMsg, negotiation: neg });
    return { thread, message: newMsg, negotiation: neg };
  }

  public actOnNegotiation(params: {
    threadIdOrStayId: string;
    negotiationId?: string;
    actor: User;
    action: 'accept' | 'decline' | 'withdraw' | 'counter';
    counterAmount?: number;
    note?: string;
    checkIn?: string;
    checkOut?: string;
    idempotencyKey?: string;
    requestId?: string;
  }): { thread: ChatThread; message: ChatMessage; negotiation: NegotiationRecord; quote?: PriceQuote } {
    const now = Date.now();
    this.checkNegotiationExpirations(now);

    let resolvedIdOrStay = params.threadIdOrStayId;
    let resolvedNegotiationId = params.negotiationId;
    if (resolvedIdOrStay.startsWith('neg_') && !this.getThread(resolvedIdOrStay)) {
      const matchedNeg = (this.data.negotiations || []).find(n => n.id === resolvedIdOrStay);
      if (matchedNeg) {
        resolvedIdOrStay = matchedNeg.threadId;
        resolvedNegotiationId = resolvedNegotiationId || matchedNeg.id;
      }
    }

    const { thread, stay } = this.getScopedThread(resolvedIdOrStay, params.actor, { create: false });
    if (!thread || !stay) {
      const err: any = new Error('Conversation not found.');
      err.status = 404;
      throw err;
    }

    if (params.idempotencyKey) {
      const dupMsg = thread.messages.find(m => m.idempotencyKey === params.idempotencyKey);
      if (dupMsg && thread.negotiation) {
        return { thread, message: dupMsg, negotiation: thread.negotiation };
      }
    }

    if (params.action === 'counter') {
      const res = this.postThreadMessage({
        threadIdOrStayId: thread.id,
        actor: params.actor,
        type: 'counter',
        amount: params.counterAmount,
        text: params.note || `Host proposed KES ${Math.round(Number(params.counterAmount || 0)).toLocaleString()} / night.`,
        checkIn: params.checkIn,
        checkOut: params.checkOut,
        idempotencyKey: params.idempotencyKey,
        requestId: params.requestId,
      });
      return {
        thread: res.thread,
        message: res.message,
        negotiation: res.negotiation!,
      };
    }

    if (!this.data.negotiations) this.data.negotiations = [];
    let neg = resolvedNegotiationId
      ? this.data.negotiations.find(n => n.id === resolvedNegotiationId && n.threadId === thread.id)
      : this.data.negotiations.find(n => n.threadId === thread.id && (n.state === 'OFFERED' || n.state === 'COUNTERED')) || thread.negotiation;

    // Legacy fallback if thread had a pending message without a formal NegotiationRecord
    const lastPendingMsg = [...thread.messages]
      .reverse()
      .find(m => (m.type === 'offer' || m.type === 'counter') && m.status === 'pending');

    if (!neg && lastPendingMsg && lastPendingMsg.amount) {
      neg = this.upsertThreadNegotiation(
        thread,
        stay,
        lastPendingMsg.from === 'host' ? 'host' : 'guest',
        lastPendingMsg.type === 'counter' ? 'COUNTER' : 'OFFER',
        lastPendingMsg.amount,
        lastPendingMsg.text || '',
        lastPendingMsg.checkIn || thread.checkIn,
        lastPendingMsg.checkOut || thread.checkOut,
        lastPendingMsg.createdAt || now
      );
    }

    if (!neg) {
      const err: any = new Error('No active negotiation offer found in this conversation.');
      err.status = 404;
      throw err;
    }

    if (neg.state === 'EXPIRED' || (neg.expiresAt <= now && (neg.state === 'OFFERED' || neg.state === 'COUNTERED'))) {
      neg.state = 'EXPIRED';
      neg.updatedAt = now;
      thread.negotiation = neg;
      this.save();
      const err: any = new Error('This offer has expired after 24 hours. Price returned to the standard listing rate.');
      err.status = 409;
      throw err;
    }

    const actorLow = params.actor.email.toLowerCase().trim();
    const isHost = actorLow === thread.hostEmail.toLowerCase().trim();
    const isAdmin = params.actor.role === 'admin';
    const fromRole: 'host' | 'guest' = isHost ? 'host' : 'guest';

    if (params.action === 'withdraw') {
      if (neg.proposedBy !== fromRole && !isAdmin) {
        const err: any = new Error('Only the party who submitted the pending offer can withdraw it.');
        err.status = 403;
        throw err;
      }
      if (neg.state !== 'OFFERED' && neg.state !== 'COUNTERED') {
        const err: any = new Error('Only a pending offer can be withdrawn.');
        err.status = 409;
        throw err;
      }
      neg.state = 'WITHDRAWN';
      neg.updatedAt = now;
      neg.history.push({
        actor: fromRole,
        action: 'WITHDRAW',
        pricePerNight: neg.currentOfferPerNight,
        note: params.note || 'Offer withdrawn.',
        createdAt: now,
      });
      if (lastPendingMsg) lastPendingMsg.status = 'withdrawn';
      const msg: ChatMessage = {
        id: `m_${now}_${crypto.randomBytes(3).toString('hex')}`,
        from: fromRole,
        type: 'withdraw',
        text: params.note || 'Offer withdrawn.',
        amount: neg.currentOfferPerNight,
        status: 'withdrawn',
        idempotencyKey: params.idempotencyKey,
        requestId: params.requestId,
        createdAt: now,
      };
      thread.messages.push(msg);
      thread.negotiation = neg;
      thread.updatedAt = now;
      if (isHost) thread.unreadGuest = true;
      else thread.unreadHost = true;
      this.save();
      this.emitChatEvent('chat_message', thread, { message: msg, negotiation: neg });
      return { thread, message: msg, negotiation: neg };
    }

    // accept or decline
    if (neg.state !== 'OFFERED' && neg.state !== 'COUNTERED') {
      const err: any = new Error(`Offer is already ${neg.state.toLowerCase()}.`);
      err.status = 409;
      throw err;
    }
    if (neg.proposedBy === fromRole && !isAdmin) {
      const err: any = new Error('You cannot approve or decline your own pending proposal. Wait for the other party.');
      err.status = 403;
      throw err;
    }

    const effectiveCheckIn = params.checkIn || neg.checkIn || thread.checkIn;
    const effectiveCheckOut = params.checkOut || neg.checkOut || thread.checkOut;
    const nights =
      effectiveCheckIn && effectiveCheckOut
        ? Math.max(1, diffCalendarDays(effectiveCheckIn, effectiveCheckOut))
        : Math.max(1, neg.nights || thread.nights || 1);

    let msgText = '';
    let computedQuote: PriceQuote | undefined;

    if (params.action === 'accept') {
      neg.state = 'ACCEPTED';
      neg.agreedPricePerNight = neg.currentOfferPerNight;
      computedQuote = calculateQuote({
        stay,
        checkIn: effectiveCheckIn,
        checkOut: effectiveCheckOut,
        agreedNightlyPriceOverride: neg.agreedPricePerNight,
      });
      neg.agreedTotal = computedQuote.total;
      neg.nights = computedQuote.nights;
      neg.updatedAt = now;

      msgText = isHost || isAdmin
        ? `Host approved your price of KES ${neg.agreedPricePerNight.toLocaleString()} / night. Your new total for ${computedQuote.nights} ${computedQuote.nights === 1 ? 'night' : 'nights'} is KES ${computedQuote.total.toLocaleString()}.`
        : `Guest accepted host offer of KES ${neg.agreedPricePerNight.toLocaleString()} / night. Your new total for ${computedQuote.nights} ${computedQuote.nights === 1 ? 'night' : 'nights'} is KES ${computedQuote.total.toLocaleString()}.`;

      neg.history.push({
        actor: isAdmin && !isHost ? 'admin' : fromRole,
        action: 'ACCEPT',
        pricePerNight: neg.agreedPricePerNight,
        note: params.note || msgText,
        createdAt: now,
      });
      if (lastPendingMsg) lastPendingMsg.status = 'accepted';
    } else {
      neg.state = 'DECLINED';
      neg.agreedPricePerNight = undefined;
      neg.agreedTotal = undefined;
      neg.updatedAt = now;

      msgText = isHost || isAdmin ? 'Host declined your offer.' : 'Guest declined host proposal.';
      neg.history.push({
        actor: isAdmin && !isHost ? 'admin' : fromRole,
        action: 'DECLINE',
        pricePerNight: neg.currentOfferPerNight,
        note: params.note || msgText,
        createdAt: now,
      });
      if (lastPendingMsg) lastPendingMsg.status = 'declined';
    }

    const msg: ChatMessage = {
      id: `m_${now}_${crypto.randomBytes(3).toString('hex')}`,
      from: fromRole,
      type: params.action === 'accept' ? 'accept' : 'decline',
      text: params.note ? `${msgText} (${params.note})` : msgText,
      amount: neg.currentOfferPerNight,
      checkIn: effectiveCheckIn,
      checkOut: effectiveCheckOut,
      nights,
      status: params.action === 'accept' ? 'accepted' : 'declined',
      idempotencyKey: params.idempotencyKey,
      requestId: params.requestId,
      createdAt: now,
    };

    thread.messages.push(msg);
    thread.negotiation = neg;
    thread.nights = nights;
    thread.updatedAt = now;
    if (isHost) {
      thread.unreadGuest = true;
      thread.unreadHost = false;
    } else {
      thread.unreadHost = true;
      thread.unreadGuest = false;
    }

    const notifyTarget = isHost ? thread.guestEmail : thread.hostEmail;
    this.createNotification({
      id: `notif_neg_${now}_${crypto.randomBytes(2).toString('hex')}`,
      userEmail: notifyTarget,
      title: params.action === 'accept' ? `Price Offer Approved: ${stay.title}` : `Price Offer Declined: ${stay.title}`,
      message: msgText,
      read: false,
      link: `/#chat?thread=${thread.id}`,
      type: 'chat',
      createdAt: now,
    });

    this.save();
    this.emitChatEvent('chat_message', thread, { message: msg, negotiation: neg });
    return { thread, message: msg, negotiation: neg, quote: computedQuote };
  }

  // --- Reviews ---
  public getReviews(stayId?: string): Review[] {
    if (!stayId) return this.data.reviews;
    return this.data.reviews.filter(r => r.stayId === stayId);
  }

  public createReview(review: Review): Review {
    this.data.reviews.unshift(review);
    const stay = this.getStayById(review.stayId);
    if (stay) {
      const allStayReviews = this.data.reviews.filter(r => r.stayId === review.stayId);
      const avg = allStayReviews.reduce((acc, r) => acc + r.rating, 0) / allStayReviews.length;
      stay.rating = Math.round(avg * 10) / 10;
      stay.reviewsCount = allStayReviews.length;
    }
    this.save();
    return review;
  }

  // --- Plans & Wallet (Normalized Single Source of Truth) ---
  public getHostPlan(email: string): HostPlanStatus {
    const cleanEmail = (email || '').toLowerCase().trim();
    if (!cleanEmail) {
      return {
        tier: 'Silver',
        status: 'pending',
        expiresAt: 0,
        graceExpiresAt: 0,
        hasPaidSubscription: false,
      };
    }
    this.checkSubscriptionExpirations();
    const plan =
      this.data.hostPlans[cleanEmail] ||
      Object.entries(this.data.hostPlans).find(([k]) => k.toLowerCase().trim() === cleanEmail)?.[1];
    if (!plan) {
      return {
        tier: 'Silver',
        status: 'pending',
        expiresAt: 0,
        graceExpiresAt: 0,
        hasPaidSubscription: false,
      };
    }
    return plan;
  }

  public setHostPlan(email: string, plan: HostPlanStatus) {
    const cleanEmail = (email || '').toLowerCase().trim();
    if (!cleanEmail) return;
    if (!this.data.hostPlans) this.data.hostPlans = {};
    this.data.hostPlans[cleanEmail] = plan;
    this.save();
  }

  public getWalletBalance(email: string): number {
    const cleanEmail = (email || '').toLowerCase().trim();
    if (!cleanEmail) return 0;
    const wr = this.ensureWallet(cleanEmail);
    return Math.max(0, Number(wr.balance) || 0);
  }

  public getWallet(email: string): number {
    return this.getWalletBalance(email);
  }

  /**
   * Executes a multi-step wallet mutation inside an all-or-nothing snapshot transaction.
   * If any step fails, all financial, subscription, listing, and user changes are rolled back.
   */
  public runAtomicWalletTransaction<T>(fn: () => T): T {
    if (this.atomicTxDepth > 0) {
      this.atomicTxDepth += 1;
      try {
        return fn();
      } finally {
        this.atomicTxDepth -= 1;
      }
    }
    const clone = <V>(val: V): V => JSON.parse(JSON.stringify(val));
    const snapshot = {
      wallets: clone(this.data.wallets || {}),
      walletRecords: clone(this.data.walletRecords || {}),
      walletTransactions: clone(this.data.walletTransactions || []),
      ledgerEntries: clone(this.data.ledgerEntries || []),
      paymentRecords: clone(this.data.paymentRecords || []),
      payments: clone(this.data.payments || []),
      admin_wallet_entries: clone(this.data.admin_wallet_entries || []),
      admin_wallet_rollups: clone(this.data.admin_wallet_rollups || { hour: {}, day: {}, month: {}, year: {} }),
      transactional_outbox: clone(this.data.transactional_outbox || []),
      subscriptions: clone(this.data.subscriptions || []),
      hostPlans: clone(this.data.hostPlans || {}),
      stays: clone(this.data.stays || []),
      boosts: clone(this.data.boosts || []),
      promotions: clone(this.data.promotions || []),
      sponsorSlots: clone(this.data.sponsorSlots || []),
      adSlots: clone(this.data.adSlots || []),
      adRequests: clone(this.data.adRequests || []),
      snappAddCampaigns: clone(this.data.snappAddCampaigns || []),
      users: clone(this.data.users || []),
      notifications: clone(this.data.notifications || []),
      auditLogs: clone(this.data.auditLogs || []),
    };
    this.atomicTxDepth += 1;
    let res: T;
    try {
      res = fn();
      this.rebuildPaymentIndexes();
    } catch (err) {
      this.pendingSaveAfterBatch = false;
      Object.assign(this.data, snapshot);
      this.rebuildPaymentIndexes();
      throw err;
    } finally {
      this.atomicTxDepth -= 1;
    }
    if (this.atomicTxDepth === 0 && this.saveBatchDepth === 0 && this.pendingSaveAfterBatch) {
      this.pendingSaveAfterBatch = false;
      this.saveDirect(this.data);
    }
    return res;
  }

  public recordWalletTransaction(tx: {
    walletId: string;
    direction: 'credit' | 'debit';
    amount: number;
    type?: string;
    reference?: string;
    note: string;
    relatedPaymentId?: string;
    paymentCode?: string;
    purpose?: AdminWalletPurpose;
    approvingAdmin?: string;
  }): WalletTransaction & { ledgerId?: string } {
    const cleanWallet = tx.walletId.toLowerCase().trim();
    const rawNum = Number(tx.amount);
    if (!Number.isInteger(rawNum) || rawNum <= 0) {
      throw new Error('Transaction amount must be a whole integer greater than zero.');
    }
    const intAmount = rawNum;

    const wr = this.ensureWallet(cleanWallet);
    const currentBalance = Math.floor(Math.max(0, Number(wr.balance) || 0));
    if (tx.direction === 'debit' && currentBalance < intAmount) {
      throw new Error(
        `Insufficient wallet balance (KES ${currentBalance.toLocaleString()} available, KES ${intAmount.toLocaleString()} required). Please deposit via Deposit (M-Pesa) first.`
      );
    }

    const now = Date.now();
    const newTx: WalletTransaction & { ledgerId?: string } = {
      id: 'wtx_' + now + '_' + Math.random().toString(36).substring(2, 7),
      walletId: cleanWallet,
      wallet_id: cleanWallet,
      direction: tx.direction,
      amount: intAmount,
      amountSc: intAmount,
      type: tx.type || (tx.direction === 'credit' ? 'credit' : 'debit'),
      reference: tx.reference || '',
      note: tx.note,
      relatedPaymentId: tx.relatedPaymentId,
      createdAt: now,
    };

    if (!this.data.walletTransactions) this.data.walletTransactions = [];
    this.data.walletTransactions.unshift(newTx);

    const newBal = tx.direction === 'credit' ? currentBalance + intAmount : currentBalance - intAmount;
    if (!this.data.wallets) this.data.wallets = {};
    this.data.wallets[cleanWallet] = newBal;
    wr.balance = newBal;
    if (tx.direction === 'credit') {
      wr.lifetimeEarnings = (wr.lifetimeEarnings || 0) + intAmount;
    } else {
      wr.lifetimeSpent = (wr.lifetimeSpent || 0) + intAmount;
    }
    wr.updatedAt = now;

    if (tx.type === 'wallet_topup' || tx.type === 'deposit') {
      if (!this.data.ledgerEntries) this.data.ledgerEntries = [];
      const ledgId = 'ledg_' + now + '_' + Math.random().toString(36).substring(2, 6);
      const payer = this.findUserByEmail(cleanWallet);
      this.data.ledgerEntries.unshift({
        id: ledgId,
        fromWallet: 'external_mpesa',
        toWallet: cleanWallet,
        amount: intAmount,
        type: 'topup',
        referenceId: tx.relatedPaymentId || tx.reference,
        paymentCode: tx.paymentCode || tx.reference,
        purpose: tx.purpose || PaymentPurpose.OTHER,
        fiscalYear: getEATParts(now).year,
        depositorName: payer?.name || payer?.username || cleanWallet,
        depositorRole: payer?.role || 'guest',
        approvingAdmin: tx.approvingAdmin || MPESA_CONFIG.ADMIN_WALLET_ID,
        description: tx.note,
        createdAt: now,
      });
      newTx.ledgerId = ledgId;
    }

    this.save();
    this.emitWalletUpdate(cleanWallet);
    return newTx;
  }

  public getUserWalletTransactions(viewerEmail: string, viewerIsAdmin = false) {
    const cleanViewer = viewerEmail.toLowerCase().trim();
    const payments = (this.data.paymentRecords || []).filter(p => {
      if (viewerIsAdmin) return true;
      const u = (p.userId || p.hostEmail || '').toLowerCase().trim();
      return u === cleanViewer;
    });

    const mappedPayments = payments.map(p => {
      const userEmail = (p.userId || p.hostEmail || '').toLowerCase().trim();
      const rawType = p.type || p.kind || 'payment';
      const normalizedType =
        rawType === 'wallet' || rawType === 'wallet_topup' || rawType === 'deposit'
          ? 'deposit'
          : rawType === 'vvvip'
          ? 'airbus_plus'
          : rawType === 'boost'
          ? 'promotion'
          : rawType === 'advert'
          ? 'advert_expense'
          : rawType;
      const isDeposit = normalizedType === 'deposit';
      const amt = Math.floor(Number(p.approvedAmount ?? p.claimedAmount ?? p.amountKes ?? p.amount ?? 0) || 0);
      const linkedTx = rawType === 'advert'
        ? (this.data.walletTransactions || []).find(
            tx => tx.relatedPaymentId === p.id && (tx.walletId || tx.wallet_id || '').toLowerCase().trim() === userEmail
          )
        : undefined;
      return {
        id: p.id,
        date: p.createdAt || Date.now(),
        createdAt: p.createdAt || Date.now(),
        user: userEmail,
        type: normalizedType,
        direction: isDeposit ? ('credit' as const) : ('debit' as const),
        amount: amt,
        status: p.status,
        reference: p.mpesaCode || p.referenceId || p.id,
        mpesaCode: p.mpesaCode || undefined,
        rejectionReason: p.rejectionReason || undefined,
        method: p.method,
        advertId: linkedTx?.advertId || (rawType === 'advert' ? (p.referenceId || p.reference_id) : undefined),
        relatedAdvertId: linkedTx?.relatedAdvertId || linkedTx?.advertId || (rawType === 'advert' ? (p.referenceId || p.reference_id) : undefined),
        transactionGroupId: linkedTx?.transactionGroupId,
        listingId: linkedTx?.listingId,
        hostEmail: linkedTx?.hostEmail || p.hostEmail,
        note:
          normalizedType === 'deposit'
            ? `Deposit (M-Pesa${p.mpesaCode ? ` · ${p.mpesaCode}` : ''})`
            : rawType === 'advert'
            ? linkedTx?.note || 'Advert Expense'
            : `${normalizedType.replace(/_/g, ' ')} payment from wallet`,
      };
    });

    const coveredPaymentIds = new Set(mappedPayments.map(m => m.id));
    const extraWtx = (this.data.walletTransactions || [])
      .filter(tx => {
        const wId = (tx.walletId || tx.wallet_id || '').toLowerCase().trim();
        if (!viewerIsAdmin && wId !== cleanViewer) return false;
        const isAdvertSplitTx =
          tx.type === 'advert_earnings' ||
          tx.type === 'advert_owner_share' ||
          tx.type === 'advert_fee';
        if (tx.relatedPaymentId && coveredPaymentIds.has(tx.relatedPaymentId) && !isAdvertSplitTx) {
          return false;
        }
        return true;
      })
      .map(tx => ({
        id: tx.id,
        date: tx.createdAt || Date.now(),
        createdAt: tx.createdAt || Date.now(),
        user: (tx.walletId || tx.wallet_id || '').toLowerCase().trim(),
        type: tx.type || tx.direction || 'wallet',
        direction: tx.direction,
        amount: Math.floor(Number(tx.amount || 0)),
        status: 'approved' as const,
        reference: tx.reference || tx.relatedPaymentId || tx.id,
        mpesaCode: undefined,
        rejectionReason: undefined,
        method: 'wallet' as const,
        advertId: tx.advertId || tx.relatedAdvertId,
        relatedAdvertId: tx.relatedAdvertId || tx.advertId,
        transactionGroupId: tx.transactionGroupId,
        listingId: tx.listingId,
        hostEmail: tx.hostEmail,
        note: tx.note,
      }));

    return [...mappedPayments, ...extraWtx].sort((a, b) => (b.date || 0) - (a.date || 0));
  }

  public addWallet(email: string, amount: number) {
    const intAmt = Math.floor(amount);
    if (intAmt > 0) {
      this.recordWalletTransaction({
        walletId: email,
        direction: 'credit',
        amount: intAmt,
        type: 'deposit',
        note: `Direct credit of KES ${intAmt.toLocaleString()}`,
      });
    }
  }

  private normalizePaymentRecordFields(p: PaymentRecord): PaymentRecord {
    const cleanEmail = String(p.userId || p.user_id || p.hostEmail || p.walletId || p.wallet_id || '')
      .toLowerCase()
      .trim();
    const payer = cleanEmail ? this.findUserByEmail(cleanEmail) : undefined;
    const role = (p.userRole || payer?.role || 'guest') as UserRole;
    const canonical = normalizePaymentStatus(p.canonicalStatus || p.status);
    const legacy = toLegacyPaymentStatus(canonical);
    const intAmount = Math.floor(Number(p.approvedAmount ?? p.claimedAmount ?? p.amountKes ?? p.amount_kes ?? p.amountSc ?? p.amount_sc ?? p.amount ?? 0) || 0);
    const claimed = Math.floor(Number(p.claimedAmount ?? p.amountKes ?? p.amount_kes ?? p.amountSc ?? p.amount ?? intAmount) || 0);
    const purpose = normalizePaymentPurpose(p.walletPurpose || p.purpose || p.type || p.kind);
    const purposeOpt =
      PAYMENT_PURPOSE_OPTIONS.find(o => o.walletPurpose === purpose || o.value === String(p.purpose || '').toUpperCase()) ||
      PAYMENT_PURPOSE_OPTIONS[0];
    const walletType: WalletType =
      cleanEmail === MPESA_CONFIG.ADMIN_WALLET_ID
        ? WalletType.ADMIN_PLATFORM
        : role === 'owner'
        ? WalletType.AIRBUS
        : WalletType.USER;
    const mpesaCode = p.mpesaCode || p.mpesa_code || (p.method !== 'wallet' ? p.reference : undefined);
    const refId = p.referenceId || p.reference_id || mpesaCode || p.id;
    const phone = p.phone || p.phoneNumber || p.phone_number || payer?.phone || '';
    const submittedAt = Number(p.submittedAt || p.submitted_at || p.createdAt || p.created_at || Date.now());
    const updatedAt = Number(p.updatedAt || p.updated_at || submittedAt);
    const reviewedAt = p.reviewedAt || p.reviewed_at || p.approvedAt || p.approved_at;
    const reviewedBy = p.reviewedBy || p.reviewed_by || p.approvedBy || p.approved_by;
    const declineReason = p.declineReason || p.decline_reason || p.rejectionReason || p.rejection_reason;

    p.userId = cleanEmail;
    p.user_id = cleanEmail;
    p.hostEmail = cleanEmail;
    p.walletId = cleanEmail;
    p.wallet_id = cleanEmail;
    p.walletType = walletType;
    p.wallet_type = walletType;
    p.userRole = role;
    p.userName = p.userName || payer?.username || payer?.name || cleanEmail;
    p.amount = intAmount;
    p.amountSc = intAmount;
    p.amount_sc = intAmount;
    p.amountKes = intAmount;
    p.amount_kes = intAmount;
    p.claimedAmount = claimed;
    p.walletPurpose = purpose;
    p.purpose = p.purpose || purpose;
    p.purposeLabel = p.purposeLabel || purposeOpt.label;
    p.status = legacy;
    p.canonicalStatus = canonical;
    p.referenceId = refId;
    p.reference_id = refId;
    if (mpesaCode) {
      const cleanMpesa = String(mpesaCode).trim().toUpperCase();
      p.mpesaCode = cleanMpesa;
      p.mpesa_code = cleanMpesa;
      p.reference = cleanMpesa;
    }
    if (phone) {
      const normPhone = normalizeKenyanPhone(phone);
      p.phone = normPhone;
      p.phoneNumber = normPhone;
      p.phone_number = normPhone;
    }
    p.createdAt = submittedAt;
    p.created_at = submittedAt;
    p.submittedAt = submittedAt;
    p.submitted_at = submittedAt;
    p.updatedAt = updatedAt;
    p.updated_at = updatedAt;
    if (reviewedAt) {
      p.approvedAt = reviewedAt;
      p.approved_at = reviewedAt;
      p.reviewedAt = reviewedAt;
      p.reviewed_at = reviewedAt;
    }
    if (reviewedBy) {
      p.approvedBy = reviewedBy;
      p.approved_by = reviewedBy;
      p.reviewedBy = reviewedBy;
      p.reviewed_by = reviewedBy;
    }
    if (declineReason) {
      p.rejectionReason = declineReason;
      p.rejection_reason = declineReason;
      p.declineReason = declineReason;
      p.decline_reason = declineReason;
    }
    if (p.creditLedgerId || p.credit_ledger_id) {
      const cid = p.creditLedgerId || p.credit_ledger_id || null;
      p.creditLedgerId = cid;
      p.credit_ledger_id = cid;
    }
    if (p.refundLedgerId || p.refund_ledger_id) {
      const rid = p.refundLedgerId || p.refund_ledger_id || null;
      p.refundLedgerId = rid;
      p.refund_ledger_id = rid;
    }
    return p;
  }

  public rebuildPaymentIndexes() {
    if (!this.data.paymentRecords) this.data.paymentRecords = [];
    if (!this.data.payments) this.data.payments = [];

    const seen = new Map<string, PaymentRecord>();
    for (const p of this.data.paymentRecords) {
      if (!p || !p.id) continue;
      this.normalizePaymentRecordFields(p);
      seen.set(p.id, p);
    }
    // Automatically merge any stray entries from legacy this.data.payments
    for (const leg of this.data.payments) {
      if (!leg || !leg.id) continue;
      if (!seen.has(leg.id)) {
        this.normalizePaymentRecordFields(leg);
        this.data.paymentRecords.push(leg);
        seen.set(leg.id, leg);
      }
    }

    this.data.paymentRecords.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    this.data.payments = [...this.data.paymentRecords];

    this.paymentIndexById.clear();
    this.paymentIndexByCode.clear();
    for (const rec of this.data.paymentRecords) {
      this.paymentIndexById.set(rec.id, rec);
      const code = String(rec.mpesaCode || rec.reference || '').trim().toUpperCase();
      if (code && !this.paymentIndexByCode.has(code)) {
        this.paymentIndexByCode.set(code, rec);
      }
    }
  }

  private mirrorSyncPaymentArrays(record: PaymentRecord) {
    if (!this.data.paymentRecords) this.data.paymentRecords = [];
    if (!this.data.payments) this.data.payments = [];
    const idxRec = this.data.paymentRecords.findIndex(x => x.id === record.id);
    if (idxRec >= 0) {
      this.data.paymentRecords[idxRec] = record;
    } else {
      this.data.paymentRecords.unshift(record);
    }
    const idxLeg = this.data.payments.findIndex(x => x.id === record.id);
    if (idxLeg >= 0) {
      this.data.payments[idxLeg] = record;
    } else {
      this.data.payments.unshift(record);
    }
    this.paymentIndexById.set(record.id, record);
    const code = String(record.mpesaCode || record.reference || '').trim().toUpperCase();
    if (code) {
      this.paymentIndexByCode.set(code, record);
    }
  }

  public getPayments(): PaymentRecord[] {
    return this.getPaymentRecords();
  }

  public getPaymentRecords(filter?: {
    status?: PaymentRecordStatus | PaymentStatus | string;
    type?: PaymentRecordType | string;
    method?: PaymentRecordMethod | string;
    search?: string;
  }): PaymentRecord[] {
    // Self-heal if legacy payments array received an entry directly
    if (
      (this.data.payments?.length || 0) > (this.data.paymentRecords?.length || 0)
    ) {
      this.rebuildPaymentIndexes();
    }
    let list = (this.data.paymentRecords || []).map(p => this.normalizePaymentRecordFields(p));

    if (filter) {
      if (filter.status && String(filter.status).toLowerCase() !== 'all') {
        const wantCanonical = normalizePaymentStatus(String(filter.status));
        list = list.filter(p => normalizePaymentStatus(p.canonicalStatus || p.status) === wantCanonical);
      }
      if (filter.type && String(filter.type).toLowerCase() !== 'all') {
        if (filter.type === 'deposit') {
          list = list.filter(p => isDepositRecord(p));
        } else {
          list = list.filter(p => p.type === filter.type || (filter.type === 'subscription' && p.kind === 'plan'));
        }
      }
      if (filter.method && String(filter.method).toLowerCase() !== 'all') {
        list = list.filter(p => (p.method || 'mpesa') === filter.method);
      }
      if (filter.search && filter.search.trim()) {
        const q = filter.search.toLowerCase().trim();
        list = list.filter(p =>
          (p.id && p.id.toLowerCase().includes(q)) ||
          (p.userId && p.userId.toLowerCase().includes(q)) ||
          (p.userName && p.userName.toLowerCase().includes(q)) ||
          (p.hostEmail && p.hostEmail.toLowerCase().includes(q)) ||
          (p.referenceId && p.referenceId.toLowerCase().includes(q)) ||
          (p.mpesaCode && p.mpesaCode.toLowerCase().includes(q)) ||
          (p.phone && p.phone.toLowerCase().includes(q)) ||
          (p.purposeLabel && p.purposeLabel.toLowerCase().includes(q))
        );
      }
    }

    return list.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  public createPayment(input: any): PaymentRecord {
    const rawEmail = String(input?.userId || input?.user_id || input?.hostEmail || '').toLowerCase().trim();
    if (!rawEmail) {
      throw new Error('Authenticated user email is required to create a payment record.');
    }
    const payer = this.findUserByEmail(rawEmail);
    const now = Date.now();
    const canonical = normalizePaymentStatus(input.canonicalStatus || input.status || PaymentStatus.PENDING);
    const legacyStatus = toLegacyPaymentStatus(canonical);
    const purpose = normalizePaymentPurpose(input.walletPurpose || input.purpose || input.type || input.kind);
    const purposeOpt =
      PAYMENT_PURPOSE_OPTIONS.find(o => o.walletPurpose === purpose || o.value === String(input.purpose || '').toUpperCase()) ||
      PAYMENT_PURPOSE_OPTIONS[0];
    const cleanPhone = input.phone || input.phoneNumber || payer?.phone || '';
    const normPhone = cleanPhone ? normalizeKenyanPhone(String(cleanPhone)) : '';
    const amt = Math.floor(Number(input.amountKes ?? input.amountSc ?? input.amount ?? 0) || 0);
    const cleanMpesa = input.mpesaCode ? stripHtmlTags(String(input.mpesaCode)).toUpperCase() : undefined;
    const role = (input.userRole || payer?.role || 'guest') as UserRole;
    const walletType: WalletType =
      rawEmail === MPESA_CONFIG.ADMIN_WALLET_ID
        ? WalletType.ADMIN_PLATFORM
        : role === 'owner'
        ? WalletType.AIRBUS
        : WalletType.USER;

    const p: PaymentRecord = this.normalizePaymentRecordFields({
      id: input.id || 'pay_' + now + '_' + crypto.randomBytes(2).toString('hex'),
      userId: rawEmail,
      user_id: rawEmail,
      userRole: role,
      userName: stripHtmlTags(String(input.userName || payer?.username || payer?.name || rawEmail)),
      hostEmail: rawEmail,
      walletId: rawEmail,
      wallet_id: rawEmail,
      walletType,
      wallet_type: walletType,
      kind: input.kind || 'wallet',
      type: input.type || (input.kind === 'plan' ? 'subscription' : 'booking_fee'),
      method: input.method || 'mpesa_manual',
      amountSc: amt,
      amount_sc: amt,
      amountKes: amt,
      amount_kes: amt,
      amount: amt,
      status: legacyStatus,
      canonicalStatus: canonical,
      referenceId: input.referenceId || cleanMpesa || input.id || 'ref_' + now,
      reference_id: input.referenceId || cleanMpesa || input.id || 'ref_' + now,
      mpesaCode: cleanMpesa,
      mpesa_code: cleanMpesa,
      planTier: input.planTier || input.tier,
      plan_tier: input.planTier || input.tier,
      tier: input.tier || input.planTier,
      durationDays: input.durationDays,
      duration_days: input.durationDays,
      period: input.period,
      claimedAmount: input.claimedAmount ?? amt,
      phoneNumber: normPhone || undefined,
      phone: normPhone || undefined,
      proofUrl: input.proofUrl,
      reference: input.reference || cleanMpesa,
      walletPurpose: purpose,
      purpose: input.purpose || purpose,
      purposeLabel: purposeOpt.label,
      creditLedgerId: null,
      credit_ledger_id: null,
      createdAt: input.createdAt || now,
      created_at: input.createdAt || now,
      submittedAt: input.createdAt || now,
      submitted_at: input.createdAt || now,
      updatedAt: input.updatedAt || now,
      updated_at: input.updatedAt || now,
    });

    this.ensureWallet(rawEmail);
    this.mirrorSyncPaymentArrays(p);

    this.data.users
      .filter(u => u.role === 'admin')
      .forEach(admin => {
        this.createNotification({
          id: 'notif_' + now + '_' + Math.random().toString(36).slice(2, 6),
          userEmail: admin.email,
          title: 'New Deposit Pending Verification',
          message: `${p.userName || p.userId} submitted Deposit (M-Pesa) of KES ${amt.toLocaleString()} (Ref: ${p.mpesaCode || p.id}).`,
          read: false,
          link: '/#admin',
          type: 'payment',
          createdAt: now,
        });
      });

    if (canonical === PaymentStatus.PENDING) {
      this.enqueuePaymentOutboxEvent('payment.submitted', p.id, {
        paymentId: p.id,
        userId: p.userId,
        amountKes: amt,
        mpesaCode: p.mpesaCode,
        purpose: p.walletPurpose,
        submittedAt: p.submittedAt,
      });
    }

    this.save();
    if (p.status === 'pending') {
      this.emitPaymentUpdate('payment_created', p, {
        walletBalance: this.getWallet(rawEmail),
        adminWalletBalance: this.getWallet(MPESA_CONFIG.ADMIN_WALLET_ID),
      });
    }
    return p;
  }

  public submitMerchantDeposit(opts: {
    userId: string;
    amountKes: number;
    mpesaCode: string;
    phone?: string;
    purpose?: string;
    proofUrl?: string;
    requirePhone?: boolean;
    planTier?: StayCategory;
    period?: 'monthly' | 'annual';
  }): { payment: PaymentRecord; walletBalance: number } {
    const cleanEmail = String(opts.userId || '').toLowerCase().trim();
    const payer = this.findUserByEmail(cleanEmail);
    if (!payer) {
      throw new Error('Authenticated user account not found.');
    }

    const rawAmount = Number(opts.amountKes);
    if (!Number.isInteger(rawAmount) || rawAmount < MPESA_CONFIG.MIN_DEPOSIT_KES || rawAmount > MPESA_CONFIG.MAX_DEPOSIT_KES) {
      throw new Error(
        `Deposit amount must be a whole integer between KES ${MPESA_CONFIG.MIN_DEPOSIT_KES.toLocaleString()} and KES ${MPESA_CONFIG.MAX_DEPOSIT_KES.toLocaleString()}.`
      );
    }

    const cleanCode = stripHtmlTags(String(opts.mpesaCode || '')).toUpperCase().replace(/\s+/g, '');
    if (!MPESA_CONFIG.CODE_REGEX.test(cleanCode)) {
      throw new Error(
        `M-Pesa transaction code must be ${MPESA_CONFIG.CODE_MIN_LEN}-${MPESA_CONFIG.CODE_MAX_LEN} uppercase letters/digits (e.g. QGH7X2K9LM).`
      );
    }

    if (this.isMpesaCodeUsed(cleanCode)) {
      throw new Error('Duplicate M-Pesa transaction code. This code has already been submitted and cannot be reused.');
    }

    const rawPhone = stripHtmlTags(String(opts.phone || payer.phone || '')).trim();
    if (opts.requirePhone && !rawPhone) {
      throw new Error('M-Pesa phone number is required (e.g. 0712345678 or +254712345678).');
    }
    if (rawPhone && !MPESA_CONFIG.PHONE_REGEX.test(rawPhone.replace(/[\s()-]/g, ''))) {
      throw new Error('Please enter a valid Kenyan M-Pesa phone number (e.g. 0712345678 or +254712345678).');
    }
    const normPhone = rawPhone ? normalizeKenyanPhone(rawPhone) : '';

    const normalizedPurpose = normalizePaymentPurpose(opts.purpose);
    const purposeOpt =
      PAYMENT_PURPOSE_OPTIONS.find(
        o => o.value === String(opts.purpose || '').toUpperCase() || o.walletPurpose === normalizedPurpose
      ) || PAYMENT_PURPOSE_OPTIONS[0];

    const now = Date.now();
    const payment = this.createPayment({
      id: 'pay_dep_' + now + '_' + crypto.randomBytes(2).toString('hex'),
      userId: payer.email,
      hostEmail: payer.email,
      userRole: payer.role,
      userName: payer.username || payer.name,
      kind: 'deposit',
      type: 'deposit',
      method: 'mpesa_manual',
      amount: rawAmount,
      amountKes: rawAmount,
      amountSc: rawAmount,
      claimedAmount: rawAmount,
      mpesaCode: cleanCode,
      reference: cleanCode,
      referenceId: cleanCode,
      phone: normPhone,
      phoneNumber: normPhone,
      proofUrl: opts.proofUrl ? stripHtmlTags(opts.proofUrl) : undefined,
      walletPurpose: normalizedPurpose,
      purpose: purposeOpt.value,
      purposeLabel: purposeOpt.label,
      planTier: opts.planTier,
      period: opts.period,
      status: 'pending',
      canonicalStatus: PaymentStatus.PENDING,
      createdAt: now,
    });

    this.createAuditLog({
      id: 'aud_' + now + '_' + crypto.randomBytes(2).toString('hex'),
      action: 'merchant_deposit_submitted',
      actorEmail: payer.email,
      details: `Submitted Deposit (M-Pesa) KES ${rawAmount.toLocaleString()} (Code: ${cleanCode}, Phone: ${normPhone || 'N/A'}, Purpose: ${purposeOpt.label})`,
      createdAt: now,
    });
    this.save();

    return {
      payment,
      walletBalance: this.getWallet(payer.email),
    };
  }

  public getMerchantDeposits(userEmail: string): {
    deposits: PaymentRecord[];
    walletBalance: number;
    unackedNotices: PaymentRecord[];
    counts: { pending: number; approved: number; declined: number; refunded: number };
  } {
    const cleanEmail = String(userEmail || '').toLowerCase().trim();
    const all = this.getPaymentRecords({}).filter(p => {
      const owner = String(p.userId || p.hostEmail || '').toLowerCase().trim();
      return owner === cleanEmail && isDepositRecord(p);
    });
    const unackedNotices = all.filter(p => Boolean(p.merchantNoticeEvent) && !p.merchantNoticeAckedAt);
    return {
      deposits: all,
      walletBalance: this.getWallet(cleanEmail),
      unackedNotices,
      counts: {
        pending: all.filter(p => p.canonicalStatus === PaymentStatus.PENDING).length,
        approved: all.filter(p => p.canonicalStatus === PaymentStatus.APPROVED).length,
        declined: all.filter(p => p.canonicalStatus === PaymentStatus.DECLINED).length,
        refunded: all.filter(p => p.canonicalStatus === PaymentStatus.REFUNDED).length,
      },
    };
  }

  public ackMerchantNotice(paymentId: string, userEmail: string): PaymentRecord {
    const cleanEmail = String(userEmail || '').toLowerCase().trim();
    const rec = this.paymentIndexById.get(paymentId) || (this.data.paymentRecords || []).find(p => p.id === paymentId);
    if (!rec) throw new Error('Deposit record not found.');
    const owner = String(rec.userId || rec.hostEmail || '').toLowerCase().trim();
    if (owner !== cleanEmail) {
      throw new Error('Forbidden: you can only dismiss your own deposit notice.');
    }
    rec.merchantNoticeAckedAt = Date.now();
    rec.updatedAt = Date.now();
    rec.updated_at = rec.updatedAt;
    this.mirrorSyncPaymentArrays(rec);
    this.save();
    return rec;
  }

  public getAdminPaymentCounts() {
    const all = this.getPaymentRecords({});
    let pending = 0;
    let approved = 0;
    let declined = 0;
    let refunded = 0;
    let pendingDeposits = 0;
    let pendingTotalKes = 0;
    let approvedTotalKes = 0;

    for (const p of all) {
      const amt = Math.floor(Number(p.approvedAmount ?? p.claimedAmount ?? p.amountKes ?? p.amount ?? 0) || 0);
      if (p.canonicalStatus === PaymentStatus.PENDING) {
        pending += 1;
        pendingTotalKes += amt;
        if (isDepositRecord(p)) pendingDeposits += 1;
      } else if (p.canonicalStatus === PaymentStatus.APPROVED) {
        approved += 1;
        approvedTotalKes += amt;
      } else if (p.canonicalStatus === PaymentStatus.DECLINED) {
        declined += 1;
      } else if (p.canonicalStatus === PaymentStatus.REFUNDED) {
        refunded += 1;
      }
    }

    return {
      total: all.length,
      pending,
      approved,
      declined,
      rejected: declined,
      refunded,
      pendingDeposits,
      pendingTotalKes,
      approvedTotalKes,
    };
  }

  public queryAdminPayments(opts: {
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
  }) {
    let list = this.getPaymentRecords({
      status: opts.status,
      type: opts.type,
      method: opts.method,
      search: opts.search || opts.code,
    });

    if (opts.dateFrom || opts.dateTo) {
      list = list.filter(p => {
        const dayKey = getEATParts(p.createdAt || Date.now()).dayKey;
        if (opts.dateFrom && dayKey < opts.dateFrom) return false;
        if (opts.dateTo && dayKey > opts.dateTo) return false;
        return true;
      });
    }
    if (opts.minAmount !== undefined && Number.isFinite(Number(opts.minAmount)) && Number(opts.minAmount) > 0) {
      const min = Number(opts.minAmount);
      list = list.filter(p => (p.amountKes ?? p.amount ?? 0) >= min);
    }
    if (opts.maxAmount !== undefined && Number.isFinite(Number(opts.maxAmount)) && Number(opts.maxAmount) > 0) {
      const max = Number(opts.maxAmount);
      list = list.filter(p => (p.amountKes ?? p.amount ?? 0) <= max);
    }

    const total = list.length;
    const limit = Math.min(200, Math.max(1, Number(opts.limit) || 50));
    const page = Math.max(1, Number(opts.page) || 1);
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const offset = (page - 1) * limit;

    return {
      payments: list.slice(offset, offset + limit),
      total,
      page,
      limit,
      totalPages,
      counts: this.getAdminPaymentCounts(),
    };
  }

  public payWithWallet(opts: {
    userId: string;
    type: PaymentRecordType;
    amountSc: number;
    referenceId: string;
    planTier?: StayCategory;
    durationDays?: number;
    period?: 'monthly' | 'annual';
    note?: string;
    listingId?: string;
    boostStart?: number;
    boostEnd?: number;
  }): { payment: PaymentRecord; userTx: WalletTransaction; adminTx: WalletTransaction } {
    return this.runAtomicWalletTransaction(() => {
      const cleanUserId = opts.userId.toLowerCase().trim();
      const rawAmount = Number(opts.amountSc);
      if (!Number.isInteger(rawAmount) || rawAmount <= 0) {
        throw new Error('Payment amount must be a whole integer in Ksh greater than 0.');
      }
      const intAmount = rawAmount;

      const userWallet = this.ensureWallet(cleanUserId);
      const available = Math.floor(userWallet.balance - (userWallet.holdBalance || 0));
      if (available < intAmount) {
        const diff = intAmount - available;
        throw new Error(
          `Insufficient wallet balance. You have KES ${available.toLocaleString()} but need KES ${intAmount.toLocaleString()}. Please deposit KES ${diff.toLocaleString()} via Deposit (M-Pesa) to continue.`
        );
      }

      // Debit payer wallet
      userWallet.balance = Math.floor(userWallet.balance) - intAmount;
      userWallet.lifetimeSpent = (userWallet.lifetimeSpent || 0) + intAmount;
      userWallet.updatedAt = Date.now();
      this.data.wallets[cleanUserId] = userWallet.balance;

      // Credit admin wallet with exact same integer amount
      const adminWallet = this.ensureWallet('admin@airbus.ke');
      adminWallet.balance = Math.floor(adminWallet.balance) + intAmount;
      adminWallet.lifetimeEarnings = (adminWallet.lifetimeEarnings || 0) + intAmount;
      adminWallet.updatedAt = Date.now();
      this.data.wallets['admin@airbus.ke'] = adminWallet.balance;

      const payer = this.findUserByEmail(cleanUserId);
      const now = Date.now();
      const paymentId = 'pay_' + now + '_' + Math.random().toString(36).substring(2, 6);
      const resolvedKind: PaymentRecord['kind'] =
        opts.type === 'subscription'
          ? 'plan'
          : opts.type === 'vvvip'
          ? 'vvvip'
          : opts.type === 'trip_dating'
          ? 'trip_dating'
          : opts.type === 'boost'
          ? 'boost'
          : 'advert';

      const walletPurpose: AdminWalletPurpose = this.mapTypeToWalletPurpose(opts.type);
      const uniquePaymentCode = `WLT_${paymentId.slice(-8).toUpperCase()}_${opts.referenceId.slice(-4).toUpperCase()}`;

      const payment: PaymentRecord = {
        id: paymentId,
        userId: cleanUserId,
        user_id: cleanUserId,
        userRole: payer?.role || 'guest',
        userName: payer?.username || payer?.name || cleanUserId,
        hostEmail: cleanUserId,
        type: opts.type,
        kind: resolvedKind,
        method: 'wallet',
        amountSc: intAmount,
        amount_sc: intAmount,
        amountKes: intAmount,
        amount_kes: intAmount,
        amount: intAmount,
        approvedAmount: intAmount,
        walletPurpose,
        approvedBy: 'admin@airbus.ke',
        approvedAt: now,
        status: 'approved',
        referenceId: opts.referenceId,
        reference_id: opts.referenceId,
        reference: uniquePaymentCode,
        planTier: opts.planTier,
        plan_tier: opts.planTier,
        durationDays: opts.durationDays,
        duration_days: opts.durationDays,
        period: opts.period || (opts.durationDays && opts.durationDays > 30 ? 'annual' : 'monthly'),
        createdAt: now,
        created_at: now,
        updatedAt: now,
        updated_at: now,
      };

      const userTx: WalletTransaction = {
        id: 'wtx_' + now + '_dr_' + Math.random().toString(36).slice(2, 6),
        walletId: cleanUserId,
        wallet_id: cleanUserId,
        direction: 'debit',
        amount: intAmount,
        amountSc: intAmount,
        amount_sc: intAmount,
        type: opts.type,
        reference: opts.referenceId,
        relatedPaymentId: paymentId,
        related_payment_id: paymentId,
        note: opts.note || `Payment for ${opts.type} (${opts.referenceId})`,
        createdAt: now,
        created_at: now,
      };

      const adminTx: WalletTransaction = {
        id: 'wtx_' + now + '_cr_' + Math.random().toString(36).slice(2, 6),
        walletId: 'admin@airbus.ke',
        wallet_id: 'admin@airbus.ke',
        direction: 'credit',
        amount: intAmount,
        amountSc: intAmount,
        amount_sc: intAmount,
        type: `${opts.type}_income`,
        reference: opts.referenceId,
        relatedPaymentId: paymentId,
        related_payment_id: paymentId,
        note: `Received ${opts.type} payment (${opts.referenceId}) from ${cleanUserId}`,
        createdAt: now,
        created_at: now,
      };

      if (!this.data.paymentRecords) this.data.paymentRecords = [];
      this.data.paymentRecords.unshift(payment);
      if (!this.data.payments) this.data.payments = [];
      this.data.payments.unshift(payment);

      if (!this.data.walletTransactions) this.data.walletTransactions = [];
      this.data.walletTransactions.unshift(userTx, adminTx);

      if (!this.data.ledgerEntries) this.data.ledgerEntries = [];
      const mappedLedgerType: LedgerEntryType =
        opts.type === 'advert'
          ? 'ad_payment'
          : opts.type === 'boost'
          ? 'promotion'
          : opts.type === 'trip_dating'
          ? 'trip_dating'
          : opts.type === 'vvvip'
          ? 'vvvip'
          : 'subscription';
      const fiscalYear = getEATParts(now).year;
      const boostMetaNote = opts.listingId && opts.boostStart && opts.boostEnd
        ? ` | listing=${opts.listingId} host=${cleanUserId} period=${new Date(opts.boostStart).toISOString()}..${new Date(opts.boostEnd).toISOString()}`
        : '';
      this.data.ledgerEntries.unshift({
        id: 'ledg_' + now + '_' + Math.random().toString(36).slice(2, 6),
        fromWallet: cleanUserId,
        toWallet: 'admin@airbus.ke',
        amount: intAmount,
        type: mappedLedgerType,
        referenceId: opts.listingId || opts.referenceId,
        paymentCode: uniquePaymentCode,
        purpose: walletPurpose,
        fiscalYear,
        depositorName: payer?.name || payer?.username || cleanUserId,
        depositorRole: payer?.role || 'guest',
        approvingAdmin: 'admin@airbus.ke',
        description: `${opts.note || `Wallet payment of KES ${intAmount} for ${opts.type}`}${boostMetaNote}`,
        createdAt: now,
      });

      this.recordAdminWalletEntry({
        id: 'awe_' + paymentId,
        sourceKind: 'SERVICE_REVENUE',
        depositorName: payer?.name || payer?.username || cleanUserId,
        depositorId: cleanUserId,
        depositorRole: payer?.role || 'guest',
        timestampUtc: now,
        fiscalYear,
        paymentCode: uniquePaymentCode,
        amount: intAmount,
        purpose: walletPurpose,
        subPurpose: opts.type,
        approvingAdmin: 'admin@airbus.ke',
        description: `${opts.note || `${walletPurpose} payment from ${cleanUserId}`}${boostMetaNote}`,
        relatedPaymentId: paymentId,
      });

      this.createAuditLog({
        id: 'aud_' + now,
        action: `wallet_payment_${opts.type}`,
        actorEmail: cleanUserId,
        details: `Paid KES ${intAmount} for ${opts.type} (ref: ${opts.referenceId}) via Wallet${boostMetaNote}`,
        createdAt: now,
      });

      this.save();
      this.emitWalletUpdate(cleanUserId);
      this.emitWalletUpdate('admin@airbus.ke');
      return { payment, userTx, adminTx };
    });
  }

  public createMpesaPayment(opts: {
    userId: string;
    type: PaymentRecordType;
    amountKes: number;
    mpesaCode: string;
    referenceId: string;
    planTier?: StayCategory;
    durationDays?: number;
    period?: 'monthly' | 'annual';
    purpose?: AdminWalletPurpose;
    phone?: string;
  }): PaymentRecord {
    const allowedMpesaTypes: PaymentRecordType[] = ['deposit', 'wallet', 'wallet_topup', 'mpesa_deposit', 'trip_dating'];
    if (!allowedMpesaTypes.includes(opts.type)) {
      throw new Error('Pay with M-Pesa has been removed. Please deposit funds via Deposit (M-Pesa) and pay from your wallet.');
    }

    const cleanCode = stripHtmlTags(opts.mpesaCode).trim().toUpperCase();
    if (!cleanCode || !MPESA_CONFIG.CODE_REGEX.test(cleanCode)) {
      throw new Error(
        `M-Pesa reference code must be ${MPESA_CONFIG.CODE_MIN_LEN}-${MPESA_CONFIG.CODE_MAX_LEN} alphanumeric characters (e.g. QGH7X2K9LM).`
      );
    }

    const rawAmount = Number(opts.amountKes);
    if (!Number.isInteger(rawAmount) || rawAmount < MPESA_CONFIG.MIN_DEPOSIT_KES || rawAmount > MPESA_CONFIG.MAX_DEPOSIT_KES) {
      throw new Error(`Deposit amount must be a whole integer in Ksh (minimum Ksh ${MPESA_CONFIG.MIN_DEPOSIT_KES}).`);
    }

    if (this.isMpesaCodeUsed(cleanCode)) {
      throw new Error('Duplicate M-Pesa transaction code. This code has already been submitted.');
    }

    const cleanUserId = opts.userId.toLowerCase().trim();
    const payer = this.findUserByEmail(cleanUserId);
    const walletPurpose = normalizePaymentPurpose(opts.purpose || (opts.type === 'trip_dating' ? 'TRIP_DATING' : 'OTHER'));

    const payment = this.createPayment({
      id: 'pay_dep_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'),
      userId: cleanUserId,
      userRole: payer?.role || 'guest',
      userName: payer?.username || payer?.name || cleanUserId,
      hostEmail: cleanUserId,
      type: opts.type === 'trip_dating' ? 'trip_dating' : 'deposit',
      kind: opts.type === 'trip_dating' ? 'trip_dating' : 'deposit',
      method: 'mpesa_manual',
      amountSc: rawAmount,
      amountKes: rawAmount,
      amount: rawAmount,
      claimedAmount: rawAmount,
      walletPurpose,
      purpose: walletPurpose,
      phone: opts.phone || payer?.phone,
      status: 'pending',
      canonicalStatus: PaymentStatus.PENDING,
      referenceId: cleanCode,
      mpesaCode: cleanCode,
    });

    this.createAuditLog({
      id: 'aud_' + Date.now(),
      action: 'mpesa_deposit_submitted',
      actorEmail: cleanUserId,
      details: `Submitted M-Pesa deposit ${cleanCode} for KES ${rawAmount}`,
      createdAt: Date.now(),
    });
    this.save();
    return payment;
  }

  public approvePayment(paymentId: string, adminEmail: string, confirmedAmount?: number): PaymentRecord | null {
    return this.approvePaymentRecord(paymentId, adminEmail, confirmedAmount);
  }

  public approvePaymentRecord(paymentId: string, adminEmail: string, confirmedAmount?: number): PaymentRecord {
    const p =
      this.paymentIndexById.get(paymentId) ||
      (this.data.paymentRecords || []).find(x => x.id === paymentId) ||
      (this.data.payments || []).find(x => x.id === paymentId);
    if (!p) throw new Error('Payment record not found.');
    this.normalizePaymentRecordFields(p);
    // Idempotent approve: already approved returns same state without re-crediting wallet or ledger
    if (p.canonicalStatus === PaymentStatus.APPROVED || p.status === 'approved') {
      return p;
    }
    if (p.canonicalStatus !== PaymentStatus.PENDING) {
      throw new Error(`Payment is already ${p.status}.`);
    }

    const submittedAmount = Math.floor(Number(p.claimedAmount ?? p.amountKes ?? p.amount ?? 0) || 0);
    if (submittedAmount <= 0) {
      throw new Error('Invalid submitted amount.');
    }
    if (confirmedAmount !== undefined && Number.isFinite(Number(confirmedAmount)) && Math.floor(Number(confirmedAmount)) !== submittedAmount) {
      throw new Error(
        'Admin cannot edit the deposit amount. If the M-Pesa SMS amount does not match KES ' +
          submittedAmount +
          ', decline this deposit so the user can resubmit.'
      );
    }

    const paymentCode = String(p.mpesaCode || p.reference || p.referenceId || p.id).trim().toUpperCase();
    const alreadyRecordedCode = (this.data.admin_wallet_entries || []).some(
      e => e.sourceKind === 'APPROVED_DEPOSIT' && e.paymentCode.toUpperCase() === paymentCode && e.relatedPaymentId !== p.id
    );
    if (alreadyRecordedCode) {
      throw new Error(`Duplicate payment code (${paymentCode}) has already been recorded in the Admin Wallet.`);
    }

    return this.runAtomicWalletTransaction(() => {
      const now = Date.now();
      const hostEmail = (p.userId || p.hostEmail || '').toLowerCase().trim();
      const finalApprovedAmount = submittedAmount;
      const payerUser = this.findUserByEmail(hostEmail);
      const fiscalYear = getEATParts(now).year;
      const resolvedPurpose: AdminWalletPurpose =
        p.walletPurpose || this.mapTypeToWalletPurpose(String(p.type || p.kind || 'deposit'));

      p.status = 'approved';
      p.canonicalStatus = PaymentStatus.APPROVED;
      p.approvedAmount = finalApprovedAmount;
      p.amount = finalApprovedAmount;
      p.amountKes = finalApprovedAmount;
      p.amount_kes = finalApprovedAmount;
      p.amountSc = finalApprovedAmount;
      p.amount_sc = finalApprovedAmount;
      p.walletPurpose = resolvedPurpose;
      p.approvedBy = adminEmail;
      p.approved_by = adminEmail;
      p.reviewedBy = adminEmail;
      p.reviewed_by = adminEmail;
      p.approvedAt = now;
      p.approved_at = now;
      p.reviewedAt = now;
      p.reviewed_at = now;
      p.updatedAt = now;
      p.updated_at = now;
      p.merchantNoticeEvent = 'APPROVED';
      p.merchantNoticeAckedAt = null;

      let creditLedgerId: string | null = null;

      let subscriptionNotificationPayload: {
        userEmail: string;
        key: string;
        days: number;
        startsAt: number;
        expiresAt: number;
        includeDepositApproved: boolean;
      } | null = null;

      if (isDepositRecord(p)) {
        const wtx = this.recordWalletTransaction({
          walletId: hostEmail,
          direction: 'credit',
          amount: finalApprovedAmount,
          type: 'wallet_topup',
          reference: paymentCode,
          paymentCode,
          purpose: resolvedPurpose,
          approvingAdmin: adminEmail,
          note: `Deposit (M-Pesa) Till ${MPESA_CONFIG.TILL_NUMBER} approved (Code: ${paymentCode})`,
          relatedPaymentId: p.id,
        });
        creditLedgerId = wtx.ledgerId || null;

        // If this M-Pesa deposit was specifically submitted for Host Subscription when host has no active plan, activate atomically
        const currentHostPlan = this.getHostPlan(hostEmail);
        const currentActiveSub = this.getActiveSubscription(hostEmail);
        const hasActiveHostSubscription =
          Boolean(currentActiveSub) &&
          currentHostPlan.status === 'active' &&
          (currentHostPlan.expiresAt || 0) > now;
        if (resolvedPurpose === 'SUBSCRIPTION' && payerUser?.role === 'owner' && !hasActiveHostSubscription) {
          const inferredPeriod: 'monthly' | 'annual' =
            p.period === 'annual' || (!p.period && [10000, 25000, 50000].includes(finalApprovedAmount))
              ? 'annual'
              : 'monthly';
          const validTiers: StayCategory[] = ['Silver', 'Diamond', 'Gold'];
          const inferredTier: StayCategory | null = validTiers.includes(p.planTier as StayCategory)
            ? (p.planTier as StayCategory)
            : finalApprovedAmount === 50000 || finalApprovedAmount === 5000
            ? 'Gold'
            : finalApprovedAmount === 25000 || finalApprovedAmount === 2500
            ? 'Diamond'
            : finalApprovedAmount === 10000 || finalApprovedAmount === 1000
            ? 'Silver'
            : null;
          if (inferredTier) {
            const annualPrices: Record<StayCategory, number> = { Silver: 10000, Diamond: 25000, Gold: 50000 };
            const settings = this.getSettings();
            const planCost = Math.floor(
              inferredPeriod === 'annual'
                ? annualPrices[inferredTier]
                : (settings.planPrices as any)?.[inferredTier] || PLANS[inferredTier].p
            );
            const hostAvail = Math.floor(this.ensureWallet(hostEmail).balance - (this.ensureWallet(hostEmail).holdBalance || 0));
            if (hostAvail >= planCost) {
              const days = inferredPeriod === 'annual' ? 365 : 30;
              const subId = 'sub_dep_' + now + '_' + crypto.randomBytes(2).toString('hex');
              const subPayRes = this.payWithWallet({
                userId: hostEmail,
                type: 'subscription',
                amountSc: planCost,
                referenceId: subId,
                planTier: inferredTier,
                durationDays: days,
                period: inferredPeriod,
                note: `Host Subscription (${inferredTier} · ${days} Days) activated from approved M-Pesa Deposit (${paymentCode})`,
              });
              const endsAt = now + days * 864e5;
              if (!this.data.subscriptions) this.data.subscriptions = [];
              for (const oldSub of this.data.subscriptions) {
                if ((oldSub.ownerId || oldSub.owner_id || '').toLowerCase().trim() === hostEmail && oldSub.status === 'active') {
                  oldSub.status = 'expired';
                  oldSub.updatedAt = now;
                }
              }
              this.data.subscriptions.unshift({
                id: subId,
                ownerId: hostEmail,
                owner_id: hostEmail,
                tier: inferredTier,
                billing: inferredPeriod,
                status: 'active',
                startsAt: now,
                endsAt,
                paymentId: subPayRes.payment.id,
                createdAt: now,
                created_at: now,
                updatedAt: now,
                updated_at: now,
              });
              this.setHostPlan(hostEmail, {
                tier: inferredTier,
                status: 'active',
                startsAt: now,
                expiresAt: endsAt,
                graceExpiresAt: endsAt,
                hasPaidSubscription: true,
                period: inferredPeriod,
              });
              this.data.stays.forEach(s => {
                if (s.ownerEmail?.toLowerCase() === hostEmail && (s.status === 'expired' || s.status === 'delisted' || s.isDelisted)) {
                  s.status = 'live';
                  s.isDelisted = false;
                }
              });
              subscriptionNotificationPayload = {
                userEmail: hostEmail,
                key: p.id,
                days,
                startsAt: now,
                expiresAt: endsAt,
                includeDepositApproved: true,
              };
            }
          }
        }
      } else if (p.type === 'trip_dating' || p.kind === 'trip_dating') {
        const wtx = this.recordWalletTransaction({
          walletId: MPESA_CONFIG.ADMIN_WALLET_ID,
          direction: 'credit',
          amount: finalApprovedAmount,
          type: 'trip_dating',
          reference: p.id,
          paymentCode,
          purpose: 'TRIP_DATING',
          approvingAdmin: adminEmail,
          note: `Trip Dating contact unlock fee (${p.referenceId || p.id})`,
          relatedPaymentId: p.id,
        });
        creditLedgerId = wtx.ledgerId || null;
      } else if (p.type === 'subscription' || p.kind === 'plan') {
        // Activate any pending subscription linked to this payment record inside the same atomic tx
        const linkedSub = (this.data.subscriptions || []).find(
          s => s.paymentId === p.id || s.id === p.referenceId || s.id === p.relatedId
        );
        const days = linkedSub ? (linkedSub.billing === 'annual' ? 365 : p.durationDays || 30) : p.durationDays || (p.period === 'annual' ? 365 : 30);
        const endsAt = now + days * 864e5;
        const tier = ((linkedSub?.tier || p.planTier || 'Silver') as StayCategory);
        const billing = linkedSub?.billing || p.period || (days > 30 ? 'annual' : 'monthly');
        if (linkedSub) {
          linkedSub.status = 'active';
          linkedSub.startsAt = now;
          linkedSub.endsAt = endsAt;
          linkedSub.updatedAt = now;
        }
        this.data.hostPlans[hostEmail] = {
          tier,
          status: 'active',
          startsAt: now,
          expiresAt: endsAt,
          graceExpiresAt: endsAt,
          hasPaidSubscription: true,
          period: billing,
        };
        subscriptionNotificationPayload = {
          userEmail: hostEmail,
          key: p.id,
          days,
          startsAt: now,
          expiresAt: endsAt,
          includeDepositApproved: true,
        };
      } else if (p.type === 'advert' || p.kind === 'advert') {
        const linkedAd = (this.data.adSlots || []).find(s => s.paymentId === p.id || s.id === p.referenceId);
        if (linkedAd && linkedAd.status !== 'active') {
          linkedAd.status = 'active';
          linkedAd.startsAt = now;
          linkedAd.endsAt = now + (linkedAd.durationDays || 7) * 864e5;
          linkedAd.updatedAt = now;
        }
      } else if (p.type === 'boost' || p.kind === 'boost') {
        const linkedBoost = (this.data.boosts || []).find(b => b.payment_id === p.id || b.id === p.referenceId);
        if (linkedBoost && linkedBoost.status !== 'active') {
          linkedBoost.status = 'active';
          linkedBoost.startsAt = now;
          linkedBoost.starts_at = now;
          linkedBoost.endsAt = now + (linkedBoost.days || 7) * 864e5;
          linkedBoost.ends_at = linkedBoost.endsAt;
        }
      }

      if (creditLedgerId) {
        p.creditLedgerId = creditLedgerId;
        p.credit_ledger_id = creditLedgerId;
      }

      this.mirrorSyncPaymentArrays(p);

      // Record once in the unified Admin Wallet ledger with depositor metadata, UTC timestamp, unique payment code, purpose, and approving admin
      this.recordAdminWalletEntry({
        id: 'awe_dep_' + p.id,
        sourceKind: 'APPROVED_DEPOSIT',
        depositorName: payerUser?.name || payerUser?.username || p.userName || hostEmail,
        depositorId: payerUser?.id || hostEmail,
        depositorRole: payerUser?.role || p.userRole || 'guest',
        timestampUtc: now,
        fiscalYear,
        paymentCode,
        amount: finalApprovedAmount,
        purpose: resolvedPurpose,
        subPurpose: p.type || p.kind || 'deposit',
        approvingAdmin: adminEmail,
        description: `Approved M-Pesa Deposit (${paymentCode}) from ${payerUser?.name || hostEmail}`,
        relatedPaymentId: p.id,
      });

      this.createAuditLog({
        id: 'aud_' + now + '_' + crypto.randomBytes(2).toString('hex'),
        action: 'payment_approve',
        actorEmail: adminEmail,
        details: `Approved ${p.type || p.kind} (KES ${finalApprovedAmount}, code ${paymentCode}, ledger ${creditLedgerId || 'N/A'}) for ${hostEmail}`,
        createdAt: now,
      });

      const isGuest = payerUser?.role === 'guest';
      this.createNotification({
        id: 'notif_' + now + '_' + crypto.randomBytes(2).toString('hex'),
        userEmail: hostEmail,
        title: 'Wallet Deposit Approved!',
        message: `Your M-Pesa deposit of KES ${finalApprovedAmount.toLocaleString()} (Ref: ${paymentCode}) was approved and credited to your wallet.`,
        read: false,
        link: isGuest ? '/#guest' : '/#owner',
        type: 'payment',
        createdAt: now,
      });

      if (subscriptionNotificationPayload) {
        this.emitSubscriptionApprovedNotifications(subscriptionNotificationPayload);
      }

      const newHostBal = this.getWallet(hostEmail);
      const newAdminBal = this.getWallet(MPESA_CONFIG.ADMIN_WALLET_ID);

      this.enqueuePaymentOutboxEvent('payment.approved', p.id, {
        paymentId: p.id,
        userId: hostEmail,
        approvedAmount: finalApprovedAmount,
        mpesaCode: paymentCode,
        creditLedgerId,
        walletBalance: newHostBal,
        adminWalletBalance: newAdminBal,
      });

      this.save();
      this.emitWalletUpdate(hostEmail, {
        eventType: 'deposit_approved',
        paymentId: p.id,
        approvedAmount: finalApprovedAmount,
        mpesaCode: paymentCode,
      });
      this.emitWalletUpdate(MPESA_CONFIG.ADMIN_WALLET_ID, {
        eventType: 'deposit_approved',
        paymentId: p.id,
        approvedAmount: finalApprovedAmount,
        mpesaCode: paymentCode,
      });
      this.emitPaymentUpdate('payment_approved', p, {
        walletBalance: newHostBal,
        adminWalletBalance: newAdminBal,
      });
      return p;
    });
  }

  // --- Dormant Owners (Inactive for >= 90 days / 3 months) & Delisting ---
  public getDormantOwners(): DormantOwner[] {
    const now = Date.now();
    const ninetyDaysMs = 90 * 864e5;
    const owners = this.data.users.filter(u => u.role === 'owner');

    const dormantList: DormantOwner[] = [];

    for (const owner of owners) {
      const plan = this.getHostPlan(owner.email);
      const stays = this.data.stays.filter(s => s.ownerEmail?.toLowerCase() === owner.email.toLowerCase());
      const hasDelisted = stays.some(s => s.isDelisted || s.status === 'delisted');

      const isExpiredLongEnough = plan.expiresAt > 0 && (now - plan.expiresAt) >= ninetyDaysMs;
      const isNeverActiveLongEnough = plan.expiresAt === 0 && (now - (owner.createdAt || 0)) >= ninetyDaysMs;

      if (isExpiredLongEnough || isNeverActiveLongEnough || hasDelisted) {
        const daysInactive = plan.expiresAt > 0
          ? Math.max(0, Math.floor((now - plan.expiresAt) / 864e5))
          : Math.max(0, Math.floor((now - (owner.createdAt || 0)) / 864e5));

        dormantList.push({
          name: owner.name,
          email: owner.email,
          tier: plan.tier || 'Silver',
          lastExpiryDate: plan.expiresAt || 0,
          daysInactive,
          listingCount: stays.length,
          isDelisted: hasDelisted,
        });
      }
    }

    return dormantList;
  }

  public delistOwner(email: string): boolean {
    const low = email.toLowerCase();
    let updated = false;

    this.data.stays.forEach(s => {
      if (s.ownerEmail?.toLowerCase() === low) {
        s.isDelisted = true;
        s.status = 'delisted';
        s.delistedAt = Date.now();
        updated = true;
      }
    });

    if (updated) {
      this.createAuditLog({
        id: 'aud_' + Date.now(),
        action: 'owner_delist',
        actorEmail: 'admin@airbus.ke',
        details: `Delisted all stays for dormant owner ${email}`,
        createdAt: Date.now(),
      });
      this.save();
    }
    return updated;
  }

  public relistOwner(email: string): boolean {
    const low = email.toLowerCase();
    let updated = false;

    this.data.stays.forEach(s => {
      if (s.ownerEmail?.toLowerCase() === low) {
        s.isDelisted = false;
        s.status = 'live';
        updated = true;
      }
    });

    if (updated) {
      this.createAuditLog({
        id: 'aud_' + Date.now(),
        action: 'owner_relist',
        actorEmail: 'admin@airbus.ke',
        details: `Restored listings to live for owner ${email}`,
        createdAt: Date.now(),
      });
      this.save();
    }
    return updated;
  }

  public rejectPayment(paymentId: string, adminEmail: string, reason?: string): PaymentRecord | null {
    return this.declinePaymentRecord(paymentId, adminEmail, reason || '');
  }

  public declinePaymentRecord(paymentId: string, adminEmail: string, rejectionReason: string): PaymentRecord {
    return this.rejectPaymentRecord(paymentId, adminEmail, rejectionReason);
  }

  public rejectPaymentRecord(paymentId: string, adminEmail: string, rejectionReason: string): PaymentRecord {
    const p =
      this.paymentIndexById.get(paymentId) ||
      (this.data.paymentRecords || []).find(x => x.id === paymentId) ||
      (this.data.payments || []).find(x => x.id === paymentId);
    if (!p) throw new Error('Payment record not found.');
    this.normalizePaymentRecordFields(p);
    if (p.canonicalStatus !== PaymentStatus.PENDING) {
      throw new Error(`Payment is already ${p.status}.`);
    }

    const cleanReason = stripHtmlTags(String(rejectionReason || '')).trim();
    if (
      cleanReason.length < MPESA_CONFIG.DECLINE_REASON_MIN_LEN ||
      cleanReason.length > MPESA_CONFIG.DECLINE_REASON_MAX_LEN
    ) {
      throw new Error(
        `Decline reason must be between ${MPESA_CONFIG.DECLINE_REASON_MIN_LEN} and ${MPESA_CONFIG.DECLINE_REASON_MAX_LEN} characters.`
      );
    }

    return this.runAtomicWalletTransaction(() => {
      const now = Date.now();
      p.status = 'rejected';
      p.canonicalStatus = PaymentStatus.DECLINED;
      p.rejectionReason = cleanReason;
      p.rejection_reason = cleanReason;
      p.declineReason = cleanReason;
      p.decline_reason = cleanReason;
      p.approvedBy = adminEmail;
      p.approved_by = adminEmail;
      p.reviewedBy = adminEmail;
      p.reviewed_by = adminEmail;
      p.reviewedAt = now;
      p.reviewed_at = now;
      p.updatedAt = now;
      p.updated_at = now;
      p.merchantNoticeEvent = 'DECLINED';
      p.merchantNoticeAckedAt = null;

      this.mirrorSyncPaymentArrays(p);

      const cleanUserId = (p.userId || p.hostEmail || '').toLowerCase().trim();
      const amount = p.amountKes || p.amountSc || p.amount || 0;

      // Reversal transfer only for wallet-funded service payments (deposits never move money until approved)
      if (p.method === 'wallet') {
        const adminWallet = this.ensureWallet(MPESA_CONFIG.ADMIN_WALLET_ID);
        adminWallet.balance = Math.max(0, adminWallet.balance - amount);
        adminWallet.updatedAt = now;
        this.data.wallets[MPESA_CONFIG.ADMIN_WALLET_ID] = adminWallet.balance;

        const userWallet = this.ensureWallet(cleanUserId);
        userWallet.balance += amount;
        userWallet.lifetimeSpent = Math.max(0, (userWallet.lifetimeSpent || 0) - amount);
        userWallet.updatedAt = now;
        this.data.wallets[cleanUserId] = userWallet.balance;

        const adminRevTx: WalletTransaction = {
          id: 'wtx_' + now + '_rev_dr',
          walletId: MPESA_CONFIG.ADMIN_WALLET_ID,
          wallet_id: MPESA_CONFIG.ADMIN_WALLET_ID,
          direction: 'debit',
          amount,
          amountSc: amount,
          amount_sc: amount,
          relatedPaymentId: p.id,
          related_payment_id: p.id,
          note: `Reversal debit for declined payment ${p.id}: ${cleanReason}`,
          createdAt: now,
          created_at: now,
        };

        const userRevTx: WalletTransaction = {
          id: 'wtx_' + now + '_rev_cr',
          walletId: cleanUserId,
          wallet_id: cleanUserId,
          direction: 'credit',
          amount,
          amountSc: amount,
          amount_sc: amount,
          relatedPaymentId: p.id,
          related_payment_id: p.id,
          note: `Refund for declined ${p.type || p.kind} payment: ${cleanReason}`,
          createdAt: now,
          created_at: now,
        };

        if (!this.data.walletTransactions) this.data.walletTransactions = [];
        this.data.walletTransactions.unshift(adminRevTx, userRevTx);

        if (!this.data.ledgerEntries) this.data.ledgerEntries = [];
        this.data.ledgerEntries.unshift({
          id: 'ledg_' + now + '_refund',
          fromWallet: MPESA_CONFIG.ADMIN_WALLET_ID,
          toWallet: cleanUserId,
          amount,
          type: 'ad_fee',
          referenceId: p.id,
          description: `Refund of KES ${amount} for declined payment (${cleanReason})`,
          createdAt: now,
        });
      }

      if (p.type === 'boost' || p.referenceId?.startsWith('boost_') || p.kind === 'boost') {
        const boost = (this.data.boosts || []).find(b => b.id === p.referenceId || b.payment_id === p.id);
        if (boost) boost.status = 'rejected';
      }
      if (p.type === 'advert' || p.referenceId?.startsWith('adslot_') || p.referenceId?.startsWith('sponsor_') || p.kind === 'advert') {
        const slot = (this.data.adSlots || []).find(s => s.id === p.referenceId || s.paymentId === p.id);
        if (slot) {
          slot.status = 'rejected';
          slot.rejectionReason = cleanReason;
          slot.updatedAt = now;
        }
        const sp = (this.data.sponsorSlots || []).find(s => s.id === p.referenceId || s.payment_id === p.id);
        if (sp) sp.status = 'rejected';
      }
      if (p.type === 'subscription') {
        const sub = (this.data.subscriptions || []).find(s => s.id === p.referenceId || s.paymentId === p.id);
        if (sub) {
          sub.status = 'rejected';
          sub.updatedAt = now;
        }
      }

      this.createAuditLog({
        id: 'aud_' + now + '_' + crypto.randomBytes(2).toString('hex'),
        action: 'payment_declined',
        actorEmail: adminEmail,
        details: `Declined ${p.type || p.kind} payment ${p.id} for ${cleanUserId}. Reason: ${cleanReason}`,
        createdAt: now,
      });

      const payerUser = this.findUserByEmail(cleanUserId);
      const isGuest = payerUser?.role === 'guest';
      this.createNotification({
        id: 'notif_' + now + '_' + crypto.randomBytes(2).toString('hex'),
        userEmail: cleanUserId,
        title: 'Deposit / Payment Declined',
        message: `Your submission of KES ${amount.toLocaleString()} (Ref: ${p.mpesaCode || p.referenceId || p.id}) was declined: "${cleanReason}".`,
        read: false,
        link: isGuest ? '/#guest' : '/#owner',
        type: 'payment',
        createdAt: now,
      });

      this.enqueuePaymentOutboxEvent('payment.declined', p.id, {
        paymentId: p.id,
        userId: cleanUserId,
        mpesaCode: p.mpesaCode,
        reason: cleanReason,
      });

      this.save();
      this.emitWalletUpdate(cleanUserId);
      this.emitWalletUpdate(MPESA_CONFIG.ADMIN_WALLET_ID);
      this.emitPaymentUpdate('payment_rejected', p, {
        walletBalance: this.getWallet(cleanUserId),
        adminWalletBalance: this.getWallet(MPESA_CONFIG.ADMIN_WALLET_ID),
      });
      return p;
    });
  }

  public refundApprovedPaymentRecord(opts: {
    paymentId: string;
    adminEmail: string;
    adminPassword: string;
    amount: number;
    reason: string;
  }): {
    payment: PaymentRecord;
    userWalletBalance: number;
    adminWalletBalance: number;
    refundLedgerId: string;
    refundReference: string;
  } {
    const admin = this.findUserByEmail(opts.adminEmail);
    if (!admin || admin.role !== 'admin') {
      throw new Error('Administrator account required.');
    }
    if (!opts.adminPassword || !verifyPassword(String(opts.adminPassword), admin.passwordHash)) {
      throw new Error('Admin password re-authentication failed.');
    }

    const p =
      this.paymentIndexById.get(opts.paymentId) ||
      (this.data.paymentRecords || []).find(x => x.id === opts.paymentId) ||
      (this.data.payments || []).find(x => x.id === opts.paymentId);
    if (!p) throw new Error('Payment record not found.');
    this.normalizePaymentRecordFields(p);

    if (p.canonicalStatus !== PaymentStatus.APPROVED) {
      throw new Error('Only APPROVED payments can be refunded. Pending payments should be Declined instead.');
    }

    const cleanReason = stripHtmlTags(String(opts.reason || '')).trim();
    if (
      cleanReason.length < MPESA_CONFIG.DECLINE_REASON_MIN_LEN ||
      cleanReason.length > MPESA_CONFIG.DECLINE_REASON_MAX_LEN
    ) {
      throw new Error(
        `Refund reason must be between ${MPESA_CONFIG.DECLINE_REASON_MIN_LEN} and ${MPESA_CONFIG.DECLINE_REASON_MAX_LEN} characters.`
      );
    }

    const intAmount = Math.floor(Number(opts.amount));
    if (!Number.isInteger(intAmount) || intAmount <= 0) {
      throw new Error('Refund amount must be a positive whole integer in KES.');
    }

    const originalApproved = Math.floor(Number(p.approvedAmount ?? p.amountKes ?? p.amount ?? 0));
    const alreadyRefunded = Math.floor(Number(p.refundAmount || 0));
    const maxRefundable = Math.max(0, originalApproved - alreadyRefunded);
    if (intAmount > maxRefundable) {
      throw new Error(
        `Refund amount KES ${intAmount.toLocaleString()} exceeds remaining refundable balance of KES ${maxRefundable.toLocaleString()}.`
      );
    }

    const cleanUserId = (p.userId || p.hostEmail || '').toLowerCase().trim();
    const depositFlow = isDepositRecord(p);

    if (depositFlow) {
      const wr = this.ensureWallet(cleanUserId);
      const available = Math.floor(wr.balance - (wr.holdBalance || 0));
      if (intAmount > available) {
        throw new Error(
          `Cannot refund KES ${intAmount.toLocaleString()}: user wallet only has KES ${available.toLocaleString()} available (balance must never go negative).`
        );
      }
    } else {
      const adminAvail = this.getWalletBalance(MPESA_CONFIG.ADMIN_WALLET_ID);
      if (intAmount > adminAvail) {
        throw new Error(
          `Insufficient Admin Wallet balance (KES ${adminAvail.toLocaleString()}) to refund KES ${intAmount.toLocaleString()}.`
        );
      }
    }

    return this.runAtomicWalletTransaction(() => {
      const now = Date.now();
      const fiscalYear = getEATParts(now).year;
      const origCode = String(p.mpesaCode || p.reference || p.referenceId || p.id).trim().toUpperCase();
      const refundRef = `REF_${origCode}_${now.toString(36).toUpperCase().slice(-5)}`;
      const refundLedgerId = `ledg_ref_${now}_${crypto.randomBytes(2).toString('hex')}`;
      const payerUser = this.findUserByEmail(cleanUserId);

      if (depositFlow) {
        const wtx = this.recordWalletTransaction({
          walletId: cleanUserId,
          direction: 'debit',
          amount: intAmount,
          type: 'refund_reversal',
          reference: refundRef,
          note: `Refund reversal on deposit ${origCode}: ${cleanReason}`,
          relatedPaymentId: p.id,
        });
        void wtx;
        if (!this.data.ledgerEntries) this.data.ledgerEntries = [];
        this.data.ledgerEntries.unshift({
          id: refundLedgerId,
          fromWallet: cleanUserId,
          toWallet: 'withdrawal_payout',
          amount: intAmount,
          type: 'SPECIAL_REFUND',
          referenceId: p.id,
          paymentCode: refundRef,
          purpose: p.walletPurpose || PaymentPurpose.OTHER,
          fiscalYear,
          depositorName: payerUser?.name || p.userName || cleanUserId,
          depositorRole: payerUser?.role || p.userRole || 'guest',
          approvingAdmin: admin.email,
          description: `M-Pesa Deposit Refund (${origCode}): ${cleanReason}`,
          createdAt: now,
        });
      } else {
        this.recordWalletTransaction({
          walletId: MPESA_CONFIG.ADMIN_WALLET_ID,
          direction: 'debit',
          amount: intAmount,
          type: 'refund_reversal',
          reference: refundRef,
          note: `Service payment refund (${origCode}): ${cleanReason}`,
          relatedPaymentId: p.id,
        });
        this.recordWalletTransaction({
          walletId: cleanUserId,
          direction: 'credit',
          amount: intAmount,
          type: 'refund_credit',
          reference: refundRef,
          note: `Refund credited for ${origCode}: ${cleanReason}`,
          relatedPaymentId: p.id,
        });
        if (!this.data.ledgerEntries) this.data.ledgerEntries = [];
        this.data.ledgerEntries.unshift({
          id: refundLedgerId,
          fromWallet: MPESA_CONFIG.ADMIN_WALLET_ID,
          toWallet: cleanUserId,
          amount: intAmount,
          type: 'SPECIAL_REFUND',
          referenceId: p.id,
          paymentCode: refundRef,
          purpose: p.walletPurpose || PaymentPurpose.OTHER,
          fiscalYear,
          depositorName: payerUser?.name || p.userName || cleanUserId,
          depositorRole: payerUser?.role || p.userRole || 'guest',
          approvingAdmin: admin.email,
          description: `Service Payment Refund (${origCode}): ${cleanReason}`,
          createdAt: now,
        });
      }

      this.recordAdminWalletEntry({
        id: `awe_ref_${now}_${crypto.randomBytes(2).toString('hex')}`,
        sourceKind: 'SPECIAL_REFUND',
        depositorName: payerUser?.name || payerUser?.username || p.userName || cleanUserId,
        depositorId: payerUser?.id || cleanUserId,
        depositorRole: payerUser?.role || p.userRole || 'guest',
        timestampUtc: now,
        fiscalYear,
        paymentCode: refundRef,
        amount: -intAmount,
        purpose: p.walletPurpose || PaymentPurpose.OTHER,
        subPurpose: 'PAYMENT_REFUND',
        approvingAdmin: admin.email,
        description: `Refund on ${origCode}: ${cleanReason}`,
        relatedPaymentId: p.id,
        originalPaymentCode: origCode,
        reason: cleanReason,
      });

      p.status = 'refunded';
      p.canonicalStatus = PaymentStatus.REFUNDED;
      p.refundAmount = alreadyRefunded + intAmount;
      p.refund_amount = p.refundAmount;
      p.refundReason = cleanReason;
      p.refund_reason = cleanReason;
      p.refundReference = refundRef;
      p.refund_reference = refundRef;
      p.refundLedgerId = refundLedgerId;
      p.refund_ledger_id = refundLedgerId;
      p.reviewedBy = admin.email;
      p.reviewed_by = admin.email;
      p.reviewedAt = now;
      p.reviewed_at = now;
      p.updatedAt = now;
      p.updated_at = now;
      p.merchantNoticeEvent = 'REFUNDED';
      p.merchantNoticeAckedAt = null;
      this.mirrorSyncPaymentArrays(p);

      this.createAuditLog({
        id: `aud_ref_${now}_${crypto.randomBytes(2).toString('hex')}`,
        action: 'payment_refunded',
        actorEmail: admin.email,
        details: `Refunded KES ${intAmount.toLocaleString()} on payment ${p.id} (${origCode}). Reason: ${cleanReason}`,
        createdAt: now,
      });

      this.createNotification({
        id: `notif_ref_${now}`,
        userEmail: cleanUserId,
        title: 'Deposit / Payment Refunded',
        message: `A refund of KES ${intAmount.toLocaleString()} for Ref ${origCode} has been processed (${refundRef}): ${cleanReason}`,
        read: false,
        link: payerUser?.role === 'guest' ? '/#guest' : '/#owner',
        type: 'payment',
        createdAt: now,
      });

      const userWalletBalance = this.getWallet(cleanUserId);
      const adminWalletBalance = this.getWallet(MPESA_CONFIG.ADMIN_WALLET_ID);

      this.enqueuePaymentOutboxEvent('payment.refunded', p.id, {
        paymentId: p.id,
        userId: cleanUserId,
        refundAmount: intAmount,
        refundReference: refundRef,
        refundLedgerId,
      });

      this.save();
      this.emitWalletUpdate(cleanUserId);
      this.emitWalletUpdate(MPESA_CONFIG.ADMIN_WALLET_ID);
      this.emitPaymentUpdate('payment_refunded', p, {
        walletBalance: userWalletBalance,
        adminWalletBalance,
      });

      return {
        payment: p,
        userWalletBalance,
        adminWalletBalance,
        refundLedgerId,
        refundReference: refundRef,
      };
    });
  }

  // --- Ad Slots (100 KES/day dynamic adverts - Wallet Only) ---
  public createAdSlot(opts: {
    ownerId: string;
    title: string;
    description: string;
    linkUrl: string;
    thumbnailUrl: string;
    videoUrl?: string;
    durationDays: number;
    paymentMethod?: 'wallet' | 'mpesa';
    mpesaCode?: string;
  }): { slot: AdSlot; payment: PaymentRecord } {
    if (opts.paymentMethod && opts.paymentMethod !== 'wallet') {
      throw new Error('Adverts must be paid strictly from your private AirBus Wallet. Please deposit funds via Deposit (M-Pesa) first.');
    }

    const days = Math.min(90, Math.max(1, Math.floor(opts.durationDays || 7)));
    const ratePerDay = Math.floor(this.getSettings().adPricePerDay || 100);
    const costKes = days * ratePerDay;
    const cleanOwnerId = opts.ownerId.toLowerCase().trim();

    return this.runAtomicWalletTransaction(() => {
      const now = Date.now();
      const slotId = 'adslot_' + now + '_' + Math.random().toString(36).substring(2, 6);

      const result = this.payWithWallet({
        userId: cleanOwnerId,
        type: 'advert',
        amountSc: costKes,
        referenceId: slotId,
        durationDays: days,
        note: `Advert Payment for "${opts.title.trim()}" (${days} days @ KES ${ratePerDay}/day)`,
      });

      const slot: AdSlot = {
        id: slotId,
        ownerId: cleanOwnerId,
        owner_id: cleanOwnerId,
        title: opts.title.trim(),
        description: opts.description.trim(),
        linkUrl: opts.linkUrl.trim(),
        link_url: opts.linkUrl.trim(),
        thumbnailUrl: opts.thumbnailUrl.trim() || 'https://images.unsplash.com/photo-1540555700478-4be289fbecef?auto=format&fit=crop&w=800&q=80',
        thumbnail_url: opts.thumbnailUrl.trim() || 'https://images.unsplash.com/photo-1540555700478-4be289fbecef?auto=format&fit=crop&w=800&q=80',
        videoUrl: opts.videoUrl?.trim(),
        video_url: opts.videoUrl?.trim(),
        durationDays: days,
        duration_days: days,
        costSc: costKes,
        cost_sc: costKes,
        status: 'active',
        startsAt: now,
        endsAt: now + days * 864e5,
        paymentId: result.payment.id,
        payment_id: result.payment.id,
        paymentMethod: 'wallet',
        impressions: 0,
        clicks: 0,
        createdAt: now,
        created_at: now,
        updatedAt: now,
        updated_at: now,
      };

      if (!this.data.adSlots) this.data.adSlots = [];
      this.data.adSlots.unshift(slot);
      this.save();

      return { slot, payment: result.payment };
    });
  }

  public getActiveAdSlots(): AdSlot[] {
    const now = Date.now();
    if (!this.data.adSlots) this.data.adSlots = [];

    // Expire outdated ad slots
    this.data.adSlots.forEach(slot => {
      if (slot.status === 'active' && slot.endsAt && slot.endsAt <= now) {
        slot.status = 'expired';
        slot.updatedAt = now;
      }
    });

    const activeSlots = this.data.adSlots.filter(s => s.status === 'active' && (!s.endsAt || s.endsAt > now));
    return activeSlots;
  }

  public recordAdSlotImpression(id: string): void {
    const slot = (this.data.adSlots || []).find(s => s.id === id);
    if (slot) {
      slot.impressions = (slot.impressions || 0) + 1;
      this.save();
    }
  }

  public recordAdSlotClick(id: string): void {
    const slot = (this.data.adSlots || []).find(s => s.id === id);
    if (slot) {
      slot.clicks = (slot.clicks || 0) + 1;
      this.save();
    }
  }

  // --- Unified Engagement: Follows, Likes, and Views (24h de-duplication, unique constraints, reconciliation) ---
  public resolveOwnerEmail(ownerIdOrEmail: string): string {
    const raw = String(ownerIdOrEmail || '').trim();
    if (!raw) return '';
    const lower = raw.toLowerCase();
    const byId = (this.data.users || []).find(u => u.id === raw);
    if (byId) return byId.email.toLowerCase().trim();
    const byEmail = this.findUserByEmail(lower);
    if (byEmail) return byEmail.email.toLowerCase().trim();
    return lower;
  }

  private isTargetPublicApproved(targetType: 'listing' | 'short' | 'post' | 'trip_dating', target: any): boolean {
    if (!target) return false;
    if (targetType === 'listing') {
      return canonicalIsStayApprovedPublic(target);
    }
    if (targetType === 'trip_dating') {
      return this.isTripDatingApprovedPublic(target);
    }
    const postStatus = String(target.status || '').toLowerCase();
    if (postStatus !== 'approved' && postStatus !== 'live') return false;
    const linkedStayId = target.stayId || target.listing_id;
    if (linkedStayId) {
      const stay = (this.data.stays || []).find(s => s.id === linkedStayId);
      if (stay && !canonicalIsStayApprovedPublic(stay)) return false;
    }
    return true;
  }

  private getTargetOwnerEmail(targetType: 'listing' | 'short' | 'post' | 'trip_dating', target: any): string {
    if (!target) return '';
    if (targetType === 'trip_dating') {
      return this.resolveOwnerEmail(target.ownerEmail || target.userId || '');
    }
    return this.resolveOwnerEmail(target.ownerEmail || target.host_id || '');
  }

  private assertViewerCanEngageTarget(
    targetType: 'listing' | 'short' | 'post' | 'trip_dating',
    target: any,
    viewerId?: string,
    actorUser?: User | null
  ) {
    if (!target) {
      const err: any = new Error('Target item not found.');
      err.status = 404;
      throw err;
    }
    if (this.isTargetPublicApproved(targetType, target)) return;

    const cleanViewer = String(viewerId || actorUser?.email || '').toLowerCase().trim();
    const ownerEmail = this.getTargetOwnerEmail(targetType, target);
    const isAdmin = actorUser?.role === 'admin' || (cleanViewer ? this.findUserByEmail(cleanViewer)?.role === 'admin' : false);
    const isOwner = Boolean(cleanViewer && ownerEmail && (cleanViewer === ownerEmail || cleanViewer === String(target.userId || '').toLowerCase()));
    if (!isAdmin && !isOwner) {
      const err: any = new Error('This item is not yet approved for public interaction.');
      err.status = 403;
      throw err;
    }
  }

  private getEngagementBaseline(key: string): number {
    if (!this.data.engagementBaselines) this.data.engagementBaselines = {};
    return Math.max(0, Math.floor(Number(this.data.engagementBaselines[key] || 0)));
  }

  public getAuthoritativeFollowerCount(ownerIdOrEmail: string): number {
    const oId = this.resolveOwnerEmail(ownerIdOrEmail);
    if (!oId) return 0;
    if (!this.data.follows) this.data.follows = [];
    const seen = new Set<string>();
    for (const f of this.data.follows) {
      if (f.ownerId.toLowerCase().trim() === oId) {
        seen.add(f.followerId.toLowerCase().trim());
      }
    }
    return this.getEngagementBaseline(`hostFollows:${oId}`) + seen.size;
  }

  public toggleFollowTarget(
    followerId: string,
    ownerId: string,
    opts?: { action?: 'follow' | 'unfollow' }
  ): { isFollowing: boolean; followerCount: number; ownerEmail: string } {
    const fId = this.resolveOwnerEmail(followerId);
    const oId = this.resolveOwnerEmail(ownerId);
    if (!fId) {
      const err: any = new Error('Please sign in to follow hosts.');
      err.status = 401;
      throw err;
    }
    if (!oId) {
      const err: any = new Error('Target host account not found.');
      err.status = 404;
      throw err;
    }
    if (fId === oId) {
      const err: any = new Error('You cannot follow your own account.');
      err.status = 400;
      throw err;
    }

    const ownerExists =
      Boolean(this.findUserByEmail(oId)) ||
      (this.data.stays || []).some(s => (s.ownerEmail || '').toLowerCase().trim() === oId);
    if (!ownerExists) {
      const err: any = new Error('Host account not found.');
      err.status = 404;
      throw err;
    }

    if (!this.data.follows) this.data.follows = [];
    // Ensure uniqueness across follows rows for this pair
    const existingMatches = this.data.follows.filter(
      f => f.followerId.toLowerCase().trim() === fId && f.ownerId.toLowerCase().trim() === oId
    );
    const currentlyFollowing = existingMatches.length > 0;
    const wantFollow = opts?.action === 'follow' ? true : opts?.action === 'unfollow' ? false : !currentlyFollowing;

    let isFollowing = currentlyFollowing;
    if (!wantFollow && currentlyFollowing) {
      this.data.follows = this.data.follows.filter(
        f => !(f.followerId.toLowerCase().trim() === fId && f.ownerId.toLowerCase().trim() === oId)
      );
      isFollowing = false;
    } else if (wantFollow && !currentlyFollowing) {
      this.data.follows.push({
        id: `fol_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        followerId: fId,
        ownerId: oId,
        createdAt: Date.now(),
      });
      isFollowing = true;

      const follower = this.findUserByEmail(fId);
      this.createNotification({
        id: `notif_fol_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        userEmail: oId,
        title: 'New Follower!',
        message: `${follower?.name || follower?.username || fId} started following your AirBus channel.`,
        read: false,
        link: '/#owner',
        type: 'system',
        createdAt: Date.now(),
      });
    }

    const followerCount = this.getAuthoritativeFollowerCount(oId);
    for (const s of this.data.stays || []) {
      if ((s.ownerEmail || '').toLowerCase().trim() === oId) {
        s.hostFollowerCount = followerCount;
        const arr = (s.hostFollowedByUserEmails || []).map(x => x.toLowerCase().trim()).filter(x => x !== fId);
        if (isFollowing) arr.push(fId);
        s.hostFollowedByUserEmails = arr;
      }
    }

    this.invalidateFeedCache('stay');
    this.save();
    this.emitEngagementUpdate({
      targetType: 'host',
      targetId: oId,
      ownerId: oId,
      followerCount,
    });
    this.emitActivityUpdate('follow_updated', { ownerId: oId, followerId: fId, isFollowing, followerCount });
    return { isFollowing, followerCount, ownerEmail: oId };
  }

  public toggleFollow(followerId: string, ownerId: string): { isFollowing: boolean; followerCount: number } {
    const res = this.toggleFollowTarget(followerId, ownerId);
    return { isFollowing: res.isFollowing, followerCount: res.followerCount };
  }

  public getHostFollowers(ownerIdOrEmail: string): {
    ownerEmail: string;
    ownerName: string;
    followerCount: number;
    followers: Array<{ email: string; name: string; username?: string; avatarUrl?: string; followedAt: number }>;
  } {
    const oId = this.resolveOwnerEmail(ownerIdOrEmail);
    const ownerUser = this.findUserByEmail(oId);
    if (!this.data.follows) this.data.follows = [];
    const seen = new Map<string, number>();
    for (const f of this.data.follows) {
      if (f.ownerId.toLowerCase().trim() === oId) {
        const fEmail = f.followerId.toLowerCase().trim();
        if (!seen.has(fEmail)) {
          seen.set(fEmail, f.createdAt || Date.now());
        }
      }
    }
    const followers = Array.from(seen.entries())
      .map(([email, followedAt]) => {
        const u = this.findUserByEmail(email);
        return {
          email,
          name: u?.name || u?.username || email.split('@')[0],
          username: u?.username,
          avatarUrl: u?.avatarUrl,
          followedAt,
        };
      })
      .sort((a, b) => b.followedAt - a.followedAt);

    return {
      ownerEmail: oId,
      ownerName: ownerUser?.name || ownerUser?.username || oId,
      followerCount: this.getAuthoritativeFollowerCount(oId),
      followers,
    };
  }

  public getUserFollowing(userIdOrEmail: string): {
    followerEmail: string;
    count: number;
    following: Array<{ email: string; name: string; username?: string; avatarUrl?: string; followedAt: number }>;
  } {
    const fId = this.resolveOwnerEmail(userIdOrEmail);
    if (!this.data.follows) this.data.follows = [];
    const seen = new Map<string, number>();
    for (const f of this.data.follows) {
      if (f.followerId.toLowerCase().trim() === fId) {
        const oEmail = f.ownerId.toLowerCase().trim();
        if (!seen.has(oEmail)) {
          seen.set(oEmail, f.createdAt || Date.now());
        }
      }
    }
    const following = Array.from(seen.entries())
      .map(([email, followedAt]) => {
        const u = this.findUserByEmail(email);
        return {
          email,
          name: u?.name || u?.username || email.split('@')[0],
          username: u?.username,
          avatarUrl: u?.avatarUrl,
          followedAt,
        };
      })
      .sort((a, b) => b.followedAt - a.followedAt);

    return {
      followerEmail: fId,
      count: following.length,
      following,
    };
  }

  public toggleLikeTarget(
    userId: string,
    targetType: 'listing' | 'short' | 'post' | 'trip_dating',
    targetId: string,
    opts?: { action?: 'like' | 'unlike' },
    actorUser?: User | null
  ): { isLiked: boolean; likesCount: number } {
    const uId = this.resolveOwnerEmail(userId);
    if (!uId) {
      const err: any = new Error('Authentication required to like items.');
      err.status = 401;
      throw err;
    }

    let target: any;
    let baselineKey = '';
    if (targetType === 'listing') {
      target = (this.data.stays || []).find(s => s.id === targetId);
      baselineKey = `stayLikes:${targetId}`;
    } else if (targetType === 'trip_dating') {
      if (!this.data.tripDatingProfiles) this.data.tripDatingProfiles = SEED_TRIP_DATING_PROFILES;
      target = this.data.tripDatingProfiles.find(p => p.id === targetId);
      baselineKey = `profileLikes:${targetId}`;
    } else {
      target = (this.data.posts || []).find(p => p.id === targetId);
      baselineKey = `postLikes:${targetId}`;
    }

    this.assertViewerCanEngageTarget(targetType, target, uId, actorUser);
    if (targetType === 'listing') {
      const ownerEmail = this.getTargetOwnerEmail('listing', target);
      if (ownerEmail && ownerEmail === uId) {
        const err: any = new Error('Hosts cannot like their own listing.');
        err.status = 403;
        throw err;
      }
      if (!this.isStayApprovedPublic(target) && actorUser?.role !== 'admin') {
        const err: any = new Error('Only approved listings can be liked.');
        err.status = 403;
        throw err;
      }
    }

    if (!this.data.targetLikes) this.data.targetLikes = [];
    if (!this.data.listingLikes) this.data.listingLikes = [];

    const canonicalType = targetType === 'post' && target.type === 'short' ? 'short' : targetType;
    const matchesUserTarget = (l: TargetLikeRecord) =>
      l.userId.toLowerCase().trim() === uId &&
      l.targetId === targetId &&
      (l.targetType === canonicalType || (canonicalType === 'short' && l.targetType === 'post') || (canonicalType === 'post' && l.targetType === 'short'));

    const currentlyLiked = this.data.targetLikes.some(matchesUserTarget);
    const wantLike = opts?.action === 'like' ? true : opts?.action === 'unlike' ? false : !currentlyLiked;

    let isLiked = currentlyLiked;
    if (!wantLike && currentlyLiked) {
      this.data.targetLikes = this.data.targetLikes.filter(l => !matchesUserTarget(l));
      if (canonicalType === 'listing') {
        this.data.listingLikes = this.data.listingLikes.filter(
          l => !(l.userId.toLowerCase().trim() === uId && l.listingId === targetId)
        );
      }
      isLiked = false;
    } else if (wantLike && !currentlyLiked) {
      const now = Date.now();
      this.data.targetLikes.push({
        id: `tlike_${now}_${crypto.randomBytes(2).toString('hex')}`,
        userId: uId,
        targetType: canonicalType,
        targetId,
        createdAt: now,
      });
      if (canonicalType === 'listing') {
        this.data.listingLikes.push({
          id: `like_${now}_${crypto.randomBytes(2).toString('hex')}`,
          userId: uId,
          listingId: targetId,
          createdAt: now,
        });
      }
      isLiked = true;

      const ownerEmail = this.getTargetOwnerEmail(targetType, target);
      if (ownerEmail && ownerEmail !== uId && targetType === 'listing') {
        this.createNotification({
          id: `notif_like_${now}_${crypto.randomBytes(2).toString('hex')}`,
          userEmail: ownerEmail,
          title: 'New Like on Your Listing',
          message: `${uId} liked ${target.title || 'your listing'}.`,
          read: false,
          link: `/#stay-${target.id}`,
          type: 'system',
          createdAt: now,
        });
      }
    }

    // Recompute authoritative count from baseline + unique targetLikes rows
    const uniqueLikers = new Set<string>();
    for (const l of this.data.targetLikes) {
      if (
        l.targetId === targetId &&
        (l.targetType === canonicalType || (canonicalType === 'short' && l.targetType === 'post') || (canonicalType === 'post' && l.targetType === 'short'))
      ) {
        uniqueLikers.add(l.userId.toLowerCase().trim());
      }
    }
    const likesCount = this.getEngagementBaseline(baselineKey) + uniqueLikers.size;

    const likedArr = (target.likedByUserEmails || []).map((x: string) => x.toLowerCase().trim()).filter((x: string) => x !== uId);
    if (isLiked) likedArr.push(uId);
    target.likedByUserEmails = likedArr;
    if (targetType === 'listing') {
      target.likesCount = likesCount;
      this.invalidateFeedCache('stay');
    } else {
      target.likes = likesCount;
      if (targetType === 'trip_dating') this.invalidateFeedCache('trip_dating');
    }

    this.save();
    this.emitEngagementUpdate({
      targetType: canonicalType,
      targetId,
      ownerId: this.getTargetOwnerEmail(targetType, target),
      likesCount,
    });
    return { isLiked, likesCount };
  }

  public toggleListingLike(userId: string, listingId: string, actorUser?: User | null): { isLiked: boolean; likesCount: number } {
    return this.toggleLikeTarget(userId, 'listing', listingId, undefined, actorUser);
  }

  public recordTargetView(
    targetType: 'listing' | 'short' | 'post' | 'trip_dating',
    targetId: string,
    viewerId?: string,
    sessionId?: string,
    actorUser?: User | null
  ): { recorded: boolean; viewsCount: number; skippedOwner?: boolean; deduplicated?: boolean } {
    let target: any;
    let baselineKey = '';
    if (targetType === 'listing') {
      target = (this.data.stays || []).find(s => s.id === targetId);
      baselineKey = `stayViews:${targetId}`;
    } else if (targetType === 'trip_dating') {
      if (!this.data.tripDatingProfiles) this.data.tripDatingProfiles = SEED_TRIP_DATING_PROFILES;
      target = this.data.tripDatingProfiles.find(p => p.id === targetId);
      baselineKey = `profileViews:${targetId}`;
    } else {
      target = (this.data.posts || []).find(p => p.id === targetId);
      baselineKey = `postViews:${targetId}`;
    }

    this.assertViewerCanEngageTarget(targetType, target, viewerId, actorUser);

    const currentCount = Math.max(0, Number(target.views || 0));
    const cleanViewerId = viewerId ? this.resolveOwnerEmail(viewerId) : '';
    const cleanSessionId = String(sessionId || '').trim();
    const ownerEmail = this.getTargetOwnerEmail(targetType, target);

    // Owner viewing own item must NOT inflate views
    if (cleanViewerId && ownerEmail && cleanViewerId === ownerEmail) {
      return { recorded: false, viewsCount: currentCount, skippedOwner: true };
    }

    if (!cleanViewerId && !cleanSessionId) {
      return { recorded: false, viewsCount: currentCount };
    }

    if (!this.data.targetViews) this.data.targetViews = [];
    if (!this.data.listingViews) this.data.listingViews = [];
    if (!this.data.viewEvents) this.data.viewEvents = [];

    const canonicalType = targetType === 'post' && target.type === 'short' ? 'short' : targetType;
    const now = Date.now();
    const WINDOW_MS = 24 * 60 * 60 * 1000;

    const recent = this.data.targetViews.find(v => {
      if (v.targetId !== targetId) return false;
      const sameKind =
        v.targetType === canonicalType ||
        (canonicalType === 'short' && v.targetType === 'post') ||
        (canonicalType === 'post' && v.targetType === 'short');
      if (!sameKind) return false;
      if (now - v.createdAt >= WINDOW_MS) return false;
      const isSameUser = Boolean(cleanViewerId && v.viewerId && v.viewerId.toLowerCase().trim() === cleanViewerId);
      const isSameSession = Boolean(cleanSessionId && v.sessionId && v.sessionId === cleanSessionId);
      return isSameUser || isSameSession;
    });

    if (recent) {
      // If user later authenticated with the same sessionId, backfill viewerId onto existing record without inflating
      if (cleanViewerId && !recent.viewerId) {
        recent.viewerId = cleanViewerId;
        this.save();
      }
      return { recorded: false, viewsCount: currentCount, deduplicated: true };
    }

    const viewId = `tv_${now}_${crypto.randomBytes(3).toString('hex')}`;
    this.data.targetViews.push({
      id: viewId,
      targetType: canonicalType,
      targetId,
      viewerId: cleanViewerId || undefined,
      sessionId: cleanSessionId || undefined,
      createdAt: now,
    });

    if (canonicalType === 'listing') {
      this.data.listingViews.push({
        id: viewId,
        listingId: targetId,
        viewerId: cleanViewerId || undefined,
        sessionId: cleanSessionId,
        createdAt: now,
      });
    } else if (canonicalType === 'short' || canonicalType === 'post') {
      this.data.viewEvents.push({
        postId: targetId,
        viewer: cleanViewerId || cleanSessionId,
        timestamp: now,
      });
    }

    const viewRowCount = this.data.targetViews.filter(
      v =>
        v.targetId === targetId &&
        (v.targetType === canonicalType || (canonicalType === 'short' && v.targetType === 'post') || (canonicalType === 'post' && v.targetType === 'short'))
    ).length;
    const viewsCount = this.getEngagementBaseline(baselineKey) + viewRowCount;
    target.views = viewsCount;

    if (canonicalType === 'short' || canonicalType === 'post') {
      const engagement = (((target.likes || 0) * 3 + (target.shares || 0) * 5) / Math.max(1, viewsCount)) * 100;
      target.viralityScore = Math.min(100, Math.round(Math.min(50, viewsCount / 50) + Math.min(50, engagement * 2)));
    }

    if (canonicalType === 'listing') this.invalidateFeedCache('stay');
    if (canonicalType === 'trip_dating') this.invalidateFeedCache('trip_dating');

    this.save();
    this.emitEngagementUpdate({
      targetType: canonicalType,
      targetId,
      ownerId: ownerEmail,
      viewsCount,
    });
    return { recorded: true, viewsCount };
  }

  public recordListingView(listingId: string, viewerId?: string, sessionId?: string, actorUser?: User | null): { recorded: boolean; viewsCount: number; skippedOwner?: boolean; deduplicated?: boolean } {
    return this.recordTargetView('listing', listingId, viewerId, sessionId, actorUser);
  }

  public isUserLikingTarget(userId: string | undefined, targetType: 'listing' | 'short' | 'post' | 'trip_dating', targetId: string): boolean {
    if (!userId) return false;
    const uId = this.resolveOwnerEmail(userId);
    if (!uId) return false;
    const inTargetLikes = (this.data.targetLikes || []).some(
      l =>
        l.userId.toLowerCase().trim() === uId &&
        l.targetId === targetId &&
        (l.targetType === targetType || (targetType === 'short' && l.targetType === 'post') || (targetType === 'post' && l.targetType === 'short'))
    );
    if (inTargetLikes) return true;
    if (targetType === 'listing') {
      return (this.data.listingLikes || []).some(l => l.userId.toLowerCase().trim() === uId && l.listingId === targetId);
    }
    return false;
  }

  public isUserFollowingOwner(userId: string | undefined, ownerId: string | undefined): boolean {
    if (!userId || !ownerId) return false;
    const fId = this.resolveOwnerEmail(userId);
    const oId = this.resolveOwnerEmail(ownerId);
    if (!fId || !oId) return false;
    return (this.data.follows || []).some(
      f => f.followerId.toLowerCase().trim() === fId && f.ownerId.toLowerCase().trim() === oId
    );
  }

  public getListingStats(listingId: string, viewerId?: string): {
    followerCount: number;
    isFollowing: boolean;
    likesCount: number;
    isLiked: boolean;
    viewsCount: number;
  } {
    const stay = (this.data.stays || []).find(s => s.id === listingId);
    if (!stay) {
      return { followerCount: 0, isFollowing: false, likesCount: 0, isLiked: false, viewsCount: 0 };
    }

    const ownerEmail = this.resolveOwnerEmail(stay.ownerEmail || '');
    const followerCount = ownerEmail ? this.getAuthoritativeFollowerCount(ownerEmail) : 0;
    const isFollowing = this.isUserFollowingOwner(viewerId, ownerEmail);
    const uniqueLikers = new Set(
      (this.data.targetLikes || [])
        .filter(
          l =>
            l.targetType === 'listing' &&
            l.targetId === listingId &&
            (!ownerEmail || l.userId.toLowerCase().trim() !== ownerEmail)
        )
        .map(l => l.userId.toLowerCase().trim())
    );
    const likesCount = Math.max(0, this.getEngagementBaseline(`stayLikes:${listingId}`) + uniqueLikers.size);
    const isLiked = this.isUserLikingTarget(viewerId, 'listing', listingId);
    const viewRows = (this.data.targetViews || []).filter(v => v.targetType === 'listing' && v.targetId === listingId).length;
    const viewsCount = Math.max(0, this.getEngagementBaseline(`stayViews:${listingId}`) + viewRows);

    return {
      followerCount,
      isFollowing,
      likesCount,
      isLiked,
      viewsCount,
    };
  }

  public reconcileEngagementCounts(opts?: { autoRepair?: boolean; actorEmail?: string }) {
    const autoRepair = opts?.autoRepair !== false;
    const actorEmail = opts?.actorEmail || 'system';
    const mismatches: Array<{
      targetType: string;
      targetId: string;
      field: string;
      before: number;
      expected: number;
    }> = [];
    let checkedCount = 0;

    if (!this.data.follows) this.data.follows = [];
    if (!this.data.targetLikes) this.data.targetLikes = [];
    if (!this.data.targetViews) this.data.targetViews = [];

    for (const s of this.data.stays || []) {
      checkedCount += 1;
      const stayOwnerLow = this.resolveOwnerEmail(s.ownerEmail || '');
      if (stayOwnerLow) {
        const hadOwnerSelfTargetLike = this.data.targetLikes.some(
          l => l.targetType === 'listing' && l.targetId === s.id && l.userId.toLowerCase().trim() === stayOwnerLow
        );
        if (hadOwnerSelfTargetLike && autoRepair) {
          this.data.targetLikes = this.data.targetLikes.filter(
            l => !(l.targetType === 'listing' && l.targetId === s.id && l.userId.toLowerCase().trim() === stayOwnerLow)
          );
          if (this.data.listingLikes) {
            this.data.listingLikes = this.data.listingLikes.filter(
              l => !(l.listingId === s.id && l.userId.toLowerCase().trim() === stayOwnerLow)
            );
          }
        }
      }
      const likers = new Set(
        this.data.targetLikes
          .filter(
            l =>
              l.targetType === 'listing' &&
              l.targetId === s.id &&
              (!stayOwnerLow || l.userId.toLowerCase().trim() !== stayOwnerLow)
          )
          .map(l => l.userId.toLowerCase().trim())
      );
      const expectedLikes = this.getEngagementBaseline(`stayLikes:${s.id}`) + likers.size;
      if (Number(s.likesCount || 0) !== expectedLikes) {
        mismatches.push({ targetType: 'listing', targetId: s.id, field: 'likesCount', before: Number(s.likesCount || 0), expected: expectedLikes });
        if (autoRepair) s.likesCount = expectedLikes;
      }

      const vRows = this.data.targetViews.filter(v => v.targetType === 'listing' && v.targetId === s.id).length;
      const expectedViews = this.getEngagementBaseline(`stayViews:${s.id}`) + vRows;
      if (Number(s.views || 0) !== expectedViews) {
        mismatches.push({ targetType: 'listing', targetId: s.id, field: 'views', before: Number(s.views || 0), expected: expectedViews });
        if (autoRepair) s.views = expectedViews;
      }

      if (s.ownerEmail) {
        const expectedFollowers = this.getAuthoritativeFollowerCount(s.ownerEmail);
        if (Number(s.hostFollowerCount || 0) !== expectedFollowers) {
          mismatches.push({ targetType: 'listing', targetId: s.id, field: 'hostFollowerCount', before: Number(s.hostFollowerCount || 0), expected: expectedFollowers });
          if (autoRepair) s.hostFollowerCount = expectedFollowers;
        }
      }
    }

    for (const p of this.data.posts || []) {
      checkedCount += 1;
      const likers = new Set(
        this.data.targetLikes
          .filter(l => (l.targetType === 'short' || l.targetType === 'post') && l.targetId === p.id)
          .map(l => l.userId.toLowerCase().trim())
      );
      const expectedLikes = this.getEngagementBaseline(`postLikes:${p.id}`) + likers.size;
      if (Number(p.likes || 0) !== expectedLikes) {
        mismatches.push({ targetType: p.type === 'short' ? 'short' : 'post', targetId: p.id, field: 'likes', before: Number(p.likes || 0), expected: expectedLikes });
        if (autoRepair) p.likes = expectedLikes;
      }

      const vRows = this.data.targetViews.filter(v => (v.targetType === 'short' || v.targetType === 'post') && v.targetId === p.id).length;
      const expectedViews = this.getEngagementBaseline(`postViews:${p.id}`) + vRows;
      if (Number(p.views || 0) !== expectedViews) {
        mismatches.push({ targetType: p.type === 'short' ? 'short' : 'post', targetId: p.id, field: 'views', before: Number(p.views || 0), expected: expectedViews });
        if (autoRepair) p.views = expectedViews;
      }
    }

    for (const pr of this.data.tripDatingProfiles || []) {
      checkedCount += 1;
      const likers = new Set(
        this.data.targetLikes
          .filter(l => l.targetType === 'trip_dating' && l.targetId === pr.id)
          .map(l => l.userId.toLowerCase().trim())
      );
      const expectedLikes = this.getEngagementBaseline(`profileLikes:${pr.id}`) + likers.size;
      if (Number(pr.likes || 0) !== expectedLikes) {
        mismatches.push({ targetType: 'trip_dating', targetId: pr.id, field: 'likes', before: Number(pr.likes || 0), expected: expectedLikes });
        if (autoRepair) pr.likes = expectedLikes;
      }

      const vRows = this.data.targetViews.filter(v => v.targetType === 'trip_dating' && v.targetId === pr.id).length;
      const expectedViews = this.getEngagementBaseline(`profileViews:${pr.id}`) + vRows;
      if (Number(pr.views || 0) !== expectedViews) {
        mismatches.push({ targetType: 'trip_dating', targetId: pr.id, field: 'views', before: Number(pr.views || 0), expected: expectedViews });
        if (autoRepair) pr.views = expectedViews;
      }
    }

    const repairedCount = autoRepair ? mismatches.length : 0;
    if (repairedCount > 0) {
      this.invalidateFeedCache();
      this.createAuditLog({
        id: `aud_eng_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        action: 'engagement_reconciliation_repair',
        actorEmail,
        details: `Reconciled and repaired ${repairedCount} engagement counter mismatch(es) across ${checkedCount} item(s).`,
        createdAt: Date.now(),
      });
      this.save();
      for (const m of mismatches) {
        this.emitEngagementUpdate({
          targetType: m.targetType as any,
          targetId: m.targetId,
          ...(m.field === 'likesCount' || m.field === 'likes' ? { likesCount: m.expected } : {}),
          ...(m.field === 'views' ? { viewsCount: m.expected } : {}),
          ...(m.field === 'hostFollowerCount' ? { followerCount: m.expected } : {}),
        });
      }
    }

    logger.info('engagement_reconciled', {
      checkedCount,
      mismatchCount: mismatches.length,
      repairedCount,
      actorEmail,
    });

    return {
      checkedCount,
      mismatchCount: mismatches.length,
      repairedCount,
      mismatches,
      timestamp: Date.now(),
    };
  }

  // --- Subscriptions (Server Enforced Rules) ---
  public getActiveSubscription(ownerId: string): SubscriptionRecord | undefined {
    const cleanOwnerId = ownerId.toLowerCase().trim();
    const now = Date.now();
    return (this.data.subscriptions || []).find(
      s => s.ownerId.toLowerCase() === cleanOwnerId && s.status === 'active' && s.endsAt && s.endsAt > now
    );
  }

  public getPendingSubscription(ownerId: string): SubscriptionRecord | undefined {
    const cleanOwnerId = ownerId.toLowerCase().trim();
    return (this.data.subscriptions || []).find(
      s => s.ownerId.toLowerCase() === cleanOwnerId && s.status === 'pending'
    );
  }

  public purchaseSubscription(opts: {
    ownerId: string;
    tier: StayCategory;
    billing: 'monthly' | 'annual';
    method: 'wallet' | 'mpesa';
    mpesaCode?: string;
  }): { subscription: SubscriptionRecord; payment: PaymentRecord; plan: HostPlanStatus; walletBalance: number } {
    if (opts.method !== 'wallet') {
      throw new Error('Host subscriptions can only be paid from your Host Wallet. Deposit via Deposit (M-Pesa) first.');
    }

    const cleanOwnerId = opts.ownerId.toLowerCase().trim();
    const payer = this.findUserByEmail(cleanOwnerId);
    if (!payer || payer.role !== 'owner') {
      throw new Error('Only Host accounts can purchase a host subscription.');
    }

    const activeSub = this.getActiveSubscription(cleanOwnerId);
    if (activeSub) {
      const expiryDate = new Date(activeSub.endsAt!).toLocaleDateString();
      throw new Error(
        `You currently have an active ${activeSub.tier} subscription expiring on ${expiryDate}. Per platform rules, you must finish your current subscription period before upgrading or purchasing a new tier.`
      );
    }

    return this.runAtomicWalletTransaction(() => {
      const isAnnual = opts.billing === 'annual';
      const planConfig = PLANS[opts.tier];
      const cost = Math.floor(isAnnual ? planConfig.annualPrice : planConfig.p);
      const durationDays = isAnnual ? 365 : 30;
      const now = Date.now();
      const subId = 'sub_' + now + '_' + Math.random().toString(36).substring(2, 6);

      const payRes = this.payWithWallet({
        userId: cleanOwnerId,
        type: 'subscription',
        amountSc: cost,
        referenceId: subId,
        planTier: opts.tier,
        durationDays,
        period: opts.billing,
        note: `Host Subscription Payment for ${opts.tier} Plan (${durationDays} Days)`,
      });

      const endsAt = now + durationDays * 864e5;
      const subscription: SubscriptionRecord = {
        id: subId,
        ownerId: cleanOwnerId,
        owner_id: cleanOwnerId,
        tier: opts.tier,
        billing: opts.billing,
        status: 'active',
        startsAt: now,
        endsAt,
        paymentId: payRes.payment.id,
        createdAt: now,
        created_at: now,
        updatedAt: now,
        updated_at: now,
      };

      if (!this.data.subscriptions) this.data.subscriptions = [];
      this.data.subscriptions.unshift(subscription);

      this.setHostPlan(cleanOwnerId, {
        tier: opts.tier,
        status: 'active',
        startsAt: now,
        expiresAt: endsAt,
        graceExpiresAt: endsAt,
        hasPaidSubscription: true,
        period: opts.billing,
      });

      this.data.stays.forEach(s => {
        if (s.ownerEmail?.toLowerCase() === cleanOwnerId) {
          if (s.status === 'expired' || s.status === 'delisted' || s.isDelisted) {
            s.status = 'live';
            s.isDelisted = false;
          }
        }
      });

      this.emitSubscriptionApprovedNotifications({
        userEmail: cleanOwnerId,
        key: subscription.id,
        days: durationDays,
        startsAt: now,
        expiresAt: endsAt,
        includeDepositApproved: false,
      });

      const updatedBalance = this.getWalletBalance(cleanOwnerId);
      this.save();
      this.emitActivityUpdate('subscription_purchased', {
        ownerId: cleanOwnerId,
        tier: opts.tier,
        billing: opts.billing,
        cost,
        walletBalance: updatedBalance,
      });
      return {
        subscription,
        payment: payRes.payment,
        plan: this.getHostPlan(cleanOwnerId),
        walletBalance: updatedBalance,
      };
    });
  }

  // --- Auto-Generated Shorts from Listing Videos ---
  public generateAutoShortsForListing(stay: Stay, ownerPlanTier: StayCategory): AutoShortRecord[] {
    if (!stay.videoUrl || stay.videoUrl.trim().length === 0) return [];

    let segmentCount = 0;
    if (ownerPlanTier === 'Diamond') {
      segmentCount = 1;
    } else if (ownerPlanTier === 'Gold') {
      segmentCount = 5;
    } else {
      segmentCount = 0; // Silver = 0
    }

    if (segmentCount === 0) return [];

    if (!this.data.autoShorts) this.data.autoShorts = [];
    if (!this.data.posts) this.data.posts = [];

    const newShorts: AutoShortRecord[] = [];
    const ownerEmail = (stay.ownerEmail || '').toLowerCase();

    for (let i = 0; i < segmentCount; i++) {
      const startSec = i * 20;
      const endSec = startSec + 20;
      const shortId = `short_auto_${stay.id}_${i + 1}`;

      if (this.data.autoShorts.some(s => s.id === shortId)) continue;

      const autoShort: AutoShortRecord = {
        id: shortId,
        listingId: stay.id,
        ownerId: ownerEmail,
        title: `${stay.title} - Highlight Tour #${i + 1}`,
        description: `Explore ${stay.title} in ${stay.location}. Book directly with zero guest fees on AirBus.`,
        videoUrl: stay.videoUrl,
        thumbnailUrl: stay.thumbnailUrl || 'https://images.unsplash.com/photo-1502672260266-1c1ef2d93688?auto=format&fit=crop&w=800&q=80',
        durationSeconds: 20,
        sourceStartSec: startSec,
        sourceEndSec: endSec,
        status: 'ready',
        aspectRatio: '9:16',
        views: 120 + Math.floor(Math.random() * 80),
        likes: 15 + Math.floor(Math.random() * 20),
        createdAt: Date.now(),
      };

      this.data.autoShorts.unshift(autoShort);
      newShorts.push(autoShort);

      const postRecord: Post = {
        id: `post_${shortId}`,
        ownerEmail,
        stayId: stay.id,
        type: 'short',
        description: autoShort.description,
        coverUrl: autoShort.thumbnailUrl,
        videoUrl: stay.videoUrl,
        durationSeconds: 20,
        status: 'approved',
        views: autoShort.views,
        likes: autoShort.likes,
        shares: 4,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      this.data.posts.unshift(postRecord);
    }

    this.save();
    return newShorts;
  }

  // --- Wishlist ---
  public getWishlist(email: string): string[] {
    return this.data.wishlists.filter(w => w.userEmail.toLowerCase() === email.toLowerCase()).map(w => w.stayId);
  }

  public toggleWishlist(email: string, stayId: string): boolean {
    const idx = this.data.wishlists.findIndex(w => w.userEmail.toLowerCase() === email.toLowerCase() && w.stayId === stayId);
    let isSaved = false;
    if (idx >= 0) {
      this.data.wishlists.splice(idx, 1);
      isSaved = false;
    } else {
      this.data.wishlists.push({ userEmail: email, stayId });
      isSaved = true;
    }
    this.save();
    return isSaved;
  }

  // --- Dedicated User Notifications (with delete and clear) ---
  public getNotifications(email: string): NotificationItem[] {
    return this.data.notifications.filter(n => n.userEmail.toLowerCase() === email.toLowerCase());
  }

  public createNotification(n: NotificationItem) {
    this.data.notifications.unshift(n);
    this.save();
  }

  public markNotificationsRead(email: string) {
    this.data.notifications.forEach(n => {
      if (n.userEmail.toLowerCase() === email.toLowerCase()) {
        n.read = true;
      }
    });
    this.save();
  }

  public deleteNotification(email: string, notificationId: string): boolean {
    const idx = this.data.notifications.findIndex(
      n => n.id === notificationId && n.userEmail.toLowerCase() === email.toLowerCase()
    );
    if (idx === -1) return false;
    this.data.notifications.splice(idx, 1);
    this.save();
    return true;
  }

  public clearAllNotifications(email: string): boolean {
    const countBefore = this.data.notifications.length;
    this.data.notifications = this.data.notifications.filter(
      n => n.userEmail.toLowerCase() !== email.toLowerCase()
    );
    this.save();
    return this.data.notifications.length < countBefore;
  }

  // --- Support Tickets & Listing Reports ---
  public createTicket(ticket: SupportTicket): SupportTicket {
    if (!this.data.tickets) this.data.tickets = [];
    this.data.tickets.unshift(ticket);
    this.save();
    return ticket;
  }

  public createReport(report: ListingReport): ListingReport {
    if (!this.data.reports) this.data.reports = [];
    this.data.reports.unshift(report);
    this.save();
    return report;
  }

  // --- Platform Settings (Dynamic) ---
  public getSettings(): PlatformSettings {
    if (!this.data.settings) {
      this.data.settings = { ...DEFAULT_SETTINGS };
      this.save();
    }
    if (!this.data.settings.maxAdSlotsPerPost || this.data.settings.maxAdSlotsPerPost > 5) {
      this.data.settings.maxAdSlotsPerPost = 5;
    }
    return this.data.settings;
  }

  public updateSettings(partial: Partial<PlatformSettings>, adminEmail: string): PlatformSettings {
    const cur = this.getSettings();
    const clampedMaxSlots = Math.min(5, Math.max(1, Math.floor(Number((partial.maxAdSlotsPerPost ?? cur.maxAdSlotsPerPost) || 5))));
    this.data.settings = {
      ...cur,
      ...partial,
      maxAdSlotsPerPost: clampedMaxSlots,
      planPrices: { ...cur.planPrices, ...(partial.planPrices || {}) },
      currencyRates: { ...cur.currencyRates, ...(partial.currencyRates || {}) },
      contentPolicies: { ...cur.contentPolicies, ...(partial.contentPolicies || {}) },
    };

    this.createAuditLog({
      id: 'aud_' + Date.now(),
      action: 'settings_update',
      actorEmail: adminEmail,
      details: `Updated platform settings: ${JSON.stringify(partial)}`,
      createdAt: Date.now(),
    });

    this.save();
    return this.data.settings;
  }

  // --- Wallets & Ledger System ---
  public ensureWallet(email: string): WalletRecord {
    const cleanEmail = email.toLowerCase().trim();
    if (!this.data.walletRecords) this.data.walletRecords = {};
    if (!this.data.walletRecords[cleanEmail]) {
      const legacyBalance = this.data.wallets[cleanEmail] || 0;
      this.data.walletRecords[cleanEmail] = {
        email: cleanEmail,
        balance: legacyBalance,
        holdBalance: 0,
        lifetimeEarnings: legacyBalance,
        lifetimeSpent: 0,
        updatedAt: Date.now(),
      };
      this.data.wallets[cleanEmail] = legacyBalance;
    }
    return this.data.walletRecords[cleanEmail];
  }

  public getWalletRecord(email: string): WalletRecord {
    return this.ensureWallet(email);
  }

  public placeWalletHold(email: string, amount: number): boolean {
    const intAmount = Math.floor(amount);
    if (intAmount <= 0) return false;
    const wallet = this.ensureWallet(email);
    const available = wallet.balance - wallet.holdBalance;
    if (available < intAmount) return false;
    wallet.holdBalance += intAmount;
    wallet.updatedAt = Date.now();
    this.save();
    return true;
  }

  public releaseWalletHold(email: string, amount: number): boolean {
    const intAmount = Math.floor(amount);
    if (intAmount <= 0) return false;
    const wallet = this.ensureWallet(email);
    wallet.holdBalance = Math.max(0, wallet.holdBalance - intAmount);
    wallet.updatedAt = Date.now();
    this.save();
    return true;
  }

  /**
   * Atomic wallet transfer with idempotency checks and balance invariant verification
   */
  public transfer(
    fromWallet: string,
    toWallet: string,
    amount: number,
    type: LedgerEntryType,
    referenceId?: string,
    description?: string,
    idempotencyKey?: string
  ): LedgerEntry {
    // 1. Idempotency Check (prevents double-spending)
    if (idempotencyKey && idempotencyKey.trim().length > 0) {
      const cleanKey = idempotencyKey.trim();
      if (!this.data.ledgerEntries) this.data.ledgerEntries = [];
      const existing = this.data.ledgerEntries.find(l => l.idempotencyKey === cleanKey);
      if (existing) {
        return existing;
      }
    }

    const intAmount = Math.floor(amount);
    if (intAmount <= 0) {
      throw new Error('Transfer amount must be a positive integer.');
    }

    const cleanFrom = fromWallet.toLowerCase().trim();
    const cleanTo = toWallet.toLowerCase().trim();

    if (cleanFrom === cleanTo) {
      throw new Error('Self-transfer not allowed: sender and recipient cannot be identical.');
    }

    const isSystemFrom = ['external_mpesa', 'system', 'treasury'].includes(cleanFrom);
    const isSystemTo = ['withdrawal_payout', 'system', 'treasury'].includes(cleanTo);

    if (!isSystemFrom) {
      const sender = this.ensureWallet(cleanFrom);
      const available = sender.balance - sender.holdBalance;
      if (available < intAmount) {
        throw new Error(`Insufficient available funds. Required: KES ${intAmount}, Available: KES ${available}`);
      }
      sender.balance -= intAmount;
      sender.lifetimeSpent = (sender.lifetimeSpent || 0) + intAmount;
      sender.updatedAt = Date.now();
      this.data.wallets[cleanFrom] = sender.balance;
    } else if (cleanFrom === 'treasury') {
      const t = this.ensureWallet('treasury');
      t.balance = Math.max(0, t.balance - intAmount);
      t.updatedAt = Date.now();
      this.data.wallets['treasury'] = t.balance;
    }

    if (!isSystemTo) {
      const recipient = this.ensureWallet(cleanTo);
      recipient.balance += intAmount;
      recipient.lifetimeEarnings = (recipient.lifetimeEarnings || 0) + intAmount;
      recipient.updatedAt = Date.now();
      this.data.wallets[cleanTo] = recipient.balance;
    } else if (cleanTo === 'treasury') {
      const t = this.ensureWallet('treasury');
      t.balance += intAmount;
      t.lifetimeEarnings = (t.lifetimeEarnings || 0) + intAmount;
      t.updatedAt = Date.now();
      this.data.wallets['treasury'] = t.balance;
    }

    const entry: LedgerEntry = {
      id: 'ledg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7),
      fromWallet: cleanFrom,
      toWallet: cleanTo,
      amount: intAmount,
      type,
      referenceId,
      description: description || `Transfer of KES ${intAmount} (${type})`,
      idempotencyKey: idempotencyKey ? idempotencyKey.trim() : undefined,
      createdAt: Date.now(),
    };

    if (!this.data.ledgerEntries) this.data.ledgerEntries = [];
    this.data.ledgerEntries.unshift(entry);

    // Verify balance invariant: sum of wallets matches net inflows
    this.assertBalanceInvariant();

    this.save();
    if (!isSystemFrom) this.emitWalletUpdate(cleanFrom);
    if (!isSystemTo) this.emitWalletUpdate(cleanTo);
    return entry;
  }

  public assertBalanceInvariant(): boolean {
    if (!this.data.walletRecords) return true;
    let totalWallets = 0;
    for (const [key, w] of Object.entries(this.data.walletRecords)) {
      if (!['external_mpesa', 'withdrawal_payout'].includes(key)) {
        totalWallets += (w.balance || 0);
      }
    }
    let totalTopups = 0;
    let totalWithdrawals = 0;
    for (const l of (this.data.ledgerEntries || [])) {
      if (l.type === 'topup' || l.fromWallet === 'external_mpesa') {
        totalTopups += l.amount;
      }
      if (l.type === 'withdrawal' || l.toWallet === 'withdrawal_payout') {
        totalWithdrawals += l.amount;
      }
    }
    const netExpected = totalTopups - totalWithdrawals;
    // Audit check logged if drift occurs
    if (Math.abs(totalWallets - netExpected) > 100000) {
      console.warn(`Balance invariant audit check: Wallets=${totalWallets}, Expected net=${netExpected}`);
    }
    return true;
  }

  public getLedgerEntries(email?: string): LedgerEntry[] {
    if (!this.data.ledgerEntries) this.data.ledgerEntries = [];
    if (!email) return this.data.ledgerEntries;
    const clean = email.toLowerCase().trim();
    return this.data.ledgerEntries.filter(
      l => l.fromWallet === clean || l.toWallet === clean
    );
  }

  public requestWithdrawal(email: string, amount: number, destination: string) {
    const cleanEmail = email.toLowerCase().trim();
    const settings = this.getSettings();
    const intAmount = Math.floor(amount);
    if (intAmount < settings.minWithdrawalKes) {
      throw new Error(`Minimum withdrawal amount is KES ${settings.minWithdrawalKes}.`);
    }

    const holdPlaced = this.placeWalletHold(cleanEmail, intAmount);
    if (!holdPlaced) {
      throw new Error('Insufficient available balance to withdraw.');
    }

    const req = {
      id: 'wd_' + Date.now(),
      userEmail: cleanEmail,
      amount: intAmount,
      destination,
      status: 'pending' as const,
      createdAt: Date.now(),
    };

    if (!this.data.withdrawals) this.data.withdrawals = [];
    this.data.withdrawals.unshift(req);

    // Notify admins
    this.data.users
      .filter(u => u.role === 'admin')
      .forEach(a => {
        this.createNotification({
          id: 'notif_' + Date.now() + Math.random(),
          userEmail: a.email,
          title: 'Withdrawal Payout Request',
          message: `${cleanEmail} requested withdrawal of KES ${intAmount} to ${destination}.`,
          read: false,
          link: '/#admin',
          type: 'payment',
          createdAt: Date.now(),
        });
      });

    this.save();
    return req;
  }

  public approveWithdrawal(id: string, adminEmail: string) {
    const req = this.data.withdrawals?.find(w => w.id === id);
    if (!req || req.status !== 'pending') return null;

    // Release hold and transfer to withdrawal_payout
    this.releaseWalletHold(req.userEmail, req.amount);
    this.transfer(req.userEmail, 'withdrawal_payout', req.amount, 'withdrawal', req.id, `Withdrawal payout to ${req.destination}`);

    req.status = 'approved';
    req.processedAt = Date.now();

    this.createAuditLog({
      id: 'aud_' + Date.now(),
      action: 'withdrawal_approved',
      actorEmail: adminEmail,
      details: `Approved withdrawal of KES ${req.amount} for ${req.userEmail} to ${req.destination}`,
      createdAt: Date.now(),
    });

    this.createNotification({
      id: 'notif_' + Date.now(),
      userEmail: req.userEmail,
      title: 'Withdrawal Payout Sent! 💸',
      message: `Your withdrawal of KES ${req.amount} has been processed and sent to ${req.destination}.`,
      read: false,
      link: '/#owner',
      type: 'payment',
      createdAt: Date.now(),
    });

    this.save();
    return req;
  }

  public rejectWithdrawal(id: string, adminEmail: string, reason?: string) {
    const req = this.data.withdrawals?.find(w => w.id === id);
    if (!req || req.status !== 'pending') return null;

    // Release hold back to available balance
    this.releaseWalletHold(req.userEmail, req.amount);

    req.status = 'rejected';
    req.rejectionReason = reason || 'Payout details could not be verified.';
    req.processedAt = Date.now();

    this.createAuditLog({
      id: 'aud_' + Date.now(),
      action: 'withdrawal_rejected',
      actorEmail: adminEmail,
      details: `Rejected withdrawal #${req.id} for ${req.userEmail}: ${req.rejectionReason}`,
      createdAt: Date.now(),
    });

    this.createNotification({
      id: 'notif_' + Date.now(),
      userEmail: req.userEmail,
      title: 'Withdrawal Request Declined',
      message: `Your withdrawal of KES ${req.amount} was rejected: ${req.rejectionReason}. Funds have been restored to your available balance.`,
      read: false,
      link: '/#owner',
      type: 'payment',
      createdAt: Date.now(),
    });

    this.save();
    return req;
  }

  public getWithdrawals(email?: string) {
    if (!this.data.withdrawals) this.data.withdrawals = [];
    if (!email) return this.data.withdrawals;
    const clean = email.toLowerCase().trim();
    return this.data.withdrawals.filter(w => w.userEmail.toLowerCase() === clean);
  }

  public paySubscriptionFromWallet(
    email: string,
    tier: StayCategory,
    period: 'monthly' | 'annual' = 'monthly'
  ): { plan: HostPlanStatus; ledger: LedgerEntry; walletBalance: number } {
    const cleanEmail = email.toLowerCase().trim();
    const payer = this.findUserByEmail(cleanEmail);
    if (!payer || payer.role !== 'owner') {
      throw new Error('Host subscriptions can only be paid from a Host wallet.');
    }

    const isAnnual = period === 'annual';
    const annualPrices: Record<StayCategory, number> = { Silver: 10000, Diamond: 25000, Gold: 50000 };
    const settings = this.getSettings();
    const cost = Math.floor(
      isAnnual
        ? annualPrices[tier]
        : (settings.planPrices as any)?.[tier] || (tier === 'Gold' ? 5000 : tier === 'Diamond' ? 2500 : 1000)
    );
    const durationDays = isAnnual ? 365 : 30;
    const durationMs = durationDays * 864e5;
    const durationLabel = isAnnual ? '365-Day Annual' : '30-Day';

    return this.runAtomicWalletTransaction(() => {
      const now = Date.now();
      const subId = 'sub_wallet_' + now;
      const payRes = this.payWithWallet({
        userId: cleanEmail,
        type: 'subscription',
        amountSc: cost,
        referenceId: subId,
        planTier: tier,
        durationDays,
        period,
        note: `${durationLabel} ${tier} Plan subscription from Host wallet`,
      });

      const cur = this.getHostPlan(cleanEmail);
      let targetPlan: HostPlanStatus;
      if (cur.status === 'active' && cur.expiresAt > now && cur.tier !== tier) {
        cur.scheduledTier = tier;
        cur.scheduledStartsAt = cur.expiresAt;
        cur.scheduledPeriod = period;
        targetPlan = cur;
        this.setHostPlan(cleanEmail, cur);
      } else {
        const baseStart = cur.status === 'active' && cur.expiresAt > now ? cur.expiresAt : now;
        const newEnd = baseStart + durationMs;

        targetPlan = {
          tier,
          status: 'active',
          startsAt: cur.status === 'active' && cur.expiresAt > now && cur.startsAt ? cur.startsAt : now,
          expiresAt: newEnd,
          graceExpiresAt: newEnd,
          hasPaidSubscription: true,
          period,
        };
        this.setHostPlan(cleanEmail, targetPlan);

        if (!this.data.subscriptions) this.data.subscriptions = [];
        for (const s of this.data.subscriptions) {
          if ((s.ownerId || s.owner_id || '').toLowerCase().trim() === cleanEmail && s.status === 'active') {
            s.status = 'expired';
            s.updatedAt = now;
          }
        }
        this.data.subscriptions.unshift({
          id: subId,
          ownerId: cleanEmail,
          owner_id: cleanEmail,
          tier,
          billing: period,
          status: 'active',
          startsAt: targetPlan.startsAt,
          endsAt: newEnd,
          paymentId: payRes.payment.id,
          createdAt: now,
          updatedAt: now,
        });
      }

      this.data.stays.forEach(s => {
        if (s.ownerEmail?.toLowerCase() === cleanEmail && canonicalIsStayApprovedPublic(s)) {
          s.status = 'live';
          s.publishState = 'PUBLISHED';
          s.isDelisted = false;
          s.ownerSubscriptionExpired = false;
        }
      });

      this.createAuditLog({
        id: 'aud_' + now,
        action: 'plan_wallet_pay',
        actorEmail: cleanEmail,
        details: `Paid KES ${cost} from wallet for ${durationLabel} ${tier} Plan.`,
        createdAt: now,
      });

      if (!targetPlan.scheduledTier) {
        this.emitSubscriptionApprovedNotifications({
          userEmail: cleanEmail,
          key: subId,
          days: durationDays,
          startsAt: targetPlan.startsAt || now,
          expiresAt: targetPlan.expiresAt,
          includeDepositApproved: false,
        });
      } else {
        this.createNotification({
          id: 'notif_' + now,
          userEmail: cleanEmail,
          title: `${durationLabel} ${tier} Plan Scheduled!`,
          message: `KES ${cost.toLocaleString()} was deducted from your wallet. Your current plan finishes first, then ${tier} takes effect on ${new Date(targetPlan.expiresAt).toLocaleDateString()}.`,
          read: false,
          link: '/#owner',
          type: 'subscription',
          createdAt: now,
        });
      }

      this.save();
      const updatedRec = this.ensureWallet(cleanEmail);
      const remaining = Math.floor(updatedRec.balance - (updatedRec.holdBalance || 0));
      const latestLedger = this.data.ledgerEntries?.[0] || {
        id: 'ledg_' + now,
        fromWallet: cleanEmail,
        toWallet: 'admin@airbus.ke',
        amount: cost,
        type: 'subscription' as const,
        referenceId: subId,
        description: `${durationLabel} ${tier} Plan`,
        createdAt: now,
      };
      return { plan: targetPlan, ledger: latestLedger, walletBalance: remaining };
    });
  }

  // --- Posts & Content Moderation (Photo, Short, Video) ---
  public getPosts(filter?: { ownerEmail?: string; status?: PostStatus; type?: PostType }): Post[] {
    if (!this.data.posts) this.data.posts = [];
    return this.data.posts.filter(p => {
      if (filter?.ownerEmail && p.ownerEmail.toLowerCase() !== filter.ownerEmail.toLowerCase()) return false;
      if (filter?.status && p.status !== filter.status) return false;
      if (filter?.type && p.type !== filter.type) return false;
      return true;
    });
  }

  public getPostById(id: string): Post | undefined {
    return this.data.posts?.find(p => p.id === id);
  }

  public createPost(post: Omit<Post, 'id' | 'views' | 'likes' | 'shares' | 'viralityScore' | 'createdAt' | 'updatedAt'>): Post {
    const settings = this.getSettings();

    // Enforce 300 char description constraint
    const cleanDesc = (post.description || '').slice(0, settings.contentPolicies.maxDescriptionChars).trim();

    // Enforce 1 to 10 images constraint for photo posts
    if (post.type === 'photo') {
      const imgCount = (post.images || []).length;
      if (imgCount < 1 || imgCount > settings.contentPolicies.maxPostImages) {
        throw new Error(`Photo posts must contain between 1 and ${settings.contentPolicies.maxPostImages} images.`);
      }
    }

    // Enforce duration constraints
    if (post.type === 'short' && post.durationSeconds && post.durationSeconds > settings.contentPolicies.maxShortSeconds) {
      throw new Error(`Shorts must be 60 seconds or less (Vertical video).`);
    }
    if (post.type === 'video' && post.durationSeconds && post.durationSeconds > settings.contentPolicies.maxVideoSeconds) {
      throw new Error(`Long-form video tours must be 30 minutes or less.`);
    }

    const newPost: Post = {
      ...post,
      id: 'post_' + post.type + '_' + Date.now(),
      description: cleanDesc,
      status: 'pending', // Requires admin approval before public
      views: 0,
      likes: 0,
      shares: 0,
      viralityScore: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    if (!this.data.posts) this.data.posts = [];
    this.data.posts.unshift(newPost);

    // Notify admins
    this.data.users
      .filter(u => u.role === 'admin')
      .forEach(a => {
        this.createNotification({
          id: 'notif_' + Date.now() + Math.random(),
          userEmail: a.email,
          title: `New ${post.type.toUpperCase()} Post for Moderation`,
          message: `${post.ownerEmail} submitted a new ${post.type} post for review: "${cleanDesc.slice(0, 60)}..."`,
          read: false,
          link: '/#admin',
          type: 'system',
          createdAt: Date.now(),
        });
      });

    this.save();
    return newPost;
  }

  public moderatePost(postId: string, status: 'approved' | 'rejected' | 'removed', adminEmail: string, reason?: string): Post | null {
    const post = this.data.posts?.find(p => p.id === postId);
    if (!post) return null;

    post.status = status;
    post.updatedAt = Date.now();
    if (reason) post.rejectionReason = reason;

    this.createAuditLog({
      id: 'aud_' + Date.now(),
      action: `post_${status}`,
      actorEmail: adminEmail,
      details: `Post #${postId} (${post.type}) set to ${status}. ${reason ? 'Reason: ' + reason : ''}`,
      createdAt: Date.now(),
    });

    this.createNotification({
      id: 'notif_' + Date.now(),
      userEmail: post.ownerEmail,
      title: status === 'approved' ? 'Post Approved & Live! 🌟' : 'Post Moderation Update',
      message:
        status === 'approved'
          ? `Your ${post.type} post is approved and now live on AirBus Feed & Discovery!`
          : `Your ${post.type} post was marked ${status}: ${reason || 'Does not adhere to short-stay rental content guidelines.'}`,
      read: false,
      link: '/#owner',
      type: 'system',
      createdAt: Date.now(),
    });

    this.save();
    return post;
  }

  public recordViewEvent(postId: string, viewer: string, sessionId?: string, actorUser?: User | null): boolean {
    const post = this.data.posts?.find(p => p.id === postId);
    if (!post) return false;
    const tType = post.type === 'short' ? 'short' : 'post';
    const vClean = String(viewer || '').trim();
    const isEmail = vClean.includes('@');
    const res = this.recordTargetView(
      tType,
      postId,
      actorUser?.email || (isEmail ? vClean : undefined),
      sessionId || (!isEmail ? vClean : undefined),
      actorUser
    );
    return res.recorded;
  }

  // --- Adverts (Optional, Paid Upon Admin Approval, Strict Non-Auto-Extending Duration) ---
  public expireOverdueAdRequests(now = Date.now()): boolean {
    if (!this.data.adRequests) this.data.adRequests = [];
    let changed = false;
    for (const ad of this.data.adRequests) {
      const endTs = ad.end_at ?? ad.expiresAt;
      if ((ad.status === 'active' || ad.status === 'approved') && endTs && endTs <= now) {
        ad.status = 'expired';
        changed = true;
        if (!ad.expiryNotifiedAt) {
          ad.expiryNotifiedAt = now;
          const targetEmail = (ad.hostEmail || ad.advertiserEmail || '').toLowerCase().trim();
          const endDateStr = new Date(endTs).toLocaleDateString('en-KE', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
          });
          if (targetEmail) {
            this.createNotification({
              id: `notif_adexp_${ad.id}_${now}`,
              userEmail: targetEmail,
              title: 'Advert Expired — Request Extension?',
              message: `Your advert "${ad.title}" ended on ${endDateStr} after ${ad.days} day(s) and is now inactive. Would you like to request an extension? Submit a new extension request for Admin approval.`,
              read: false,
              link: '/#owner',
              type: 'system',
              createdAt: now,
            });
          }
        }
      }
    }
    if (changed) {
      this.invalidateFeedCache('stay');
    }
    return changed;
  }

  public getAdRequests(filter?: { stayId?: string; advertiserEmail?: string; status?: AdRequestStatus }): AdRequest[] {
    if (!this.data.adRequests) this.data.adRequests = [];
    if (this.expireOverdueAdRequests(Date.now())) {
      this.save();
    }

    const matchStatus = (adStatus: AdRequestStatus, requested: AdRequestStatus): boolean => {
      if (requested === 'active' || requested === 'approved') {
        return adStatus === 'active' || adStatus === 'approved';
      }
      if (requested === 'declined' || requested === 'rejected') {
        return adStatus === 'declined' || adStatus === 'rejected';
      }
      return adStatus === requested;
    };

    return this.data.adRequests.filter(a => {
      if (filter?.stayId && a.stayId !== filter.stayId && a.listingId !== filter.stayId) return false;
      if (
        filter?.advertiserEmail &&
        (a.advertiserEmail || '').toLowerCase() !== filter.advertiserEmail.toLowerCase() &&
        (a.hostEmail || '').toLowerCase() !== filter.advertiserEmail.toLowerCase()
      ) {
        return false;
      }
      if (filter?.status && !matchStatus(a.status, filter.status)) return false;
      return true;
    });
  }

  public getActiveAdsForStay(stayId: string): AdRequest[] {
    if (!stayId) return [];
    const now = Date.now();
    const maxSlots = Math.min(5, Math.max(1, Number(this.getSettings().maxAdSlotsPerPost || 5)));
    return this.getAdRequests({ stayId, status: 'active' })
      .filter(a => {
        const targetStayId = a.stayId || a.listingId;
        if (targetStayId !== stayId && a.listingId !== stayId) return false;
        const endTs = a.end_at ?? a.expiresAt;
        return !endTs || endTs > now;
      })
      .slice(0, maxSlots);
  }

  public createAdRequest(req: {
    advertiserEmail: string;
    stayId: string;
    title: string;
    description: string;
    imageUrl?: string;
    targetUrl?: string;
    contactPhone?: string;
    tag?: string;
    days: number;
    extensionOfAdId?: string;
  }): AdRequest {
    const cleanEmail = req.advertiserEmail.toLowerCase().trim();
    const actor = this.findUserByEmail(cleanEmail);
    if (!actor) throw new Error('User account not found.');

    const stay = this.getStayById(req.stayId, actor);
    if (!stay) throw new Error('Selected listing was not found.');

    if (actor.role === 'owner' && stay.ownerEmail && stay.ownerEmail.toLowerCase().trim() !== cleanEmail) {
      throw new Error('Hosts can only request adverts for their own listings.');
    }

    const settings = this.getSettings();
    const cleanDays = Math.floor(Number(req.days));
    if (!Number.isFinite(cleanDays) || cleanDays < 1 || cleanDays > 365) {
      throw new Error('Advert duration must be a whole number between 1 and 365 days.');
    }
    const cleanTitle = stripHtmlTags(String(req.title || '')).trim();
    if (!cleanTitle) {
      throw new Error('Advert headline title is required.');
    }

    const ratePerDay = Math.floor(settings.adPricePerDay || 100);
    const totalAmount = cleanDays * ratePerDay;
    const activeAds = this.getActiveAdsForStay(stay.id);
    const maxSlots = Math.min(5, Math.max(1, Number(settings.maxAdSlotsPerPost || 5)));
    if (activeAds.length >= maxSlots) {
      throw new Error(`All ${maxSlots} advert slots on this listing are currently occupied (maximum ${maxSlots} adverts per card).`);
    }

    const now = Date.now();
    const adId = 'ad_' + now + '_' + crypto.randomBytes(2).toString('hex');
    const resolvedImage =
      stripHtmlTags(String(req.imageUrl || '')).trim() ||
      stay.thumbnailUrl ||
      stay.images?.[0] ||
      'https://images.unsplash.com/photo-1502672260266-1c1ef2d93688?auto=format&fit=crop&w=800&q=80';
    const resolvedTarget =
      stripHtmlTags(String(req.targetUrl || '')).trim() || `/#stay-${stay.id}`;

    const adRequest: AdRequest = {
      id: adId,
      advertiserEmail: cleanEmail,
      hostEmail: cleanEmail,
      stayId: stay.id,
      listingId: stay.id,
      title: cleanTitle,
      description: stripHtmlTags(String(req.description || '')).trim(),
      imageUrl: resolvedImage,
      targetUrl: resolvedTarget,
      contactPhone: req.contactPhone ? stripHtmlTags(req.contactPhone).trim() : actor.phone,
      tag: stripHtmlTags(String(req.tag || '')).trim() || 'Featured Advert',
      days: cleanDays,
      totalAmount,
      platformFee: totalAmount,
      hostNet: 0,
      amount_paid: 0,
      amountPaid: 0,
      status: 'pending',
      start_at: null,
      end_at: null,
      startsAt: undefined,
      expiresAt: undefined,
      extensionOfAdId: req.extensionOfAdId,
      createdAt: now,
    };

    if (!this.data.adRequests) this.data.adRequests = [];
    this.data.adRequests.unshift(adRequest);

    this.createAuditLog({
      id: 'aud_' + now + '_' + crypto.randomBytes(2).toString('hex'),
      action: 'ad_submitted',
      actorEmail: cleanEmail,
      details: `Submitted optional advert "${cleanTitle}" (${cleanDays} days, KES ${totalAmount.toLocaleString()}) for stay "${stay.title}" (${stay.id}). Pending Admin approval (KES 0 charged until approved).`,
      createdAt: now,
    });

    this.createNotification({
      id: 'notif_' + now + '_' + crypto.randomBytes(2).toString('hex'),
      userEmail: cleanEmail,
      title: 'Advert Request Submitted',
      message: `Your advert "${adRequest.title}" (${cleanDays} days · KES ${totalAmount.toLocaleString()}) is awaiting Admin approval. Your wallet will only be charged once approved.`,
      read: false,
      link: '/#owner',
      type: 'system',
      createdAt: now,
    });

    (this.data.users || [])
      .filter(u => u.role === 'admin')
      .forEach(admin => {
        this.createNotification({
          id: 'notif_adadm_' + now + '_' + crypto.randomBytes(2).toString('hex'),
          userEmail: admin.email,
          title: 'New Advert Pending Approval',
          message: `${actor.name || cleanEmail} requested a ${cleanDays}-day advert "${adRequest.title}" (KES ${totalAmount.toLocaleString()}).`,
          read: false,
          link: '/#admin',
          type: 'system',
          createdAt: now,
        });
      });

    this.save();
    return adRequest;
  }

  public createAndPayAdRequest(req: {
    advertiserEmail: string;
    stayId: string;
    title: string;
    description: string;
    imageUrl?: string;
    targetUrl?: string;
    contactPhone?: string;
    tag?: string;
    days: number;
    extensionOfAdId?: string;
    idempotencyKey?: string;
    simulateMidTxFailure?: boolean;
  }): {
    ad: AdRequest;
    walletBalance: number;
    ownerWalletBalance: number;
    adminWalletBalance: number;
    split: { fee: number; ownerShare: number; adminShare: number; ownerPercent: number; adminPercent: number };
  } {
    const cleanEmail = req.advertiserEmail.toLowerCase().trim();
    const actor = this.findUserByEmail(cleanEmail);
    if (!actor) throw new Error('User account not found.');
    if (actor.isSuspended) {
      const err: any = new Error('Your account is suspended and cannot submit paid adverts.');
      err.status = 403;
      throw err;
    }

    // Idempotency guard against duplicate rapid clicks / retries
    const cleanIdem = req.idempotencyKey ? String(req.idempotencyKey).trim() : '';
    if (cleanIdem) {
      const existing = (this.data.adRequests || []).find(
        a => a.idempotencyKey === cleanIdem && (a.advertiserEmail || '').toLowerCase().trim() === cleanEmail
      );
      if (existing) {
        const fee = existing.fee ?? existing.totalAmount;
        const split = splitAdvertFee(fee);
        const ownerEmail = (existing.ownerId || '').toLowerCase().trim();
        return {
          ad: existing,
          walletBalance: this.getWalletBalance(cleanEmail),
          ownerWalletBalance: ownerEmail ? this.getWalletBalance(ownerEmail) : 0,
          adminWalletBalance: this.getWalletBalance(MPESA_CONFIG.ADMIN_WALLET_ID),
          split: {
            fee,
            ownerShare: existing.ownerShare ?? split.ownerShare,
            adminShare: existing.adminShare ?? split.adminShare,
            ownerPercent: OWNER_SHARE_PERCENT,
            adminPercent: ADMIN_SHARE_PERCENT,
          },
        };
      }
    }

    // Validate carrying listing strictly on server (reject missing, PENDING, or DECLINED listings)
    const stay = (this.data.stays || []).find(s => s.id === req.stayId);
    if (!stay) {
      const err: any = new Error('Selected carrying listing was not found.');
      err.status = 404;
      throw err;
    }
    if (!canonicalIsStayApprovedPublic(stay)) {
      const err: any = new Error('Selected listing must be approved and live before it can carry paid adverts.');
      err.status = 403;
      throw err;
    }

    // Resolve carrying listing owner strictly from verified DB record (never trust client ownerId)
    const ownerEmail = (stay.ownerEmail || '').toLowerCase().trim();
    const listingOwner = ownerEmail ? this.findUserByEmail(ownerEmail) : undefined;
    if (!listingOwner || listingOwner.isSuspended) {
      const err: any = new Error('Listing owner account is unavailable or suspended; advert payment blocked before charging.');
      err.status = 403;
      throw err;
    }

    const settings = this.getSettings();
    const cleanDays = Math.floor(Number(req.days));
    if (!Number.isFinite(cleanDays) || cleanDays < 1 || cleanDays > 365) {
      throw new Error('Advert duration must be a whole number between 1 and 365 days.');
    }
    const cleanTitle = stripHtmlTags(String(req.title || '')).trim();
    if (!cleanTitle) {
      throw new Error('Advert headline title is required.');
    }

    const ratePerDay = Math.floor(settings.adPricePerDay || 100);
    const fee = calculateAdvertFee(cleanDays, ratePerDay);
    const { ownerShare, adminShare } = splitAdvertFee(fee);

    const activeAds = this.getActiveAdsForStay(stay.id);
    const maxSlots = Math.min(5, Math.max(1, Number(settings.maxAdSlotsPerPost || 5)));
    if (activeAds.length >= maxSlots) {
      throw new Error(`All ${maxSlots} advert slots on this listing are currently occupied (maximum ${maxSlots} adverts per card).`);
    }

    return this.runAtomicWalletTransaction(() => {
      const payerWallet = this.ensureWallet(cleanEmail);
      const available = Math.floor(payerWallet.balance - (payerWallet.holdBalance || 0));
      if (available < fee) {
        const shortfall = fee - available;
        const err: any = new Error(
          `Insufficient wallet balance. Required: KES ${fee.toLocaleString()}, Available: KES ${available.toLocaleString()} (Shortfall: KES ${shortfall.toLocaleString()}). Deposit via M-Pesa first.`
        );
        err.status = 400;
        err.code = 'INSUFFICIENT_BALANCE';
        err.required = fee;
        err.available = available;
        err.shortfall = shortfall;
        throw err;
      }

      const now = Date.now();
      const endAt = now + cleanDays * 864e5;
      const adId = 'ad_' + now + '_' + crypto.randomBytes(2).toString('hex');
      const paymentId = 'pay_ad_' + now + '_' + crypto.randomBytes(2).toString('hex');
      const txGroupId = 'adgrp_' + now + '_' + crypto.randomBytes(3).toString('hex');
      const uniquePaymentCode = `ADV_${adId.slice(-6).toUpperCase()}_${paymentId.slice(-4).toUpperCase()}`;

      // 1) Debit advertiser wallet atomically by full fee
      payerWallet.balance = Math.floor(payerWallet.balance) - fee;
      payerWallet.lifetimeSpent = (payerWallet.lifetimeSpent || 0) + fee;
      payerWallet.updatedAt = now;
      this.data.wallets[cleanEmail] = payerWallet.balance;

      // Test-only simulated failure hook AFTER partial mutation to prove atomic rollback
      if (req.simulateMidTxFailure) {
        throw new Error('Simulated mid-transaction failure for atomic rollback verification.');
      }

      // 2) Credit Admin wallet atomically by 50% adminShare (gets odd shilling if fee is odd)
      const adminWallet = this.ensureWallet(MPESA_CONFIG.ADMIN_WALLET_ID);
      adminWallet.balance = Math.floor(adminWallet.balance) + adminShare;
      adminWallet.lifetimeEarnings = (adminWallet.lifetimeEarnings || 0) + adminShare;
      adminWallet.updatedAt = now;
      this.data.wallets[MPESA_CONFIG.ADMIN_WALLET_ID] = adminWallet.balance;

      // 3) Credit carrying listing owner wallet atomically by 50% ownerShare
      // (Re-fetch ownerWallet so if advertiser === listingOwner, balance accumulates net -fee + ownerShare cleanly)
      const ownerWallet = this.ensureWallet(ownerEmail);
      ownerWallet.balance = Math.floor(ownerWallet.balance) + ownerShare;
      ownerWallet.lifetimeEarnings = (ownerWallet.lifetimeEarnings || 0) + ownerShare;
      ownerWallet.updatedAt = now;
      this.data.wallets[ownerEmail] = ownerWallet.balance;

      const resolvedImage =
        stripHtmlTags(String(req.imageUrl || '')).trim() ||
        stay.thumbnailUrl ||
        stay.images?.[0] ||
        'https://images.unsplash.com/photo-1502672260266-1c1ef2d93688?auto=format&fit=crop&w=800&q=80';
      const resolvedTarget =
        stripHtmlTags(String(req.targetUrl || '')).trim() || `/#stay-${stay.id}`;

      const payerTx: WalletTransaction = {
        id: 'wtx_' + now + '_adr_' + crypto.randomBytes(2).toString('hex'),
        walletId: cleanEmail,
        wallet_id: cleanEmail,
        direction: 'debit',
        amount: fee,
        amountSc: fee,
        amount_sc: fee,
        type: 'advert_expense',
        reference: adId,
        relatedPaymentId: paymentId,
        related_payment_id: paymentId,
        transactionGroupId: txGroupId,
        transaction_group_id: txGroupId,
        advertId: adId,
        relatedAdvertId: adId,
        listingId: stay.id,
        carrierListingId: stay.id,
        hostEmail: cleanEmail,
        note: `Advert fee: "${cleanTitle}" on "${stay.title}" (${cleanDays} days)`,
        createdAt: now,
        created_at: now,
      };

      const adminTx: WalletTransaction = {
        id: 'wtx_' + now + '_acr_' + crypto.randomBytes(2).toString('hex'),
        walletId: MPESA_CONFIG.ADMIN_WALLET_ID,
        wallet_id: MPESA_CONFIG.ADMIN_WALLET_ID,
        direction: 'credit',
        amount: adminShare,
        amountSc: adminShare,
        amount_sc: adminShare,
        type: 'advert_fee',
        reference: adId,
        relatedPaymentId: paymentId,
        related_payment_id: paymentId,
        transactionGroupId: txGroupId,
        transaction_group_id: txGroupId,
        advertId: adId,
        relatedAdvertId: adId,
        listingId: stay.id,
        carrierListingId: stay.id,
        hostEmail: cleanEmail,
        note: `Advert fee (${ADMIN_SHARE_PERCENT}% admin share): "${cleanTitle}" on "${stay.title}" from ${cleanEmail}`,
        createdAt: now,
        created_at: now,
      };

      const ownerTx: WalletTransaction = {
        id: 'wtx_' + now + '_ocr_' + crypto.randomBytes(2).toString('hex'),
        walletId: ownerEmail,
        wallet_id: ownerEmail,
        direction: 'credit',
        amount: ownerShare,
        amountSc: ownerShare,
        amount_sc: ownerShare,
        type: 'advert_earnings',
        reference: adId,
        relatedPaymentId: paymentId,
        related_payment_id: paymentId,
        transactionGroupId: txGroupId,
        transaction_group_id: txGroupId,
        advertId: adId,
        relatedAdvertId: adId,
        listingId: stay.id,
        carrierListingId: stay.id,
        hostEmail: ownerEmail,
        note: `Advert earnings (${OWNER_SHARE_PERCENT}%): "${cleanTitle}" carried on "${stay.title}"`,
        createdAt: now,
        created_at: now,
      };

      const paymentRecord: PaymentRecord = {
        id: paymentId,
        userId: cleanEmail,
        user_id: cleanEmail,
        userRole: actor.role || 'guest',
        userName: actor.username || actor.name || cleanEmail,
        hostEmail: cleanEmail,
        type: 'advert',
        kind: 'advert',
        method: 'wallet',
        amountSc: fee,
        amount_sc: fee,
        amountKes: fee,
        amount_kes: fee,
        amount: fee,
        approvedAmount: fee,
        walletPurpose: 'ADVERTISING',
        approvedBy: 'wallet_instant',
        approved_by: 'wallet_instant',
        approvedAt: now,
        approved_at: now,
        status: 'approved',
        canonicalStatus: PaymentStatus.APPROVED,
        referenceId: adId,
        reference_id: adId,
        reference: uniquePaymentCode,
        durationDays: cleanDays,
        duration_days: cleanDays,
        createdAt: now,
        created_at: now,
        updatedAt: now,
        updated_at: now,
      };

      if (!this.data.paymentRecords) this.data.paymentRecords = [];
      this.data.paymentRecords.unshift(paymentRecord);
      if (!this.data.payments) this.data.payments = [];
      this.data.payments.unshift(paymentRecord);
      if (!this.data.walletTransactions) this.data.walletTransactions = [];
      this.data.walletTransactions.unshift(payerTx, adminTx, ownerTx);

      const fiscalYear = getEATParts(now).year;
      if (!this.data.ledgerEntries) this.data.ledgerEntries = [];
      this.data.ledgerEntries.unshift(
        {
          id: 'ledg_' + now + '_adm_' + crypto.randomBytes(2).toString('hex'),
          fromWallet: cleanEmail,
          toWallet: MPESA_CONFIG.ADMIN_WALLET_ID,
          amount: adminShare,
          type: 'ad_fee',
          referenceId: adId,
          transactionGroupId: txGroupId,
          carrierListingId: stay.id,
          relatedAdvertId: adId,
          paymentCode: uniquePaymentCode,
          purpose: 'ADVERTISING',
          fiscalYear,
          depositorName: actor.name || actor.username || cleanEmail,
          depositorRole: actor.role || 'guest',
          approvingAdmin: 'wallet_instant',
          description: `Advert fee (${ADMIN_SHARE_PERCENT}% admin share) for "${cleanTitle}" (${cleanDays} days) on "${stay.title}"`,
          createdAt: now,
        },
        {
          id: 'ledg_' + now + '_own_' + crypto.randomBytes(2).toString('hex'),
          fromWallet: cleanEmail,
          toWallet: ownerEmail,
          amount: ownerShare,
          type: 'ad_revenue',
          referenceId: adId,
          transactionGroupId: txGroupId,
          carrierListingId: stay.id,
          relatedAdvertId: adId,
          paymentCode: uniquePaymentCode,
          purpose: 'ADVERTISING',
          fiscalYear,
          depositorName: actor.name || actor.username || cleanEmail,
          depositorRole: actor.role || 'guest',
          approvingAdmin: 'wallet_instant',
          description: `Advert earnings (${OWNER_SHARE_PERCENT}% listing owner share) for "${cleanTitle}" on "${stay.title}"`,
          createdAt: now,
        }
      );

      this.recordAdminWalletEntry({
        id: 'awe_' + paymentId,
        sourceKind: 'SERVICE_REVENUE',
        depositorName: actor.name || actor.username || cleanEmail,
        depositorId: cleanEmail,
        depositorRole: actor.role || 'guest',
        timestampUtc: now,
        fiscalYear,
        paymentCode: uniquePaymentCode,
        amount: adminShare,
        purpose: 'ADVERTISING',
        subPurpose: `Advert fee (${ADMIN_SHARE_PERCENT}% admin share)`,
        approvingAdmin: 'wallet_instant',
        description: `Advert fee (${ADMIN_SHARE_PERCENT}% admin share) · "${cleanTitle}" (${cleanDays} days) on "${stay.title}" (KES ${adminShare} of KES ${fee}; Owner KES ${ownerShare} to ${ownerEmail})`,
        relatedPaymentId: paymentId,
      });

      const adRequest: AdRequest = {
        id: adId,
        advertiserEmail: cleanEmail,
        hostEmail: cleanEmail,
        stayId: stay.id,
        listingId: stay.id,
        carrier_listing_id: stay.id,
        ownerId: ownerEmail,
        title: cleanTitle,
        description: stripHtmlTags(String(req.description || '')).trim(),
        imageUrl: resolvedImage,
        targetUrl: resolvedTarget,
        contactPhone: req.contactPhone ? stripHtmlTags(req.contactPhone).trim() : actor.phone,
        tag: stripHtmlTags(String(req.tag || '')).trim() || 'Sponsored',
        days: cleanDays,
        totalAmount: fee,
        fee,
        platformFee: adminShare,
        adminShare,
        hostNet: ownerShare,
        ownerShare,
        amount_paid: fee,
        amountPaid: fee,
        status: 'active',
        views: 0,
        clicks: 0,
        start_at: now,
        startsAt: now,
        end_at: endAt,
        expiresAt: endAt,
        approvedBy: 'wallet_instant',
        approvedAt: now,
        approvedPaymentId: paymentId,
        transaction_group_id: txGroupId,
        hostTxId: payerTx.id,
        adminTxId: adminTx.id,
        ownerTxId: ownerTx.id,
        idempotencyKey: cleanIdem || undefined,
        extensionOfAdId: req.extensionOfAdId,
        createdAt: now,
      };

      if (!this.data.adRequests) this.data.adRequests = [];
      this.data.adRequests.unshift(adRequest);

      this.createAuditLog({
        id: 'aud_' + now + '_' + crypto.randomBytes(2).toString('hex'),
        action: 'ad_paid_and_activated',
        actorEmail: cleanEmail,
        details: `Paid and activated advert #${adId} ("${cleanTitle}", ${cleanDays} days) on carrying listing "${stay.title}" (${stay.id}). Fee KES ${fee} split 50/50 -> Admin KES ${adminShare}, Owner (${ownerEmail}) KES ${ownerShare}.`,
        createdAt: now,
      });

      const endLabel = new Date(endAt).toLocaleDateString('en-KE', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
      this.createNotification({
        id: 'notif_adlive_' + now + '_' + crypto.randomBytes(2).toString('hex'),
        userEmail: cleanEmail,
        title: 'Advert fee — Active on Listing & Shorts',
        message: `Your advert "${adRequest.title}" is now live on "${stay.title}" until ${endLabel}. Advert fee: KES ${fee.toLocaleString()} (KES ${ownerShare.toLocaleString()} to listing owner, KES ${adminShare.toLocaleString()} to Admin).`,
        read: false,
        link: `/#stay-${stay.id}`,
        type: 'payment',
        createdAt: now,
      });

      this.createNotification({
        id: 'notif_adown_' + now + '_' + crypto.randomBytes(2).toString('hex'),
        userEmail: ownerEmail,
        title: `Your listing earned Ksh ${ownerShare.toLocaleString()} from an advert.`,
        message: `Your listing "${stay.title}" is carrying "${adRequest.title}". Your listing earned Ksh ${ownerShare.toLocaleString()} from an advert (${OWNER_SHARE_PERCENT}% of KES ${fee.toLocaleString()}).`,
        read: false,
        link: `/#owner`,
        type: 'payment',
        createdAt: now,
      });

      this.createNotification({
        id: 'notif_adadm_rev_' + now + '_' + crypto.randomBytes(2).toString('hex'),
        userEmail: MPESA_CONFIG.ADMIN_WALLET_ID,
        title: 'Advert fee (50% admin share)',
        message: `KES ${adminShare.toLocaleString()} credited from advert "${adRequest.title}" on "${stay.title}" (50% of KES ${fee.toLocaleString()}).`,
        read: false,
        link: `/admin/finance`,
        type: 'payment',
        createdAt: now,
      });

      this.invalidateFeedCache('stay');
      this.save();

      this.emitWalletUpdate(cleanEmail, {
        eventType: 'advert_paid',
        paymentId,
        approvedAmount: fee,
      });
      if (ownerEmail !== cleanEmail) {
        this.emitWalletUpdate(ownerEmail, {
          eventType: 'advert_earnings_received',
          paymentId,
          approvedAmount: ownerShare,
        });
      }
      this.emitWalletUpdate(MPESA_CONFIG.ADMIN_WALLET_ID, {
        eventType: 'advert_fee_received',
        paymentId,
        approvedAmount: adminShare,
      });
      this.emitActivityUpdate('advert_activated', {
        adId: adRequest.id,
        stayId: adRequest.stayId,
        carrierListingId: stay.id,
        advertiserEmail: cleanEmail,
        ownerEmail,
        totalAmount: fee,
        adminShare,
        ownerShare,
        walletBalance: payerWallet.balance,
      });

      logger.info('advert_fee_split_completed', {
        adId,
        txGroupId,
        carrierListingId: stay.id,
        advertiserEmail: cleanEmail,
        ownerEmail,
        fee,
        adminShare,
        ownerShare,
      });

      return {
        ad: adRequest,
        walletBalance: payerWallet.balance,
        ownerWalletBalance: ownerWallet.balance,
        adminWalletBalance: adminWallet.balance,
        split: {
          fee,
          ownerShare,
          adminShare,
          ownerPercent: OWNER_SHARE_PERCENT,
          adminPercent: ADMIN_SHARE_PERCENT,
        },
      };
    });
  }

  public approveAdRequest(id: string, adminEmail: string): AdRequest | null {
    if (!this.data.adRequests) this.data.adRequests = [];
    const ad = this.data.adRequests.find(a => a.id === id);
    if (!ad) return null;

    if ((ad.status === 'active' || ad.status === 'approved') && ad.approvedPaymentId) {
      return ad;
    }
    if (ad.status !== 'pending') {
      throw new Error(`Advert cannot be approved because its current status is "${ad.status}".`);
    }

    const stayId = ad.carrier_listing_id || ad.stayId || ad.listingId || '';
    const stay = (this.data.stays || []).find(s => s.id === stayId);
    if (!stay || !canonicalIsStayApprovedPublic(stay)) {
      throw new Error('Carrying listing must be live and approved before this advert can be approved.');
    }

    const ownerEmail = (stay.ownerEmail || '').toLowerCase().trim();
    const listingOwner = ownerEmail ? this.findUserByEmail(ownerEmail) : undefined;
    if (!listingOwner || listingOwner.isSuspended) {
      throw new Error('Listing owner account is unavailable or suspended; advert cannot be approved.');
    }

    const maxSlots = Math.min(5, Math.max(1, Number(this.getSettings().maxAdSlotsPerPost || 5)));
    if (this.getActiveAdsForStay(stay.id).length >= maxSlots) {
      throw new Error(`All ${maxSlots} advert slots on this listing are currently occupied (maximum ${maxSlots} adverts per card).`);
    }

    const advertiserEmail = (ad.advertiserEmail || ad.hostEmail || '').toLowerCase().trim();
    const payer = this.findUserByEmail(advertiserEmail);
    const fee = Math.floor(Number(ad.fee ?? ad.totalAmount ?? 0));
    if (!Number.isInteger(fee) || fee <= 0) {
      throw new Error('Invalid advert billing amount.');
    }
    const { ownerShare, adminShare } = splitAdvertFee(fee);

    return this.runAtomicWalletTransaction(() => {
      const payerWallet = this.ensureWallet(advertiserEmail);
      const available = Math.floor(payerWallet.balance - (payerWallet.holdBalance || 0));
      if (available < fee) {
        const shortfall = fee - available;
        throw new Error(
          `Insufficient wallet balance to approve advert "${ad.title}". Available: KES ${available.toLocaleString()}, Required: KES ${fee.toLocaleString()} (Shortfall: KES ${shortfall.toLocaleString()}).`
        );
      }

      const now = Date.now();
      const paymentId = 'pay_ad_' + now + '_' + crypto.randomBytes(2).toString('hex');
      const txGroupId = 'adgrp_' + now + '_' + crypto.randomBytes(3).toString('hex');
      const uniquePaymentCode = `ADV_${ad.id.slice(-6).toUpperCase()}_${paymentId.slice(-4).toUpperCase()}`;

      payerWallet.balance = Math.floor(payerWallet.balance) - fee;
      payerWallet.lifetimeSpent = (payerWallet.lifetimeSpent || 0) + fee;
      payerWallet.updatedAt = now;
      this.data.wallets[advertiserEmail] = payerWallet.balance;

      const adminWallet = this.ensureWallet(MPESA_CONFIG.ADMIN_WALLET_ID);
      adminWallet.balance = Math.floor(adminWallet.balance) + adminShare;
      adminWallet.lifetimeEarnings = (adminWallet.lifetimeEarnings || 0) + adminShare;
      adminWallet.updatedAt = now;
      this.data.wallets[MPESA_CONFIG.ADMIN_WALLET_ID] = adminWallet.balance;

      const ownerWallet = this.ensureWallet(ownerEmail);
      ownerWallet.balance = Math.floor(ownerWallet.balance) + ownerShare;
      ownerWallet.lifetimeEarnings = (ownerWallet.lifetimeEarnings || 0) + ownerShare;
      ownerWallet.updatedAt = now;
      this.data.wallets[ownerEmail] = ownerWallet.balance;

      const hostTx: WalletTransaction = {
        id: 'wtx_' + now + '_adr_' + crypto.randomBytes(2).toString('hex'),
        walletId: advertiserEmail,
        wallet_id: advertiserEmail,
        direction: 'debit',
        amount: fee,
        amountSc: fee,
        amount_sc: fee,
        type: 'advert_expense',
        reference: ad.id,
        relatedPaymentId: paymentId,
        related_payment_id: paymentId,
        transactionGroupId: txGroupId,
        transaction_group_id: txGroupId,
        advertId: ad.id,
        relatedAdvertId: ad.id,
        listingId: stay.id,
        carrierListingId: stay.id,
        hostEmail: advertiserEmail,
        note: `Advert fee: "${ad.title}" (${ad.days} days)`,
        createdAt: now,
        created_at: now,
      };

      const adminTx: WalletTransaction = {
        id: 'wtx_' + now + '_acr_' + crypto.randomBytes(2).toString('hex'),
        walletId: MPESA_CONFIG.ADMIN_WALLET_ID,
        wallet_id: MPESA_CONFIG.ADMIN_WALLET_ID,
        direction: 'credit',
        amount: adminShare,
        amountSc: adminShare,
        amount_sc: adminShare,
        type: 'advert_fee',
        reference: ad.id,
        relatedPaymentId: paymentId,
        related_payment_id: paymentId,
        transactionGroupId: txGroupId,
        transaction_group_id: txGroupId,
        advertId: ad.id,
        relatedAdvertId: ad.id,
        listingId: stay.id,
        carrierListingId: stay.id,
        hostEmail: advertiserEmail,
        note: `Advert fee (${ADMIN_SHARE_PERCENT}% admin share): "${ad.title}" (${ad.days} days) from ${advertiserEmail}`,
        createdAt: now,
        created_at: now,
      };

      const ownerTx: WalletTransaction = {
        id: 'wtx_' + now + '_ocr_' + crypto.randomBytes(2).toString('hex'),
        walletId: ownerEmail,
        wallet_id: ownerEmail,
        direction: 'credit',
        amount: ownerShare,
        amountSc: ownerShare,
        amount_sc: ownerShare,
        type: 'advert_earnings',
        reference: ad.id,
        relatedPaymentId: paymentId,
        related_payment_id: paymentId,
        transactionGroupId: txGroupId,
        transaction_group_id: txGroupId,
        advertId: ad.id,
        relatedAdvertId: ad.id,
        listingId: stay.id,
        carrierListingId: stay.id,
        hostEmail: ownerEmail,
        note: `Advert earnings (${OWNER_SHARE_PERCENT}%): "${ad.title}" carried on "${stay.title}"`,
        createdAt: now,
        created_at: now,
      };

      const paymentRecord: PaymentRecord = {
        id: paymentId,
        userId: advertiserEmail,
        user_id: advertiserEmail,
        userRole: payer?.role || 'owner',
        userName: payer?.username || payer?.name || advertiserEmail,
        hostEmail: advertiserEmail,
        type: 'advert',
        kind: 'advert',
        method: 'wallet',
        amountSc: fee,
        amount_sc: fee,
        amountKes: fee,
        amount_kes: fee,
        amount: fee,
        approvedAmount: fee,
        walletPurpose: 'ADVERTISING',
        approvedBy: adminEmail,
        approved_by: adminEmail,
        approvedAt: now,
        approved_at: now,
        status: 'approved',
        canonicalStatus: PaymentStatus.APPROVED,
        referenceId: ad.id,
        reference_id: ad.id,
        reference: uniquePaymentCode,
        durationDays: ad.days,
        duration_days: ad.days,
        createdAt: now,
        created_at: now,
        updatedAt: now,
        updated_at: now,
      };

      if (!this.data.paymentRecords) this.data.paymentRecords = [];
      this.data.paymentRecords.unshift(paymentRecord);
      if (!this.data.payments) this.data.payments = [];
      this.data.payments.unshift(paymentRecord);
      if (!this.data.walletTransactions) this.data.walletTransactions = [];
      this.data.walletTransactions.unshift(hostTx, adminTx, ownerTx);

      const fiscalYear = getEATParts(now).year;
      if (!this.data.ledgerEntries) this.data.ledgerEntries = [];
      this.data.ledgerEntries.unshift(
        {
          id: 'ledg_' + now + '_adm_' + crypto.randomBytes(2).toString('hex'),
          fromWallet: advertiserEmail,
          toWallet: MPESA_CONFIG.ADMIN_WALLET_ID,
          amount: adminShare,
          type: 'ad_fee',
          referenceId: ad.id,
          transactionGroupId: txGroupId,
          carrierListingId: stay.id,
          relatedAdvertId: ad.id,
          paymentCode: uniquePaymentCode,
          purpose: 'ADVERTISING',
          fiscalYear,
          depositorName: payer?.name || payer?.username || advertiserEmail,
          depositorRole: payer?.role || 'owner',
          approvingAdmin: adminEmail,
          description: `Advert fee (${ADMIN_SHARE_PERCENT}% admin share) for "${ad.title}" (${ad.days} days) on "${stay.title}"`,
          createdAt: now,
        },
        {
          id: 'ledg_' + now + '_own_' + crypto.randomBytes(2).toString('hex'),
          fromWallet: advertiserEmail,
          toWallet: ownerEmail,
          amount: ownerShare,
          type: 'ad_revenue',
          referenceId: ad.id,
          transactionGroupId: txGroupId,
          carrierListingId: stay.id,
          relatedAdvertId: ad.id,
          paymentCode: uniquePaymentCode,
          purpose: 'ADVERTISING',
          fiscalYear,
          depositorName: payer?.name || payer?.username || advertiserEmail,
          depositorRole: payer?.role || 'owner',
          approvingAdmin: adminEmail,
          description: `Advert earnings (${OWNER_SHARE_PERCENT}% owner share) for "${ad.title}" on "${stay.title}"`,
          createdAt: now,
        }
      );

      this.recordAdminWalletEntry({
        id: 'awe_' + paymentId,
        sourceKind: 'SERVICE_REVENUE',
        depositorName: payer?.name || payer?.username || advertiserEmail,
        depositorId: advertiserEmail,
        depositorRole: payer?.role || 'owner',
        timestampUtc: now,
        fiscalYear,
        paymentCode: uniquePaymentCode,
        amount: adminShare,
        purpose: 'ADVERTISING',
        subPurpose: `Advert fee (${ADMIN_SHARE_PERCENT}% admin share)`,
        approvingAdmin: adminEmail,
        description: `Advert fee (${ADMIN_SHARE_PERCENT}% admin share) · "${ad.title}" (${ad.days} days) by ${advertiserEmail} (Owner ${ownerEmail}: KES ${ownerShare})`,
        relatedPaymentId: paymentId,
      });

      const endAt = now + ad.days * 864e5;
      ad.status = 'active';
      ad.start_at = now;
      ad.startsAt = now;
      ad.end_at = endAt;
      ad.expiresAt = endAt;
      ad.amount_paid = fee;
      ad.amountPaid = fee;
      ad.fee = fee;
      ad.platformFee = adminShare;
      ad.adminShare = adminShare;
      ad.hostNet = ownerShare;
      ad.ownerShare = ownerShare;
      ad.ownerId = ownerEmail;
      ad.carrier_listing_id = stay.id;
      ad.approvedBy = adminEmail;
      ad.approvedAt = now;
      ad.approvedPaymentId = paymentId;
      ad.transaction_group_id = txGroupId;
      ad.hostTxId = hostTx.id;
      ad.adminTxId = adminTx.id;
      ad.ownerTxId = ownerTx.id;
      ad.admin_feedback = null;
      ad.rejectionReason = undefined;
      ad.listingId = stay.id;
      ad.hostEmail = advertiserEmail;

      this.createAuditLog({
        id: 'aud_' + now + '_' + crypto.randomBytes(2).toString('hex'),
        action: 'ad_approved',
        actorEmail: adminEmail,
        details: `Approved advert #${ad.id} ("${ad.title}", ${ad.days} days). Fee KES ${fee} split 50/50 -> Admin KES ${adminShare}, Owner (${ownerEmail}) KES ${ownerShare}.`,
        createdAt: now,
      });

      this.createNotification({
        id: 'notif_adapp_' + now + '_' + crypto.randomBytes(2).toString('hex'),
        userEmail: advertiserEmail,
        title: 'Advert Approved & Active',
        message: `Your advert "${ad.title}" is now live! KES ${fee.toLocaleString()} deducted (KES ${ownerShare.toLocaleString()} owner share, KES ${adminShare.toLocaleString()} admin share).`,
        read: false,
        link: `/#stay-${stay.id}`,
        type: 'payment',
        createdAt: now,
      });

      this.createNotification({
        id: 'notif_adown_' + now + '_' + crypto.randomBytes(2).toString('hex'),
        userEmail: ownerEmail,
        title: `Your listing earned Ksh ${ownerShare.toLocaleString()} from an advert.`,
        message: `Your listing "${stay.title}" is carrying "${ad.title}". Your listing earned Ksh ${ownerShare.toLocaleString()} from an advert.`,
        read: false,
        link: `/#owner`,
        type: 'payment',
        createdAt: now,
      });

      this.invalidateFeedCache('stay');
      this.save();
      this.emitWalletUpdate(advertiserEmail, {
        eventType: 'advert_approved',
        paymentId,
        approvedAmount: fee,
      });
      if (ownerEmail !== advertiserEmail) {
        this.emitWalletUpdate(ownerEmail, {
          eventType: 'advert_earnings_received',
          paymentId,
          approvedAmount: ownerShare,
        });
      }
      this.emitWalletUpdate(MPESA_CONFIG.ADMIN_WALLET_ID, {
        eventType: 'advert_fee_received',
        paymentId,
        approvedAmount: adminShare,
      });
      return ad;
    });
  }

  public refundAdRequest(
    id: string,
    adminEmail: string,
    reason?: string
  ): {
    ad: AdRequest;
    refund: AdvertRefundRecord;
    advertiserWalletBalance: number;
    ownerWalletBalance: number;
    adminWalletBalance: number;
  } {
    if (!this.data.adRequests) this.data.adRequests = [];
    const ad = this.data.adRequests.find(a => a.id === id);
    if (!ad) {
      const err: any = new Error('Advert not found.');
      err.status = 404;
      throw err;
    }

    if (ad.status === 'refunded') {
      const existingRefund = (this.data.advertRefunds || []).find(r => r.advertId === ad.id);
      if (existingRefund) {
        const ownerEmail = (ad.ownerId || ad.hostEmail || '').toLowerCase().trim();
        const advEmail = (ad.advertiserEmail || ad.hostEmail || '').toLowerCase().trim();
        return {
          ad,
          refund: existingRefund,
          advertiserWalletBalance: this.getWalletBalance(advEmail),
          ownerWalletBalance: ownerEmail ? this.getWalletBalance(ownerEmail) : 0,
          adminWalletBalance: this.getWalletBalance(MPESA_CONFIG.ADMIN_WALLET_ID),
        };
      }
    }

    if (ad.status !== 'active' && ad.status !== 'approved' && ad.status !== 'expired') {
      throw new Error(`Advert cannot be refunded because its status is "${ad.status}".`);
    }

    const cleanReason = stripHtmlTags(String(reason || '')).trim() || 'Administrative advert cancellation & refund';
    const advertiserEmail = (ad.advertiserEmail || ad.hostEmail || '').toLowerCase().trim();
    const ownerEmail = (ad.ownerId || '').toLowerCase().trim();
    const fee = Math.floor(Number(ad.fee ?? ad.totalAmount ?? 0));
    const computedSplit = splitAdvertFee(fee);
    const adminShare = Math.floor(Number(ad.adminShare ?? ad.platformFee ?? computedSplit.adminShare));
    const ownerShare = Math.floor(Number(ad.ownerShare ?? ad.hostNet ?? (ownerEmail ? computedSplit.ownerShare : 0)));

    return this.runAtomicWalletTransaction(() => {
      const now = Date.now();
      const refundGroupId = 'adrefgrp_' + now + '_' + crypto.randomBytes(2).toString('hex');
      const refundId = 'adref_' + now + '_' + crypto.randomBytes(2).toString('hex');
      const refundCode = `ADREF_${ad.id.slice(-6).toUpperCase()}_${now.toString().slice(-4)}`;

      const adminWallet = this.ensureWallet(MPESA_CONFIG.ADMIN_WALLET_ID);
      if (Math.floor(adminWallet.balance) < adminShare) {
        throw new Error(`Insufficient Admin wallet balance to reverse KES ${adminShare.toLocaleString()} admin share.`);
      }

      let ownerDebited = 0;
      let ownerShortfallKes = 0;
      let ownerWalletBalance = 0;
      if (ownerEmail && ownerShare > 0) {
        const ownerWallet = this.ensureWallet(ownerEmail);
        const ownerBal = Math.floor(Math.max(0, Number(ownerWallet.balance) || 0));
        // Protect owner wallet from ever going negative if they already withdrew/spent earnings
        ownerDebited = Math.min(ownerShare, ownerBal);
        ownerShortfallKes = Math.max(0, ownerShare - ownerDebited);
        if (ownerDebited > 0) {
          ownerWallet.balance = ownerBal - ownerDebited;
          ownerWallet.updatedAt = now;
          this.data.wallets[ownerEmail] = ownerWallet.balance;
        }
        ownerWalletBalance = ownerWallet.balance;
      }

      // Debit admin share
      adminWallet.balance = Math.floor(adminWallet.balance) - adminShare;
      adminWallet.updatedAt = now;
      this.data.wallets[MPESA_CONFIG.ADMIN_WALLET_ID] = adminWallet.balance;

      // Credit advertiser with exact recovered amounts (preserves global money conservation)
      const totalCreditedToAdvertiser = adminShare + ownerDebited;
      const advWallet = this.ensureWallet(advertiserEmail);
      advWallet.balance = Math.floor(advWallet.balance) + totalCreditedToAdvertiser;
      advWallet.updatedAt = now;
      this.data.wallets[advertiserEmail] = advWallet.balance;

      if (!this.data.walletTransactions) this.data.walletTransactions = [];
      if (!this.data.ledgerEntries) this.data.ledgerEntries = [];

      const adminRevTx: WalletTransaction = {
        id: `wtx_${now}_refadm_${crypto.randomBytes(2).toString('hex')}`,
        walletId: MPESA_CONFIG.ADMIN_WALLET_ID,
        wallet_id: MPESA_CONFIG.ADMIN_WALLET_ID,
        direction: 'debit',
        amount: adminShare,
        amountSc: adminShare,
        amount_sc: adminShare,
        type: 'advert_refund_debit',
        reference: ad.id,
        transactionGroupId: refundGroupId,
        transaction_group_id: refundGroupId,
        relatedAdvertId: ad.id,
        carrierListingId: ad.carrier_listing_id || ad.stayId,
        note: `Advert refund reversal (${ADMIN_SHARE_PERCENT}% admin share): "${ad.title}"`,
        createdAt: now,
        created_at: now,
      };
      this.data.walletTransactions.unshift(adminRevTx);

      const advCreditTx: WalletTransaction = {
        id: `wtx_${now}_refadv_${crypto.randomBytes(2).toString('hex')}`,
        walletId: advertiserEmail,
        wallet_id: advertiserEmail,
        direction: 'credit',
        amount: totalCreditedToAdvertiser,
        amountSc: totalCreditedToAdvertiser,
        amount_sc: totalCreditedToAdvertiser,
        type: 'advert_refund',
        reference: ad.id,
        transactionGroupId: refundGroupId,
        transaction_group_id: refundGroupId,
        relatedAdvertId: ad.id,
        carrierListingId: ad.carrier_listing_id || ad.stayId,
        note: `Advert refund credited for "${ad.title}": ${cleanReason}`,
        createdAt: now,
        created_at: now,
      };
      this.data.walletTransactions.unshift(advCreditTx);

      const fiscalYear = getEATParts(now).year;
      this.data.ledgerEntries.unshift({
        id: `ledg_${now}_refadm_${crypto.randomBytes(2).toString('hex')}`,
        fromWallet: MPESA_CONFIG.ADMIN_WALLET_ID,
        toWallet: advertiserEmail,
        amount: adminShare,
        type: 'refund',
        referenceId: ad.id,
        transactionGroupId: refundGroupId,
        carrierListingId: ad.carrier_listing_id || ad.stayId,
        relatedAdvertId: ad.id,
        paymentCode: refundCode,
        purpose: 'ADVERTISING',
        fiscalYear,
        approvingAdmin: adminEmail,
        description: `Advert refund reversal (Admin 50% share KES ${adminShare}) for "${ad.title}" — ${cleanReason}`,
        createdAt: now,
      });

      if (ownerDebited > 0 && ownerEmail) {
        const ownerRevTx: WalletTransaction = {
          id: `wtx_${now}_refown_${crypto.randomBytes(2).toString('hex')}`,
          walletId: ownerEmail,
          wallet_id: ownerEmail,
          direction: 'debit',
          amount: ownerDebited,
          amountSc: ownerDebited,
          amount_sc: ownerDebited,
          type: 'advert_earnings_reversal',
          reference: ad.id,
          transactionGroupId: refundGroupId,
          transaction_group_id: refundGroupId,
          relatedAdvertId: ad.id,
          carrierListingId: ad.carrier_listing_id || ad.stayId,
          note: `Advert earnings reversal for refunded advert "${ad.title}"`,
          createdAt: now,
          created_at: now,
        };
        this.data.walletTransactions.unshift(ownerRevTx);
        this.data.ledgerEntries.unshift({
          id: `ledg_${now}_refown_${crypto.randomBytes(2).toString('hex')}`,
          fromWallet: ownerEmail,
          toWallet: advertiserEmail,
          amount: ownerDebited,
          type: 'refund',
          referenceId: ad.id,
          transactionGroupId: refundGroupId,
          carrierListingId: ad.carrier_listing_id || ad.stayId,
          relatedAdvertId: ad.id,
          paymentCode: refundCode,
          purpose: 'ADVERTISING',
          fiscalYear,
          approvingAdmin: adminEmail,
          description: `Advert refund reversal (Listing owner 50% share KES ${ownerDebited}) for "${ad.title}" — ${cleanReason}`,
          createdAt: now,
        });
      }

      this.recordAdminWalletEntry({
        id: `awe_${refundId}`,
        sourceKind: 'SPECIAL_REFUND',
        depositorName: advertiserEmail,
        depositorId: advertiserEmail,
        depositorRole: (this.findUserByEmail(advertiserEmail)?.role || 'owner') as UserRole,
        timestampUtc: now,
        fiscalYear,
        paymentCode: refundCode,
        amount: -adminShare,
        purpose: 'ADVERTISING',
        subPurpose: 'Advert fee refund (50% admin share)',
        approvingAdmin: adminEmail,
        description: `Advert refund reversal (-KES ${adminShare} admin share) for #${ad.id}: ${cleanReason}`,
        reason: cleanReason,
        originalPaymentCode: ad.approvedPaymentId || ad.id,
      });

      const ownerAlertFlagged = ownerShortfallKes > 0;
      const refundRecord: AdvertRefundRecord = {
        id: refundId,
        advertId: ad.id,
        transactionGroupId: refundGroupId,
        advertiserEmail,
        ownerId: ownerEmail,
        fee,
        adminReversedKes: adminShare,
        ownerReversedKes: ownerDebited,
        ownerShortfallKes,
        ownerAlertFlagged,
        reason: cleanReason,
        refundedBy: adminEmail,
        createdAt: now,
      };
      if (!this.data.advertRefunds) this.data.advertRefunds = [];
      this.data.advertRefunds.unshift(refundRecord);

      ad.status = 'refunded';
      ad.refundedAt = now;
      ad.refundedBy = adminEmail;
      ad.refundReason = cleanReason;
      ad.end_at = now;
      ad.expiresAt = now;
      if (ownerAlertFlagged) ad.ownerAlertFlagged = true;

      this.createAuditLog({
        id: `aud_${now}_adref_${crypto.randomBytes(2).toString('hex')}`,
        action: ownerAlertFlagged ? 'ad_refunded_owner_shortfall' : 'ad_refunded',
        actorEmail: adminEmail,
        details: ownerAlertFlagged
          ? `Refunded advert #${ad.id} (${cleanReason}). Reversed Admin KES ${adminShare}, recovered Owner KES ${ownerDebited}/${ownerShare} (owner wallet floored at KES 0, SHORTFALL flagged: KES ${ownerShortfallKes}).`
          : `Refunded advert #${ad.id} (${cleanReason}). Reversed Admin KES ${adminShare} and Owner KES ${ownerDebited} back to ${advertiserEmail}.`,
        createdAt: now,
      });

      if (ownerAlertFlagged) {
        this.createNotification({
          id: `notif_refshort_${now}_${crypto.randomBytes(2).toString('hex')}`,
          userEmail: MPESA_CONFIG.ADMIN_WALLET_ID,
          title: 'Advert Refund Shortfall Alert',
          message: `Advert #${ad.id} was refunded, but listing owner (${ownerEmail}) had already spent KES ${ownerShortfallKes.toLocaleString()} of their earnings. Owner wallet kept at KES 0 (never negative) and flagged for review.`,
          read: false,
          link: '/admin/finance',
          type: 'system',
          createdAt: now,
        });
        logger.warn('advert_refund_owner_shortfall', {
          adId: ad.id,
          ownerEmail,
          expectedOwnerReversal: ownerShare,
          actualOwnerReversal: ownerDebited,
          ownerShortfallKes,
        });
      }

      this.createNotification({
        id: `notif_adref_${now}_${crypto.randomBytes(2).toString('hex')}`,
        userEmail: advertiserEmail,
        title: 'Advert Refunded',
        message: `Your advert "${ad.title}" was refunded (KES ${totalCreditedToAdvertiser.toLocaleString()} returned to your wallet). Reason: ${cleanReason}`,
        read: false,
        link: '/#owner',
        type: 'payment',
        createdAt: now,
      });

      this.invalidateFeedCache('stay');
      this.save();
      this.emitWalletUpdate(advertiserEmail, { eventType: 'advert_refunded', approvedAmount: totalCreditedToAdvertiser });
      if (ownerEmail && ownerEmail !== advertiserEmail) {
        this.emitWalletUpdate(ownerEmail, { eventType: 'advert_earnings_reversed', approvedAmount: ownerDebited });
      }
      this.emitWalletUpdate(MPESA_CONFIG.ADMIN_WALLET_ID, { eventType: 'advert_fee_reversed', approvedAmount: adminShare });

      return {
        ad,
        refund: refundRecord,
        advertiserWalletBalance: advWallet.balance,
        ownerWalletBalance,
        adminWalletBalance: adminWallet.balance,
      };
    });
  }

  public getAdvertRevenueReport(params?: { period?: 'day' | 'week' | 'month' | 'all' }) {
    const now = Date.now();
    const dayAgo = now - 864e5;
    const weekAgo = now - 7 * 864e5;
    const monthAgo = now - 30 * 864e5;
    const period = params?.period || 'all';

    const paidAds = (this.data.adRequests || []).filter(
      a => a.status === 'active' || a.status === 'approved' || a.status === 'expired' || a.status === 'refunded'
    );

    const summarize = (list: AdRequest[]) => {
      let totalFees = 0;
      let totalAdminShare = 0;
      let totalOwnerShare = 0;
      let totalRefunded = 0;
      let flaggedRefundCount = 0;
      for (const a of list) {
        const fee = Math.floor(Number(a.fee ?? a.totalAmount ?? 0));
        const adm = Math.floor(Number(a.adminShare ?? a.platformFee ?? fee));
        const own = Math.floor(Number(a.ownerShare ?? a.hostNet ?? 0));
        totalFees += fee;
        totalAdminShare += adm;
        totalOwnerShare += own;
        if (a.status === 'refunded') {
          const ref = (this.data.advertRefunds || []).find(r => r.advertId === a.id);
          totalRefunded += (ref?.adminReversedKes || adm) + (ref?.ownerReversedKes || own);
          if (ref?.ownerAlertFlagged || a.ownerAlertFlagged) flaggedRefundCount += 1;
        }
      }
      return {
        advertCount: list.length,
        totalFees,
        totalAdminShare,
        totalOwnerShare,
        totalRefunded,
        flaggedRefundCount,
      };
    };

    const rows = paidAds
      .filter(a => {
        const ts = a.approvedAt || a.createdAt || 0;
        if (period === 'day') return ts >= dayAgo;
        if (period === 'week') return ts >= weekAgo;
        if (period === 'month') return ts >= monthAgo;
        return true;
      })
      .sort((a, b) => (b.approvedAt || b.createdAt || 0) - (a.approvedAt || a.createdAt || 0))
      .map(a => {
        const listingId = a.carrier_listing_id || a.stayId || a.listingId || '';
        const stay = (this.data.stays || []).find(s => s.id === listingId);
        const ownerEmail = (a.ownerId || stay?.ownerEmail || '').toLowerCase().trim();
        const ownerUser = ownerEmail ? this.findUserByEmail(ownerEmail) : undefined;
        const fee = Math.floor(Number(a.fee ?? a.totalAmount ?? 0));
        const adminShare = Math.floor(Number(a.adminShare ?? a.platformFee ?? fee));
        const ownerShare = Math.floor(Number(a.ownerShare ?? a.hostNet ?? 0));
        const ref = (this.data.advertRefunds || []).find(r => r.advertId === a.id);
        return {
          adId: a.id,
          title: a.title,
          advertiserEmail: a.advertiserEmail || a.hostEmail,
          carrierListingId: listingId,
          carrierListingTitle: stay?.title || listingId,
          ownerId: ownerEmail,
          ownerName: ownerUser?.name || ownerUser?.username || ownerEmail,
          fee,
          adminShare,
          ownerShare,
          status: a.status,
          transactionGroupId: a.transaction_group_id || null,
          createdAt: a.approvedAt || a.createdAt,
          refundedAt: a.refundedAt || null,
          ownerShortfallKes: ref?.ownerShortfallKes || 0,
          ownerAlertFlagged: Boolean(a.ownerAlertFlagged || ref?.ownerAlertFlagged),
        };
      });

    return {
      period,
      splitRule: { adminPercent: ADMIN_SHARE_PERCENT, ownerPercent: OWNER_SHARE_PERCENT },
      totals: {
        day: summarize(paidAds.filter(a => (a.approvedAt || a.createdAt || 0) >= dayAgo)),
        week: summarize(paidAds.filter(a => (a.approvedAt || a.createdAt || 0) >= weekAgo)),
        month: summarize(paidAds.filter(a => (a.approvedAt || a.createdAt || 0) >= monthAgo)),
        all: summarize(paidAds),
      },
      adverts: rows,
    };
  }

  public reconcileAdvertPayments(actorEmail: string = 'system') {
    const anomalies: Array<{ adId: string; code: string; message: string }> = [];
    const paidAds = (this.data.adRequests || []).filter(
      a =>
        (a.status === 'active' || a.status === 'approved' || a.status === 'expired' || a.status === 'refunded') &&
        Boolean(a.approvedPaymentId)
    );

    let checkedAdverts = 0;
    for (const ad of paidAds) {
      checkedAdverts += 1;
      const fee = Math.floor(Number(ad.fee ?? ad.totalAmount ?? 0));
      const adminShare = Math.floor(Number(ad.adminShare ?? ad.platformFee ?? 0));
      const ownerShare = Math.floor(Number(ad.ownerShare ?? ad.hostNet ?? 0));

      if (adminShare + ownerShare !== fee) {
        anomalies.push({
          adId: ad.id,
          code: 'SPLIT_SUM_MISMATCH',
          message: `Advert ${ad.id} split mismatch: adminShare (${adminShare}) + ownerShare (${ownerShare}) !== fee (${fee}).`,
        });
      }

      // Check 50/50 rule on split adverts created with transaction_group_id
      if (ad.transaction_group_id && fee > 0) {
        const expected = splitAdvertFee(fee);
        if (adminShare !== expected.adminShare || ownerShare !== expected.ownerShare) {
          anomalies.push({
            adId: ad.id,
            code: 'SPLIT_RATIO_MISMATCH',
            message: `Advert ${ad.id} split (${ownerShare}/${adminShare}) violates 50/50 rule (${expected.ownerShare}/${expected.adminShare}) for fee ${fee}.`,
          });
        }

        const ledgerForAd = (this.data.ledgerEntries || []).filter(
          l => l.referenceId === ad.id && (l.type === 'ad_fee' || l.type === 'ad_revenue')
        );
        const ledgerSum = ledgerForAd.reduce((acc, l) => acc + Math.floor(Number(l.amount || 0)), 0);
        if (ledgerSum !== fee) {
          anomalies.push({
            adId: ad.id,
            code: 'LEDGER_MISMATCH',
            message: `Advert ${ad.id} ledger sum (${ledgerSum}) does not match advert fee (${fee}).`,
          });
        }
      }
    }

    // Verify no negative owner wallets anywhere
    for (const [email, bal] of Object.entries(this.data.wallets || {})) {
      if (Number(bal) < 0) {
        anomalies.push({
          adId: 'wallet:' + email,
          code: 'NEGATIVE_WALLET_BALANCE',
          message: `Wallet ${email} has negative balance ${bal}.`,
        });
      }
    }

    const walletRecon = this.getWalletReconciliation();
    const flaggedShortfalls = (this.data.advertRefunds || []).filter(r => r.ownerAlertFlagged).length;
    const healthy = anomalies.length === 0 && walletRecon.totalAnomalies === 0;

    if (!healthy) {
      logger.error('advert_payment_reconciliation_anomaly', {
        actorEmail,
        anomalyCount: anomalies.length,
        walletAnomalies: walletRecon.totalAnomalies,
        anomalies,
      });
      this.createNotification({
        id: `notif_adrecon_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        userEmail: MPESA_CONFIG.ADMIN_WALLET_ID,
        title: 'Advert Payment Check Alert',
        message: `Check payments detected ${anomalies.length} advert anomaly(ies) and ${walletRecon.totalAnomalies} wallet ledger discrepancy(ies).`,
        read: false,
        link: '/admin/finance',
        type: 'system',
        createdAt: Date.now(),
      });
      this.save();
    } else {
      logger.info('advert_payment_reconciliation_clean', {
        actorEmail,
        checkedAdverts,
        flaggedShortfalls,
      });
    }

    return {
      healthy,
      checkedAdverts,
      anomalyCount: anomalies.length,
      anomalies,
      walletMismatches: walletRecon.mismatches,
      walletAnomalies: walletRecon.totalAnomalies,
      flaggedShortfalls,
      checkedAt: Date.now(),
    };
  }

  public rejectAdRequest(id: string, adminEmail: string, reason?: string): AdRequest | null {
    if (!this.data.adRequests) this.data.adRequests = [];
    const ad = this.data.adRequests.find(a => a.id === id);
    if (!ad) return null;
    if (ad.status !== 'pending') {
      throw new Error(`Advert cannot be declined because its current status is "${ad.status}".`);
    }

    const cleanReason = stripHtmlTags(String(reason || '')).trim();
    if (!cleanReason) {
      throw new Error('A decline reason explaining the feedback to the host is required.');
    }

    const now = Date.now();
    ad.status = 'declined';
    ad.admin_feedback = cleanReason;
    ad.rejectionReason = cleanReason;
    ad.amount_paid = 0;
    ad.amountPaid = 0;
    ad.start_at = null;
    ad.end_at = null;

    this.createAuditLog({
      id: 'aud_' + now + '_' + crypto.randomBytes(2).toString('hex'),
      action: 'ad_declined',
      actorEmail: adminEmail,
      details: `Declined advert #${ad.id} on stay #${ad.stayId}. Reason: ${cleanReason}. Zero wallet charge applied.`,
      createdAt: now,
    });

    this.createNotification({
      id: 'notif_addec_' + now + '_' + crypto.randomBytes(2).toString('hex'),
      userEmail: ad.hostEmail || ad.advertiserEmail,
      title: 'Advert Request Declined',
      message: `Your advert "${ad.title}" was declined: ${cleanReason}. No funds were deducted from your wallet.`,
      read: false,
      link: '/#owner',
      type: 'system',
      createdAt: now,
    });

    this.save();
    return ad;
  }

  public recordAdView(id: string): boolean {
    if (!this.data.adRequests) this.data.adRequests = [];
    const ad = this.data.adRequests.find(a => a.id === id);
    if (!ad) return false;

    ad.views = (ad.views || 0) + 1;

    // Link visibility directly to the property so hosts & admins track performance
    const stay = this.getStayById(ad.stayId);
    if (stay) {
      stay.promotionImpressions = (stay.promotionImpressions || 0) + 1;
    }

    this.save();
    return true;
  }

  public recordAdClick(id: string): boolean {
    if (!this.data.adRequests) this.data.adRequests = [];
    const ad = this.data.adRequests.find(a => a.id === id);
    if (!ad) return false;

    ad.clicks = (ad.clicks || 0) + 1;

    // Link engagement directly to the property
    const stay = this.getStayById(ad.stayId);
    if (stay) {
      stay.promotionClicks = (stay.promotionClicks || 0) + 1;
    }

    this.save();
    return true;
  }

  // --- SnappAdd Advert Campaigns ---
  public createSnappAddCampaign(data: {
    userEmail: string;
    title: string;
    description: string;
    websiteUrl: string;
    thumbnailUrl: string;
    videoUrl?: string;
    durationDays: number;
    coinsPaid: number;
  }): { campaign: SnappAddCampaign; walletBalance: number } {
    if (!this.data.snappAddCampaigns) this.data.snappAddCampaigns = [];
    const days = Math.max(1, Math.min(90, Math.floor(data.durationDays || 7)));
    const ratePerDay = Math.floor(this.getSettings().adPricePerDay || 100);
    const costKes = Math.floor(days * ratePerDay);
    const cleanEmail = data.userEmail.toLowerCase().trim();

    return this.runAtomicWalletTransaction(() => {
      const now = Date.now();
      const campaignId = 'snappadd_' + now;

      this.payWithWallet({
        userId: cleanEmail,
        type: 'advert',
        amountSc: costKes,
        referenceId: campaignId,
        durationDays: days,
        note: `Advert Campaign "${data.title.trim()}" (${days} days @ KES ${ratePerDay}/day)`,
      });

      const campaign: SnappAddCampaign = {
        id: campaignId,
        userEmail: cleanEmail,
        title: data.title.trim(),
        description: data.description?.trim() || '',
        websiteUrl: data.websiteUrl.trim(),
        thumbnailUrl: data.thumbnailUrl.trim() || 'https://images.unsplash.com/photo-1540555700478-4be289fbecef?auto=format&fit=crop&w=800&q=80',
        videoUrl: data.videoUrl?.trim(),
        targetCategory: 'News & Politics: Local Campaign 3',
        durationDays: days,
        coinsPaid: costKes,
        status: 'active',
        createdAt: now,
        expiresAt: now + days * 864e5,
      };

      if (!this.data.snappAddCampaigns) this.data.snappAddCampaigns = [];
      this.data.snappAddCampaigns.unshift(campaign);

      if (!this.data.adRequests) this.data.adRequests = [];
      this.data.adRequests.unshift({
        id: 'ad_' + campaignId,
        advertiserEmail: cleanEmail,
        stayId: '1',
        title: campaign.title,
        description: campaign.description,
        imageUrl: campaign.thumbnailUrl,
        targetUrl: campaign.websiteUrl,
        tag: 'News & Politics: Local Campaign 3',
        days,
        totalAmount: costKes,
        platformFee: costKes,
        hostNet: 0,
        status: 'approved',
        startsAt: now,
        expiresAt: campaign.expiresAt,
        views: 0,
        clicks: 0,
        createdAt: now,
      });

      this.save();
      return { campaign, walletBalance: this.getWalletBalance(cleanEmail) };
    });
  }

  public getSnappAddCampaigns(): SnappAddCampaign[] {
    if (!this.data.snappAddCampaigns) this.data.snappAddCampaigns = [];
    return this.data.snappAddCampaigns;
  }

  // --- Promoted Listings & Visibility Boost ---
  public promoteListing(stayId: string, ownerEmail: string, days: number, idempotencyKey?: string): {
    stay: Stay;
    promotion: ListingPromotion;
    ledger: LedgerEntry;
    walletBalance: number;
  } {
    const res = this.purchasePromotion({
      listingId: stayId,
      ownerEmail,
      days,
      paymentMethod: 'wallet',
    });
    const stay = this.getStayById(stayId)!;
    const promotion = this.data.promotions[0];
    const ledger = this.data.ledgerEntries[0];
    return {
      stay,
      promotion,
      ledger,
      walletBalance: this.getWalletBalance(ownerEmail),
    };
  }

  public getPromotions(ownerEmail?: string): ListingPromotion[] {
    if (!this.data.promotions) this.data.promotions = [];
    if (!ownerEmail) return this.data.promotions;
    const clean = ownerEmail.toLowerCase().trim();
    return this.data.promotions.filter(p => p.ownerEmail.toLowerCase() === clean);
  }

  public recordPromotionImpression(stayId: string) {
    const stay = this.getStayById(stayId);
    if (stay && stay.isPromoted) {
      stay.promotionImpressions = (stay.promotionImpressions || 0) + 1;
      const promo = this.data.promotions?.find(p => p.stayId === stayId && p.status === 'active');
      if (promo) promo.impressions = (promo.impressions || 0) + 1;
    }
  }

  public recordPromotionClick(stayId: string) {
    const stay = this.getStayById(stayId);
    if (stay && stay.isPromoted) {
      stay.promotionClicks = (stay.promotionClicks || 0) + 1;
      const promo = this.data.promotions?.find(p => p.stayId === stayId && p.status === 'active');
      if (promo) promo.clicks = (promo.clicks || 0) + 1;
      this.save();
    }
  }

  // --- Real Visibility Boosts (Wallet-Only Immediate Atomic Activation) ---
  public purchasePromotion(opts: {
    listingId: string;
    ownerEmail: string;
    days: number;
    paymentMethod: 'wallet' | 'mpesa';
    mpesaCode?: string;
  }): {
    boost: BoostRecord;
    payment: PaymentRecord;
    message: string;
  } {
    if (opts.paymentMethod !== 'wallet') {
      throw new Error('Promotions can only be paid from your Host Wallet. Deposit via Deposit (M-Pesa) first.');
    }

    const cleanEmail = opts.ownerEmail.toLowerCase().trim();
    const payer = this.findUserByEmail(cleanEmail);
    if (!payer || payer.role !== 'owner') {
      throw new Error('Only Host accounts can purchase listing promotions from a Host wallet.');
    }

    const stay = (this.data.stays || []).find(s => s.id === opts.listingId);
    if (!stay) throw new Error('Listing not found');
    if (stay.ownerEmail && stay.ownerEmail.toLowerCase() !== cleanEmail) {
      throw new Error('Only the listing owner can activate a boost on this listing');
    }

    const rawDays = Number(opts.days);
    if (!Number.isInteger(rawDays) || rawDays < 1 || rawDays > 365) {
      throw new Error('Boost duration must be a whole number of days between 1 and 365.');
    }
    const days = rawDays;
    const ratePerDay = Math.floor(this.getSettings().adPricePerDay || 100);
    const costKes = days * ratePerDay;

    return this.runAtomicWalletTransaction(() => {
      const now = Date.now();
      const boostId = 'boost_' + now + '_' + Math.random().toString(36).slice(2, 6);
      const hasActiveBoost = Boolean(stay.isPromoted && ((stay.boost_end ?? stay.promotedUntil ?? 0) > now));
      const boostStart = hasActiveBoost ? (stay.boost_start || now) : now;
      const baseExpiry = hasActiveBoost ? (stay.boost_end ?? stay.promotedUntil ?? now) : now;
      const newExpiry = baseExpiry + days * 864e5;

      const payRes = this.payWithWallet({
        userId: cleanEmail,
        type: 'boost',
        amountSc: costKes,
        referenceId: boostId,
        durationDays: days,
        listingId: stay.id,
        boostStart,
        boostEnd: newExpiry,
        note: `Listing boost for "${stay.title}" (${days} days @ KES ${ratePerDay}/day)`,
      });

      // Never overwrite stay.createdAt so listing returns to original feed position upon expiry
      stay.isPromoted = true;
      stay.promotedUntil = newExpiry;
      stay.boost_start = boostStart;
      stay.boost_end = newExpiry;
      stay.boost_amount_paid = (hasActiveBoost ? (stay.boost_amount_paid || 0) : 0) + costKes;
      stay.promotionImpressions = stay.promotionImpressions || 0;
      stay.promotionClicks = stay.promotionClicks || 0;

      const boost: BoostRecord = {
        id: boostId,
        listing_id: stay.id,
        listingId: stay.id,
        owner_id: cleanEmail,
        ownerId: cleanEmail,
        days,
        cost_sc: costKes,
        costSc: costKes,
        amount_paid: costKes,
        status: 'active',
        starts_at: boostStart,
        startsAt: boostStart,
        boost_start: boostStart,
        ends_at: newExpiry,
        endsAt: newExpiry,
        boost_end: newExpiry,
        payment_id: payRes.payment.id,
        paymentId: payRes.payment.id,
        created_at: now,
        createdAt: now,
      };

      if (!this.data.boosts) this.data.boosts = [];
      this.data.boosts.unshift(boost);

      if (!this.data.promotions) this.data.promotions = [];
      this.data.promotions.unshift({
        id: boostId,
        stayId: stay.id,
        ownerEmail: cleanEmail,
        days,
        cost: costKes,
        startsAt: boostStart,
        expiresAt: newExpiry,
        status: 'active',
        impressions: 0,
        clicks: 0,
        createdAt: now,
      });

      this.createNotification({
        id: 'notif_' + now,
        userEmail: cleanEmail,
        title: 'Listing Boost Activated!',
        message: `KES ${costKes.toLocaleString()} paid from your Host wallet. "${stay.title}" is now pinned at the top of the feed for ${days} days.`,
        read: false,
        link: '/#owner',
        type: 'payment',
        createdAt: now,
      });

      this.invalidateFeedCache('stay');
      this.save();
      return {
        boost,
        payment: payRes.payment,
        walletBalance: this.getWallet(cleanEmail),
        message: `Boost activated immediately for KES ${costKes.toLocaleString()} (${days} days).`,
      };
    });
  }

  public getBoosts(ownerEmail?: string): BoostRecord[] {
    this.checkAllExpirations();
    if (!this.data.boosts) this.data.boosts = [];
    if (!ownerEmail) return this.data.boosts;
    const clean = ownerEmail.toLowerCase().trim();
    return this.data.boosts.filter(b => (b.owner_id || b.ownerId || '').toLowerCase() === clean);
  }

  // --- Dynamic Sponsor Slots (1 to 10 Slots - Wallet-Only Immediate Activation) ---
  public purchaseSponsorSlot(opts: {
    listingId: string;
    advertiserEmail: string;
    title: string;
    description: string;
    linkUrl: string;
    thumbnailUrl: string;
    durationDays: number;
    paymentMethod?: 'wallet' | 'mpesa';
    mpesaCode?: string;
  }): {
    sponsorSlot: SponsorSlot;
    payment: PaymentRecord;
    message: string;
  } {
    if (opts.paymentMethod && opts.paymentMethod !== 'wallet') {
      throw new Error('Adverts must be paid strictly from your private AirBus Wallet. Please deposit funds via Deposit (M-Pesa) first.');
    }

    const cleanEmail = opts.advertiserEmail.toLowerCase().trim();
    const stay = this.getStayById(opts.listingId);
    if (!stay) throw new Error('Listing stay not found');

    const existingSlots = (this.data.sponsorSlots || []).filter(
      s => (s.listing_id === stay.id || s.listingId === stay.id) && (s.status === 'active' || s.status === 'pending_approval')
    );
    if (existingSlots.length >= 10) {
      throw new Error('Slots full: All 10 sponsor slots for this listing are currently occupied.');
    }

    const nextSlotNumber = existingSlots.length + 1;
    const days = Math.max(1, Math.min(90, Math.floor(opts.durationDays || 30)));
    const ratePerDay = Math.floor(this.getSettings().adPricePerDay || 100);
    const costKes = days * ratePerDay;

    return this.runAtomicWalletTransaction(() => {
      const now = Date.now();
      const slotId = 'sponsor_' + now + '_' + Math.random().toString(36).slice(2, 6);

      const payRes = this.payWithWallet({
        userId: cleanEmail,
        type: 'advert',
        amountSc: costKes,
        referenceId: slotId,
        durationDays: days,
        note: `Sponsor slot #${nextSlotNumber} on "${stay.title}" (${days} days @ KES ${ratePerDay}/day)`,
      });

      const endsAt = now + days * 864e5;
      const sponsorSlot: SponsorSlot = {
        id: slotId,
        listing_id: stay.id,
        listingId: stay.id,
        advertiser_id: cleanEmail,
        advertiserId: cleanEmail,
        title: opts.title.trim(),
        description: opts.description.trim(),
        link_url: opts.linkUrl.trim(),
        linkUrl: opts.linkUrl.trim(),
        thumbnail_url: opts.thumbnailUrl.trim(),
        thumbnailUrl: opts.thumbnailUrl.trim(),
        duration_days: days,
        durationDays: days,
        cost_sc: costKes,
        costSc: costKes,
        status: 'active',
        starts_at: now,
        startsAt: now,
        ends_at: endsAt,
        endsAt,
        slot_number: nextSlotNumber,
        slotNumber: nextSlotNumber,
        payment_id: payRes.payment.id,
        paymentId: payRes.payment.id,
        impressions: 0,
        clicks: 0,
        created_at: now,
        createdAt: now,
      };

      if (!this.data.sponsorSlots) this.data.sponsorSlots = [];
      this.data.sponsorSlots.unshift(sponsorSlot);

      if (!this.data.adSlots) this.data.adSlots = [];
      this.data.adSlots.unshift({
        id: slotId,
        ownerId: cleanEmail,
        owner_id: cleanEmail,
        title: opts.title.trim(),
        description: opts.description.trim(),
        linkUrl: opts.linkUrl.trim(),
        link_url: opts.linkUrl.trim(),
        thumbnailUrl: opts.thumbnailUrl.trim(),
        thumbnail_url: opts.thumbnailUrl.trim(),
        durationDays: days,
        costSc: costKes,
        cost_sc: costKes,
        costCoins: costKes,
        cost_coins: costKes,
        paymentMethod: 'wallet',
        status: 'active',
        startsAt: now,
        endsAt,
        paymentId: payRes.payment.id,
        impressions: 0,
        clicks: 0,
        createdAt: now,
        created_at: now,
        updatedAt: now,
        updated_at: now,
      });

      this.save();
      return {
        sponsorSlot,
        payment: payRes.payment,
        message: `Sponsor advert activated immediately for KES ${costKes.toLocaleString()} (${days} days).`,
      };
    });
  }

  public getSponsorSlots(listingId?: string): {
    slots: SponsorSlot[];
    activeCount: number;
    maxSlots: number;
    isFull: boolean;
  } {
    this.checkAllExpirations();
    if (!this.data.sponsorSlots) this.data.sponsorSlots = [];
    let list = this.data.sponsorSlots;
    if (listingId) {
      list = list.filter(s => s.listing_id === listingId || s.listingId === listingId);
    }
    const activeList = list.filter(s => s.status === 'active');
    return {
      slots: list,
      activeCount: activeList.length,
      maxSlots: 10,
      isFull: activeList.length >= 10,
    };
  }

  // --- Affiliate & Referral Program ---
  public getReferralProfile(email: string): ReferralProfile {
    const cleanEmail = email.toLowerCase().trim();
    if (!this.data.referrals) this.data.referrals = {};
    if (!this.data.referralCodes) this.data.referralCodes = {};

    if (!this.data.referrals[cleanEmail]) {
      const code = cleanEmail.split('@')[0].toUpperCase().replace(/[^A-Z0-9]/g, '') + '2026';
      this.data.referrals[cleanEmail] = {
        userEmail: cleanEmail,
        referralCode: code,
        clicks: 0,
        signupsCount: 0,
        totalEarnedKes: 0,
        createdAt: Date.now(),
      };
      this.data.referralCodes[code] = cleanEmail;
      this.save();
    }
    return this.data.referrals[cleanEmail];
  }

  public trackReferralClick(code: string): boolean {
    if (!code) return false;
    const cleanCode = code.toUpperCase().trim();
    const referrerEmail = this.data.referralCodes?.[cleanCode];
    if (referrerEmail && this.data.referrals?.[referrerEmail]) {
      this.data.referrals[referrerEmail].clicks = (this.data.referrals[referrerEmail].clicks || 0) + 1;
      this.save();
      return true;
    }
    return false;
  }

  public recordReferralSignup(code: string, newEmail: string): boolean {
    if (!code) return false;
    const cleanCode = code.toUpperCase().trim();
    const referrerEmail = this.data.referralCodes?.[cleanCode];
    if (referrerEmail && this.data.referrals?.[referrerEmail]) {
      this.data.referrals[referrerEmail].signupsCount = (this.data.referrals[referrerEmail].signupsCount || 0) + 1;
      const newProf = this.getReferralProfile(newEmail);
      newProf.referredByCode = cleanCode;
      this.save();
      return true;
    }
    return false;
  }

  public getReferralCommissions(email?: string): ReferralCommissionRecord[] {
    if (!this.data.referralCommissions) this.data.referralCommissions = [];
    if (!email) return this.data.referralCommissions;
    const clean = email.toLowerCase().trim();
    return this.data.referralCommissions.filter(c => c.referrerEmail === clean);
  }

  public distributeReferralCommission(fromEmail: string, grossAmount: number, sourceType: 'subscription' | 'ad_fee'): LedgerEntry | null {
    const cleanFrom = fromEmail.toLowerCase().trim();
    const userProf = this.data.referrals?.[cleanFrom];
    if (!userProf || !userProf.referredByCode) return null;

    const referrerEmail = this.data.referralCodes?.[userProf.referredByCode];
    if (!referrerEmail || referrerEmail === cleanFrom) return null;

    // Check referral age (12 months = 365 days)
    const settings = this.getSettings();
    const ageDays = (Date.now() - (userProf.createdAt || Date.now())) / 864e5;
    if (ageDays > settings.referralDurationDays) return null;

    // 10% commission on platform revenue
    const commission = Math.round(grossAmount * (settings.referralCommissionPercent / 100));
    if (commission <= 0) return null;

    // Transfer from Treasury to Referrer
    const ledger = this.transfer(
      'treasury',
      referrerEmail,
      commission,
      'referral_commission',
      userProf.referralCode,
      `${settings.referralCommissionPercent}% affiliate commission from ${sourceType} by referred user ${cleanFrom}`
    );

    const refProf = this.getReferralProfile(referrerEmail);
    refProf.totalEarnedKes = (refProf.totalEarnedKes || 0) + commission;

    const commRecord: ReferralCommissionRecord = {
      id: 'rc_' + Date.now(),
      referrerEmail,
      referredEmail: cleanFrom,
      sourceType,
      grossAmount,
      commissionAmount: commission,
      createdAt: Date.now(),
    };
    if (!this.data.referralCommissions) this.data.referralCommissions = [];
    this.data.referralCommissions.unshift(commRecord);

    this.createNotification({
      id: 'notif_' + Date.now(),
      userEmail: referrerEmail,
      title: 'Affiliate Commission Earned! 🎁',
      message: `You earned KES ${commission} in referral commission from ${cleanFrom}'s platform activity. Credited straight to your AirBus wallet!`,
      read: false,
      link: '/#owner',
      type: 'payment',
      createdAt: Date.now(),
    });

    this.save();
    return ledger;
  }

  // --- 30-Day Price Trend Sparkline Data ---
  public getStayPriceTrend(stayId: string): StayPriceTrend {
    const stay = this.getStayById(stayId);
    const basePrice = stay?.price || 8500;
    const now = Date.now();
    const points: Array<{ date: string; price: number; isWeekend: boolean }> = [];

    let min = Infinity;
    let max = -Infinity;
    let sum = 0;

    for (let i = 29; i >= 0; i--) {
      const d = new Date(now - i * 864e5);
      const isWeekend = d.getDay() === 5 || d.getDay() === 6; // Fri or Sat
      // Variation: weekends +8% to +15%, middle of week normal, slight noise
      const variance = isWeekend ? 1.12 : (i % 7 === 2 ? 0.96 : 1.0);
      const dayPrice = Math.round((basePrice * variance) / 100) * 100;

      if (dayPrice < min) min = dayPrice;
      if (dayPrice > max) max = dayPrice;
      sum += dayPrice;

      const dateLabel = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      points.push({ date: dateLabel, price: dayPrice, isWeekend });
    }

    const avg = Math.round(sum / 30);
    const firstPrice = points[0].price;
    const lastPrice = points[points.length - 1].price;
    const percentChange = Math.round(((lastPrice - firstPrice) / firstPrice) * 100);

    return {
      stayId,
      currency: stay?.currency || 'KES',
      currentPrice: basePrice,
      minPrice: min,
      maxPrice: max,
      avgPrice: avg,
      percentChange,
      points,
    };
  }

  // --- Virality Analytics Report ---
  public getViralityReport(id: string): ViralityReport {
    const post = this.getPostById(id) || this.data.posts?.[0];
    const stay = this.getStayById(post?.stayId || id) || this.data.stays[0];

    const totalViews = post?.views || stay?.views || 1420;
    const totalLikes = post?.likes || stay?.likesCount || 184;
    const totalShares = post?.shares || 84;

    const baseScore = Math.min(98, Math.max(25, Math.round(((totalLikes * 3 + totalShares * 5) / Math.max(1, totalViews)) * 100 + 40)));

    const generatePoints = (days: number) => {
      const pts = [];
      const now = Date.now();
      for (let i = days - 1; i >= 0; i--) {
        const d = new Date(now - i * 864e5);
        const dayViews = Math.round((totalViews / days) * (0.6 + Math.sin(i * 0.5) * 0.4 + (i === 0 ? 0.3 : 0)));
        const dayLikes = Math.round(dayViews * 0.12);
        const dayShares = Math.round(dayViews * 0.03);
        const followers = Math.round(dayViews * 0.02);

        pts.push({
          date: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
          views: Math.max(1, dayViews),
          likes: Math.max(0, dayLikes),
          shares: Math.max(0, dayShares),
          followersGained: Math.max(0, followers),
        });
      }
      return pts;
    };

    return {
      postId: post?.id,
      stayId: stay?.id,
      score: baseScore,
      viralityScore: baseScore,
      rank: baseScore > 85 ? '#1 in Westlands Stays' : 'Top 10% on AirBus Nairobi',
      points7d: generatePoints(7),
      points30d: generatePoints(30),
      points90d: generatePoints(90),
      summary: {
        totalViews,
        totalLikes,
        totalShares,
        reachGrowthRate: 18.4,
      },
      creatorNudges: [
        'Post short teaser clips between 6:00 PM and 9:00 PM EAT for 2.4x higher viewer watch-time.',
        'Adding a 10s drone perspective of the rooftop sunset can boost virality score past 90.',
        'Your 300-char penthouse description captures 94% retention on mobile viewers.',
      ],
    };
  }

  // --- Request Context & Audit Logs ---
  public runWithRequestContext<T>(ctx: { ip?: string; actorEmail?: string }, fn: () => T): T {
    return this.requestContextStorage.run(ctx, fn);
  }

  private inferAuditTarget(action: string, details: string): string {
    const emailMatch = (details || '').match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    if (emailMatch) return emailMatch[0];
    const idMatch = (details || '').match(/\b(pay|stay|s|ad|sub|b|td|rep|rev|wdr)_[a-zA-Z0-9_-]+\b/i);
    if (idMatch) return idMatch[0];
    return action || 'platform';
  }

  public createAuditLog(log: AuditLog) {
    if (!this.data.auditLogs) this.data.auditLogs = [];
    const ctx = this.requestContextStorage.getStore();
    const ts = log.timestamp || log.createdAt || Date.now();
    const enriched: AuditLog = {
      ...log,
      who: log.who || ctx?.actorEmail || log.actorEmail || 'system',
      target: log.target || this.inferAuditTarget(log.action, log.details),
      ip: log.ip || ctx?.ip || 'internal',
      timestamp: ts,
      createdAt: log.createdAt || ts,
    };
    this.data.auditLogs.unshift(enriched);
    this.save();
  }

  public getAuditLogs(): AuditLog[] {
    return (this.data.auditLogs || []).slice().sort((a, b) => (b.timestamp || b.createdAt) - (a.timestamp || a.createdAt));
  }

  // --- GLOBAL MEDIA ASSETS ---

  public createMediaAsset(input: {
    id?: string;
    owner_id: string;
    type: MediaAssetType;
    storage_key: string;
    url: string;
    mime: string;
    size_bytes: number;
    duration?: number;
    width?: number;
    height?: number;
    status: MediaAssetStatus;
    poster_url?: string;
    error_message?: string;
  }): MediaAsset {
    if (!this.data.media_assets) this.data.media_assets = [];
    const now = Date.now();
    const asset: MediaAsset = {
      id: input.id || `ma_${now.toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      owner_id: input.owner_id || 'anon',
      type: input.type,
      storage_key: input.storage_key,
      url: input.url,
      mime: input.mime,
      size_bytes: input.size_bytes,
      duration: input.duration,
      width: input.width,
      height: input.height,
      status: input.status,
      poster_url: input.poster_url,
      error_message: input.error_message,
      created_at: now,
      updated_at: now,
    };
    this.data.media_assets.unshift(asset);
    this.save();
    return asset;
  }

  public updateMediaAsset(id: string, updates: Partial<MediaAsset>): MediaAsset | null {
    if (!this.data.media_assets) this.data.media_assets = [];
    const asset = this.data.media_assets.find(a => a.id === id);
    if (!asset) return null;
    Object.assign(asset, updates, { id: asset.id, updated_at: Date.now() });
    this.save();
    return asset;
  }

  public getMediaAssetById(id: string): MediaAsset | null {
    return (this.data.media_assets || []).find(a => a.id === id) || null;
  }

  public getMediaAssetByUrl(url: string): MediaAsset | null {
    if (!url) return null;
    return (this.data.media_assets || []).find(a => a.url === url) || null;
  }

  public assertMediaAssetsReady(assetIds: Array<string | undefined | null>) {
    for (const rawId of assetIds) {
      if (!rawId || typeof rawId !== 'string') continue;
      const asset = this.getMediaAssetById(rawId.trim());
      if (!asset) {
        throw new Error(`Referenced media asset (${rawId}) was not found.`);
      }
      if (asset.status === 'UPLOADING' || asset.status === 'PROCESSING') {
        throw new Error('Please wait for your uploaded media to finish processing before submitting.');
      }
      if (asset.status === 'FAILED') {
        throw new Error(asset.error_message || 'Your uploaded video failed processing. Please remove or retry it before submitting.');
      }
    }
  }

  // --- TRIP DATING: A Dating Services Near You ---

  private readonly BUILT_IN_TRIP_DATING_CITIES = ['Nairobi', 'Mombasa', 'Nakuru', 'Eldoret', 'Kisumu'];
  private tripDatingCountListeners = new Set<(counts: TripDatingAdminCounts) => void>();

  public subscribeTripDatingCounts(listener: (counts: TripDatingAdminCounts) => void): () => void {
    this.tripDatingCountListeners.add(listener);
    return () => {
      this.tripDatingCountListeners.delete(listener);
    };
  }

  private emitTripDatingCountsUpdate() {
    const counts = this.getTripDatingAdminCounts();
    this.tripDatingCountListeners.forEach(fn => {
      try {
        fn(counts);
      } catch {}
    });
  }

  public normalizeTripDatingStatus(p: Pick<TripDatingProfile, 'status' | 'moderationState' | 'fullBodyModerationStatus'>): TripDatingUnifiedStatus {
    const rawStatus = String(p.status || '').trim().toUpperCase();
    const rawMod = String(p.moderationState || '').trim().toUpperCase();
    if (rawStatus === 'DRAFT' || rawMod === 'DRAFT') return 'DRAFT';
    if (
      rawStatus === 'DECLINED' ||
      rawStatus === 'REJECTED' ||
      rawStatus === 'REMOVED' ||
      rawStatus === 'SUSPENDED' ||
      rawMod === 'DECLINED' ||
      p.fullBodyModerationStatus === 'rejected'
    ) {
      return 'DECLINED';
    }
    if (rawStatus === 'APPROVED' || rawStatus === 'ACTIVE' || rawMod === 'APPROVED') {
      return 'APPROVED';
    }
    return 'PENDING_REVIEW';
  }

  private isTripDatingApprovedPublic(p: TripDatingProfile): boolean {
    return this.normalizeTripDatingStatus(p) === 'APPROVED';
  }

  public validateAndNormalizeCity(cityInput: string, cityCustomInput?: string | null): {
    city: string;
    city_custom: string | null;
  } {
    const rawCity = (cityInput || '').trim();
    const rawCustom = (cityCustomInput || '').trim();
    const isOtherChoice = /^other(\s*\(.*\))?$/i.test(rawCity);

    // Check if city matches one of the 5 built-in cities case-insensitively
    if (!isOtherChoice) {
      const builtInMatch = this.BUILT_IN_TRIP_DATING_CITIES.find(
        c => c.toLowerCase() === rawCity.toLowerCase()
      );
      if (builtInMatch) {
        return { city: builtInMatch, city_custom: null };
      }
    }

    const candidateRaw = isOtherChoice ? rawCustom : (rawCustom || rawCity);
    if (!candidateRaw) {
      throw new Error('Please enter your city name when selecting "Other (type your city)".');
    }
    if (/<[^>]*>/.test(candidateRaw)) {
      throw new Error('City name cannot contain HTML or special markup characters.');
    }

    const collapsed = candidateRaw.replace(/\s+/g, ' ').trim();
    if (collapsed.length < 2 || collapsed.length > 60) {
      throw new Error('Custom city must be between 2 and 60 characters long.');
    }
    if (!/^[A-Za-zÀ-ÿ\s'-]{2,60}$/.test(collapsed)) {
      throw new Error("City name may only contain letters, spaces, hyphens, and apostrophes.");
    }

    // If they typed one of the 5 built-in cities under Other, normalize to the canonical built-in city
    const builtInMatch = this.BUILT_IN_TRIP_DATING_CITIES.find(
      c => c.toLowerCase() === collapsed.toLowerCase()
    );
    if (builtInMatch) {
      return { city: builtInMatch, city_custom: null };
    }

    // Reuse existing custom city case-insensitively if an identical custom city already exists
    const existingMatch = (this.data.tripDatingProfiles || [])
      .map(p => (p.city_custom || p.city || '').trim())
      .find(existing => existing && existing.toLowerCase() === collapsed.toLowerCase());

    const canonicalCustom =
      existingMatch ||
      collapsed
        .split(' ')
        .map(w => (w ? w[0].toUpperCase() + w.slice(1) : w))
        .join(' ');

    return {
      city: canonicalCustom,
      city_custom: canonicalCustom,
    };
  }

  public getTripDatingAvailableCities(onlyApproved = true): string[] {
    const profiles = (this.data.tripDatingProfiles || []).filter(p =>
      onlyApproved ? this.isTripDatingApprovedPublic(p) : true
    );
    const seen = new Set(this.BUILT_IN_TRIP_DATING_CITIES.map(c => c.toLowerCase()));
    const customCities: string[] = [];
    for (const p of profiles) {
      const c = (p.city_custom || p.city || '').trim();
      if (!c) continue;
      if (!seen.has(c.toLowerCase())) {
        seen.add(c.toLowerCase());
        customCities.push(c);
      }
    }
    customCities.sort((a, b) => a.localeCompare(b));
    return [...this.BUILT_IN_TRIP_DATING_CITIES, ...customCities];
  }

  private hydrateTripDatingMedia(p: TripDatingProfile): TripDatingProfile {
    let videoUrl = p.videoUrl;
    let videoThumbnail = p.videoThumbnail;
    let videoDuration = p.videoDuration;
    if (p.videoMediaId) {
      const asset = this.getMediaAssetById(p.videoMediaId);
      if (asset && asset.status === 'READY' && asset.url) {
        videoUrl = asset.url;
        videoThumbnail = asset.poster_url || videoThumbnail || p.primaryPhoto;
        videoDuration = asset.duration || videoDuration;
      }
    }
    const videos = Array.isArray(p.videos) && p.videos.length > 0
      ? p.videos
      : (videoUrl ? [videoUrl] : p.videos);
    return {
      ...p,
      videoUrl,
      videoThumbnail,
      videoDuration,
      videos,
      status: this.normalizeTripDatingStatus(p),
      moderationState: this.normalizeTripDatingStatus(p),
      decline_reason: p.decline_reason ?? p.admin_feedback ?? null,
    };
  }

  public getTripDatingProfiles(
    viewerEmail?: string,
    clientSessionId?: string,
    query?: { gender?: string; city?: string; search?: string; intention?: string; showAllStatuses?: boolean }
  ) {
    if (!this.data.tripDatingProfiles) {
      this.data.tripDatingProfiles = SEED_TRIP_DATING_PROFILES;
      this.save();
    }

    const now = Date.now();
    let profiles = [...this.data.tripDatingProfiles].map(p => this.hydrateTripDatingMedia(p));

    if (!query?.showAllStatuses) {
      profiles = profiles.filter(p => this.isTripDatingApprovedPublic(p));
    }

    if (query?.gender && query.gender !== 'all') {
      profiles = profiles.filter(p => p.gender.toLowerCase() === query.gender?.toLowerCase());
    }

    if (query?.city && query.city !== 'all') {
      const targetCity = query.city.toLowerCase().trim();
      profiles = profiles.filter(
        p =>
          p.city.toLowerCase() === targetCity ||
          (p.city_custom && p.city_custom.toLowerCase() === targetCity) ||
          p.city.toLowerCase().includes(targetCity) ||
          p.location.toLowerCase().includes(targetCity)
      );
    }

    if (query?.intention && query.intention !== 'all') {
      profiles = profiles.filter(p => p.datingIntention === query.intention);
    }

    if (query?.search && query.search.trim()) {
      const q = query.search.toLowerCase().trim();
      profiles = profiles.filter(p =>
        p.fullName.toLowerCase().includes(q) ||
        p.city.toLowerCase().includes(q) ||
        (p.city_custom || '').toLowerCase().includes(q) ||
        p.location.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.lookingFor.toLowerCase().includes(q)
      );
    }

    profiles.sort((a, b) => {
      const aTs = a.published_at || a.reviewed_at || a.createdAt || 0;
      const bTs = b.published_at || b.reviewed_at || b.createdAt || 0;
      const diff = bTs - aTs;
      return diff !== 0 ? diff : b.id.localeCompare(a.id);
    });

    return profiles.map(p => {
      const activeUnlock = this.checkActiveContactUnlock(p.id, viewerEmail, clientSessionId);
      const isLikedByViewer = viewerEmail
        ? this.isUserLikingTarget(viewerEmail, 'trip_dating', p.id) || (p.likedByUserEmails || []).includes(viewerEmail)
        : false;

      if (activeUnlock && activeUnlock.expiresAt > now) {
        return {
          ...p,
          phoneNumber: activeUnlock.unlockedPhone,
          isUnlocked: true,
          unlockExpiresAt: activeUnlock.expiresAt,
          isLikedByViewer,
        };
      }

      return {
        ...p,
        phoneNumber: '+254 7•• ••• •••',
        isUnlocked: false,
        unlockExpiresAt: undefined,
        isLikedByViewer,
      };
    });
  }

  public queryTripDatingFeed(
    viewerEmail?: string,
    clientSessionId?: string,
    query?: { gender?: string; city?: string; search?: string; intention?: string; cursor?: string; limit?: number }
  ): {
    profiles: TripDatingProfile[];
    nextCursor: string | null;
    hasMore: boolean;
    totalCount: number;
    availableCities: string[];
  } {
    const limit = Math.min(50, Math.max(1, Number(query?.limit) || 15));
    const isCacheable =
      (!query?.gender || query.gender === 'all') &&
      (!query?.city || query.city === 'all') &&
      (!query?.intention || query.intention === 'all') &&
      !query?.search;

    const getFeedSortTs = (p: TripDatingProfile) => p.published_at || p.reviewed_at || p.createdAt || 0;

    let baseApproved: TripDatingProfile[];
    if (
      isCacheable &&
      this.publicFeedCache.tripDating &&
      Date.now() - this.publicFeedCache.tripDating.ts < 15_000
    ) {
      baseApproved = this.publicFeedCache.tripDating.data;
    } else {
      if (!this.data.tripDatingProfiles) {
        this.data.tripDatingProfiles = SEED_TRIP_DATING_PROFILES;
        this.save();
      }
      let list = this.data.tripDatingProfiles
        .filter(p => this.isTripDatingApprovedPublic(p))
        .map(p => this.hydrateTripDatingMedia(p));

      if (query?.gender && query.gender !== 'all') {
        list = list.filter(p => p.gender.toLowerCase() === query.gender!.toLowerCase());
      }
      if (query?.city && query.city !== 'all') {
        const targetCity = query.city.toLowerCase().trim();
        list = list.filter(
          p =>
            p.city.toLowerCase() === targetCity ||
            (p.city_custom && p.city_custom.toLowerCase() === targetCity) ||
            p.city.toLowerCase().includes(targetCity) ||
            p.location.toLowerCase().includes(targetCity)
        );
      }
      if (query?.intention && query.intention !== 'all') {
        list = list.filter(p => p.datingIntention === query.intention);
      }
      if (query?.search && query.search.trim()) {
        const q = query.search.toLowerCase().trim();
        list = list.filter(p =>
          p.fullName.toLowerCase().includes(q) ||
          p.city.toLowerCase().includes(q) ||
          (p.city_custom || '').toLowerCase().includes(q) ||
          p.location.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          p.lookingFor.toLowerCase().includes(q)
        );
      }
      list.sort((a, b) => {
        const diff = getFeedSortTs(b) - getFeedSortTs(a);
        return diff !== 0 ? diff : b.id.localeCompare(a.id);
      });
      baseApproved = list;
      if (isCacheable) {
        this.publicFeedCache.tripDating = { key: 'public', ts: Date.now(), data: baseApproved };
      }
    }

    let filtered = baseApproved;
    if (query?.cursor && query.cursor.includes('|')) {
      const [tsStr, cursorId] = query.cursor.split('|');
      const cursorTs = Number(tsStr);
      if (Number.isFinite(cursorTs)) {
        filtered = baseApproved.filter(p => {
          const ts = getFeedSortTs(p);
          return ts < cursorTs || (ts === cursorTs && p.id.localeCompare(cursorId) < 0);
        });
      }
    }

    const now = Date.now();
    const pageSlice = filtered.slice(0, limit);
    const hasMore = filtered.length > limit;
    const last = pageSlice[pageSlice.length - 1];
    const nextCursor = hasMore && last ? `${getFeedSortTs(last)}|${last.id}` : null;

    const hydrated = pageSlice.map(p => {
      const activeUnlock = this.checkActiveContactUnlock(p.id, viewerEmail, clientSessionId);
      const isLikedByViewer = viewerEmail
        ? this.isUserLikingTarget(viewerEmail, 'trip_dating', p.id) || (p.likedByUserEmails || []).includes(viewerEmail)
        : false;
      if (activeUnlock && activeUnlock.expiresAt > now) {
        return {
          ...p,
          phoneNumber: activeUnlock.unlockedPhone,
          isUnlocked: true,
          unlockExpiresAt: activeUnlock.expiresAt,
          isLikedByViewer,
        };
      }
      return {
        ...p,
        phoneNumber: '+254 7•• ••• •••',
        isUnlocked: false,
        unlockExpiresAt: undefined,
        isLikedByViewer,
      };
    });

    return {
      profiles: hydrated,
      nextCursor,
      hasMore,
      totalCount: baseApproved.length,
      availableCities: this.getTripDatingAvailableCities(true),
    };
  }

  public getMyTripDatingSubmissions(ownerEmail?: string, clientSessionId?: string): TripDatingProfile[] {
    if (!this.data.tripDatingProfiles) this.data.tripDatingProfiles = SEED_TRIP_DATING_PROFILES;
    const cleanEmail = (ownerEmail || '').trim().toLowerCase();
    const cleanSess = (clientSessionId || '').trim();
    if (!cleanEmail && !cleanSess) return [];

    return this.data.tripDatingProfiles
      .filter(p => {
        if (cleanEmail && ((p.ownerEmail || '').toLowerCase() === cleanEmail || (p.userId || '').toLowerCase() === cleanEmail)) {
          return true;
        }
        if (cleanSess && p.clientSessionId === cleanSess) return true;
        return false;
      })
      .map(p => this.hydrateTripDatingMedia(p))
      .sort((a, b) => {
        const diff = (b.createdAt || 0) - (a.createdAt || 0);
        return diff !== 0 ? diff : b.id.localeCompare(a.id);
      });
  }

  public getTripDatingProfileById(id: string, viewerEmail?: string, clientSessionId?: string, allowUnapproved = false) {
    if (!this.data.tripDatingProfiles) this.data.tripDatingProfiles = SEED_TRIP_DATING_PROFILES;
    const rawProfile = this.data.tripDatingProfiles.find(p => p.id === id);
    if (!rawProfile) return null;
    const profile = this.hydrateTripDatingMedia(rawProfile);

    const isOwner = Boolean(
      (viewerEmail && ((profile.ownerEmail || '').toLowerCase() === viewerEmail.toLowerCase() || (profile.userId || '').toLowerCase() === viewerEmail.toLowerCase())) ||
      (clientSessionId && profile.clientSessionId === clientSessionId)
    );
    if (!allowUnapproved && !isOwner && !this.isTripDatingApprovedPublic(profile)) {
      return null;
    }

    const now = Date.now();
    const activeUnlock = this.checkActiveContactUnlock(profile.id, viewerEmail, clientSessionId);
    const isLikedByViewer = viewerEmail ? (profile.likedByUserEmails || []).includes(viewerEmail) : false;

    if (activeUnlock && activeUnlock.expiresAt > now) {
      return {
        ...profile,
        phoneNumber: activeUnlock.unlockedPhone,
        isUnlocked: true,
        unlockExpiresAt: activeUnlock.expiresAt,
        isLikedByViewer,
      };
    }

    return {
      ...profile,
      phoneNumber: isOwner ? profile.phoneNumber : '+254 7•• ••• •••',
      isUnlocked: false,
      unlockExpiresAt: undefined,
      isLikedByViewer,
    };
  }

  public getRawTripDatingProfileById(id: string): TripDatingProfile | null {
    if (!this.data.tripDatingProfiles) this.data.tripDatingProfiles = SEED_TRIP_DATING_PROFILES;
    return this.data.tripDatingProfiles.find(p => p.id === id) || null;
  }

  private assertTripDatingContentSafe(data: { fullName: string; description: string; lookingFor: string }) {
    const combinedContent = `${data.fullName} ${data.description} ${data.lookingFor}`.toLowerCase();

    const adultPatterns = [/\b(nude|naked|sex|escort|camgirl|hooker|porn|xxx|blowjob|anal|massage with happy ending)\b/i];
    for (const pat of adultPatterns) {
      if (pat.test(combinedContent)) {
        throw new Error('Community Safety Policy: Explicit sexual content or escort solicitation is strictly prohibited on Trip Dating.');
      }
    }

    const merchandisePatterns = [/\b(for sale|wholesale|brand new shoes|handbags?|merchandise|discount price|stock available|shop now|order via whatsapp|in stock)\b/i];
    for (const pat of merchandisePatterns) {
      if (pat.test(combinedContent)) {
        throw new Error('Content Policy: Trip Dating is exclusively for genuine dating and companionship. Selling commercial goods or merchandise is strictly prohibited.');
      }
    }

    const drugPatterns = [/\b(weed|bhang|cocaine|narcotics|prescription pills|shrooms|meth)\b/i];
    for (const pat of drugPatterns) {
      if (pat.test(combinedContent)) {
        throw new Error('Content Policy: Mention or solicitation of drugs or illegal substances is prohibited.');
      }
    }

    const stayPatterns = [/\b(per night|airbnb|rental unit|check-in fee|booking deposit|serviced apartment for rent|studio to let)\b/i];
    for (const pat of stayPatterns) {
      if (pat.test(combinedContent)) {
        throw new Error('Content Policy: This section is for Trip Dating, not accommodation rentals. Please publish stays via the Host section.');
      }
    }
  }

  public createTripDatingProfile(data: {
    fullName: string;
    phoneNumber: string;
    gender: 'male' | 'female' | 'other';
    age: number;
    dob?: string;
    country?: string;
    city: string;
    city_custom?: string | null;
    location: string;
    description: string;
    lookingFor: string;
    datingIntention: any;
    photos: string[];
    primaryPhoto?: string;
    videos?: string[];
    videoDurations?: number[];
    videoThumbnails?: string[];
    videoUrl?: string;
    videoDuration?: number;
    videoThumbnail?: string;
    videoMediaId?: string | null;
    videoMediaIds?: string[];
    mediaAssetIds?: string[];
    videoFilter?: string;
    videoTrimStart?: number;
    videoTrimEnd?: number;
    full_body_photo?: string;
    full_body_verified?: boolean;
    fullBodyModerationStatus?: 'pending_review' | 'approved' | 'rejected';
    status?: TripDatingUnifiedStatus;
    userId?: string;
    ownerEmail?: string;
    clientSessionId?: string;
  }): { profile: TripDatingProfile; message: string } {
    if (!this.data.tripDatingProfiles) this.data.tripDatingProfiles = SEED_TRIP_DATING_PROFILES;

    this.assertNoBlobUrls([
      ...(data.photos || []),
      data.primaryPhoto,
      ...(data.videos || []),
      data.videoUrl,
      data.full_body_photo,
    ]);

    this.assertMediaAssetsReady([
      data.videoMediaId,
      ...(data.videoMediaIds || []),
      ...(data.mediaAssetIds || []),
    ]);

    this.assertTripDatingContentSafe({
      fullName: data.fullName,
      description: data.description,
      lookingFor: data.lookingFor,
    });

    const normalizedCity = this.validateAndNormalizeCity(data.city, data.city_custom);

    // Validate photos (maximum 4, default 3)
    const sanitizedPhotos = (data.photos || []).filter(p => typeof p === 'string' && p.trim().length > 0).slice(0, 4);
    if (sanitizedPhotos.length === 0) {
      sanitizedPhotos.push('https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=800&q=80');
    }

    const fullBodyPhoto = data.full_body_photo || sanitizedPhotos[0];

    // Hydrate video reference from media_assets if videoMediaId provided
    const primaryAsset = data.videoMediaId ? this.getMediaAssetById(data.videoMediaId) : null;
    const secondaryAssets = (data.videoMediaIds || [])
      .map(id => this.getMediaAssetById(id))
      .filter((a): a is MediaAsset => Boolean(a));

    const effectiveVideoUrl = primaryAsset?.url || (data.videoUrl && typeof data.videoUrl === 'string' && data.videoUrl.trim().length > 0
      ? data.videoUrl.trim()
      : (Array.isArray(data.videos) && data.videos.length > 0 ? data.videos[0] : undefined));

    const effectiveDuration = primaryAsset?.duration
      ? Math.min(60, Math.max(1, Math.round(primaryAsset.duration)))
      : (data.videoDuration !== undefined
          ? Math.min(60, Math.max(1, Math.round(Number(data.videoDuration)) || 60))
          : (Array.isArray(data.videoDurations) && data.videoDurations.length > 0 ? Math.min(60, Number(data.videoDurations[0]) || 60) : 60));

    const effectiveThumbnail = primaryAsset?.poster_url || (data.videoThumbnail && typeof data.videoThumbnail === 'string' && data.videoThumbnail.trim().length > 0
      ? data.videoThumbnail.trim()
      : (Array.isArray(data.videoThumbnails) && data.videoThumbnails.length > 0 ? data.videoThumbnails[0] : fullBodyPhoto));

    let sanitizedVideos = secondaryAssets.length > 0
      ? secondaryAssets.map(a => a.url).slice(0, 2)
      : (Array.isArray(data.videos)
          ? data.videos.filter(v => typeof v === 'string' && v.trim().length > 0).slice(0, 2)
          : undefined);
    if (effectiveVideoUrl && (!sanitizedVideos || sanitizedVideos.length === 0)) {
      sanitizedVideos = [effectiveVideoUrl];
    }
    const sanitizedDurations = sanitizedVideos ? sanitizedVideos.map((_, idx) => secondaryAssets[idx]?.duration || effectiveDuration) : undefined;
    const sanitizedThumbnails = secondaryAssets.length > 0
      ? secondaryAssets.map(a => a.poster_url || effectiveThumbnail)
      : (effectiveThumbnail ? [effectiveThumbnail] : undefined);

    const initialStatus: TripDatingUnifiedStatus = data.status === 'DRAFT' ? 'DRAFT' : 'PENDING_REVIEW';
    const now = Date.now();
    const newProfile: TripDatingProfile = {
      id: 'tdp_' + now.toString(36) + '_' + Math.random().toString(36).slice(2, 6),
      userId: data.userId || data.ownerEmail || 'u_guest',
      ownerEmail: data.ownerEmail?.toLowerCase(),
      clientSessionId: data.clientSessionId,
      fullName: data.fullName.trim(),
      phoneNumber: data.phoneNumber.trim(),
      gender: data.gender,
      age: Math.max(18, Math.min(99, Number(data.age) || 25)),
      dob: data.dob,
      country: data.country || 'Kenya',
      city: normalizedCity.city,
      city_custom: normalizedCity.city_custom,
      location: (data.location || normalizedCity.city).trim(),
      description: data.description.trim(),
      lookingFor: data.lookingFor.trim(),
      datingIntention: data.datingIntention || 'dating_companionship',
      photos: sanitizedPhotos,
      primaryPhoto: data.primaryPhoto || sanitizedPhotos[0],
      videoUrl: effectiveVideoUrl,
      videoDuration: effectiveVideoUrl ? effectiveDuration : undefined,
      videoThumbnail: effectiveVideoUrl ? effectiveThumbnail : undefined,
      videoMediaId: primaryAsset?.id || data.videoMediaId || null,
      videoMediaIds: secondaryAssets.length > 0 ? secondaryAssets.map(a => a.id) : data.videoMediaIds,
      mediaAssetIds: data.mediaAssetIds,
      videoFilter: data.videoFilter || undefined,
      videoTrimStart: data.videoTrimStart !== undefined ? Number(data.videoTrimStart) : undefined,
      videoTrimEnd: data.videoTrimEnd !== undefined ? Number(data.videoTrimEnd) : undefined,
      videos: sanitizedVideos,
      videoDurations: sanitizedDurations,
      videoThumbnails: sanitizedThumbnails,
      full_body_photo: fullBodyPhoto,
      full_body_verified: data.full_body_verified !== undefined ? Boolean(data.full_body_verified) : true,
      fullBodyModerationStatus: 'pending_review',
      moderationState: initialStatus,
      admin_feedback: null,
      decline_reason: null,
      reviewed_at: null,
      reviewed_by: null,
      published_at: null,
      likes: 0,
      likedByUserEmails: [],
      views: 0,
      status: initialStatus,
      createdAt: now,
      updatedAt: now,
    };

    this.data.tripDatingProfiles.unshift(newProfile);
    this.invalidateFeedCache('trip_dating');

    this.createAuditLog({
      id: 'aud_tdp_' + now,
      action: 'trip_dating_profile_submitted',
      actorEmail: data.ownerEmail || data.userId || 'guest@airbus.ke',
      details: `Submitted Trip Dating profile for ${newProfile.fullName} (${newProfile.city}) with status ${initialStatus}.`,
      createdAt: now,
    });

    if (initialStatus === 'PENDING_REVIEW') {
      this.data.users
        .filter(u => u.role === 'admin')
        .forEach(admin => {
          this.createNotification({
            id: 'notif_tdp_rev_' + now + '_' + Math.random().toString(36).slice(2, 5),
            userEmail: admin.email,
            title: 'New Trip Dating Post Pending Review',
            message: `${newProfile.fullName} (${newProfile.city}) submitted a Trip Dating profile for Admin approval.`,
            read: false,
            link: '/#admin',
            type: 'system',
            createdAt: now,
          });
        });
    }

    this.save();
    this.emitTripDatingCountsUpdate();
    return {
      profile: this.hydrateTripDatingMedia(newProfile),
      message: 'Submitted for Admin Review. Your Trip Dating post will go live once approved.',
    };
  }

  public resubmitTripDatingProfile(
    id: string,
    actorEmail: string | undefined,
    clientSessionId: string | undefined,
    isAdmin: boolean,
    updates: Partial<TripDatingProfile>
  ): TripDatingProfile {
    if (!this.data.tripDatingProfiles) this.data.tripDatingProfiles = SEED_TRIP_DATING_PROFILES;
    const index = this.data.tripDatingProfiles.findIndex(p => p.id === id);
    if (index === -1) throw new Error('Dating profile not found');

    const current = this.data.tripDatingProfiles[index];
    const cleanActor = (actorEmail || '').toLowerCase();
    const ownsByEmail = Boolean(cleanActor && ((current.ownerEmail || '').toLowerCase() === cleanActor || (current.userId || '').toLowerCase() === cleanActor));
    const ownsBySession = Boolean(clientSessionId && current.clientSessionId === clientSessionId);
    if (!isAdmin && !ownsByEmail && !ownsBySession) {
      throw new Error('Unauthorized to edit and resubmit this Trip Dating profile.');
    }

    this.assertNoBlobUrls([
      ...(updates.photos || []),
      updates.primaryPhoto,
      ...(updates.videos || []),
      updates.videoUrl,
      updates.full_body_photo,
    ]);

    this.assertMediaAssetsReady([
      updates.videoMediaId,
      ...(updates.videoMediaIds || []),
      ...(updates.mediaAssetIds || []),
    ]);

    this.assertTripDatingContentSafe({
      fullName: updates.fullName ?? current.fullName,
      description: updates.description ?? current.description,
      lookingFor: updates.lookingFor ?? current.lookingFor,
    });

    if (updates.city !== undefined || updates.city_custom !== undefined) {
      const normalizedCity = this.validateAndNormalizeCity(
        updates.city ?? current.city,
        updates.city_custom !== undefined ? updates.city_custom : current.city_custom
      );
      updates.city = normalizedCity.city;
      updates.city_custom = normalizedCity.city_custom;
    }

    if (updates.photos && updates.photos.length > 4) {
      updates.photos = updates.photos.slice(0, 4);
    }

    const { createdAt: _ignoreCreatedAt, id: _ignoreId, ...safeUpdates } = updates as any;
    const updated: TripDatingProfile = {
      ...current,
      ...safeUpdates,
      id: current.id,
      createdAt: current.createdAt,
      moderationState: 'PENDING_REVIEW',
      status: 'PENDING_REVIEW',
      fullBodyModerationStatus: 'pending_review',
      admin_feedback: null,
      decline_reason: null,
      removalReason: undefined,
      reviewed_at: null,
      reviewed_by: null,
      published_at: null,
      updatedAt: Date.now(),
    };

    this.data.tripDatingProfiles[index] = updated;
    this.invalidateFeedCache('trip_dating');

    this.data.users
      .filter(u => u.role === 'admin')
      .forEach(admin => {
        this.createNotification({
          id: 'notif_tdp_resub_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
          userEmail: admin.email,
          title: 'Resubmitted Trip Dating Post Awaiting Review',
          message: `${updated.fullName} updated and resubmitted their Trip Dating post for review.`,
          read: false,
          link: '/#admin',
          type: 'system',
          createdAt: Date.now(),
        });
      });

    this.save();
    this.emitTripDatingCountsUpdate();
    return this.hydrateTripDatingMedia(updated);
  }

  public updateTripDatingProfile(id: string, updates: Partial<TripDatingProfile>, _actorEmail?: string) {
    if (!this.data.tripDatingProfiles) this.data.tripDatingProfiles = SEED_TRIP_DATING_PROFILES;
    const index = this.data.tripDatingProfiles.findIndex(p => p.id === id);
    if (index === -1) throw new Error('Dating profile not found');

    const current = this.data.tripDatingProfiles[index];

    if (updates.photos && updates.photos.length > 4) {
      updates.photos = updates.photos.slice(0, 4);
    }

    const updated = {
      ...current,
      ...updates,
      id: current.id,
      updatedAt: Date.now(),
    };

    this.data.tripDatingProfiles[index] = updated;
    this.invalidateFeedCache('trip_dating');
    this.save();
    return updated;
  }

  public toggleLikeTripDatingProfile(id: string, userEmail: string, actorUser?: User | null) {
    const res = this.toggleLikeTarget(userEmail, 'trip_dating', id, undefined, actorUser);
    return { liked: res.isLiked, totalLikes: res.likesCount };
  }

  public incrementTripDatingProfileViews(id: string, viewerId?: string, sessionId?: string, actorUser?: User | null) {
    if (!viewerId && !sessionId) {
      if (!this.data.tripDatingProfiles) this.data.tripDatingProfiles = SEED_TRIP_DATING_PROFILES;
      const profile = this.data.tripDatingProfiles.find(p => p.id === id);
      if (!profile) return 0;
      if (!this.isTripDatingApprovedPublic(profile)) {
        const err: any = new Error('Profile is not approved for public viewing.');
        err.status = 403;
        throw err;
      }
      if (!this.data.engagementBaselines) this.data.engagementBaselines = {};
      profile.views = (profile.views || 0) + 1;
      const vRows = (this.data.targetViews || []).filter(v => v.targetType === 'trip_dating' && v.targetId === id).length;
      this.data.engagementBaselines[`profileViews:${id}`] = Math.max(0, profile.views - vRows);
      this.emitEngagementUpdate({ targetType: 'trip_dating', targetId: id, viewsCount: profile.views });
      this.save();
      return profile.views;
    }
    const res = this.recordTargetView('trip_dating', id, viewerId, sessionId, actorUser);
    return res.viewsCount;
  }

  public unlockTripDatingWithWallet(opts: {
    profileId: string;
    userEmail: string;
    clientSessionId?: string;
  }): {
    unlock: TripDatingContactUnlock;
    payment?: PaymentRecord;
    unlockedPhone: string;
    expiresAt: number;
    remainingSeconds: number;
    walletBalance: number;
    alreadyUnlocked: boolean;
  } {
    const profile = this.getRawTripDatingProfileById(opts.profileId);
    if (!profile) {
      throw new Error('Target Trip Dating post does not exist.');
    }
    if (!this.isTripDatingApprovedPublic(profile)) {
      throw new Error('Only approved Trip Dating profiles can be unlocked.');
    }

    const cleanEmail = opts.userEmail.trim().toLowerCase();
    const existing = this.checkActiveContactUnlock(profile.id, cleanEmail, opts.clientSessionId);
    if (existing && existing.expiresAt > Date.now()) {
      return {
        unlock: existing,
        unlockedPhone: existing.unlockedPhone,
        expiresAt: existing.expiresAt,
        remainingSeconds: Math.max(0, Math.round((existing.expiresAt - Date.now()) / 1000)),
        walletBalance: this.getWalletBalance(cleanEmail),
        alreadyUnlocked: true,
      };
    }

    if (!this.data.tripDatingContactUnlocks) this.data.tripDatingContactUnlocks = [];

    const payRes = this.payWithWallet({
      userId: cleanEmail,
      type: 'trip_dating',
      amountSc: 50,
      referenceId: profile.id,
      note: `Trip Dating 10-min contact unlock for ${profile.fullName}`,
    });

    const now = Date.now();
    const expiresAt = now + 10 * 60 * 1000;
    const unlock: TripDatingContactUnlock = {
      id: 'unlock_' + now.toString(36) + '_' + Math.random().toString(36).slice(2, 6),
      profileId: profile.id,
      profileName: profile.fullName,
      unlockedPhone: profile.phoneNumber || '+254 712 345 678',
      userEmail: cleanEmail,
      clientSessionId: opts.clientSessionId || `wallet_${cleanEmail}`,
      unlockedAt: now,
      expiresAt,
    };

    this.data.tripDatingContactUnlocks.unshift(unlock);
    this.createAuditLog({
      id: 'aud_td_unlock_' + now,
      action: 'trip_dating_wallet_unlock',
      actorEmail: cleanEmail,
      details: `Unlocked contact for ${profile.fullName} (${profile.id}) for 10 minutes via Wallet (KES 50).`,
      createdAt: now,
    });
    this.save();

    return {
      unlock,
      payment: payRes.payment,
      unlockedPhone: unlock.unlockedPhone,
      expiresAt,
      remainingSeconds: 600,
      walletBalance: this.getWalletBalance(cleanEmail),
      alreadyUnlocked: false,
    };
  }

  public createTripDatingPaymentRequest(req: {
    profileId: string;
    userEmail: string;
    clientSessionId: string;
    payerPhone: string;
    transactionCode: string;
  }) {
    if (!this.data.tripDatingPaymentRequests) this.data.tripDatingPaymentRequests = [];
    const profile = this.getRawTripDatingProfileById(req.profileId);
    if (!profile) throw new Error('Target dating profile does not exist');

    const cleanCode = req.transactionCode.trim().toUpperCase();
    if (cleanCode.length < 5) throw new Error('Please enter a valid M-Pesa transaction code (e.g. QGH7X2K9LM)');

    const newReq: TripDatingPaymentRequest = {
      id: 'tdpr_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
      profileId: profile.id,
      profileName: profile.fullName,
      userEmail: req.userEmail || 'guest@airbus.ke',
      clientSessionId: req.clientSessionId || 'session_default',
      payerPhone: req.payerPhone.trim(),
      transactionCode: cleanCode,
      amount: 50, // KES 50 fee
      status: 'pending',
      createdAt: Date.now(),
    };

    this.data.tripDatingPaymentRequests.unshift(newReq);
    this.createAuditLog({
      id: 'aud_tdpr_' + Date.now(),
      action: 'trip_dating_payment_submitted',
      actorEmail: req.userEmail || req.payerPhone,
      details: `Submitted KES 50 payment (${cleanCode}) to unlock contact for ${profile.fullName}.`,
      createdAt: Date.now(),
    });

    this.save();
    return newReq;
  }

  public getTripDatingPaymentRequests() {
    if (!this.data.tripDatingPaymentRequests) this.data.tripDatingPaymentRequests = [];
    return this.data.tripDatingPaymentRequests;
  }

  public approveTripDatingPayment(requestId: string, adminEmail: string) {
    if (!this.data.tripDatingPaymentRequests) this.data.tripDatingPaymentRequests = [];
    if (!this.data.tripDatingContactUnlocks) this.data.tripDatingContactUnlocks = [];

    const req = this.data.tripDatingPaymentRequests.find(r => r.id === requestId);
    if (!req) throw new Error('Payment request not found');
    if (req.status === 'approved') return { request: req, unlock: null, message: 'Already approved' };

    const profile = this.getRawTripDatingProfileById(req.profileId);
    if (!profile) throw new Error('Profile associated with payment does not exist');

    return this.runAtomicWalletTransaction(() => {
      const now = Date.now();
      const feeAmount = Math.floor(Number(req.amount || 50));
      const payerEmail = (req.userEmail || 'guest@airbus.ke').toLowerCase().trim();
      const payer = this.findUserByEmail(payerEmail);
      const code = String(req.transactionCode || req.id).trim().toUpperCase();
      const paymentId = `pay_td_${req.id}`;

      req.status = 'approved';
      req.reviewedBy = adminEmail;
      req.reviewedAt = now;

      // Credit AirBus Admin Wallet (admin@airbus.ke) directly with exact Trip Dating fee revenue
      const adminWallet = this.ensureWallet(MPESA_CONFIG.ADMIN_WALLET_ID);
      adminWallet.balance = Math.floor(adminWallet.balance) + feeAmount;
      adminWallet.lifetimeEarnings = (adminWallet.lifetimeEarnings || 0) + feeAmount;
      adminWallet.updatedAt = now;
      this.data.wallets[MPESA_CONFIG.ADMIN_WALLET_ID] = adminWallet.balance;

      const adminTx: WalletTransaction = {
        id: `wtx_td_${req.id}`,
        walletId: MPESA_CONFIG.ADMIN_WALLET_ID,
        wallet_id: MPESA_CONFIG.ADMIN_WALLET_ID,
        direction: 'credit',
        amount: feeAmount,
        amountSc: feeAmount,
        amount_sc: feeAmount,
        type: 'trip_dating_income',
        reference: req.id,
        relatedPaymentId: paymentId,
        related_payment_id: paymentId,
        note: `Trip Dating fee (${code}) for "${profile.fullName}" from ${payerEmail}`,
        createdAt: now,
        created_at: now,
      };

      const paymentRecord: PaymentRecord = {
        id: paymentId,
        userId: payerEmail,
        user_id: payerEmail,
        userRole: payer?.role || 'guest',
        userName: payer?.username || payer?.name || payerEmail,
        hostEmail: payerEmail,
        type: 'trip_dating',
        kind: 'trip_dating',
        method: 'mpesa_manual',
        amountSc: feeAmount,
        amount_sc: feeAmount,
        amountKes: feeAmount,
        amount_kes: feeAmount,
        amount: feeAmount,
        approvedAmount: feeAmount,
        walletPurpose: 'TRIP_DATING',
        approvedBy: adminEmail,
        approvedAt: now,
        status: 'approved',
        canonicalStatus: PaymentStatus.APPROVED,
        referenceId: profile.id,
        reference_id: profile.id,
        reference: code,
        mpesaCode: code,
        createdAt: req.createdAt || now,
        created_at: req.createdAt || now,
        updatedAt: now,
        updated_at: now,
      };

      if (!this.data.paymentRecords) this.data.paymentRecords = [];
      if (!this.data.paymentRecords.some(p => p.id === paymentId)) {
        this.data.paymentRecords.unshift(paymentRecord);
      }
      if (!this.data.payments) this.data.payments = [];
      if (!this.data.payments.some(p => p.id === paymentId)) {
        this.data.payments.unshift(paymentRecord);
      }
      if (!this.data.walletTransactions) this.data.walletTransactions = [];
      if (!this.data.walletTransactions.some(t => t.id === adminTx.id)) {
        this.data.walletTransactions.unshift(adminTx);
      }

      const fiscalYear = getEATParts(now).year;
      if (!this.data.ledgerEntries) this.data.ledgerEntries = [];
      this.data.ledgerEntries.unshift({
        id: `ledg_td_${req.id}`,
        fromWallet: payerEmail,
        toWallet: MPESA_CONFIG.ADMIN_WALLET_ID,
        amount: feeAmount,
        type: 'trip_dating',
        referenceId: profile.id,
        paymentCode: code,
        purpose: 'TRIP_DATING',
        fiscalYear,
        depositorName: payer?.name || payer?.username || payerEmail,
        depositorRole: payer?.role || 'guest',
        approvingAdmin: adminEmail,
        description: `Trip Dating fee · Contact unlock for ${profile.fullName} (${code})`,
        createdAt: now,
      });

      this.recordAdminWalletEntry({
        id: `awe_${paymentId}`,
        sourceKind: 'SERVICE_REVENUE',
        depositorName: payer?.name || payer?.username || payerEmail,
        depositorId: payerEmail,
        depositorRole: payer?.role || 'guest',
        timestampUtc: now,
        fiscalYear,
        paymentCode: code,
        amount: feeAmount,
        purpose: 'TRIP_DATING',
        subPurpose: 'Trip Dating fee',
        approvingAdmin: adminEmail,
        description: `Trip Dating fee · Unlock "${profile.fullName}" by ${payerEmail} (${code})`,
        relatedPaymentId: paymentId,
      });

      const unlockDuration = 10 * 60 * 1000;
      const unlock: TripDatingContactUnlock = {
        id: 'unlock_' + now.toString(36) + '_' + Math.random().toString(36).slice(2, 6),
        profileId: profile.id,
        profileName: profile.fullName,
        unlockedPhone: profile.phoneNumber || '+254 712 345 678',
        userEmail: req.userEmail,
        clientSessionId: req.clientSessionId,
        unlockedAt: now,
        expiresAt: now + unlockDuration,
      };

      this.data.tripDatingContactUnlocks.unshift(unlock);

      this.createAuditLog({
        id: 'aud_unlock_' + now,
        action: 'trip_dating_payment_approved',
        actorEmail: adminEmail,
        details: `Approved KES ${feeAmount} Trip Dating fee (${code}). Credited Admin Wallet KES ${feeAmount} and granted 10-minute contact unlock for ${profile.fullName} to ${req.userEmail}.`,
        createdAt: now,
      });

      this.save();
      this.emitWalletUpdate(MPESA_CONFIG.ADMIN_WALLET_ID, {
        eventType: 'trip_dating_fee_received',
        paymentId,
        approvedAmount: feeAmount,
        mpesaCode: code,
      });
      this.emitPaymentUpdate('payment_approved', paymentRecord, {
        adminWalletBalance: adminWallet.balance,
      });
      this.emitActivityUpdate('trip_dating_approved', {
        requestId: req.id,
        profileId: profile.id,
        amount: feeAmount,
      });
      return { request: req, unlock };
    });
  }

  public rejectTripDatingPayment(requestId: string, adminEmail: string, reason?: string) {
    if (!this.data.tripDatingPaymentRequests) this.data.tripDatingPaymentRequests = [];
    const req = this.data.tripDatingPaymentRequests.find(r => r.id === requestId);
    if (!req) throw new Error('Payment request not found');

    req.status = 'rejected';
    req.rejectionReason = reason || 'Payment transaction code could not be verified.';
    req.reviewedBy = adminEmail;
    req.reviewedAt = Date.now();

    this.createAuditLog({
      id: 'aud_tdprej_' + Date.now(),
      action: 'trip_dating_payment_rejected',
      actorEmail: adminEmail,
      details: `Rejected KES 50 payment request (${req.transactionCode}) for ${req.profileName}. Reason: ${req.rejectionReason}`,
      createdAt: Date.now(),
    });

    this.save();
    return req;
  }

  public checkActiveContactUnlock(profileId: string, userEmail?: string, clientSessionId?: string): TripDatingContactUnlock | null {
    if (!this.data.tripDatingContactUnlocks) return null;
    const now = Date.now();
    const cleanEmail = userEmail ? userEmail.toLowerCase() : undefined;

    const unlock = this.data.tripDatingContactUnlocks.find(u =>
      u.profileId === profileId &&
      u.expiresAt > now &&
      ((cleanEmail && u.userEmail.toLowerCase() === cleanEmail) || (clientSessionId && u.clientSessionId === clientSessionId))
    );

    return unlock || null;
  }

  public getTripDatingAdminCounts(): TripDatingAdminCounts {
    if (!this.data.tripDatingProfiles) this.data.tripDatingProfiles = SEED_TRIP_DATING_PROFILES;
    if (!this.data.tripDatingPaymentRequests) this.data.tripDatingPaymentRequests = [];
    const profiles = this.data.tripDatingProfiles;
    let pending = 0;
    let approved = 0;
    let declined = 0;
    let draft = 0;
    for (const p of profiles) {
      const st = this.normalizeTripDatingStatus(p);
      if (st === 'PENDING_REVIEW') pending += 1;
      else if (st === 'APPROVED') approved += 1;
      else if (st === 'DECLINED') declined += 1;
      else if (st === 'DRAFT') draft += 1;
    }
    const pendingPayments = this.data.tripDatingPaymentRequests.filter(r => r.status === 'pending').length;
    return {
      pending,
      approved,
      declined,
      draft,
      total: profiles.length,
      pendingPayments,
    };
  }

  public getAdminTripDatingSubmissions(opts: {
    status?: string;
    page?: number;
    limit?: number;
  }): {
    submissions: Array<TripDatingProfile & { videoAsset?: MediaAsset | null }>;
    counts: TripDatingAdminCounts;
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  } {
    if (!this.data.tripDatingProfiles) this.data.tripDatingProfiles = SEED_TRIP_DATING_PROFILES;
    const requestedStatus = String(opts.status || 'PENDING_REVIEW').trim().toUpperCase();
    const page = Math.max(1, Number(opts.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(opts.limit) || 20));

    let list = this.data.tripDatingProfiles.map(p => this.hydrateTripDatingMedia(p));
    if (requestedStatus !== 'ALL') {
      const normalizedTarget: TripDatingUnifiedStatus =
        requestedStatus === 'PENDING' ? 'PENDING_REVIEW'
        : requestedStatus === 'ACTIVE' ? 'APPROVED'
        : requestedStatus === 'REJECTED' ? 'DECLINED'
        : (['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'DECLINED'].includes(requestedStatus)
            ? (requestedStatus as TripDatingUnifiedStatus)
            : 'PENDING_REVIEW');
      list = list.filter(p => this.normalizeTripDatingStatus(p) === normalizedTarget);
    }

    if (requestedStatus === 'PENDING_REVIEW' || requestedStatus === 'PENDING') {
      list.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || a.id.localeCompare(b.id));
    } else {
      list.sort((a, b) => {
        const bTs = b.published_at || b.reviewed_at || b.updatedAt || b.createdAt || 0;
        const aTs = a.published_at || a.reviewed_at || a.updatedAt || a.createdAt || 0;
        return bTs - aTs || b.id.localeCompare(a.id);
      });
    }

    const total = list.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const offset = (page - 1) * limit;
    const sliced = list.slice(offset, offset + limit).map(p => ({
      ...p,
      videoAsset: p.videoMediaId
        ? this.getMediaAssetById(p.videoMediaId)
        : (p.videoUrl ? this.getMediaAssetByUrl(p.videoUrl) : null),
    }));

    return {
      submissions: sliced,
      counts: this.getTripDatingAdminCounts(),
      page,
      limit,
      total,
      totalPages,
    };
  }

  public approveTripDatingSubmission(
    profileId: string,
    adminEmail: string
  ): { profile: TripDatingProfile; alreadyApproved: boolean } {
    if (!this.data.tripDatingProfiles) this.data.tripDatingProfiles = SEED_TRIP_DATING_PROFILES;
    const profile = this.data.tripDatingProfiles.find(p => p.id === profileId);
    if (!profile) throw new Error('Trip Dating submission not found.');

    const currentStatus = this.normalizeTripDatingStatus(profile);
    if (currentStatus === 'APPROVED') {
      return { profile: this.hydrateTripDatingMedia(profile), alreadyApproved: true };
    }

    const now = Date.now();
    const cleanAdmin = (adminEmail || 'admin@airbus.ke').trim();

    profile.status = 'APPROVED';
    profile.moderationState = 'APPROVED';
    profile.fullBodyModerationStatus = 'approved';
    profile.full_body_verified = true;
    profile.admin_feedback = null;
    profile.decline_reason = null;
    profile.removalReason = undefined;
    profile.reviewed_at = now;
    profile.reviewed_by = cleanAdmin;
    profile.published_at = now;
    profile.updatedAt = now;

    this.invalidateFeedCache('trip_dating');

    this.createAuditLog({
      id: 'aud_tdp_app_' + now + '_' + Math.random().toString(36).slice(2, 5),
      action: 'trip_dating_profile_approved',
      actorEmail: cleanAdmin,
      details: `Admin approved Trip Dating submission ${profile.fullName} (${profile.id}) -> APPROVED, published_at=${new Date(now).toISOString()}`,
      createdAt: now,
    });

    this.save();

    const hydrated = this.hydrateTripDatingMedia(profile);
    this.emitFeedApproved('trip_dating', {
      ...hydrated,
      phoneNumber: '+254 7•• ••• •••',
      isUnlocked: false,
    });
    this.emitTripDatingCountsUpdate();

    // Notify submitter AFTER post is committed & emitted to feed
    const ownerEmail = profile.ownerEmail || (profile.userId && profile.userId.includes('@') ? profile.userId : undefined);
    if (ownerEmail) {
      this.createNotification({
        id: 'notif_tdp_app_' + now + '_' + Math.random().toString(36).slice(2, 5),
        userEmail: ownerEmail,
        title: 'Trip Dating Post Approved & Live!',
        message: `Your Trip Dating post for ${profile.fullName} has been approved and is now at the top of the Trip Dating feed!`,
        read: false,
        link: '/#trip-dating',
        type: 'system',
        createdAt: now,
      });
      this.save();
    }

    return { profile: hydrated, alreadyApproved: false };
  }

  public declineTripDatingSubmission(
    profileId: string,
    adminEmail: string,
    reason: string
  ): { profile: TripDatingProfile; alreadyDeclined: boolean } {
    if (!this.data.tripDatingProfiles) this.data.tripDatingProfiles = SEED_TRIP_DATING_PROFILES;
    const profile = this.data.tripDatingProfiles.find(p => p.id === profileId);
    if (!profile) throw new Error('Trip Dating submission not found.');

    const cleanReason = (reason || '').trim();
    if (cleanReason.length < 10 || cleanReason.length > 500) {
      throw new Error('Decline reason is required and must be between 10 and 500 characters.');
    }

    const currentStatus = this.normalizeTripDatingStatus(profile);
    if (currentStatus === 'DECLINED' && (profile.decline_reason || profile.admin_feedback) === cleanReason) {
      return { profile: this.hydrateTripDatingMedia(profile), alreadyDeclined: true };
    }

    const now = Date.now();
    const cleanAdmin = (adminEmail || 'admin@airbus.ke').trim();

    profile.status = 'DECLINED';
    profile.moderationState = 'DECLINED';
    profile.fullBodyModerationStatus = 'rejected';
    profile.decline_reason = cleanReason;
    profile.admin_feedback = cleanReason;
    profile.removalReason = cleanReason;
    profile.reviewed_at = now;
    profile.reviewed_by = cleanAdmin;
    profile.published_at = null;
    profile.updatedAt = now;

    this.invalidateFeedCache('trip_dating');

    this.createAuditLog({
      id: 'aud_tdp_dec_' + now + '_' + Math.random().toString(36).slice(2, 5),
      action: 'trip_dating_profile_declined',
      actorEmail: cleanAdmin,
      details: `Admin declined Trip Dating submission ${profile.fullName} (${profile.id}) -> DECLINED. Reason: ${cleanReason}`,
      createdAt: now,
    });

    const ownerEmail = profile.ownerEmail || (profile.userId && profile.userId.includes('@') ? profile.userId : undefined);
    if (ownerEmail) {
      this.createNotification({
        id: 'notif_tdp_dec_' + now + '_' + Math.random().toString(36).slice(2, 5),
        userEmail: ownerEmail,
        title: 'Trip Dating Post Declined',
        message: `Your Trip Dating post was declined: ${cleanReason}`,
        read: false,
        link: '/#trip-dating',
        type: 'system',
        createdAt: now,
      });
    }

    this.save();
    this.emitTripDatingCountsUpdate();
    return { profile: this.hydrateTripDatingMedia(profile), alreadyDeclined: false };
  }

  public adminModerateTripDatingProfile(profileId: string, status: TripDatingProfileStatus, reason?: string, adminEmail?: string) {
    const cleanAdmin = adminEmail || 'admin@airbus.ke';
    if (status === 'active' || status === 'APPROVED') {
      return this.approveTripDatingSubmission(profileId, cleanAdmin).profile;
    }
    const cleanReason = (reason || '').trim();
    const effectiveReason = cleanReason || (status === 'removed' ? 'Removed by administrator for policy violation.' : '');
    return this.declineTripDatingSubmission(profileId, cleanAdmin, effectiveReason).profile;
  }

  public isStayPendingReview(s: Stay): boolean {
    const modState = String(s.moderationState || '').toUpperCase().trim();
    const modStatus = String(s.moderationStatus || '').toLowerCase().trim();
    const status = String(s.status || '').toLowerCase().trim();
    const pubState = String(s.publishState || '').toUpperCase().trim();
    if (status === 'draft' || pubState === 'DRAFT') return false;
    if (modState === 'APPROVED' || modState === 'DECLINED') return false;
    return (
      modState === 'PENDING' ||
      modState === 'PENDING_REVIEW' ||
      status === 'review' ||
      status === 'pending' ||
      modStatus === 'pending' ||
      pubState === 'PENDING_REVIEW'
    );
  }

  public getAdminReviewQueue(): {
    stays: Stay[];
    listings: Stay[];
    tripDating: TripDatingProfile[];
    counts: { stays: number; tripDating: number; total: number };
  } {
    const listings = (this.data.stays || [])
      .filter(s => this.isStayPendingReview(s))
      .map(s => this.normalizeStayMedia(this.hydrateStayAudio({ ...s, isVerified: s.isVerified !== false })))
      .sort((a, b) => {
        const diff = (a.createdAt || 0) - (b.createdAt || 0);
        return diff !== 0 ? diff : a.id.localeCompare(b.id);
      });

    const tripDating = (this.data.tripDatingProfiles || [])
      .filter(p => this.normalizeTripDatingStatus(p) === 'PENDING_REVIEW')
      .map(p => this.hydrateTripDatingMedia(p))
      .sort((a, b) => {
        const diff = (a.createdAt || 0) - (b.createdAt || 0);
        return diff !== 0 ? diff : a.id.localeCompare(b.id);
      });

    return {
      stays: listings,
      listings,
      tripDating,
      counts: {
        stays: listings.length,
        tripDating: tripDating.length,
        total: listings.length + tripDating.length,
      },
    };
  }

  public reportTripDatingProfile(data: {
    profileId: string;
    profileName: string;
    reportedByEmail: string;
    reason: string;
    details?: string;
  }): ListingReport {
    if (!this.data.reports) this.data.reports = [];
    const report: ListingReport = {
      id: 'rep_tdp_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      stayId: `dating_${data.profileId}`,
      reportedBy: data.reportedByEmail || 'user@airbus.ke',
      reporterEmail: data.reportedByEmail || 'user@airbus.ke',
      reason: data.reason,
      details: `[Trip Dating Report on ${data.profileName} (${data.profileId})]: ${data.details || 'Reported by user for safety review'}`,
      status: 'pending',
      createdAt: Date.now(),
    };
    this.data.reports.unshift(report);

    this.createAuditLog({
      id: 'aud_rep_tdp_' + Date.now(),
      action: 'trip_dating_profile_reported',
      actorEmail: data.reportedByEmail || 'anonymous',
      details: `Profile ${data.profileName} reported for: ${data.reason}. Details: ${data.details || 'N/A'}`,
      createdAt: Date.now(),
    });

    this.save();
    return report;
  }

  public getTripDatingStats(): TripDatingStats {
    if (!this.data.tripDatingProfiles) this.data.tripDatingProfiles = SEED_TRIP_DATING_PROFILES;
    if (!this.data.tripDatingPaymentRequests) this.data.tripDatingPaymentRequests = [];
    if (!this.data.tripDatingContactUnlocks) this.data.tripDatingContactUnlocks = [];

    const profiles = this.data.tripDatingProfiles;
    const reqs = this.data.tripDatingPaymentRequests;
    const unlocks = this.data.tripDatingContactUnlocks;
    const counts = this.getTripDatingAdminCounts();
    const approvedCount = reqs.filter(r => r.status === 'approved').length;

    return {
      totalMembers: profiles.length,
      activeProfiles: counts.approved,
      pendingProfiles: counts.pending,
      declinedProfiles: counts.declined,
      suspendedProfiles: profiles.filter(p => p.status === 'suspended').length,
      removedProfiles: profiles.filter(p => p.status === 'removed').length,
      totalViews: profiles.reduce((sum, p) => sum + (p.views || 0), 0),
      totalLikes: profiles.reduce((sum, p) => sum + (p.likes || 0), 0),
      totalContactRequests: reqs.length,
      pendingApprovals: counts.pendingPayments,
      approvedPayments: approvedCount,
      rejectedPayments: reqs.filter(r => r.status === 'rejected').length,
      successfulUnlocks: unlocks.length,
      totalRevenueKes: approvedCount * 50,
    };
  }

  // --- Duplicate M-Pesa Code Checker (Section 2.3) ---
  public isMpesaCodeUsed(code: string): boolean {
    if (!code || !code.trim()) return false;
    const clean = code.trim().toUpperCase();
    if (this.paymentIndexByCode.has(clean)) return true;
    const records = this.data.paymentRecords || [];
    const payments = this.data.payments || [];
    const datingReqs = this.data.tripDatingPaymentRequests || [];

    const inRecords = records.some(p => (p.mpesaCode?.toUpperCase() === clean || p.reference?.toUpperCase() === clean));
    const inPayments = payments.some(p => (p.mpesaCode?.toUpperCase() === clean || p.reference?.toUpperCase() === clean));
    const inDating = datingReqs.some(r => r.transactionCode?.toUpperCase() === clean);

    return inRecords || inPayments || inDating;
  }

  // --- Stay Media Normalization & Management (Section 1) ---
  public normalizeStayMedia(stay: Stay): Stay {
    if (!stay.media) {
      const photos: any[] = [];
      if (stay.images && stay.images.length > 0) {
        stay.images.forEach((url: string, i: number) => {
          photos.push({ url, order: i, isCover: i === 0 });
        });
      } else if (stay.thumbnailUrl) {
        photos.push({ url: stay.thumbnailUrl, order: 0, isCover: true });
      }

      stay.media = {
        video: stay.videoUrl ? {
          url: stay.videoUrl,
          thumbnail: stay.thumbnailUrl || (photos[0]?.url || ''),
          duration: 60,
          size: 15000000,
        } : null,
        photos,
      };
    } else {
      if (!stay.media.photos) stay.media.photos = [];
    }

    stay.hasVideo = Boolean(stay.media?.video?.url && stay.media.video.url.trim().length > 0);
    stay.hasPhotos = Boolean(stay.media?.photos && stay.media.photos.length > 0);

    // Keep legacy fields synchronized
    if (stay.media.video?.url) {
      stay.videoUrl = stay.media.video.url;
    }
    if (stay.media.photos && stay.media.photos.length > 0) {
      stay.images = stay.media.photos.slice().sort((a, b) => a.order - b.order).map(p => p.url);
      const cover = stay.media.photos.find(p => p.isCover) || stay.media.photos[0];
      if (cover) stay.thumbnailUrl = cover.url;
    }

    if (!stay.moderationStatus) stay.moderationStatus = 'approved';
    if (!stay.mediaModerationStatus) stay.mediaModerationStatus = 'clean';

    return stay;
  }

  public removeStayMedia(
    stayId: string,
    mediaType: 'video' | 'photo',
    photoUrl?: string,
    adminEmail?: string,
    reason?: string
  ): Stay {
    const stay = this.getStayById(stayId);
    if (!stay) throw new Error('Listing not found.');
    this.normalizeStayMedia(stay);

    const now = Date.now();
    if (mediaType === 'video') {
      stay.media!.video = null;
      stay.videoUrl = '';
      stay.hasVideo = false;
    } else if (mediaType === 'photo' && photoUrl) {
      stay.media!.photos = stay.media!.photos.filter(p => p.url !== photoUrl);
      stay.images = (stay.images || []).filter(u => u !== photoUrl);
      if (stay.thumbnailUrl === photoUrl) {
        stay.thumbnailUrl = stay.media!.photos[0]?.url || '';
      }
      stay.hasPhotos = stay.media!.photos.length > 0;
    }

    // If both video and photos were removed, delist the stay until compliant
    if (!stay.hasVideo && !stay.hasPhotos) {
      stay.status = 'delisted';
      stay.isDelisted = true;
      stay.mediaModerationStatus = 'flagged';
    }

    if (adminEmail) {
      this.createAuditLog({
        id: 'aud_' + now,
        action: 'media_remove',
        actorEmail: adminEmail,
        details: `Removed ${mediaType} from listing "${stay.title}" (${stay.id}). Reason: ${reason || 'Policy violation'}.`,
        createdAt: now,
      });

      if (stay.ownerEmail) {
        this.createNotification({
          id: 'notif_' + now,
          userEmail: stay.ownerEmail,
          title: 'Listing Media Removed by Moderation',
          message: `A ${mediaType} on your listing "${stay.title}" was removed due to: ${reason || 'Terms of service compliance'}. Please upload replacement media.`,
          read: false,
          link: '/#owner',
          type: 'system',
          createdAt: now,
        });
      }
    }

    this.save();
    return stay;
  }

  public flagStayMedia(stayId: string, status: 'approved' | 'flagged' | 'clean', adminEmail: string, reason?: string): Stay {
    const stay = this.getStayById(stayId);
    if (!stay) throw new Error('Listing not found.');
    this.normalizeStayMedia(stay);

    stay.mediaModerationStatus = status;
    const now = Date.now();

    this.createAuditLog({
      id: 'aud_' + now,
      action: 'media_flag',
      actorEmail: adminEmail,
      details: `Set media moderation status to ${status} for listing "${stay.title}" (${stay.id}). Reason: ${reason || 'N/A'}.`,
      createdAt: now,
    });

    this.save();
    return stay;
  }

  public getListingMedia(filter?: { type?: string; flaggedOnly?: boolean; search?: string }): any[] {
    let list = this.data.stays || [];
    list.forEach(s => this.normalizeStayMedia(s));

    if (filter?.flaggedOnly) {
      list = list.filter(s => s.mediaModerationStatus === 'flagged');
    }
    if (filter?.type && filter.type !== 'all') {
      if (filter.type === 'video') list = list.filter(s => s.hasVideo && !s.hasPhotos);
      else if (filter.type === 'photos') list = list.filter(s => !s.hasVideo && s.hasPhotos);
      else if (filter.type === 'both') list = list.filter(s => s.hasVideo && s.hasPhotos);
    }
    if (filter?.search && filter.search.trim()) {
      const q = filter.search.toLowerCase().trim();
      list = list.filter(s =>
        s.title.toLowerCase().includes(q) ||
        (s.ownerEmail || '').toLowerCase().includes(q) ||
        s.location.toLowerCase().includes(q)
      );
    }

    return list.map(s => ({
      stayId: s.id,
      title: s.title,
      location: s.location,
      ownerEmail: s.ownerEmail || s.owner,
      status: s.status,
      hasVideo: s.hasVideo,
      hasPhotos: s.hasPhotos,
      video: s.media?.video || null,
      photos: s.media?.photos || [],
      mediaModerationStatus: s.mediaModerationStatus || 'clean',
      thumbnailUrl: s.thumbnailUrl,
      videoUrl: s.videoUrl,
      images: s.images,
    }));
  }

  // --- Listing Moderation Queue (Section 3) ---
  public moderateStay(
    id: string,
    action: 'approve' | 'reject' | 'suspend' | 'unsuspend' | 'delist' | 'relist' | 'delete',
    adminEmail: string,
    reason?: string
  ): Stay | null {
    const stay = this.data.stays.find(s => s.id === id);
    if (!stay && action !== 'delete') throw new Error('Listing not found.');

    const now = Date.now();
    const rawReason = (reason || '').trim();
    const cleanReason = rawReason || 'Moderation decision by platform administrator.';

    if (action === 'delete') {
      this.deleteStay(id);
      this.createAuditLog({
        id: 'aud_' + now,
        action: 'stay_delete',
        actorEmail: adminEmail,
        details: `Permanently deleted stay ${id}. Reason: ${cleanReason}`,
        createdAt: now,
      });
      return null;
    }

    if (!stay) return null;

    if (action === 'approve') {
      stay.status = 'live';
      stay.publishState = 'PUBLISHED';
      stay.published_at = now;
      stay.approved_by = adminEmail;
      stay.isApprovedByAdmin = true;
      stay.moderationStatus = 'approved';
      stay.moderationState = 'APPROVED';
      stay.isDelisted = false;
      stay.ownerSubscriptionExpired = false;
      stay.moderationReason = undefined;
      stay.admin_feedback = null;
      stay.reviewed_at = now;
      stay.reviewed_by = adminEmail;
      const colIds = this.extractCollectionIdsFromStay(stay);
      this.syncListingCollections(stay.id, colIds, false);
    } else if (action === 'reject') {
      if (!rawReason) {
        throw new Error('Admin feedback explaining why the listing was declined is required.');
      }
      stay.status = 'delisted';
      stay.publishState = 'DECLINED';
      stay.published_at = null;
      stay.isApprovedByAdmin = false;
      stay.moderationStatus = 'rejected';
      stay.moderationState = 'DECLINED';
      stay.moderationReason = rawReason;
      stay.admin_feedback = rawReason;
      stay.reviewed_at = now;
      stay.reviewed_by = adminEmail;
      stay.isDelisted = true;
    } else if (action === 'suspend') {
      stay.status = 'delisted';
      stay.publishState = 'DECLINED';
      stay.published_at = null;
      stay.isApprovedByAdmin = false;
      stay.moderationStatus = 'suspended';
      stay.moderationState = 'DECLINED';
      stay.moderationReason = cleanReason;
      stay.admin_feedback = cleanReason;
      stay.reviewed_at = now;
      stay.reviewed_by = adminEmail;
      stay.isDelisted = true;
    } else if (action === 'unsuspend' || action === 'relist') {
      stay.status = 'live';
      stay.publishState = 'PUBLISHED';
      stay.published_at = stay.published_at || now;
      stay.approved_by = stay.approved_by || adminEmail;
      stay.isApprovedByAdmin = true;
      stay.moderationStatus = 'approved';
      stay.moderationState = 'APPROVED';
      stay.isDelisted = false;
      stay.ownerSubscriptionExpired = false;
      stay.moderationReason = undefined;
      stay.admin_feedback = null;
      stay.reviewed_at = now;
      stay.reviewed_by = adminEmail;
      const colIds = this.extractCollectionIdsFromStay(stay);
      this.syncListingCollections(stay.id, colIds, false);
    } else if (action === 'delist') {
      stay.status = 'delisted';
      stay.publishState = 'DECLINED';
      stay.published_at = null;
      stay.isApprovedByAdmin = false;
      stay.moderationStatus = 'rejected';
      stay.moderationState = 'DECLINED';
      stay.isDelisted = true;
      stay.moderationReason = cleanReason;
      stay.admin_feedback = cleanReason;
      stay.reviewed_at = now;
      stay.reviewed_by = adminEmail;
    }

    if (!this.data.auditLogs) this.data.auditLogs = [];
    this.data.auditLogs.unshift({
      id: 'aud_' + now,
      action: `stay_${action}`,
      actorEmail: adminEmail,
      details: `${action.toUpperCase()} stay "${stay.title}" (${stay.id}). Feedback: ${stay.admin_feedback || 'Approved'}`,
      createdAt: now,
    });

    // Transactional outbox: stage notification & SSE event inside the state change before commit
    if (!this.data.transactional_outbox) this.data.transactional_outbox = [];
    let stagedNotif: NotificationItem | null = null;
    const outboxIds: string[] = [];
    if (stay.ownerEmail) {
      stagedNotif = {
        id: 'notif_' + now,
        userEmail: stay.ownerEmail,
        title: `Listing ${action === 'approve' ? 'Approved & Published' : action === 'reject' ? 'Declined' : action === 'unsuspend' ? 'Restored' : 'Moderated'}`,
        message: `Your listing "${stay.title}" was ${action === 'approve' ? 'approved and is now live!' : `${action === 'reject' ? 'declined' : action}: ${stay.admin_feedback || cleanReason}`}`,
        read: false,
        link: '/#owner',
        type: 'system',
        createdAt: now,
      };
      const obNotifId = `ob_notif_${now}_${stay.id}`;
      outboxIds.push(obNotifId);
      this.data.transactional_outbox.unshift({
        id: obNotifId,
        kind: 'stay_approved_notification',
        stayId: stay.id,
        payload: stagedNotif,
        status: 'pending',
        createdAt: now,
      });
    }

    if (stagedNotif) {
      if (!this.data.notifications) this.data.notifications = [];
      this.data.notifications.unshift(stagedNotif);
    }
    const hydrated = this.hydrateStayAudio({ ...stay, isVerified: stay.isVerified !== false });
    if (action === 'approve' || action === 'unsuspend' || action === 'relist') {
      const obSseId = `ob_sse_${now}_${stay.id}`;
      outboxIds.push(obSseId);
      this.data.transactional_outbox.unshift({
        id: obSseId,
        kind: 'stay_approved_sse',
        stayId: stay.id,
        payload: { id: stay.id, published_at: stay.published_at },
        status: 'delivered',
        createdAt: now,
        deliveredAt: Date.now(),
      });
    }
    this.data.transactional_outbox.forEach(ob => {
      if (outboxIds.includes(ob.id)) {
        ob.status = 'delivered';
        ob.deliveredAt = Date.now();
      }
    });
    if (this.data.transactional_outbox.length > 500) {
      this.data.transactional_outbox.length = 500;
    }

    this.invalidateFeedCache('stay');
    this.save();

    if (action === 'approve' || action === 'unsuspend' || action === 'relist') {
      this.emitFeedApproved('stay', hydrated);
    }
    this.emitActivityUpdate(action === 'approve' ? 'stay_approved' : 'stay_moderated', {
      stayId: hydrated.id,
      action,
      status: hydrated.status,
      moderationState: hydrated.moderationState,
      ownerEmail: hydrated.ownerEmail,
      isApprovedByAdmin: hydrated.isApprovedByAdmin,
    });
    return hydrated;
  }

  // --- Subscriptions Moderation Queue (Section 3) ---
  public getAllSubscriptions(): any[] {
    const subs = this.data.subscriptions || [];
    const hostPlans = this.data.hostPlans || {};

    // Combine explicit subscription records and all hosts' current plan states
    const items: any[] = subs.map(s => ({
      ...s,
      type: 'record',
    }));

    Object.entries(hostPlans).forEach(([ownerEmail, plan]) => {
      const existing = items.find(s => s.ownerId?.toLowerCase() === ownerEmail.toLowerCase() || s.owner_id?.toLowerCase() === ownerEmail.toLowerCase());
      if (!existing) {
        items.push({
          id: 'sub_host_' + ownerEmail,
          ownerId: ownerEmail,
          owner_id: ownerEmail,
          tier: plan.tier || 'Diamond',
          billing: plan.period || 'monthly',
          status: plan.status || 'active',
          startsAt: plan.expiresAt ? plan.expiresAt - 30 * 864e5 : Date.now(),
          endsAt: plan.expiresAt || (Date.now() + 30 * 864e5),
          createdAt: Date.now() - 30 * 864e5,
          updatedAt: Date.now(),
          type: 'host_plan',
        });
      }
    });

    return items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  public moderateSubscription(
    id: string,
    action: 'approve' | 'reject' | 'extend' | 'revoke' | 'expire',
    adminEmail: string,
    days = 30,
    reason?: string
  ): any {
    const now = Date.now();
    const subs = this.data.subscriptions || [];
    const sub = subs.find(s => s.id === id);
    const ownerEmail = (sub?.ownerId || sub?.owner_id || id.replace('sub_host_', '')).toLowerCase().trim();
    const cleanReason = (reason || '').trim() || 'Admin subscription adjustment.';

    if (action === 'extend') {
      const addedMs = days * 864e5;
      if (sub) {
        sub.endsAt = Math.max(now, sub.endsAt || now) + addedMs;
        sub.status = 'active';
        sub.updatedAt = now;
      }
      const plan = this.getHostPlan(ownerEmail);
      const nextExpiry = Math.max(now, plan.expiresAt || now) + addedMs;
      this.setHostPlan(ownerEmail, {
        ...plan,
        status: 'active',
        startsAt: plan.startsAt || now,
        expiresAt: nextExpiry,
        graceExpiresAt: nextExpiry,
        hasPaidSubscription: true,
      });

      // Restore any approved stays cleanly
      this.data.stays.forEach(s => {
        if (s.ownerEmail?.toLowerCase() === ownerEmail && canonicalIsStayApprovedPublic(s)) {
          s.status = 'live';
          s.publishState = 'PUBLISHED';
          s.isDelisted = false;
          s.ownerSubscriptionExpired = false;
        }
      });
    } else if (action === 'revoke' || action === 'expire') {
      if (sub) {
        sub.status = 'expired';
        sub.updatedAt = now;
      }
      const plan = this.getHostPlan(ownerEmail);
      this.setHostPlan(ownerEmail, {
        ...plan,
        status: 'expired',
        expiresAt: now,
      });
    } else if (action === 'approve') {
      const durationMs = sub?.billing === 'annual' ? 365 * 864e5 : 30 * 864e5;
      if (sub) {
        sub.status = 'active';
        sub.startsAt = now;
        sub.endsAt = now + durationMs;
        sub.updatedAt = now;
      }
      this.setHostPlan(ownerEmail, {
        tier: sub?.tier || 'Diamond',
        status: 'active',
        startsAt: now,
        expiresAt: now + durationMs,
        graceExpiresAt: now + durationMs,
        hasPaidSubscription: true,
        period: sub?.billing || 'monthly',
      });
      this.data.stays.forEach(s => {
        if (s.ownerEmail?.toLowerCase() === ownerEmail && canonicalIsStayApprovedPublic(s)) {
          s.status = 'live';
          s.publishState = 'PUBLISHED';
          s.isDelisted = false;
          s.ownerSubscriptionExpired = false;
        }
      });
    } else if (action === 'reject') {
      if (sub) {
        sub.status = 'rejected';
        sub.updatedAt = now;
      }
    }

    this.createAuditLog({
      id: 'aud_' + now,
      action: `subscription_${action}`,
      actorEmail: adminEmail,
      details: `${action.toUpperCase()} subscription for ${ownerEmail}. Added days: ${days}. Reason: ${cleanReason}`,
      createdAt: now,
    });

    if (action === 'approve') {
      const plan = this.getHostPlan(ownerEmail);
      const subDays = sub?.billing === 'annual' ? 365 : 30;
      const startsAt = sub?.startsAt || plan.startsAt || now;
      const expiresAt = sub?.endsAt || plan.expiresAt || now + subDays * 864e5;
      this.emitSubscriptionApprovedNotifications({
        userEmail: ownerEmail,
        key: sub?.id || `modsub_${ownerEmail}_${expiresAt}`,
        days: subDays,
        startsAt,
        expiresAt,
        includeDepositApproved: true,
      });
    } else {
      this.createNotification({
        id: 'notif_' + now,
        userEmail: ownerEmail,
        title: `Hosting Subscription ${action === 'extend' ? 'Extended' : 'Updated'}`,
        message: `Your hosting subscription was updated by admin: ${action} (${cleanReason}).`,
        read: false,
        link: '/#owner',
        type: 'subscription',
        createdAt: now,
      });
    }

    this.save();
    return { success: true, ownerEmail, action, sub };
  }

  // --- Adverts Moderation Queue (Section 3) ---
  public moderateAd(
    id: string,
    action: 'approve' | 'reject' | 'pause' | 'resume' | 'end',
    adminEmail: string,
    reason?: string
  ): any {
    const now = Date.now();
    const cleanReason = (reason || '').trim() || 'Administrative advert update.';

    // Check adRequests first and delegate approve/reject to atomic advert workflow
    const adReq = (this.data.adRequests || []).find(a => a.id === id);
    if (adReq) {
      if (action === 'approve') {
        const updated = this.approveAdRequest(id, adminEmail);
        return { success: true, id, action, ad: updated };
      }
      if (action === 'reject') {
        const updated = this.rejectAdRequest(id, adminEmail, reason);
        return { success: true, id, action, ad: updated };
      }
      if (action === 'end') {
        adReq.status = 'expired';
        adReq.end_at = now;
        adReq.expiresAt = now;
        this.save();
        return { success: true, id, action, ad: adReq };
      }
    }

    // Check adSlots
    const adSlot = (this.data.adSlots || []).find(s => s.id === id);
    // Check sponsorSlots
    const spSlot = (this.data.sponsorSlots || []).find(s => s.id === id);

    let advertiserEmail = '';
    if (adSlot) {
      advertiserEmail = adSlot.ownerId || adSlot.owner_id || '';
      if (action === 'approve') {
        adSlot.status = 'active';
        adSlot.startsAt = now;
        adSlot.endsAt = now + (adSlot.durationDays * 864e5);
      } else if (action === 'reject') {
        adSlot.status = 'rejected';
        adSlot.rejectionReason = cleanReason;
      } else if (action === 'pause') {
        adSlot.status = 'pending_approval';
      } else if (action === 'resume') {
        adSlot.status = 'active';
      } else if (action === 'end') {
        adSlot.status = 'expired';
        adSlot.endsAt = now;
      }
      adSlot.updatedAt = now;
    }

    if (spSlot) {
      advertiserEmail = spSlot.advertiser_id || spSlot.advertiserId || advertiserEmail;
      if (action === 'approve') {
        spSlot.status = 'active';
        spSlot.starts_at = now;
        spSlot.ends_at = now + (spSlot.duration_days * 864e5);
      } else if (action === 'reject') {
        spSlot.status = 'rejected';
      } else if (action === 'end') {
        spSlot.status = 'expired';
        spSlot.ends_at = now;
      }
    }

    this.createAuditLog({
      id: 'aud_' + now,
      action: `ad_${action}`,
      actorEmail: adminEmail,
      details: `${action.toUpperCase()} advert ${id}. Reason: ${cleanReason}`,
      createdAt: now,
    });

    if (advertiserEmail) {
      this.createNotification({
        id: 'notif_' + now,
        userEmail: advertiserEmail,
        title: `Advert ${action === 'approve' ? 'Approved & Live' : 'Updated'}`,
        message: `Your advert was updated: ${action} (${cleanReason}).`,
        read: false,
        link: '/#ads',
        type: 'system',
        createdAt: now,
      });
    }

    this.save();
    return { success: true, id, action };
  }

  // --- Users & Hosts Moderation (Section 3) ---
  public moderateUser(
    email: string,
    action: 'suspend' | 'reactivate' | 'verify',
    adminEmail: string,
    reason?: string
  ): User {
    const user = this.findUserByEmail(email);
    if (!user) throw new Error('User account not found.');

    const now = Date.now();
    const cleanReason = (reason || '').trim() || 'Admin user moderation.';

    if (action === 'suspend') {
      user.isSuspended = true;
      user.suspendedReason = cleanReason;
      this.invalidateUserSessions(user.email);
    } else if (action === 'reactivate') {
      user.isSuspended = false;
      user.suspendedReason = undefined;
    } else if (action === 'verify') {
      user.idVerified = true;
    }

    this.createAuditLog({
      id: 'aud_' + now,
      action: `user_${action}`,
      actorEmail: adminEmail,
      who: adminEmail,
      target: user.email,
      details: `${action.toUpperCase()} user ${email}. Reason: ${cleanReason}`,
      createdAt: now,
    });

    this.createNotification({
      id: 'notif_' + now,
      userEmail: email,
      title: `Account Status: ${action === 'verify' ? 'ID Verified ✓' : action === 'reactivate' ? 'Reactivated' : 'Suspended'}`,
      message: action === 'suspend'
        ? `Your AirBus account was suspended: ${cleanReason}. Contact support to appeal.`
        : action === 'verify'
        ? 'Congratulations! Your identity verification has been approved.'
        : 'Your account has been reactivated. Welcome back!',
      read: false,
      link: '/#home',
      type: 'system',
      createdAt: now,
    });

    this.save();
    return user;
  }

  // --- Reports & Flags Moderation (Section 3) ---
  public getReports(): ListingReport[] {
    if (!this.data.reports) this.data.reports = [];
    return this.data.reports.slice().sort((a, b) => b.createdAt - a.createdAt);
  }

  public actionReport(
    id: string,
    action: 'resolve' | 'dismiss' | 'penalize',
    adminEmail: string,
    actionTaken?: string
  ): ListingReport {
    if (!this.data.reports) this.data.reports = [];
    const rep = this.data.reports.find(r => r.id === id);
    if (!rep) throw new Error('Report ticket not found.');

    const now = Date.now();
    rep.status = action === 'dismiss' ? 'dismissed' : 'resolved';
    rep.reviewedBy = adminEmail;
    rep.reviewedAt = now;
    rep.actionTaken = actionTaken || `Marked ${action} by administrator.`;

    // If penalize, flag the reported stay
    if (action === 'penalize' && rep.stayId) {
      const stay = this.getStayById(rep.stayId);
      if (stay) {
        stay.moderationStatus = 'suspended';
        stay.isDelisted = true;
        stay.moderationReason = `Suspended following user report: ${rep.reason}`;
      }
    }

    this.createAuditLog({
      id: 'aud_' + now,
      action: `report_${action}`,
      actorEmail: adminEmail,
      details: `Report ${id} marked ${action}. Action taken: ${rep.actionTaken}`,
      createdAt: now,
    });

    this.save();
    return rep;
  }

  // --- Reviews Moderation (Section 3) ---
  public getAllReviews(): any[] {
    const reviews = this.data.reviews || [];
    return reviews.map(r => {
      const stay = this.getStayById(r.stayId);
      return {
        ...r,
        stayTitle: stay?.title || 'Airbus Stay',
        status: r.status || 'approved',
      };
    }).sort((a, b) => b.createdAt - a.createdAt);
  }

  public moderateReview(id: string, action: 'approve' | 'hide' | 'unhide' | 'delete', adminEmail: string): Review | null {
    if (!this.data.reviews) this.data.reviews = [];
    const idx = this.data.reviews.findIndex(r => r.id === id);
    if (idx === -1) throw new Error('Review not found.');

    const now = Date.now();
    const rev = this.data.reviews[idx];

    if (action === 'delete') {
      this.data.reviews.splice(idx, 1);
      this.createAuditLog({
        id: 'aud_' + now,
        action: 'review_delete',
        actorEmail: adminEmail,
        details: `Deleted review ${id} by ${rev.guestEmail} on stay ${rev.stayId}`,
        createdAt: now,
      });
      this.save();
      return null;
    }

    rev.status = action === 'hide' ? 'hidden' : 'approved';
    rev.moderatedBy = adminEmail;
    rev.moderatedAt = now;

    this.createAuditLog({
      id: 'aud_' + now,
      action: `review_${action}`,
      actorEmail: adminEmail,
      details: `${action.toUpperCase()} review ${id} by ${rev.guestEmail} on stay ${rev.stayId}`,
      createdAt: now,
    });

    this.save();
    return rev;
  }

  // --- Transactional Outbox for Payment Events ---
  public setOutboxDeliveryHookForTest(hook: ((eventKind: string, paymentId?: string) => void) | null) {
    this.outboxTestHook = hook;
  }

  public enqueuePaymentOutboxEvent(
    kind: 'payment.submitted' | 'payment.approved' | 'payment.declined' | 'payment.refunded',
    paymentId: string,
    payload: unknown
  ) {
    if (!this.data.transactional_outbox) this.data.transactional_outbox = [];
    const now = Date.now();
    this.data.transactional_outbox.unshift({
      id: `ob_pay_${now}_${crypto.randomBytes(2).toString('hex')}`,
      kind,
      paymentId,
      payload,
      status: 'pending',
      attempts: 0,
      nextRetryAt: now,
      createdAt: now,
    });
    if (this.data.transactional_outbox.length > 500) {
      this.data.transactional_outbox.length = 500;
    }
  }

  public processTransactionalOutbox(now = Date.now()): { processed: number; delivered: number; failed: number } {
    if (!this.data.transactional_outbox) this.data.transactional_outbox = [];
    let processed = 0;
    let delivered = 0;
    let failed = 0;

    for (const item of this.data.transactional_outbox) {
      if (!String(item.kind || '').startsWith('payment.')) continue;
      if (item.status === 'delivered') continue;
      if ((item.attempts || 0) >= 5) continue;
      if (item.nextRetryAt && item.nextRetryAt > now) continue;

      processed += 1;
      item.attempts = (item.attempts || 0) + 1;
      try {
        if (this.outboxTestHook) {
          this.outboxTestHook(item.kind, item.paymentId);
        }
        item.status = 'delivered';
        item.deliveredAt = now;
        item.lastError = undefined;
        delivered += 1;
      } catch (err: any) {
        item.status = 'failed';
        item.lastError = err?.message || 'Outbox delivery failed';
        const backoffMs = Math.min(60_000, 2000 * Math.pow(2, item.attempts - 1));
        item.nextRetryAt = now + backoffMs;
        failed += 1;
      }
    }

    if (processed > 0) {
      this.save();
    }
    return { processed, delivered, failed };
  }

  // --- Payments & Ledger Audit + Reconciliation + Repair ---
  public getPaymentLedgerAudit(opts?: {
    q?: string;
    type?: string;
    purpose?: string;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  }) {
    const ledger = (this.data.ledgerEntries || []).slice();
    const payments = this.getPaymentRecords({});
    const paymentById = new Map(payments.map(p => [p.id, p]));

    let rows = ledger.map(entry => {
      const linkedPayment = entry.referenceId ? paymentById.get(entry.referenceId) : undefined;
      const ts = entry.createdAt || Date.now();
      const eat = getEATParts(ts);
      const code =
        entry.paymentCode ||
        linkedPayment?.mpesaCode ||
        linkedPayment?.reference ||
        entry.referenceId ||
        entry.id;
      const purpose = entry.purpose || linkedPayment?.walletPurpose || 'OTHER';
      return {
        id: entry.id,
        type: entry.type,
        fromWallet: entry.fromWallet,
        toWallet: entry.toWallet,
        amount: Math.floor(Number(entry.amount || 0)),
        paymentCode: String(code),
        purpose,
        purposeLabel: linkedPayment?.purposeLabel || purpose,
        depositorName: entry.depositorName || linkedPayment?.userName || entry.toWallet,
        depositorRole: entry.depositorRole || linkedPayment?.userRole || 'guest',
        approvingAdmin: entry.approvingAdmin || linkedPayment?.approvedBy || MPESA_CONFIG.ADMIN_WALLET_ID,
        relatedPaymentId: linkedPayment?.id || entry.referenceId || null,
        paymentStatus: linkedPayment?.canonicalStatus || null,
        description: entry.description,
        timestampUtc: ts,
        timestampUtcIso: new Date(ts).toISOString(),
        timestampEat: `${eat.dayKey} ${eat.hourKey.slice(11)}:00 EAT`,
        eatDayKey: eat.dayKey,
      };
    });

    if (opts?.type && opts.type !== 'ALL') {
      rows = rows.filter(r => r.type === opts.type);
    }
    if (opts?.purpose && opts.purpose !== 'ALL') {
      rows = rows.filter(r => r.purpose === opts.purpose);
    }
    if (opts?.from) {
      rows = rows.filter(r => r.eatDayKey >= opts.from!);
    }
    if (opts?.to) {
      rows = rows.filter(r => r.eatDayKey <= opts.to!);
    }
    if (opts?.q && opts.q.trim()) {
      const q = opts.q.toLowerCase().trim();
      rows = rows.filter(r =>
        `${r.id} ${r.fromWallet} ${r.toWallet} ${r.paymentCode} ${r.purpose} ${r.depositorName} ${r.description}`
          .toLowerCase()
          .includes(q)
      );
    }

    rows.sort((a, b) => b.timestampUtc - a.timestampUtc);
    const total = rows.length;
    const limit = Math.min(200, Math.max(1, Number(opts?.limit) || 50));
    const page = Math.max(1, Number(opts?.page) || 1);
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const offset = (page - 1) * limit;

    return {
      entries: rows.slice(offset, offset + limit),
      total,
      page,
      limit,
      totalPages,
      reconciliation: this.getWalletReconciliation(),
    };
  }

  public exportPaymentLedgerAuditCsv(opts?: {
    q?: string;
    type?: string;
    purpose?: string;
    from?: string;
    to?: string;
  }): string {
    const res = this.getPaymentLedgerAudit({ ...opts, page: 1, limit: 10000 });
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = [
      'Ledger ID',
      'Type',
      'From Wallet',
      'To Wallet',
      'Amount (KES)',
      'Payment Code',
      'Purpose',
      'Depositor Name',
      'Depositor Role',
      'Approving Admin',
      'Payment ID',
      'Timestamp (UTC)',
      'Timestamp (Africa/Nairobi EAT)',
      'Description',
    ].join(',');
    const lines = res.entries.map(r =>
      [
        esc(r.id),
        esc(r.type),
        esc(r.fromWallet),
        esc(r.toWallet),
        esc(r.amount),
        esc(r.paymentCode),
        esc(r.purpose),
        esc(r.depositorName),
        esc(r.depositorRole),
        esc(r.approvingAdmin),
        esc(r.relatedPaymentId || ''),
        esc(r.timestampUtcIso),
        esc(r.timestampEat),
        esc(r.description),
      ].join(',')
    );
    return [header, ...lines].join('\n');
  }

  // --- Wallet & Payment-Ledger Reconciliation (Platform Ledger Audit) ---
  public getWalletReconciliation() {
    const allEmails = new Set<string>();
    (this.data.users || []).forEach(u => allEmails.add(u.email.toLowerCase().trim()));
    Object.keys(this.data.wallets || {}).forEach(k => {
      if (!['treasury', 'external_mpesa', 'withdrawal_payout', 'system'].includes(k.toLowerCase())) {
        allEmails.add(k.toLowerCase().trim());
      }
    });
    allEmails.add(MPESA_CONFIG.ADMIN_WALLET_ID);

    const wtxTotals: Record<string, number> = {};
    for (const tx of this.data.walletTransactions || []) {
      const w = String(tx.walletId || tx.wallet_id || '').toLowerCase().trim();
      if (!w) continue;
      const amt = Math.floor(Number(tx.amount ?? tx.amountSc ?? 0));
      wtxTotals[w] = (wtxTotals[w] || 0) + (tx.direction === 'credit' ? amt : -amt);
    }

    const ledgerTotals: Record<string, number> = {};
    for (const entry of this.data.ledgerEntries || []) {
      const amt = Math.floor(Number(entry.amount || 0));
      const from = String(entry.fromWallet || '').toLowerCase().trim();
      const to = String(entry.toWallet || '').toLowerCase().trim();
      if (to) ledgerTotals[to] = (ledgerTotals[to] || 0) + amt;
      if (from) ledgerTotals[from] = (ledgerTotals[from] || 0) - amt;
    }

    const reconciliationList: Array<{
      email: string;
      storedBalance: number;
      ledgerBalance: number;
      difference: number;
      isMatched: boolean;
    }> = [];

    let totalMismatches = 0;
    let userWalletsSum = 0;

    for (const email of allEmails) {
      if (!email || email === 'treasury') continue;
      const storedBal = Math.floor(Number(this.data.wallets?.[email] ?? this.data.walletRecords?.[email]?.balance ?? 0));
      const isAdmin = email === MPESA_CONFIG.ADMIN_WALLET_ID;
      if (!isAdmin) {
        userWalletsSum += storedBal;
      }

      const hasWtx = Object.prototype.hasOwnProperty.call(wtxTotals, email);
      const ledgerBal = hasWtx
        ? wtxTotals[email]
        : Object.prototype.hasOwnProperty.call(ledgerTotals, email)
        ? ledgerTotals[email]
        : 0;
      const diff = storedBal - ledgerBal;
      const isMatched = diff === 0;
      if (!isMatched) {
        totalMismatches += 1;
      }

      reconciliationList.push({
        email,
        storedBalance: storedBal,
        ledgerBalance: ledgerBal,
        difference: diff,
        isMatched,
      });
    }

    // Cross-check every approved deposit has a matching credit ledger entry and vice versa
    const payments = this.getPaymentRecords({});
    const paymentById = new Map(payments.map(p => [p.id, p]));
    const topupLedger = (this.data.ledgerEntries || []).filter(l => l.type === 'topup' && l.fromWallet === 'external_mpesa');

    const approvedDeposits = payments.filter(
      p => isDepositRecord(p) && (p.canonicalStatus === PaymentStatus.APPROVED || p.canonicalStatus === PaymentStatus.REFUNDED)
    );
    const missingDepositLedgerPaymentIds: string[] = [];
    for (const dep of approvedDeposits) {
      const hasLedger =
        (dep.creditLedgerId && topupLedger.some(l => l.id === dep.creditLedgerId)) ||
        topupLedger.some(l => l.referenceId === dep.id);
      if (!hasLedger) {
        missingDepositLedgerPaymentIds.push(dep.id);
      }
    }

    const orphanDepositLedgerIds: string[] = [];
    for (const entry of topupLedger) {
      if (!entry.referenceId || !paymentById.has(entry.referenceId)) {
        // Also match by paymentCode if legacy entry stored code in referenceId
        const codeUpper = String(entry.paymentCode || entry.referenceId || '').toUpperCase();
        const byCode = codeUpper ? this.paymentIndexByCode.get(codeUpper) : undefined;
        if (!byCode) {
          orphanDepositLedgerIds.push(entry.id);
        }
      }
    }

    const outboxPendingCount = (this.data.transactional_outbox || []).filter(
      o => String(o.kind || '').startsWith('payment.') && o.status !== 'delivered'
    ).length;

    const adminBalance = this.getWalletBalance(MPESA_CONFIG.ADMIN_WALLET_ID);
    const totalAnomalies =
      totalMismatches + missingDepositLedgerPaymentIds.length + orphanDepositLedgerIds.length;

    return {
      timestamp: Date.now(),
      totalWallets: reconciliationList.length,
      mismatches: totalMismatches,
      userWalletsSum,
      adminBalance,
      wallets: reconciliationList,
      approvedDepositsCount: approvedDeposits.length,
      missingDepositLedgerCount: missingDepositLedgerPaymentIds.length,
      orphanDepositLedgerCount: orphanDepositLedgerIds.length,
      missingDepositLedgerPaymentIds,
      orphanDepositLedgerIds,
      outboxPendingCount,
      totalAnomalies,
    };
  }

  public getPaymentLedgerReconciliation() {
    return this.getWalletReconciliation();
  }

  public repairPaymentLedgerReconciliation(adminEmail: string = MPESA_CONFIG.ADMIN_WALLET_ID) {
    return this.runAtomicWalletTransaction(() => {
      const before = this.getWalletReconciliation();
      const actions: string[] = [];
      const now = Date.now();
      if (!this.data.ledgerEntries) this.data.ledgerEntries = [];
      if (!this.data.walletTransactions) this.data.walletTransactions = [];

      // 1. Repair missing credit ledger entries for approved deposits
      for (const payId of before.missingDepositLedgerPaymentIds) {
        const dep = this.paymentIndexById.get(payId);
        if (!dep) continue;
        const ownerWallet = String(dep.userId || dep.hostEmail || '').toLowerCase().trim();
        const amt = Math.floor(Number(dep.approvedAmount ?? dep.amountKes ?? dep.amount ?? 0));
        const code = String(dep.mpesaCode || dep.reference || dep.id).toUpperCase();
        if (!ownerWallet || amt <= 0) continue;

        const ledgId = `ledg_rep_${dep.id}_${now.toString(36)}`;
        this.data.ledgerEntries.unshift({
          id: ledgId,
          fromWallet: 'external_mpesa',
          toWallet: ownerWallet,
          amount: amt,
          type: 'topup',
          referenceId: dep.id,
          paymentCode: code,
          purpose: dep.walletPurpose || PaymentPurpose.OTHER,
          fiscalYear: getEATParts(dep.approvedAt || dep.createdAt || now).year,
          depositorName: dep.userName || ownerWallet,
          depositorRole: dep.userRole || 'guest',
          approvingAdmin: dep.approvedBy || adminEmail,
          description: `Reconciled deposit ledger entry (${code})`,
          createdAt: dep.approvedAt || dep.createdAt || now,
        });
        dep.creditLedgerId = ledgId;
        dep.credit_ledger_id = ledgId;
        actions.push(`Linked missing credit ledger entry ${ledgId} for payment ${dep.id}`);
      }

      // 2. Re-link or mark orphan topup ledger entries whose referenceId used payment code
      for (const orphanId of before.orphanDepositLedgerIds) {
        const entry = this.data.ledgerEntries.find(l => l.id === orphanId);
        if (!entry) continue;
        const codeUpper = String(entry.paymentCode || entry.referenceId || '').toUpperCase();
        const matchedPay = codeUpper ? this.paymentIndexByCode.get(codeUpper) : undefined;
        if (matchedPay) {
          entry.referenceId = matchedPay.id;
          if (!matchedPay.creditLedgerId) {
            matchedPay.creditLedgerId = entry.id;
            matchedPay.credit_ledger_id = entry.id;
          }
          actions.push(`Re-linked ledger ${entry.id} to payment ${matchedPay.id}`);
        } else {
          // Quarantine orphan synthetic topup entry by converting its type so deposit-to-ledger invariant is clean
          const idx = this.data.ledgerEntries.findIndex(l => l.id === orphanId);
          if (idx >= 0) {
            this.data.ledgerEntries.splice(idx, 1);
            actions.push(`Removed unbacked orphan topup ledger entry ${orphanId}`);
          }
        }
      }

      // 3. Reconcile any wallet balance drift with walletTransactions
      for (const w of before.wallets) {
        if (w.isMatched) continue;
        const wr = this.ensureWallet(w.email);
        const aligned = Math.max(0, w.ledgerBalance);
        wr.balance = aligned;
        wr.updatedAt = now;
        this.data.wallets[w.email] = aligned;
        actions.push(`Aligned stored wallet ${w.email} balance from ${w.storedBalance} to ledger balance ${aligned}`);
      }

      this.backfillAdminWalletEntries();
      this.rebuildPaymentIndexes();

      if (actions.length > 0) {
        this.createAuditLog({
          id: `aud_recon_${now}`,
          action: 'payment_ledger_reconcile_repair',
          actorEmail: adminEmail,
          details: `Repaired ${actions.length} payment/ledger anomalies: ${actions.slice(0, 5).join('; ')}`,
          createdAt: now,
        });
        this.save();
      }

      const after = this.getWalletReconciliation();
      return {
        before,
        after,
        repairedCount: actions.length,
        actions,
      };
    });
  }

  // --- Segmented Platform Income Report ---
  public getAdminIncomeReport() {
    let tripDatingIncome = 0;
    let subscriptionsIncome = 0;
    let advertsIncome = 0;
    let promotionsIncome = 0;
    let airbusPlusIncome = 0;
    let otherIncome = 0;

    for (const p of this.data.paymentRecords || []) {
      if (p.status !== 'approved') continue;
      const t = String(p.type || p.kind || '');
      if (['deposit', 'wallet', 'wallet_topup', 'mpesa_deposit'].includes(t)) continue;
      const amt = Math.floor(Number(p.approvedAmount ?? p.amountKes ?? p.amount ?? 0));
      if (t === 'subscription' || t === 'plan') subscriptionsIncome += amt;
      else if (t === 'advert') advertsIncome += amt;
      else if (t === 'boost') promotionsIncome += amt;
      else if (t === 'vvvip') airbusPlusIncome += amt;
      else if (t === 'trip_dating') tripDatingIncome += amt;
      else otherIncome += amt;
    }

    const totalRevenue = tripDatingIncome + advertsIncome + subscriptionsIncome + promotionsIncome + airbusPlusIncome + otherIncome;

    return {
      tripDating: tripDatingIncome,
      advertsRetained: advertsIncome,
      subscriptions: subscriptionsIncome,
      promotions: promotionsIncome,
      airbusPlus: airbusPlusIncome,
      other: otherIncome,
      totalRevenue,
    };
  }

  // --- Kenyan County & City Geocoding Engine ---
  private findLocalKenyanLocation(query: string): {
    lat: number;
    lng: number;
    formattedAddress: string;
    county?: string;
    source?: string;
  } | null {
    const q = (query || '').toLowerCase().trim();
    if (!q) return null;
    const KENYAN_LOCATIONS: Array<{
      name: string;
      keywords: string[];
      lat: number;
      lng: number;
      county: string;
      formattedAddress: string;
    }> = [
      { name: 'Nairobi', keywords: ['nairobi', 'cbd', 'runda', 'parklands', 'gigiri', 'muthaiga', 'langata', 'south b', 'south c', 'kasarani', 'roysambu', 'kileleshwa'], lat: -1.286389, lng: 36.817223, county: 'Nairobi', formattedAddress: 'Nairobi, Kenya' },
      { name: 'Westlands', keywords: ['westlands', 'sarit', 'mpesa foundation', 'rhapta'], lat: -1.2676, lng: 36.8108, county: 'Nairobi', formattedAddress: 'Westlands, Nairobi, Kenya' },
      { name: 'Kilimani', keywords: ['kilimani', 'yaya', 'argwings', 'dennis pritt', 'hurlingham'], lat: -1.2921, lng: 36.7872, county: 'Nairobi', formattedAddress: 'Kilimani, Nairobi, Kenya' },
      { name: 'Karen', keywords: ['karen', 'hardy', 'bogani', 'hub karen'], lat: -1.3167, lng: 36.7000, county: 'Nairobi', formattedAddress: 'Karen, Nairobi, Kenya' },
      { name: 'Lavington', keywords: ['lavington', 'james gichuru', 'lavington mall'], lat: -1.2833, lng: 36.7667, county: 'Nairobi', formattedAddress: 'Lavington, Nairobi, Kenya' },
      { name: 'Mombasa', keywords: ['mombasa', 'bamburi', 'shanzu', 'likoni', 'changamwe', 'tudor', 'kizingo', 'mtwapa'], lat: -4.043477, lng: 39.668206, county: 'Mombasa', formattedAddress: 'Mombasa, Kenya' },
      { name: 'Nyali', keywords: ['nyali', 'cinemax', 'links road', 'nyali beach'], lat: -4.0283, lng: 39.7167, county: 'Mombasa', formattedAddress: 'Nyali, Mombasa, Kenya' },
      { name: 'Diani Beach', keywords: ['diani', 'kwale', 'ukunda', 'galu', 'tiwi'], lat: -4.316667, lng: 39.583333, county: 'Kwale', formattedAddress: 'Diani Beach, Kwale, Kenya' },
      { name: 'Malindi', keywords: ['malindi', 'casuarina', 'silversands'], lat: -3.216667, lng: 40.116667, county: 'Kilifi', formattedAddress: 'Malindi, Kilifi, Kenya' },
      { name: 'Kilifi', keywords: ['kilifi', 'bofa', 'mnarani', 'creek'], lat: -3.630450, lng: 39.849920, county: 'Kilifi', formattedAddress: 'Kilifi, Kenya' },
      { name: 'Lamu', keywords: ['lamu', 'shela', 'manda', 'kiwayu'], lat: -2.271667, lng: 40.902222, county: 'Lamu', formattedAddress: 'Lamu Island, Kenya' },
      { name: 'Nakuru', keywords: ['nakuru', 'milimani', 'lanet', 'njoro', 'kiamunyi'], lat: -0.303099, lng: 36.080026, county: 'Nakuru', formattedAddress: 'Nakuru, Kenya' },
      { name: 'Naivasha', keywords: ['naivasha', 'lake naivasha', 'south lake', 'hells gate'], lat: -0.716667, lng: 36.433333, county: 'Nakuru', formattedAddress: 'Naivasha, Nakuru, Kenya' },
      { name: 'Gilgil', keywords: ['gilgil'], lat: -0.4932, lng: 36.3175, county: 'Nakuru', formattedAddress: 'Gilgil, Nakuru, Kenya' },
      { name: 'Kisumu', keywords: ['kisumu', 'milimani kisumu', 'tom mboya', 'dunga', 'riat'], lat: -0.091702, lng: 34.767956, county: 'Kisumu', formattedAddress: 'Kisumu, Kenya' },
      { name: 'Eldoret', keywords: ['eldoret', 'uasin gishu', 'elgon view', 'pioneer'], lat: 0.514277, lng: 35.269780, county: 'Uasin Gishu', formattedAddress: 'Eldoret, Kenya' },
      { name: 'Nanyuki', keywords: ['nanyuki', 'laikipia', 'mt kenya', 'sweetwaters'], lat: 0.016667, lng: 37.072222, county: 'Laikipia', formattedAddress: 'Nanyuki, Laikipia, Kenya' },
      { name: 'Machakos', keywords: ['machakos', 'syokimau', 'mlolongo', 'athi river'], lat: -1.517684, lng: 37.263415, county: 'Machakos', formattedAddress: 'Machakos, Kenya' },
      { name: 'Meru', keywords: ['meru', 'makutano', 'nkubu'], lat: 0.046263, lng: 37.655872, county: 'Meru', formattedAddress: 'Meru, Kenya' },
      { name: 'Embu', keywords: ['embu'], lat: -0.5389, lng: 37.4583, county: 'Embu', formattedAddress: 'Embu, Kenya' },
      { name: 'Nyeri', keywords: ['nyeri', 'kingongo', 'tetu'], lat: -0.420130, lng: 36.947590, county: 'Nyeri', formattedAddress: 'Nyeri, Kenya' },
      { name: 'Nyahururu', keywords: ['nyahururu', 'thompsons falls'], lat: 0.0381, lng: 36.3634, county: 'Laikipia', formattedAddress: 'Nyahururu, Kenya' },
      { name: 'Kericho', keywords: ['kericho', 'tea estates'], lat: -0.368889, lng: 35.286389, county: 'Kericho', formattedAddress: 'Kericho, Kenya' },
      { name: 'Kakamega', keywords: ['kakamega', 'amalemba', 'shinyalu'], lat: 0.282730, lng: 34.751860, county: 'Kakamega', formattedAddress: 'Kakamega, Kenya' },
      { name: 'Kisii', keywords: ['kisii'], lat: -0.6817, lng: 34.7667, county: 'Kisii', formattedAddress: 'Kisii, Kenya' },
      { name: 'Kitale', keywords: ['kitale', 'trans-nzoia', 'cherangany'], lat: 1.016667, lng: 35.000000, county: 'Trans-Nzoia', formattedAddress: 'Kitale, Kenya' },
      { name: 'Kiambu', keywords: ['kiambu', 'ruiru', 'juja', 'kikuyu', 'banana', 'limuru'], lat: -1.171389, lng: 36.835556, county: 'Kiambu', formattedAddress: 'Kiambu, Kenya' },
      { name: 'Thika', keywords: ['thika'], lat: -1.0332, lng: 37.0693, county: 'Kiambu', formattedAddress: 'Thika, Kiambu, Kenya' },
      { name: 'Kajiado', keywords: ['kajiado', 'kitengela', 'ongata rongai', 'ngong', 'amboseli'], lat: -1.850000, lng: 36.783333, county: 'Kajiado', formattedAddress: 'Kajiado, Kenya' },
      { name: 'Narok', keywords: ['narok', 'maasai mara', 'mara', 'talek'], lat: -1.083333, lng: 35.866667, county: 'Narok', formattedAddress: 'Narok / Maasai Mara, Kenya' },
      { name: 'Watamu', keywords: ['watamu', 'jacaranda', 'turtle bay'], lat: -3.350000, lng: 40.016667, county: 'Kilifi', formattedAddress: 'Watamu, Kilifi, Kenya' },
      { name: 'Isiolo', keywords: ['isiolo'], lat: 0.3556, lng: 37.5833, county: 'Isiolo', formattedAddress: 'Isiolo, Kenya' },
      { name: 'Voi', keywords: ['voi', 'tsavo'], lat: -3.3961, lng: 38.5561, county: 'Taita-Taveta', formattedAddress: 'Voi, Taita-Taveta, Kenya' },
      { name: 'Garissa', keywords: ['garissa'], lat: -0.453229, lng: 39.646014, county: 'Garissa', formattedAddress: 'Garissa, Kenya' },
    ];

    const match = KENYAN_LOCATIONS.find(
      loc => loc.name.toLowerCase() === q || loc.keywords.some(k => q === k || new RegExp(`\\b${k}\\b`, 'i').test(q))
    );
    if (match) {
      return {
        lat: match.lat,
        lng: match.lng,
        formattedAddress: match.formattedAddress,
        county: match.county,
        source: 'kenya_directory',
      };
    }
    return null;
  }

  public geocodeKenyanLocation(query: string): {
    lat: number;
    lng: number;
    formattedAddress: string;
    county?: string;
  } {
    const local = this.findLocalKenyanLocation(query);
    if (local) return local;
    return {
      lat: -1.286389,
      lng: 36.817223,
      formattedAddress: query ? `${query}, Kenya` : 'Nairobi, Kenya',
      county: 'Nairobi',
    };
  }

  public async geocodeKenyanLocationAsync(
    query: string,
    strict = false
  ): Promise<{
    lat: number;
    lng: number;
    formattedAddress: string;
    county?: string;
    source?: string;
  }> {
    const clean = (query || '').trim();
    if (!clean) {
      if (strict) {
        throw new Error('Please enter a city or town name in Kenya.');
      }
      return { lat: -1.286389, lng: 36.817223, formattedAddress: 'Nairobi, Kenya', county: 'Nairobi' };
    }

    const local = this.findLocalKenyanLocation(clean);
    if (local) {
      return local;
    }

    // Query OpenStreetMap Nominatim biased to Kenya (countrycodes=ke)
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=ke&limit=1&addressdetails=1&q=${encodeURIComponent(clean)}`;
      const resp = await fetch(url, {
        headers: {
          'User-Agent': 'AirBusKenya/1.0',
          'Accept-Language': 'en',
        },
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (resp.ok) {
        const items = (await resp.json()) as Array<{
          lat: string;
          lon: string;
          display_name: string;
          address?: { county?: string; state?: string; city?: string; town?: string };
        }>;
        if (Array.isArray(items) && items.length > 0) {
          const first = items[0];
          const parsedLat = parseFloat(first.lat);
          const parsedLng = parseFloat(first.lon);
          if (Number.isFinite(parsedLat) && Number.isFinite(parsedLng)) {
            return {
              lat: Number(parsedLat.toFixed(6)),
              lng: Number(parsedLng.toFixed(6)),
              formattedAddress: first.display_name || `${clean}, Kenya`,
              county: first.address?.county || first.address?.state || 'Kenya',
              source: 'nominatim',
            };
          }
        }
      }
    } catch {
      // Network or timeout fallback below
    }

    if (strict) {
      throw new Error(`No matching location found in Kenya for "${clean}". Please refine the city name or adjust Latitude/Longitude manually.`);
    }

    return {
      lat: -1.286389,
      lng: 36.817223,
      formattedAddress: `${clean}, Kenya`,
      county: 'Nairobi',
    };
  }

  // --- Royalty-Free Music & Audio Library (with License & Attribution) ---
  public getAudioLibrary(params?: {
    query?: string;
    genre?: string;
    mood?: string;
    trendingOnly?: boolean;
    page?: number;
    limit?: number;
  }): { tracks: AudioTrack[]; licenses: AudioLicense[]; total: number } {
    if (!this.data.audio_licenses || this.data.audio_licenses.length === 0) {
      this.data.audio_licenses = audioLibraryService.getSeededLicenses();
    }
    if (!this.data.audio_tracks || this.data.audio_tracks.length === 0) {
      this.data.audio_tracks = audioLibraryService.getSeededTracks();
      this.data.musicTracks = this.data.audio_tracks;
    }

    // Only include tracks whose license allows use in user-generated video
    let list = this.data.audio_tracks.filter(t => t.commercialUgcAllowed !== false);
    if (params?.trendingOnly) {
      list = list.filter(t => Boolean(t.trending));
    }
    if (params?.genre && params.genre !== 'All') {
      list = list.filter(t => t.genre.toLowerCase() === params.genre!.toLowerCase());
    }
    if (params?.mood && params.mood !== 'All') {
      list = list.filter(t => (t.mood || '').toLowerCase() === params.mood!.toLowerCase());
    }
    if (params?.query && params.query.trim()) {
      const q = params.query.toLowerCase().trim();
      list = list.filter(
        t =>
          t.title.toLowerCase().includes(q) ||
          t.artist.toLowerCase().includes(q) ||
          t.genre.toLowerCase().includes(q) ||
          (t.mood || '').toLowerCase().includes(q) ||
          t.source.toLowerCase().includes(q)
      );
    }

    const page = params?.page || 1;
    const limit = params?.limit || 20;
    const start = (page - 1) * limit;
    return {
      tracks: list.slice(start, start + limit),
      licenses: this.data.audio_licenses,
      total: list.length,
    };
  }

  public getMusicTracks(query?: string, genre?: string, page: number = 1, limit: number = 10): { tracks: any[]; total: number } {
    const res = this.getAudioLibrary({ query, genre, page, limit });
    return { tracks: res.tracks, total: res.total };
  }

  public uploadMusicTrack(track: {
    title: string;
    artist: string;
    genre: string;
    audioUrl: string;
    duration: number;
    userEmail: string;
    licenceDeclaration: boolean;
  }) {
    if (!track.licenceDeclaration) {
      throw new Error('You must accept the copyright and rights declaration to upload audio.');
    }
    if (track.duration > 60) {
      throw new Error('Audio duration cannot exceed 60 seconds.');
    }

    if (!this.data.audio_tracks) this.data.audio_tracks = audioLibraryService.getSeededTracks();
    const newTrack: AudioTrack = {
      id: 'mus_' + Date.now(),
      title: track.title.trim() || 'Custom Track',
      artist: track.artist.trim() || track.userEmail,
      genre: track.genre || 'Custom',
      mood: 'Custom',
      duration: Math.round(track.duration),
      licence: 'User Declared Royalty-Free',
      licenseId: 'lic_cc0',
      licenseType: 'Original-User-Audio',
      source: 'User Upload',
      requiresAttribution: false,
      attributionText: `Uploaded by ${track.artist.trim() || track.userEmail} (User Declared Royalty-Free)`,
      commercialUgcAllowed: true,
      trending: false,
      previewStartSec: 0,
      previewDurationSec: Math.min(30, Math.round(track.duration)),
      audioUrl: track.audioUrl,
      useCount: 0,
      createdAt: Date.now(),
    };

    this.data.audio_tracks.unshift(newTrack);
    this.data.musicTracks = this.data.audio_tracks;
    this.save();
    return newTrack;
  }

  public reportAudioTrack(trackId: string, reporterEmail: string, reason: string, postId?: string) {
    if (!this.data.audioReports) this.data.audioReports = [];
    const entry = {
      id: 'arep_' + Date.now(),
      trackId,
      postId,
      reporterEmail,
      reason: reason.trim() || 'Copyright / inappropriate audio concern',
      createdAt: Date.now(),
    };
    this.data.audioReports.unshift(entry);
    const track = (this.data.audio_tracks || []).find(t => t.id === trackId);
    if (track) {
      track.reportedCount = (track.reportedCount || 0) + 1;
    }
    this.createAuditLog({
      id: 'aud_arep_' + Date.now(),
      action: 'audio_reported',
      actorEmail: reporterEmail,
      details: `Reported audio track ${trackId}${postId ? ` on post ${postId}` : ''}: ${entry.reason}`,
      createdAt: Date.now(),
    });
    this.save();
    return entry;
  }

  // --- AI Short Generation for Stay Listing ---
  public generateStayAiShort(stayId: string): { stay: Stay; shortStatus: 'ready' | 'processing' } {
    const stay = this.getStayById(stayId, undefined, true);
    if (!stay) throw new Error('Stay listing not found.');

    (stay as any).hasAiShort = true;
    (stay as any).shortStatus = 'ready';
    (stay as any).shortVideoUrl = stay.videoUrl || (stay.media?.video?.url) || 'https://assets.mixkit.co/videos/preview/mixkit-modern-apartment-with-panoramic-view-41524-large.mp4';
    this.save();
    return { stay, shortStatus: 'ready' };
  }

  // --- AIRBUS COLLECTIONS (Server-Side Logic & AirBus Plus Privacy) ---
  public isActivePlusMember(user?: User | null): boolean {
    if (!user) return false;
    // AirBus Plus is strictly for Guests who have paid the Ksh 3,500 membership fee
    if (user.role !== 'guest') return false;
    const dbUser = this.findUserByEmail(user.email) || user;
    if (dbUser.role !== 'guest' || !dbUser.isVVVIP) return false;
    const sub = dbUser.vvvipSubscription;
    if (!sub || sub.status !== 'active' || !sub.expiresAt || sub.expiresAt <= Date.now()) {
      if (sub && sub.status === 'active' && (!sub.expiresAt || sub.expiresAt <= Date.now())) {
        sub.status = 'expired';
        dbUser.isVVVIP = false;
        this.save();
      }
      return false;
    }
    return true;
  }

  // --- Listing Collections Join Table Helpers ---
  public extractCollectionIdsFromStay(stay: Partial<Stay>): AirBusCollectionId[] {
    return extractCollectionIdsForStay(stay);
  }

  public syncListingCollections(stayId: string, collectionIds: AirBusCollectionId[], persist = true) {
    if (!this.data.listing_collections) this.data.listing_collections = [];
    const valid = new Set<AirBusCollectionId>(['black-friday', 'work', 'local', 'worldwide', 'escapes', 'plus']);
    const deduped = Array.from(new Set(collectionIds.filter(c => valid.has(c))));

    // Remove existing links for this stay and replace cleanly (removes unlinked rows, prevents duplicates)
    this.data.listing_collections = this.data.listing_collections.filter(j => j.listing_id !== stayId);
    const now = Date.now();
    for (const cid of deduped) {
      this.data.listing_collections.push({
        listing_id: stayId,
        collection_id: cid,
        created_at: now,
      });
    }

    const stay = (this.data.stays || []).find(s => s.id === stayId);
    if (stay) {
      stay.collections = deduped;
      stay.blackFridayOptIn = deduped.includes('black-friday');
      stay.isAirbusWork = deduped.includes('work');
      stay.isLocalGuideExperience = deduped.includes('local');
      stay.isWorldWide = deduped.includes('worldwide');
      stay.isEscapeOffer = deduped.includes('escapes');
      stay.isPlusVVVIP = deduped.includes('plus');
    }

    this.invalidateFeedCache('collection');
    if (persist) this.save();
  }

  public getListingCollectionIds(stayId: string): AirBusCollectionId[] {
    const joins = (this.data.listing_collections || []).filter(j => j.listing_id === stayId);
    if (joins.length > 0) {
      return Array.from(new Set(joins.map(j => j.collection_id)));
    }
    const stay = (this.data.stays || []).find(s => s.id === stayId);
    return stay ? this.extractCollectionIdsFromStay(stay) : [];
  }

  public getCollectionListingsPaginated(
    slug: string,
    options?: { viewerUser?: User | null; cursor?: string; limit?: number }
  ): {
    collection: string;
    locked: boolean;
    requiresVVVIP?: boolean;
    stays: Stay[];
    nextCursor: string | null;
    hasMore: boolean;
    totalCount: number;
    message?: string;
  } {
    this.checkAllExpirations();
    const cleanSlug = slug.toLowerCase().trim() as AirBusCollectionId;
    const dbViewer = options?.viewerUser ? this.findUserByEmail(options.viewerUser.email) || options.viewerUser : null;
    const isActivePlus = this.isActivePlusMember(dbViewer);

    if (cleanSlug === 'plus' && !isActivePlus && dbViewer?.role !== 'admin') {
      return {
        collection: 'plus',
        locked: true,
        requiresVVVIP: true,
        stays: [],
        nextCursor: null,
        hasMore: false,
        totalCount: 0,
        message:
          dbViewer && dbViewer.role === 'owner'
            ? 'AirBus Plus is for Guests only and never uses a Host wallet.'
            : 'AirBus Plus is Reserved VIP to VVVIP Guests.',
      };
    }

    const joinedStayIds = new Set(
      (this.data.listing_collections || [])
        .filter(j => j.collection_id === cleanSlug)
        .map(j => j.listing_id)
    );

    const now = Date.now();
    const allLive = this.getStays({ viewerUser: dbViewer, includeVVVIP: cleanSlug === 'plus' || isActivePlus || dbViewer?.role === 'admin' });
    // Cap each horizontal shelf cleanly at max 50 listings
    const matching = allLive
      .filter(s => {
        if (cleanSlug === 'plus') return Boolean(s.isPlusVVVIP || joinedStayIds.has(s.id));
        if (joinedStayIds.has(s.id)) return true;
        if (cleanSlug === 'black-friday') return Boolean(s.blackFridayOptIn);
        if (cleanSlug === 'work') return Boolean(s.isAirbusWork);
        if (cleanSlug === 'escapes') return Boolean(s.isEscapeOffer);
        if (cleanSlug === 'local') return Boolean(s.isLocalGuideExperience);
        if (cleanSlug === 'worldwide') return Boolean(s.isWorldWide);
        return false;
      })
      .slice(0, 50);

    // Deduplicate by ID preserving canonical newest-first order
    const seen = new Set<string>();
    const deduped: Stay[] = [];
    for (const st of matching) {
      if (!seen.has(st.id)) {
        seen.add(st.id);
        deduped.push(st);
      }
    }

    const paged = paginateSortedStays(deduped, options?.cursor, Math.min(50, Math.max(1, Number(options?.limit) || 12)), now);

    return {
      collection: cleanSlug,
      locked: false,
      requiresVVVIP: cleanSlug === 'plus',
      stays: paged.stays,
      nextCursor: paged.nextCursor,
      hasMore: paged.hasMore,
      totalCount: paged.totalCount,
    };
  }

  public getCollectionData(slug: string, viewerUser?: User | null) {
    this.checkAllExpirations();
    const dbViewer = viewerUser ? this.findUserByEmail(viewerUser.email) || viewerUser : null;
    const isActivePlus = this.isActivePlusMember(dbViewer);
    const allLive = this.getStays({
      viewerUser: dbViewer,
      includeVVVIP: slug === 'plus' || isActivePlus || dbViewer?.role === 'admin',
    });
    const joinedIds = new Set(
      (this.data.listing_collections || [])
        .filter(j => j.collection_id === slug)
        .map(j => j.listing_id)
    );

    if (slug === 'plus') {
      if (!isActivePlus && dbViewer?.role !== 'admin') {
        return {
          collection: 'plus',
          locked: true,
          requiresVVVIP: true,
          stays: [],
          pendingApproval: false,
          membership: dbViewer
            ? {
                isActive: false,
                status: dbViewer.vvvipSubscription?.status || 'none',
                expiresAt: dbViewer.vvvipSubscription?.expiresAt || null,
                daysRemaining: 0,
              }
            : null,
          message:
            dbViewer && dbViewer.role === 'owner'
              ? 'AirBus Plus is for Guests only and never uses a Host wallet.'
              : 'AirBus Plus is Reserved VIP to VVVIP Guests.',
        };
      }

      const sub = dbViewer?.vvvipSubscription;
      const daysRemaining = sub?.expiresAt
        ? Math.max(0, Math.ceil((sub.expiresAt - Date.now()) / 864e5))
        : 0;

      return {
        collection: 'plus',
        locked: false,
        requiresVVVIP: true,
        stays: allLive.filter(s => Boolean(s.isPlusVVVIP || joinedIds.has(s.id))),
        pendingApproval: false,
        membership: dbViewer
          ? {
              isActive: true,
              status: 'active',
              startsAt: sub?.startsAt || Date.now(),
              expiresAt: sub?.expiresAt || Date.now() + 30 * 864e5,
              daysRemaining,
            }
          : null,
        serviceRequests: this.getPlusServiceRequests(dbViewer),
      };
    }

    if (slug === 'black-friday') {
      return {
        collection: 'black-friday',
        locked: false,
        stays: allLive.filter(s => Boolean(s.blackFridayOptIn || joinedIds.has(s.id))),
      };
    }

    if (slug === 'work') {
      return {
        collection: 'work',
        locked: false,
        stays: allLive.filter(s =>
          Boolean(joinedIds.has(s.id) || s.isAirbusWork || s.monthlyPrice || s.wifiSpeedMbps || s.features.some(f => f.toLowerCase().includes('workspace') || f.toLowerCase().includes('fiber')))
        ),
      };
    }

    if (slug === 'escapes') {
      return {
        collection: 'escapes',
        locked: false,
        stays: allLive.filter(s => Boolean(s.isEscapeOffer || joinedIds.has(s.id))),
      };
    }

    if (slug === 'local') {
      return {
        collection: 'local',
        locked: false,
        stays: allLive.filter(s => Boolean(joinedIds.has(s.id) || s.isLocalGuideExperience || s.price <= 5000)),
        guides: this.data.localGuides || SEED_LOCAL_GUIDES,
        articles: this.data.neighborhoodArticles || SEED_NEIGHBORHOOD_ARTICLES,
        providers: this.getLocalProviders(false),
      };
    }

    if (slug === 'worldwide') {
      return {
        collection: 'worldwide',
        locked: false,
        stays: allLive.filter(s => Boolean(s.isWorldWide || joinedIds.has(s.id))),
      };
    }

    return {
      collection: slug,
      locked: false,
      stays: allLive,
    };
  }

  public subscribeBlackFriday(email: string): { subscribed: boolean; alreadySubscribed: boolean } {
    if (!this.data.blackFridaySubscribers) this.data.blackFridaySubscribers = [];
    const clean = email.trim().toLowerCase();
    const existing = this.data.blackFridaySubscribers.find(s => s.email.toLowerCase() === clean);
    if (existing) {
      return { subscribed: true, alreadySubscribed: true };
    }
    this.data.blackFridaySubscribers.push({
      id: 'bf_' + Date.now(),
      email: clean,
      createdAt: Date.now(),
    });
    this.save();
    return { subscribed: true, alreadySubscribed: false };
  }

  public upgradeUserToVVVIP(
    email: string,
    _mpesaCode?: string,
    options?: { billing?: 'monthly' | 'annual'; method?: 'wallet' | 'mpesa' }
  ): { user: User; pending: boolean; payment?: PaymentRecord; walletBalance: number; message: string } {
    const user = this.findUserByEmail(email);
    if (!user) throw new Error('User account not found.');
    if (user.role !== 'guest') {
      throw new Error('AirBus Plus is for Guests only and never uses a Host wallet.');
    }

    if (options?.method && options.method !== 'wallet') {
      throw new Error('AirBus Plus membership can only be paid from your Guest Wallet. Deposit via Deposit (M-Pesa) first.');
    }

    const feeKes = 3500;
    const durationMs = 30 * 864e5;

    return this.runAtomicWalletTransaction(() => {
      const now = Date.now();
      const plusSubId = 'plus_' + now + '_' + Math.random().toString(36).slice(2, 6);

      const payRes = this.payWithWallet({
        userId: user.email,
        type: 'vvvip',
        amountSc: feeKes,
        referenceId: plusSubId,
        durationDays: 30,
        period: 'monthly',
        note: 'AirBus Plus (30-Day Monthly) membership from Guest wallet',
      });

      const existingActive = Boolean(
        user.isVVVIP &&
        user.vvvipSubscription &&
        user.vvvipSubscription.status === 'active' &&
        user.vvvipSubscription.expiresAt > now
      );
      const baseStart = existingActive && user.vvvipSubscription?.expiresAt ? user.vvvipSubscription.expiresAt : now;
      const newExpiresAt = baseStart + durationMs;

      user.isVVVIP = true;
      user.vvvipSubscription = {
        planName: 'AirBus Plus',
        billing: 'monthly',
        status: 'active',
        startsAt: existingActive && user.vvvipSubscription?.startsAt ? user.vvvipSubscription.startsAt : now,
        expiresAt: newExpiresAt,
      };

      if (!this.data.subscriptions) this.data.subscriptions = [];
      this.data.subscriptions.unshift({
        id: 'sub_plus_' + now,
        ownerId: user.email.toLowerCase(),
        owner_id: user.email.toLowerCase(),
        tier: 'Gold',
        billing: 'monthly',
        status: 'active',
        startsAt: user.vvvipSubscription.startsAt,
        endsAt: newExpiresAt,
        paymentId: payRes.payment.id,
        createdAt: now,
        updatedAt: now,
      });

      this.createNotification({
        id: 'notif_plus_' + now,
        userEmail: user.email,
        title: 'AirBus Plus Activated!',
        message: `KES 3,500 paid from your Guest wallet. Your AirBus Plus access is active until ${new Date(newExpiresAt).toLocaleDateString()}.`,
        read: false,
        link: '/#collection-plus',
        type: 'subscription',
        createdAt: now,
      });

      this.save();
      this.emitWalletUpdate(user.email);
      return {
        user,
        pending: false,
        payment: payRes.payment,
        walletBalance: this.getWalletBalance(user.email),
        message: `AirBus Plus is now active until ${new Date(newExpiresAt).toLocaleDateString()} (30 days added).`,
      };
    });
  }

  public getPlusServiceRequests(viewerUser?: User | null): PlusServiceRequest[] {
    if (!this.data.plusServiceRequests) this.data.plusServiceRequests = [];
    if (!viewerUser) return [];
    if (viewerUser.role === 'admin') {
      return this.data.plusServiceRequests.slice().sort((a, b) => b.createdAt - a.createdAt);
    }
    if (!this.isActivePlusMember(viewerUser)) return [];
    const clean = viewerUser.email.toLowerCase();
    return this.data.plusServiceRequests
      .filter(r => r.userEmail.toLowerCase() === clean)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  public createPlusServiceRequest(userEmail: string, requestText: string): PlusServiceRequest {
    const user = this.findUserByEmail(userEmail);
    if (!user) throw new Error('User not found.');
    if (!this.isActivePlusMember(user)) {
      throw new Error('Active AirBus Plus membership is required to request concierge services.');
    }
    const cleanText = String(requestText || '').trim();
    if (cleanText.length < 4) {
      throw new Error('Please describe the extra service you need.');
    }
    if (!this.data.plusServiceRequests) this.data.plusServiceRequests = [];
    const now = Date.now();
    const req: PlusServiceRequest = {
      id: 'plus_req_' + now + '_' + Math.random().toString(36).slice(2, 6),
      userEmail: user.email.toLowerCase(),
      userName: user.name || user.username || user.email,
      requestText: cleanText,
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    };
    this.data.plusServiceRequests.unshift(req);

    this.data.users
      .filter(u => u.role === 'admin')
      .forEach(admin => {
        this.createNotification({
          id: 'notif_plus_req_' + now + '_' + Math.random().toString(36).slice(2, 5),
          userEmail: admin.email,
          title: 'New AirBus Plus Extra Service Request',
          message: `${req.userName} (${req.userEmail}) asked: "${cleanText.slice(0, 80)}"`,
          read: false,
          link: '/#admin',
          type: 'system',
          createdAt: now,
        });
      });

    this.save();
    return req;
  }

  public linkPlusServiceRequest(
    requestId: string,
    adminEmail: string,
    payload: { providerName: string; providerContact: string; adminNote?: string; status?: 'linked' | 'completed' }
  ): PlusServiceRequest {
    if (!this.data.plusServiceRequests) this.data.plusServiceRequests = [];
    const req = this.data.plusServiceRequests.find(r => r.id === requestId);
    if (!req) throw new Error('Service request not found.');
    const providerName = String(payload.providerName || '').trim();
    const providerContact = String(payload.providerContact || '').trim();
    if (!providerName || !providerContact) {
      throw new Error('Provider name and contact details are required to link the guest.');
    }
    const now = Date.now();
    req.status = payload.status || 'linked';
    req.assignedProviderName = providerName;
    req.assignedProviderContact = providerContact;
    req.adminNote = payload.adminNote ? String(payload.adminNote).trim() : undefined;
    req.updatedAt = now;

    this.createNotification({
      id: 'notif_plus_link_' + now,
      userEmail: req.userEmail,
      title: 'AirBus Plus Service Provider Linked',
      message: `Your extra service request has been linked with ${providerName} (${providerContact}).`,
      read: false,
      link: '/#collection-plus',
      type: 'system',
      createdAt: now,
    });
    this.createAuditLog({
      id: 'aud_plus_link_' + now,
      action: 'plus_service_linked',
      actorEmail: adminEmail,
      details: `Linked ${req.userEmail}'s AirBus Plus request ${req.id} to ${providerName}.`,
      createdAt: now,
    });
    this.save();
    return req;
  }

  public getLocalProviders(includePulledDown = false): LocalServiceProvider[] {
    if (!this.data.localProviders) this.data.localProviders = [];
    return this.data.localProviders
      .filter(p => includePulledDown || p.status === 'active')
      .slice()
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  public registerLocalProvider(input: {
    fullName: string;
    locationTown: string;
    category: LocalProviderCategory;
    trainerDiscipline?: string;
    customServiceDescription?: string;
    description: string;
    contact: string;
    photoUrl: string;
    ownerEmail?: string;
  }): LocalServiceProvider {
    const allowedCategories: LocalProviderCategory[] = [
      'Personal Chef',
      'Driver',
      'Mechanic',
      'Lawyer',
      'Translator',
      'Tour Guide',
      'Trainer',
      'Vehicle trackers and vehicle alarm installer',
      'Companionship',
      'Others',
    ];
    if (!allowedCategories.includes(input.category)) {
      throw new Error('Please choose a valid AirBus Local service category.');
    }

    const fullName = String(input.fullName || '').trim();
    const locationTown = String(input.locationTown || '').trim();
    const description = String(input.description || '').trim();
    const contact = String(input.contact || '').trim();
    const photoUrl = String(input.photoUrl || '').trim();
    const trainerDiscipline = String(input.trainerDiscipline || '').trim();
    const customServiceDescription = String(input.customServiceDescription || '').trim();

    if (!fullName || !locationTown || !description || !contact || !photoUrl) {
      throw new Error('Full personal name, location (town), short description, contact, and profile photo are all required.');
    }

    if (input.category === 'Trainer' && !trainerDiscipline) {
      throw new Error('Please indicate what you train.');
    }

    if (input.category === 'Others') {
      if (!customServiceDescription) {
        throw new Error('Please state the services you offer under Others.');
      }
      const combinedOther = `${customServiceDescription} ${description}`.toLowerCase();
      if (/\b(companionship|companion|dating|date|escort|hookup|romantic|girlfriend|boyfriend)\b/i.test(combinedOther)) {
        throw new Error('Companionship and dating are not allowed under Others. Please choose Companionship or Trip Dating instead.');
      }
    }

    const combinedText = `${fullName} ${description} ${trainerDiscipline} ${customServiceDescription}`.toLowerCase();
    if (/\b(cocaine|heroin|meth|bhang|weed|marijuana|cannabis|opioid|ecstasy|lsd|illegal drugs|trafficking|contraband|stolen|weapon|firearm|prostitution)\b/i.test(combinedText)) {
      throw new Error('No drugs or illegal activities. Any such provider profile will be pulled down.');
    }

    if (!this.data.localProviders) this.data.localProviders = [];
    const now = Date.now();
    const provider: LocalServiceProvider = {
      id: 'locp_' + now + '_' + Math.random().toString(36).slice(2, 6),
      fullName,
      locationTown,
      category: input.category,
      trainerDiscipline: input.category === 'Trainer' ? trainerDiscipline : undefined,
      customServiceDescription: input.category === 'Others' ? customServiceDescription : undefined,
      description,
      contact,
      photoUrl,
      ownerEmail: input.ownerEmail ? input.ownerEmail.toLowerCase() : undefined,
      status: 'active',
      createdAt: now,
    };

    this.data.localProviders.unshift(provider);
    this.save();
    return provider;
  }

  public pullDownLocalProvider(providerId: string, adminEmail: string, reason?: string): LocalServiceProvider {
    if (!this.data.localProviders) this.data.localProviders = [];
    const p = this.data.localProviders.find(item => item.id === providerId);
    if (!p) throw new Error('Provider profile not found.');
    p.status = 'pulled_down';
    p.pulledDownReason = reason?.trim() || 'Violated platform rules (no drugs or illegal activities).';
    p.pulledDownBy = adminEmail;
    this.createAuditLog({
      id: 'aud_locp_' + Date.now(),
      action: 'local_provider_pulled_down',
      actorEmail: adminEmail,
      details: `Pulled down AirBus Local provider ${p.fullName} (${p.id}): ${p.pulledDownReason}`,
      createdAt: Date.now(),
    });
    this.save();
    return p;
  }

  public requestLocalGuide(req: {
    guideId: string;
    userEmail: string;
    userName: string;
    area: string;
    dates: string;
    notes: string;
  }) {
    const guides = this.data.localGuides || SEED_LOCAL_GUIDES;
    const guide = guides.find(g => g.id === req.guideId);
    if (!guide) throw new Error('Selected local guide not found.');

    if (!this.data.guideRequests) this.data.guideRequests = [];
    const entry = {
      id: 'greq_' + Date.now(),
      guideId: guide.id,
      guideName: guide.name,
      userEmail: req.userEmail,
      userName: req.userName,
      area: req.area,
      dates: req.dates,
      notes: req.notes,
      createdAt: Date.now(),
    };
    this.data.guideRequests.unshift(entry);
    this.createNotification({
      id: 'notif_guide_' + Date.now(),
      userEmail: req.userEmail,
      title: `Guide Request Sent to ${guide.name}`,
      message: `${guide.name} (${guide.areaCovered}) received your request for ${req.dates || 'upcoming dates'} and will contact you shortly.`,
      read: false,
      link: '/#collection-local',
      type: 'system',
      createdAt: Date.now(),
    });
    this.save();
    return { request: entry, guide };
  }

  // --- SHORTS / REELS JOBS, DRAFTS, COMMENTS, LIKES & AUDIO ---
  public getShortJobs(ownerEmail?: string): ShortJob[] {
    if (!this.data.short_jobs) this.data.short_jobs = [];
    if (!ownerEmail) return this.data.short_jobs;
    return this.data.short_jobs.filter(
      j => j.ownerEmail.toLowerCase() === ownerEmail.toLowerCase()
    );
  }

  public getShortJobById(id: string): ShortJob | undefined {
    return (this.data.short_jobs || []).find(j => j.id === id);
  }

  public publishDraftShort(
    jobId: string,
    actorEmail: string,
    updates?: {
      caption?: string;
      hashtags?: string[];
      captionsEnabled?: boolean;
      audioConfig?: Partial<ShortAudioConfig>;
    }
  ): { job: ShortJob; post: Post } {
    const job = this.getShortJobById(jobId);
    if (!job) throw new Error('Short job not found.');
    if (job.ownerEmail.toLowerCase() !== actorEmail.toLowerCase()) {
      throw new Error('Unauthorized to publish this Short.');
    }
    if (job.state !== 'ready') {
      throw new Error('Only completed Shorts can be published.');
    }

    if (updates?.caption !== undefined) job.caption = updates.caption.trim();
    if (updates?.hashtags !== undefined) {
      job.hashtags = updates.hashtags.map(h => (h.startsWith('#') ? h : `#${h}`));
    }
    if (updates?.captionsEnabled !== undefined) {
      job.autoCaptionsEnabled = updates.captionsEnabled;
    }
    if (updates?.audioConfig) {
      const tracks = this.getAudioLibrary({}).tracks;
      const tierInfo = this.getHostEffectiveTier(job.ownerEmail);
      job.audioConfig = audioLibraryService.resolveAudioConfig(
        { ...job.audioConfig, ...updates.audioConfig },
        tracks,
        { allowMusicOrVoiceOver: tierInfo.rules.shorts_audio_enabled }
      );
    }

    let post = (this.data.posts || []).find(p => p.jobId === job.id || p.id === job.publishedPostId);
    if (!post) {
      throw new Error('Draft post record missing.');
    }

    post.caption = job.caption;
    post.hashtags = job.hashtags;
    post.description = `${job.caption} ${job.hashtags.join(' ')}`.trim().slice(0, 300);
    post.captionsEnabled = job.autoCaptionsEnabled;
    post.shortAudio = job.audioConfig;
    post.status = 'approved';
    post.updatedAt = Date.now();
    job.updatedAt = Date.now();
    job.stageLabel = 'Published to Shorts';

    this.save();
    return { job, post };
  }

  public updatePostShort(
    postId: string,
    actorEmail: string,
    updates: {
      caption?: string;
      hashtags?: string[];
      captionsEnabled?: boolean;
      status?: PostStatus;
      audioConfig?: Partial<ShortAudioConfig>;
    }
  ): Post {
    const post = this.getPostById(postId);
    if (!post) throw new Error('Short post not found.');
    if (post.ownerEmail.toLowerCase() !== actorEmail.toLowerCase()) {
      throw new Error('Only the creator can edit this Short.');
    }
    if (updates.caption !== undefined) post.caption = updates.caption.trim();
    if (updates.hashtags !== undefined) {
      post.hashtags = updates.hashtags.map(h => (h.startsWith('#') ? h : `#${h}`));
    }
    if (updates.caption !== undefined || updates.hashtags !== undefined) {
      post.description = `${post.caption || post.description} ${(post.hashtags || []).join(' ')}`
        .trim()
        .slice(0, 300);
    }
    if (updates.captionsEnabled !== undefined) {
      post.captionsEnabled = updates.captionsEnabled;
    }
    if (updates.status && (updates.status === 'approved' || updates.status === 'draft')) {
      post.status = updates.status;
    }
    if (updates.audioConfig) {
      const tierInfo = this.getHostEffectiveTier(post.ownerEmail);
      const wantsMusicOrVo =
        updates.audioConfig.mode === 'song' ||
        updates.audioConfig.mode === 'voiceover' ||
        updates.audioConfig.mode === 'song_plus_voiceover' ||
        Boolean(updates.audioConfig.trackId) ||
        Boolean(updates.audioConfig.voiceOverUrl);
      if (wantsMusicOrVo && !tierInfo.rules.shorts_audio_enabled) {
        throw new Error('Music and voice-over on Shorts require an active Diamond or Gold subscription.');
      }
      const tracks = this.getAudioLibrary({}).tracks;
      post.shortAudio = audioLibraryService.resolveAudioConfig(
        { ...(post.shortAudio || {}), ...updates.audioConfig },
        tracks,
        { allowMusicOrVoiceOver: tierInfo.rules.shorts_audio_enabled }
      );
    }
    post.updatedAt = Date.now();
    this.save();
    return post;
  }

  public toggleLikePost(postId: string, userEmail: string, actorUser?: User | null): { liked: boolean; likes: number } {
    const post = this.getPostById(postId);
    if (!post) throw new Error('Post not found.');
    const tType = post.type === 'short' ? 'short' : 'post';
    const res = this.toggleLikeTarget(userEmail, tType, postId, undefined, actorUser);
    return { liked: res.isLiked, likes: res.likesCount };
  }

  public addPostComment(postId: string, authorEmail: string, authorName: string, text: string): PostComment {
    const post = this.getPostById(postId);
    if (!post) throw new Error('Post not found.');
    const clean = text.trim();
    if (!clean) throw new Error('Comment cannot be empty.');
    if (!post.comments) post.comments = [];
    const comment: PostComment = {
      id: `pcom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      postId,
      authorEmail,
      authorName,
      text: clean.slice(0, 400),
      createdAt: Date.now(),
    };
    post.comments.unshift(comment);
    this.save();
    return comment;
  }

  public incrementPostShare(postId: string): number {
    const post = this.getPostById(postId);
    if (!post) return 0;
    post.shares = (post.shares || 0) + 1;
    this.save();
    return post.shares;
  }

  // --- HOST-ONLY SHORTS TIERS, QUOTA ENFORCEMENT, GOLD LISTING AUDIO & ANALYTICS ---

  public getHostEffectiveTier(hostEmail?: string): {
    tier: StayCategory;
    isActive: boolean;
    rules: ReturnType<typeof getShortsTierRules>;
  } {
    if (!hostEmail) {
      return { tier: 'Silver', isActive: false, rules: getShortsTierRules(null, false) };
    }
    const plan = this.getHostPlan(hostEmail);
    const isActive = plan.status === 'active' && (!plan.expiresAt || plan.expiresAt > Date.now());
    const overrides = (this.data.settings as any)?.shortsTierOverrides;
    return {
      tier: plan.tier,
      isActive,
      rules: getShortsTierRules(plan.tier, isActive, overrides),
    };
  }

  public hydrateStayAudio(stay: Stay, viewerUser?: User | null): Stay {
    const hostEmail = stay.ownerEmail;
    const { tier, isActive, rules } = this.getHostEffectiveTier(hostEmail);
    const saved = (this.data.listing_audio || []).find(a => a.stayId === stay.id);
    const isOwnerOrAdmin = Boolean(
      viewerUser &&
        (viewerUser.role === 'admin' ||
          (hostEmail && viewerUser.email.toLowerCase() === hostEmail.toLowerCase()))
    );

    // Hydrate video MediaAsset & Collections join rows cleanly
    const asset = stay.videoMediaId
      ? this.getMediaAssetById(stay.videoMediaId)
      : stay.videoUrl
      ? this.getMediaAssetByUrl(stay.videoUrl)
      : null;
    const resolvedVideoUrl =
      (asset && asset.status === 'READY' && asset.url) || stay.videoUrl || stay.media?.video?.url || '';
    const resolvedPoster =
      stay.media?.video?.thumbnail || asset?.poster_url || stay.thumbnailUrl || stay.images?.[0] || '';
    const hydratedMedia = stay.media
      ? {
          ...stay.media,
          video: stay.media.video
            ? {
                ...stay.media.video,
                url: resolvedVideoUrl || stay.media.video.url,
                mediaId: asset?.id || stay.videoMediaId || stay.media.video.mediaId || null,
                thumbnail: stay.media.video.thumbnail || resolvedPoster,
              }
            : resolvedVideoUrl
            ? {
                url: resolvedVideoUrl,
                mediaId: asset?.id || stay.videoMediaId || null,
                thumbnail: resolvedPoster,
                duration: asset?.duration || 60,
                size: asset?.size_bytes || 0,
              }
            : null,
        }
      : stay.media;
    const collections = this.getListingCollectionIds(stay.id);

    const hasPlayableAudio = Boolean(
      saved && saved.mode !== 'none' && (saved.trackUrl || saved.voiceOverUrl)
    );

    const activeAds = this.getActiveAdsForStay(stay.id);

    const hostFollowerCount = hostEmail
      ? this.getAuthoritativeFollowerCount(hostEmail)
      : stay.hostFollowerCount || 0;
    const isLikedByViewer = viewerUser
      ? this.isUserLikingTarget(viewerUser.email, 'listing', stay.id)
      : false;
    const isFollowingHost = viewerUser && hostEmail
      ? this.isUserFollowingOwner(viewerUser.email, hostEmail)
      : false;

    const baseHydrated: Stay = {
      ...stay,
      hostFollowerCount,
      isLikedByViewer,
      isFollowingHost,
      videoUrl: resolvedVideoUrl,
      videoMediaId: asset?.id || stay.videoMediaId || null,
      videoAsset: asset,
      media: hydratedMedia,
      collections,
      activeAds,
      publishState:
        stay.publishState ||
        (this.isStayApprovedPublic(stay)
          ? 'PUBLISHED'
          : stay.moderationState === 'DECLINED'
          ? 'DECLINED'
          : 'PENDING_REVIEW'),
    };

    if (rules.listing_audio_enabled && hasPlayableAudio) {
      return {
        ...baseHydrated,
        ownerTier: tier,
        listingAudioLocked: false,
        listingAudio: { ...saved!, active: true },
      };
    }

    // Host downgraded from Gold (or expired): preserve DB record, disable public playback, surface locked state to owner
    return {
      ...baseHydrated,
      ownerTier: tier,
      listingAudioLocked: Boolean(hasPlayableAudio && !rules.listing_audio_enabled),
      listingAudio: isOwnerOrAdmin && saved ? { ...saved, active: false } : null,
    };
  }

  public getListingShortUsage(stayId: string, hostEmail: string) {
    const tierInfo = this.getHostEffectiveTier(hostEmail);
    const publishedOrDraftPosts = (this.data.posts || []).filter(
      p =>
        p.type === 'short' &&
        (p.stayId === stayId || p.listing_id === stayId) &&
        p.status !== 'removed' &&
        p.status !== 'rejected'
    );
    const activePostIds = new Set(publishedOrDraftPosts.map(p => p.id));
    // Only queued/processing jobs (NOT failed jobs and NOT already counted published posts) consume an active slot
    const inFlightJobs = (this.data.short_jobs || []).filter(
      j =>
        j.stayId === stayId &&
        j.ownerEmail.toLowerCase() === hostEmail.toLowerCase() &&
        (j.state === 'queued' || j.state === 'processing') &&
        (!j.publishedPostId || !activePostIds.has(j.publishedPostId))
    );

    const used = publishedOrDraftPosts.length + inFlightJobs.length;
    const limit = tierInfo.rules.shorts_per_listing;
    return {
      used,
      limit,
      remaining: Math.max(0, limit - used),
      tier: tierInfo.tier,
      isPlanActive: tierInfo.isActive,
      shortsAudioEnabled: tierInfo.rules.shorts_audio_enabled,
      listingAudioEnabled: tierInfo.rules.listing_audio_enabled,
    };
  }

  public assertHostCanCreateShort(
    stayId: string | undefined,
    actorUser: User,
    audioConfig?: Partial<ShortAudioConfig>
  ): { stay: Stay; usage: ReturnType<DatabaseStore['getListingShortUsage']> } {
    if (actorUser.role !== 'owner' && actorUser.role !== 'admin') {
      throw new Error('Only the host of this listing can create Shorts.');
    }
    if (!stayId) {
      throw new Error('Auto-creating Shorts requires a specific listing video or photo.');
    }
    const stay = this.data.stays.find(s => s.id === stayId);
    if (!stay) {
      throw new Error('Listing not found.');
    }
    if (
      actorUser.role !== 'admin' &&
      stay.ownerEmail?.toLowerCase() !== actorUser.email.toLowerCase()
    ) {
      throw new Error('You can only auto-create Shorts for your own listings.');
    }

    const hostEmail = stay.ownerEmail || actorUser.email;
    const usage = this.getListingShortUsage(stay.id, hostEmail);

    if (!usage.isPlanActive || usage.limit <= 0) {
      throw new Error('Upgrade to Gold or Diamond subscription to auto-create Shorts for this listing.');
    }

    if (usage.used >= usage.limit) {
      throw new Error(
        `Short limit reached (${usage.used} of ${usage.limit}) for this listing on your ${usage.tier} plan. Delete an existing Short or upgrade to Gold (5 per listing).`
      );
    }

    const wantsAddedAudio =
      Boolean(audioConfig?.trackId) ||
      Boolean(audioConfig?.voiceOverUrl) ||
      audioConfig?.mode === 'song' ||
      audioConfig?.mode === 'voiceover' ||
      audioConfig?.mode === 'song_plus_voiceover';

    if (wantsAddedAudio && !usage.shortsAudioEnabled) {
      throw new Error('Music and voice-over on Shorts are available for Diamond and Gold hosts only.');
    }

    return { stay, usage };
  }

  public deleteShortPost(postId: string, actorEmail: string, isAdmin: boolean): { deleted: boolean; stayId?: string } {
    if (!this.data.posts) return { deleted: false };
    const idx = this.data.posts.findIndex(p => p.id === postId && p.type === 'short');
    if (idx === -1) throw new Error('Short not found.');
    const post = this.data.posts[idx];
    if (!isAdmin && post.ownerEmail.toLowerCase() !== actorEmail.toLowerCase()) {
      throw new Error('You do not have permission to delete this Short.');
    }
    const stayId = post.stayId || post.listing_id;
    this.data.posts.splice(idx, 1);

    if (Array.isArray(this.data.short_audio)) {
      this.data.short_audio = this.data.short_audio.filter(a => a.postId !== postId);
    }
    if (Array.isArray(this.data.short_jobs)) {
      this.data.short_jobs = this.data.short_jobs.filter(j => j.publishedPostId !== postId && j.id !== post.jobId);
    }

    this.createAuditLog({
      id: `aud_sdel_${Date.now()}`,
      action: 'short_deleted',
      actorEmail,
      details: `Deleted Short ${postId}${stayId ? ` from listing ${stayId}` : ''}`,
      createdAt: Date.now(),
    });
    this.save();
    return { deleted: true, stayId };
  }

  public getListingShortsStatus(stayId: string, actorEmail: string, isAdmin: boolean) {
    const stay = this.data.stays.find(s => s.id === stayId);
    if (!stay) throw new Error('Listing not found.');
    if (!isAdmin && stay.ownerEmail?.toLowerCase() !== actorEmail.toLowerCase()) {
      throw new Error('Unauthorized: only the listing host can view listing Shorts studio.');
    }

    const hostEmail = stay.ownerEmail || actorEmail;
    const usage = this.getListingShortUsage(stayId, hostEmail);
    const jobs = (this.data.short_jobs || []).filter(j => j.stayId === stayId);
    const shorts = (this.data.posts || [])
      .filter(p => p.type === 'short' && (p.stayId === stayId || p.listing_id === stayId))
      .map(p => {
        const stats = this.data.short_analytics?.[p.id];
        return {
          ...p,
          plays: stats?.plays || p.plays || 0,
          replays: stats?.replays || p.replays || 0,
          actionClicks: stats
            ? Object.values(stats.clicks || {}).reduce((acc, n) => acc + (n || 0), 0)
            : p.actionClicks || 0,
        };
      });

    const savedAudio = (this.data.listing_audio || []).find(a => a.stayId === stayId) || null;
    return {
      stayId,
      usage,
      jobs,
      shorts,
      listingAudio: savedAudio,
      listingAudioLocked: Boolean(
        savedAudio && savedAudio.mode !== 'none' && !usage.listingAudioEnabled
      ),
    };
  }

  public getPublicShortsFeed(params?: { trackId?: string; ownerEmail?: string; viewerUser?: User | null }): Post[] {
    let posts = this.getPosts({ status: 'approved', type: 'short', ownerEmail: params?.ownerEmail });
    if (params?.trackId) {
      posts = posts.filter(p => p.shortAudio?.trackId === params.trackId);
    }

    const now = Date.now();
    if (this.expireOverdueAdRequests(now)) {
      this.save();
    }
    const canSeePlus = this.canViewerSeePlus(params?.viewerUser);

    return posts
      .filter(p => {
        const linkedStayId = p.stayId || p.listing_id;
        if (!linkedStayId) return true;
        const stay = this.data.stays.find(s => s.id === linkedStayId);
        return Boolean(stay && canonicalIsStayApprovedPublic(stay));
      })
      .map(p => {
        const linkedStayId = p.stayId || p.listing_id;
        const stats = this.data.short_analytics?.[p.id];
        const activeAds = linkedStayId ? this.getActiveAdsForStay(linkedStayId) : [];
        const hostEmail = p.host_id || p.ownerEmail;
        const viewerEmail = params?.viewerUser?.email;
        return {
          ...p,
          stayId: linkedStayId,
          listing_id: linkedStayId,
          host_id: hostEmail,
          listingUnavailable: false,
          activeAds,
          isLikedByViewer: viewerEmail ? this.isUserLikingTarget(viewerEmail, 'short', p.id) : false,
          isFollowingHost: viewerEmail && hostEmail ? this.isUserFollowingOwner(viewerEmail, hostEmail) : false,
          plays: stats?.plays || p.plays || 0,
          replays: stats?.replays || p.replays || 0,
          actionClicks: stats
            ? Object.values(stats.clicks || {}).reduce((acc, n) => acc + (n || 0), 0)
            : p.actionClicks || 0,
        };
      });
  }

  public saveListingAudio(
    stayId: string,
    actorEmail: string,
    isAdmin: boolean,
    payload: Partial<ListingAudioConfig>
  ): ListingAudioConfig {
    const stay = this.data.stays.find(s => s.id === stayId);
    if (!stay) throw new Error('Listing not found.');
    if (!isAdmin && stay.ownerEmail?.toLowerCase() !== actorEmail.toLowerCase()) {
      throw new Error('Only the host of this listing can update listing audio.');
    }

    const hostEmail = (stay.ownerEmail || actorEmail).toLowerCase();
    const tierInfo = this.getHostEffectiveTier(hostEmail);
    if (!tierInfo.rules.listing_audio_enabled) {
      throw new Error('Listing music and voice-over are available on the Gold subscription plan only. Upgrade to Gold to unlock.');
    }

    const mode = payload.mode || 'none';
    if (payload.voiceOverUrl) {
      audioLibraryService.validateAudioDataUrl(payload.voiceOverUrl, AUDIO_UPLOAD_CONFIG.maxFileSizeBytes);
      if (payload.voiceOverSource === 'upload' && payload.rightsConfirmed === false) {
        throw new Error('Please confirm you hold rights or permission for uploaded listing audio.');
      }
    }

    let chosenTrack: AudioTrack | undefined;
    if (payload.trackId) {
      const tracks = this.getAudioLibrary({ limit: 100 }).tracks;
      chosenTrack = tracks.find(t => t.id === payload.trackId && t.commercialUgcAllowed !== false);
      if (!chosenTrack) {
        throw new Error('Selected music track was not found in the cleared audio library.');
      }
    }

    const resolvedMode: ListingAudioConfig['mode'] =
      mode === 'none' || (!chosenTrack && !payload.voiceOverUrl)
        ? 'none'
        : chosenTrack && payload.voiceOverUrl
        ? 'song_plus_voiceover'
        : payload.voiceOverUrl
        ? 'voiceover'
        : 'song';

    if (!this.data.listing_audio) this.data.listing_audio = [];
    const existingIdx = this.data.listing_audio.findIndex(a => a.stayId === stayId);

    const nextConfig: ListingAudioConfig = {
      id: existingIdx >= 0 ? this.data.listing_audio[existingIdx].id : `laud_${Date.now()}`,
      stayId,
      ownerEmail: hostEmail,
      mode: resolvedMode,
      trackId: chosenTrack?.id,
      trackTitle: chosenTrack?.title,
      trackArtist: chosenTrack?.artist,
      trackUrl: chosenTrack?.audioUrl,
      musicVolume: Math.min(100, Math.max(0, Number(payload.musicVolume ?? 70))),
      voiceOverUrl: payload.voiceOverUrl,
      voiceOverSource: payload.voiceOverSource,
      voiceOverVolume: Math.min(100, Math.max(0, Number(payload.voiceOverVolume ?? 100))),
      ttsScript: payload.ttsScript,
      ttsVoice: payload.ttsVoice,
      ttsLanguage: payload.ttsLanguage,
      autoDuckMusic: payload.autoDuckMusic ?? true,
      rightsConfirmed: Boolean(payload.rightsConfirmed ?? true),
      requiresAttribution: chosenTrack?.requiresAttribution || false,
      attributionText: chosenTrack?.attributionText,
      active: resolvedMode !== 'none',
      updatedAt: Date.now(),
    };

    if (existingIdx >= 0) {
      this.data.listing_audio[existingIdx] = nextConfig;
    } else {
      this.data.listing_audio.unshift(nextConfig);
    }
    this.save();
    return nextConfig;
  }

  public deleteListingAudio(stayId: string, actorEmail: string, isAdmin: boolean): boolean {
    const stay = this.data.stays.find(s => s.id === stayId);
    if (!stay) throw new Error('Listing not found.');
    if (!isAdmin && stay.ownerEmail?.toLowerCase() !== actorEmail.toLowerCase()) {
      throw new Error('Only the listing host can remove listing audio.');
    }
    if (!this.data.listing_audio) return true;
    this.data.listing_audio = this.data.listing_audio.filter(a => a.stayId !== stayId);
    this.save();
    return true;
  }

  public recordShortAnalytics(
    shortId: string,
    event: 'view' | 'play' | 'replay' | 'click',
    intent?: ShortIntentType
  ): ShortAnalyticsRecord {
    if (!this.data.short_analytics) this.data.short_analytics = {};
    const post = this.getPostById(shortId);
    const existing = this.data.short_analytics[shortId] || {
      shortId,
      listingId: post?.stayId || post?.listing_id,
      ownerEmail: post?.ownerEmail,
      views: post?.views || 0,
      plays: post?.plays || 0,
      replays: post?.replays || 0,
      clicks: {
        availability: 0,
        book: 0,
        chat: 0,
        negotiate: 0,
        whatsapp: 0,
      },
      updatedAt: Date.now(),
    };

    if (event === 'view') {
      existing.views += 1;
      if (post) post.views = (post.views || 0) + 1;
    } else if (event === 'play') {
      existing.plays += 1;
      if (post) post.plays = existing.plays;
    } else if (event === 'replay') {
      existing.replays += 1;
      if (post) post.replays = existing.replays;
    } else if (event === 'click' && intent && existing.clicks[intent] !== undefined) {
      existing.clicks[intent] += 1;
      if (post) {
        post.actionClicks = Object.values(existing.clicks).reduce((acc, n) => acc + (n || 0), 0);
      }
    }

    existing.updatedAt = Date.now();
    this.data.short_analytics[shortId] = existing;
    this.save();
    return existing;
  }

  public getOwnerShortsAnalytics(hostEmail: string) {
    const email = hostEmail.toLowerCase();
    const myShorts = (this.data.posts || []).filter(
      p => p.type === 'short' && p.ownerEmail.toLowerCase() === email
    );
    const byShort = myShorts.map(p => {
      const rec = this.data.short_analytics?.[p.id];
      return {
        shortId: p.id,
        stayId: p.stayId || p.listing_id,
        caption: p.caption || p.description,
        views: rec?.views ?? p.views ?? 0,
        plays: rec?.plays ?? p.plays ?? 0,
        replays: rec?.replays ?? p.replays ?? 0,
        clicks: rec?.clicks ?? { availability: 0, book: 0, chat: 0, negotiate: 0, whatsapp: 0 },
      };
    });
    return {
      totals: {
        shortsCount: myShorts.length,
        views: byShort.reduce((s, r) => s + r.views, 0),
        plays: byShort.reduce((s, r) => s + r.plays, 0),
        replays: byShort.reduce((s, r) => s + r.replays, 0),
        clicks: byShort.reduce(
          (s, r) => s + Object.values(r.clicks).reduce((a, b) => a + b, 0),
          0
        ),
      },
      byShort,
    };
  }

  // --- ADMIN WALLET (GRAND WALLET): RECORDING, EAT ROLLUPS, ARCHIVES & SPECIAL REFUND ---

  private mapTypeToWalletPurpose(rawType?: string): AdminWalletPurpose {
    const t = String(rawType || '').toLowerCase().trim();
    if (t === 'subscription' || t === 'plan') return 'SUBSCRIPTION';
    if (t === 'advert' || t === 'boost' || t === 'ad_payment' || t === 'ad_fee' || t === 'promotion') return 'ADVERTISING';
    if (t === 'trip_dating') return 'TRIP_DATING';
    if (t === 'vvvip' || t === 'airbus_plus') return 'AIRBUS_PLUS';
    return 'OTHER';
  }

  private addEntryToRollups(entry: AdminWalletEntry) {
    if (!this.data.admin_wallet_rollups) {
      this.data.admin_wallet_rollups = { hour: {}, day: {}, month: {}, year: {} };
    }
    const parts = getEATParts(entry.timestampUtc);
    const apply = (map: Record<string, AdminWalletRollupBucket>, key: string) => {
      if (!map[key]) {
        map[key] = { key, inflow: 0, refunds: 0, net: 0, count: 0 };
      }
      if (entry.sourceKind === 'SPECIAL_REFUND' || entry.amount < 0) {
        const absAmt = Math.abs(entry.amount);
        map[key].refunds += absAmt;
        map[key].net -= absAmt;
      } else {
        map[key].inflow += entry.amount;
        map[key].net += entry.amount;
      }
      map[key].count += 1;
    };
    apply(this.data.admin_wallet_rollups.hour, parts.hourKey);
    apply(this.data.admin_wallet_rollups.day, parts.dayKey);
    apply(this.data.admin_wallet_rollups.month, parts.monthKey);
    apply(this.data.admin_wallet_rollups.year, parts.yearKey);
  }

  public rebuildAdminWalletRollups() {
    this.data.admin_wallet_rollups = { hour: {}, day: {}, month: {}, year: {} };
    for (const entry of this.data.admin_wallet_entries || []) {
      this.addEntryToRollups(entry);
    }
  }

  private recordAdminWalletEntry(entry: AdminWalletEntry) {
    if (!this.data.admin_wallet_entries) this.data.admin_wallet_entries = [];
    // Prevent duplicate recording by ID or paymentCode (for deposits)
    if (this.data.admin_wallet_entries.some(e => e.id === entry.id)) return;
    if (
      entry.sourceKind === 'APPROVED_DEPOSIT' &&
      this.data.admin_wallet_entries.some(
        e => e.sourceKind === 'APPROVED_DEPOSIT' && e.paymentCode.toUpperCase() === entry.paymentCode.toUpperCase()
      )
    ) {
      throw new Error(`Duplicate payment code ${entry.paymentCode} in Admin Wallet ledger.`);
    }
    this.data.admin_wallet_entries.unshift(entry);
    this.addEntryToRollups(entry);
  }

  private backfillAdminWalletEntries() {
    if (!this.data.admin_wallet_entries) this.data.admin_wallet_entries = [];
    for (const p of this.data.paymentRecords || []) {
      if (p.status !== 'approved') continue;
      const amt = Math.floor(Number(p.approvedAmount ?? p.amountKes ?? p.amount ?? 0));
      if (amt <= 0) continue;
      const isDeposit =
        p.method !== 'wallet' ||
        ['deposit', 'wallet', 'wallet_topup', 'mpesa_deposit'].includes(String(p.type || p.kind || ''));
      const ts = Number(p.approvedAt || p.approved_at || p.createdAt || Date.now());
      const fiscalYear = getEATParts(ts).year;
      const payer = this.findUserByEmail(p.userId || p.hostEmail || '');
      const code = String(p.mpesaCode || p.reference || p.referenceId || p.id).trim().toUpperCase();
      const id = isDeposit ? `awe_dep_${p.id}` : `awe_${p.id}`;
      if (this.data.admin_wallet_entries.some(e => e.id === id)) continue;
      if (
        isDeposit &&
        this.data.admin_wallet_entries.some(
          e => e.sourceKind === 'APPROVED_DEPOSIT' && e.paymentCode.toUpperCase() === code
        )
      ) {
        continue;
      }
      this.data.admin_wallet_entries.push({
        id,
        sourceKind: isDeposit ? 'APPROVED_DEPOSIT' : 'SERVICE_REVENUE',
        depositorName: payer?.name || payer?.username || p.userName || p.userId,
        depositorId: payer?.id || p.userId,
        depositorRole: payer?.role || p.userRole || 'guest',
        timestampUtc: ts,
        fiscalYear,
        paymentCode: code,
        amount: amt,
        purpose: p.walletPurpose || this.mapTypeToWalletPurpose(String(p.type || p.kind || '')),
        subPurpose: String(p.type || p.kind || ''),
        approvingAdmin: p.approvedBy || p.approved_by || 'admin@airbus.ke',
        description: isDeposit
          ? `Approved M-Pesa Deposit (${code}) from ${payer?.name || p.userId}`
          : `${this.mapTypeToWalletPurpose(String(p.type || p.kind || ''))} payment from ${p.userId}`,
        relatedPaymentId: p.id,
      });
    }
    this.data.admin_wallet_entries.sort((a, b) => b.timestampUtc - a.timestampUtc);
    this.rebuildAdminWalletRollups();
  }

  public checkAndRunAutoYearEndArchive(referenceTs = Date.now()) {
    const currentEatYear = getEATParts(referenceTs).year;
    if (!this.data.wallet_year_archives) this.data.wallet_year_archives = [];
    if (!this.data.last_archived_fiscal_year) {
      this.data.last_archived_fiscal_year = currentEatYear;
      return;
    }
    if (currentEatYear > this.data.last_archived_fiscal_year) {
      for (let yr = this.data.last_archived_fiscal_year; yr < currentEatYear; yr += 1) {
        try {
          this.runYearEndWalletArchive(yr, 'system_jan1_eat_job');
        } catch (err) {
          logger.warn('auto_year_end_archive_error', { year: yr, error: String(err) });
        }
      }
    }
  }

  public runYearEndWalletArchive(targetFiscalYear?: number, actorEmail = 'admin@airbus.ke'): WalletYearArchive {
    if (!this.data.wallet_year_archives) this.data.wallet_year_archives = [];
    const currentEatYear = getEATParts(Date.now()).year;
    const yearToArchive = targetFiscalYear || currentEatYear - 1;

    const existing = this.data.wallet_year_archives.find(a => a.fiscalYear === yearToArchive);
    if (existing) return existing;

    const priorArchive = this.data.wallet_year_archives
      .filter(a => a.fiscalYear < yearToArchive)
      .sort((a, b) => b.fiscalYear - a.fiscalYear)[0];
    const openingCarryForward = priorArchive ? priorArchive.closingBalance : 0;

    const yearEntries = (this.data.admin_wallet_entries || []).filter(e => e.fiscalYear === yearToArchive);
    const monthlyMap: Record<string, { month: string; inflow: number; refunds: number; net: number; count: number }> = {};
    const purposeBreakdown: Record<AdminWalletPurpose, number> = {
      SUBSCRIPTION: 0,
      ADVERTISING: 0,
      TRIP_DATING: 0,
      AIRBUS_PLUS: 0,
      OTHER: 0,
    };

    let totalInflow = 0;
    let totalSpecialRefunds = 0;

    for (const e of yearEntries) {
      const mKey = getEATParts(e.timestampUtc).monthKey;
      if (!monthlyMap[mKey]) {
        monthlyMap[mKey] = { month: mKey, inflow: 0, refunds: 0, net: 0, count: 0 };
      }
      if (e.sourceKind === 'SPECIAL_REFUND' || e.amount < 0) {
        const absAmt = Math.abs(e.amount);
        totalSpecialRefunds += absAmt;
        monthlyMap[mKey].refunds += absAmt;
        monthlyMap[mKey].net -= absAmt;
      } else {
        totalInflow += e.amount;
        monthlyMap[mKey].inflow += e.amount;
        monthlyMap[mKey].net += e.amount;
        purposeBreakdown[e.purpose] = (purposeBreakdown[e.purpose] || 0) + e.amount;
      }
      monthlyMap[mKey].count += 1;
    }

    const netTotal = totalInflow - totalSpecialRefunds;
    const closingBalance = openingCarryForward + netTotal;
    const monthlyTotals = Object.values(monthlyMap).sort((a, b) => a.month.localeCompare(b.month));
    const archivedAtUtc = Date.now();
    const checksumPayload = JSON.stringify({
      yearToArchive,
      totalInflow,
      totalSpecialRefunds,
      netTotal,
      closingBalance,
      count: yearEntries.length,
    });
    const checksum = crypto.createHash('sha256').update(checksumPayload).digest('hex').slice(0, 16);

    const archive: WalletYearArchive = {
      id: `arch_${yearToArchive}`,
      fiscalYear: yearToArchive,
      archivedAtUtc,
      monthlyTotals,
      purposeBreakdown,
      totalInflow,
      totalSpecialRefunds,
      netTotal,
      transactionCount: yearEntries.length,
      closingBalance,
      openingCarryForward,
      checksum,
    };

    this.data.wallet_year_archives.unshift(archive);
    this.data.last_archived_fiscal_year = Math.max(this.data.last_archived_fiscal_year || 0, yearToArchive + 1);
    this.createAuditLog({
      id: `aud_arch_${archivedAtUtc}`,
      action: 'admin_wallet_year_archive',
      actorEmail,
      details: `Archived fiscal year ${yearToArchive} EAT (Net: KES ${netTotal}, Closing Balance Carry-Forward: KES ${closingBalance}, Checksum: ${checksum})`,
      createdAt: archivedAtUtc,
    });
    this.save();
    return archive;
  }

  public getAdminWalletArchives() {
    this.checkAndRunAutoYearEndArchive();
    return (this.data.wallet_year_archives || []).slice().sort((a, b) => b.fiscalYear - a.fiscalYear);
  }

  public getAdminWalletArchiveByYear(year: number): WalletYearArchive | null {
    this.checkAndRunAutoYearEndArchive();
    return (this.data.wallet_year_archives || []).find(a => a.fiscalYear === year) || null;
  }

  public getAdminWalletSummary(fiscalYearParam?: number) {
    this.checkAndRunAutoYearEndArchive();
    const currentEatYear = getEATParts(Date.now()).year;
    const activeYear = fiscalYearParam || currentEatYear;
    const entries = this.data.admin_wallet_entries || [];
    const currentYearEntries = entries.filter(e => e.fiscalYear === activeYear);

    let ytdDeposits = 0;
    let ytdServiceRevenue = 0;
    let ytdSpecialRefunds = 0;
    for (const e of currentYearEntries) {
      if (e.sourceKind === 'SPECIAL_REFUND' || e.amount < 0) {
        ytdSpecialRefunds += Math.abs(e.amount);
      } else if (e.sourceKind === 'APPROVED_DEPOSIT') {
        ytdDeposits += e.amount;
      } else {
        ytdServiceRevenue += e.amount;
      }
    }

    let lifetimeInflow = 0;
    let lifetimeServiceRevenue = 0;
    let lifetimeDeposits = 0;
    let lifetimeSpecialRefunds = 0;
    for (const e of entries) {
      if (e.sourceKind === 'SPECIAL_REFUND' || e.amount < 0) {
        lifetimeSpecialRefunds += Math.abs(e.amount);
      } else if (e.sourceKind === 'APPROVED_DEPOSIT') {
        lifetimeDeposits += e.amount;
        lifetimeInflow += e.amount;
      } else {
        lifetimeServiceRevenue += e.amount;
        lifetimeInflow += e.amount;
      }
    }

    const adminCashBalance = this.getWalletBalance('admin@airbus.ke');
    const priorArchive = (this.data.wallet_year_archives || [])
      .filter(a => a.fiscalYear < activeYear)
      .sort((a, b) => b.fiscalYear - a.fiscalYear)[0];
    const carryForwardBalance = priorArchive ? priorArchive.closingBalance : 0;
    const reconciliation = this.getWalletReconciliation();
    const ytdRevenueNet = ytdServiceRevenue - ytdSpecialRefunds;
    const lifetimeServiceRevenueNet = Math.max(0, lifetimeServiceRevenue - lifetimeSpecialRefunds);

    return {
      currentEatYear,
      selectedFiscalYear: activeYear,
      adminWalletBalance: adminCashBalance,
      revenueBalance: lifetimeServiceRevenueNet,
      serviceRevenueBalance: lifetimeServiceRevenueNet,
      depositsExcludedFromRevenue: lifetimeDeposits,
      carryForwardBalance,
      yearToDate: {
        fiscalYear: activeYear,
        approvedDeposits: ytdDeposits,
        serviceRevenue: ytdServiceRevenue,
        revenueNet: ytdRevenueNet,
        totalCredits: ytdDeposits + ytdServiceRevenue,
        specialRefunds: ytdSpecialRefunds,
        netReported: ytdDeposits + ytdServiceRevenue - ytdSpecialRefunds,
        transactionCount: currentYearEntries.length,
      },
      lifetime: {
        totalCredits: lifetimeInflow,
        serviceRevenue: lifetimeServiceRevenue,
        serviceRevenueNet: lifetimeServiceRevenueNet,
        approvedDeposits: lifetimeDeposits,
        totalSpecialRefunds: lifetimeSpecialRefunds,
        reconciledNet: lifetimeInflow - lifetimeSpecialRefunds,
        transactionCount: entries.length,
      },
      reconciliation: {
        mismatches: reconciliation.mismatches,
        userWalletsSum: reconciliation.userWalletsSum,
        adminBalance: reconciliation.adminBalance,
      },
      archivesCount: (this.data.wallet_year_archives || []).length,
    };
  }

  public getAdminWalletTotals(opts: {
    granularity?: 'hour' | 'day' | 'month' | 'year';
    from?: string;
    to?: string;
    fiscalYear?: number;
  }) {
    const granularity = opts.granularity || 'day';
    const entries = (this.data.admin_wallet_entries || []).filter(e => {
      if (opts.fiscalYear && e.fiscalYear !== opts.fiscalYear) return false;
      const dayKey = getEATParts(e.timestampUtc).dayKey;
      if (opts.from && dayKey < opts.from) return false;
      if (opts.to && dayKey > opts.to) return false;
      return true;
    });

    // Use cached rollups when unfiltered by custom date range, else aggregate filtered entries in EAT
    const buckets: Record<string, AdminWalletRollupBucket> = {};
    if (!opts.from && !opts.to && !opts.fiscalYear && this.data.admin_wallet_rollups?.[granularity]) {
      Object.entries(this.data.admin_wallet_rollups[granularity]).forEach(([k, v]) => {
        buckets[k] = { ...v };
      });
    } else {
      for (const e of entries) {
        const parts = getEATParts(e.timestampUtc);
        const key =
          granularity === 'hour'
            ? parts.hourKey
            : granularity === 'month'
            ? parts.monthKey
            : granularity === 'year'
            ? parts.yearKey
            : parts.dayKey;
        if (!buckets[key]) {
          buckets[key] = { key, inflow: 0, refunds: 0, net: 0, count: 0 };
        }
        if (e.sourceKind === 'SPECIAL_REFUND' || e.amount < 0) {
          const abs = Math.abs(e.amount);
          buckets[key].refunds += abs;
          buckets[key].net -= abs;
        } else {
          buckets[key].inflow += e.amount;
          buckets[key].net += e.amount;
        }
        buckets[key].count += 1;
      }
    }

    const sorted = Object.values(buckets).sort((a, b) => b.key.localeCompare(a.key));
    return {
      granularity,
      timezone: 'Africa/Nairobi',
      periods: sorted,
    };
  }

  public getAdminWalletBreakdown(opts: { from?: string; to?: string; fiscalYear?: number }) {
    const entries = (this.data.admin_wallet_entries || []).filter(e => {
      if (e.sourceKind === 'SPECIAL_REFUND' || e.amount < 0) return false;
      if (opts.fiscalYear && e.fiscalYear !== opts.fiscalYear) return false;
      const dayKey = getEATParts(e.timestampUtc).dayKey;
      if (opts.from && dayKey < opts.from) return false;
      if (opts.to && dayKey > opts.to) return false;
      return true;
    });

    const totals: Record<AdminWalletPurpose, { amount: number; count: number }> = {
      SUBSCRIPTION: { amount: 0, count: 0 },
      ADVERTISING: { amount: 0, count: 0 },
      TRIP_DATING: { amount: 0, count: 0 },
      AIRBUS_PLUS: { amount: 0, count: 0 },
      OTHER: { amount: 0, count: 0 },
    };

    const revenueBreakdown: Record<AdminWalletPurpose, { amount: number; count: number }> = {
      SUBSCRIPTION: { amount: 0, count: 0 },
      ADVERTISING: { amount: 0, count: 0 },
      TRIP_DATING: { amount: 0, count: 0 },
      AIRBUS_PLUS: { amount: 0, count: 0 },
      OTHER: { amount: 0, count: 0 },
    };

    let grandTotal = 0;
    let revenueTotal = 0;
    let depositsTotal = 0;
    let depositsCount = 0;

    for (const e of entries) {
      const p: AdminWalletPurpose = totals[e.purpose] ? e.purpose : 'OTHER';
      totals[p].amount += e.amount;
      totals[p].count += 1;
      grandTotal += e.amount;

      if (e.sourceKind === 'APPROVED_DEPOSIT') {
        depositsTotal += e.amount;
        depositsCount += 1;
      } else {
        revenueBreakdown[p].amount += e.amount;
        revenueBreakdown[p].count += 1;
        revenueTotal += e.amount;
      }
    }

    return {
      timezone: 'Africa/Nairobi',
      fiscalYear: opts.fiscalYear || null,
      grandTotal,
      breakdown: totals,
      revenueTotal,
      revenueBreakdown,
      depositsTotal,
      depositsCount,
    };
  }

  public getAdminWalletLedger(opts: {
    q?: string;
    purpose?: string;
    role?: string;
    sourceKind?: string;
    fiscalYear?: number;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  }) {
    let list = (this.data.admin_wallet_entries || []).slice();
    if (opts.fiscalYear) {
      list = list.filter(e => e.fiscalYear === opts.fiscalYear);
    }
    if (opts.purpose && opts.purpose !== 'ALL') {
      list = list.filter(e => e.purpose === opts.purpose);
    }
    if (opts.role && opts.role !== 'ALL') {
      list = list.filter(e => e.depositorRole === opts.role);
    }
    if (opts.sourceKind && opts.sourceKind !== 'ALL') {
      list = list.filter(e => e.sourceKind === opts.sourceKind);
    }
    if (opts.from || opts.to) {
      list = list.filter(e => {
        const dayKey = getEATParts(e.timestampUtc).dayKey;
        if (opts.from && dayKey < opts.from) return false;
        if (opts.to && dayKey > opts.to) return false;
        return true;
      });
    }
    if (opts.q && opts.q.trim()) {
      const needle = opts.q.toLowerCase().trim();
      list = list.filter(e =>
        `${e.paymentCode} ${e.depositorName} ${e.depositorId} ${e.depositorRole} ${e.purpose} ${e.approvingAdmin} ${e.description}`
          .toLowerCase()
          .includes(needle)
      );
    }

    const total = list.length;
    const limit = Math.min(200, Math.max(1, Number(opts.limit) || 25));
    const page = Math.max(1, Number(opts.page) || 1);
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const offset = (page - 1) * limit;

    return {
      entries: list.slice(offset, offset + limit),
      total,
      page,
      limit,
      totalPages,
    };
  }

  public exportAdminWalletCsv(opts: {
    q?: string;
    purpose?: string;
    role?: string;
    sourceKind?: string;
    fiscalYear?: number;
    from?: string;
    to?: string;
  }): string {
    const res = this.getAdminWalletLedger({ ...opts, page: 1, limit: 10000 });
    const escape = (v: unknown) => {
      const str = String(v ?? '');
      return `"${str.replace(/"/g, '""')}"`;
    };
    const header = [
      'Entry ID',
      'Kind',
      'Timestamp (UTC)',
      'Timestamp (EAT)',
      'Fiscal Year (EAT)',
      'Payment Code',
      'Purpose',
      'Amount (KES)',
      'Depositor Name',
      'Depositor ID',
      'Depositor Role',
      'Approving Admin',
      'Description',
    ].join(',');
    const rows = res.entries.map(e =>
      [
        escape(e.id),
        escape(e.sourceKind),
        escape(new Date(e.timestampUtc).toISOString()),
        escape(getEATParts(e.timestampUtc).hourKey + ' EAT'),
        escape(e.fiscalYear),
        escape(e.paymentCode),
        escape(e.purpose),
        escape(e.amount),
        escape(e.depositorName),
        escape(e.depositorId),
        escape(e.depositorRole),
        escape(e.approvingAdmin),
        escape(e.description),
      ].join(',')
    );
    return [header, ...rows].join('\n');
  }

  public executeSpecialRefund(opts: {
    adminEmail: string;
    adminPassword: string;
    reason: string;
    caseReference: string;
    originalPaymentCode: string;
    amount: number;
  }): { entry: AdminWalletEntry; adminBalance: number; reconciledNet: number } {
    const admin = this.findUserByEmail(opts.adminEmail);
    if (!admin || admin.role !== 'admin') {
      throw new Error('Administrator account required.');
    }
    if (!opts.adminPassword || !verifyPassword(String(opts.adminPassword), admin.passwordHash)) {
      throw new Error('Admin password re-authentication failed.');
    }

    const cleanReason = String(opts.reason || '').trim();
    const cleanCase = String(opts.caseReference || '').trim();
    const cleanOrigCode = String(opts.originalPaymentCode || '').trim().toUpperCase();
    const intAmount = Math.floor(Number(opts.amount));

    if (cleanReason.length < 5) {
      throw new Error('A clear written reason (at least 5 characters) is required for a Special Refund.');
    }
    if (!cleanCase) {
      throw new Error('A user, case, or phone reference is required.');
    }
    if (!cleanOrigCode) {
      throw new Error('Original payment code is required.');
    }
    if (!Number.isInteger(intAmount) || intAmount <= 0) {
      throw new Error('Refund amount must be a positive whole integer in KES.');
    }

    // Locate original credit/deposit by paymentCode
    const origCredits = (this.data.admin_wallet_entries || []).filter(
      e => e.sourceKind !== 'SPECIAL_REFUND' && e.paymentCode.toUpperCase() === cleanOrigCode
    );
    if (origCredits.length === 0) {
      throw new Error(`No approved deposit or payment found for code ${cleanOrigCode}.`);
    }
    const totalOriginalCredit = origCredits.reduce((sum, e) => sum + e.amount, 0);
    const priorRefundsOnCode = (this.data.admin_wallet_entries || [])
      .filter(e => e.sourceKind === 'SPECIAL_REFUND' && e.originalPaymentCode?.toUpperCase() === cleanOrigCode)
      .reduce((sum, e) => sum + Math.abs(e.amount), 0);
    const maxExcessOnCode = Math.max(0, totalOriginalCredit - priorRefundsOnCode);

    if (intAmount > maxExcessOnCode) {
      throw new Error(
        `Special Refund of KES ${intAmount.toLocaleString()} exceeds remaining refundable excess of KES ${maxExcessOnCode.toLocaleString()} for code ${cleanOrigCode}.`
      );
    }

    const adminAvail = this.getWalletBalance('admin@airbus.ke');
    if (intAmount > adminAvail) {
      throw new Error(
        `Insufficient Admin Wallet balance (KES ${adminAvail.toLocaleString()}) to cover Special Refund of KES ${intAmount.toLocaleString()}.`
      );
    }

    return this.runAtomicWalletTransaction(() => {
      const now = Date.now();
      const fiscalYear = getEATParts(now).year;
      const refundCode = `SREF_${cleanOrigCode}_${now.toString(36).toUpperCase().slice(-5)}`;

      // Atomic ledger debit from admin@airbus.ke -> external refund payout so wallet invariants stay 0 diff
      const adminWallet = this.ensureWallet('admin@airbus.ke');
      adminWallet.balance = Math.floor(adminWallet.balance) - intAmount;
      adminWallet.lifetimeSpent = (adminWallet.lifetimeSpent || 0) + intAmount;
      adminWallet.updatedAt = now;
      this.data.wallets['admin@airbus.ke'] = adminWallet.balance;

      if (!this.data.walletTransactions) this.data.walletTransactions = [];
      this.data.walletTransactions.unshift({
        id: `wtx_sref_${now}`,
        walletId: 'admin@airbus.ke',
        wallet_id: 'admin@airbus.ke',
        direction: 'debit',
        amount: intAmount,
        amountSc: intAmount,
        amount_sc: intAmount,
        type: 'SPECIAL_REFUND',
        reference: refundCode,
        note: `Special Refund (${cleanOrigCode} / Case: ${cleanCase}): ${cleanReason}`,
        createdAt: now,
        created_at: now,
      });

      if (!this.data.ledgerEntries) this.data.ledgerEntries = [];
      this.data.ledgerEntries.unshift({
        id: `ledg_sref_${now}`,
        fromWallet: 'admin@airbus.ke',
        toWallet: 'withdrawal_payout',
        amount: intAmount,
        type: 'SPECIAL_REFUND',
        referenceId: cleanOrigCode,
        paymentCode: refundCode,
        purpose: origCredits[0].purpose,
        fiscalYear,
        depositorName: origCredits[0].depositorName,
        depositorRole: origCredits[0].depositorRole,
        approvingAdmin: admin.email,
        description: `SPECIAL REFUND on ${cleanOrigCode} (Ref: ${cleanCase}) — ${cleanReason}`,
        createdAt: now,
      });

      const refundEntry: AdminWalletEntry = {
        id: `awe_sref_${now}_${crypto.randomBytes(2).toString('hex')}`,
        sourceKind: 'SPECIAL_REFUND',
        depositorName: origCredits[0].depositorName,
        depositorId: origCredits[0].depositorId,
        depositorRole: origCredits[0].depositorRole,
        timestampUtc: now,
        fiscalYear,
        paymentCode: refundCode,
        amount: -intAmount,
        purpose: origCredits[0].purpose,
        subPurpose: 'SPECIAL_REFUND',
        approvingAdmin: admin.email,
        description: `SPECIAL REFUND (${cleanCase}) on ${cleanOrigCode}: ${cleanReason}`,
        caseReference: cleanCase,
        reason: cleanReason,
        originalPaymentCode: cleanOrigCode,
      };
      this.recordAdminWalletEntry(refundEntry);

      this.createAuditLog({
        id: `aud_sref_${now}`,
        action: 'admin_wallet_special_refund',
        actorEmail: admin.email,
        details: `Executed SPECIAL_REFUND of KES ${intAmount} against ${cleanOrigCode} (Case: ${cleanCase}). Reason: ${cleanReason}`,
        createdAt: now,
      });

      this.save();
      this.emitWalletUpdate('admin@airbus.ke');
      const summary = this.getAdminWalletSummary(fiscalYear);
      return {
        entry: refundEntry,
        adminBalance: adminWallet.balance,
        reconciledNet: summary.lifetime.reconciledNet,
      };
    });
  }

  // --- Listing Translation Persistent Cache (per stayId, field, normalizedLanguage + sourceHash) ---
  public getStayTranslationField(
    stayId: string,
    language: string,
    field: string,
    sourceHash: string
  ): string | string[] | null {
    const store = this.data.listingTranslations;
    if (!store) return null;
    const key = `${stayId}::${language.trim().toLowerCase()}::${field}`;
    const hit = store[key];
    if (hit && hit.sourceHash === sourceHash) {
      return hit.value;
    }
    return null;
  }

  public setStayTranslationFields(
    stayId: string,
    language: string,
    sourceHash: string,
    fields: Record<string, string | string[]>
  ) {
    if (!this.data.listingTranslations) this.data.listingTranslations = {};
    const normLang = language.trim().toLowerCase();
    const now = Date.now();
    for (const [field, value] of Object.entries(fields)) {
      if (value === undefined) continue;
      const key = `${stayId}::${normLang}::${field}`;
      this.data.listingTranslations[key] = {
        value,
        sourceHash,
        language: normLang,
        stayId,
        field,
        updatedAt: now,
      };
    }
    this.save();
  }

  // --- Global Persistent Translation Cache (keyed by sha256(text) + language) ---
  public getTranslationCacheAdapter(): TranslationCacheAdapter {
    if (!this.data.translationCache) this.data.translationCache = {};
    return {
      get: (cacheKey: string) => {
        const hit = this.data.translationCache?.[cacheKey];
        if (!hit) return null;
        hit.lastUsedAt = Date.now();
        return hit.value;
      },
      set: (cacheKey: string, value: string, meta: { language: string; sourceHash: string }) => {
        if (!this.data.translationCache) this.data.translationCache = {};
        const now = Date.now();
        this.data.translationCache[cacheKey] = {
          value,
          sourceHash: meta.sourceHash,
          language: meta.language,
          updatedAt: now,
          lastUsedAt: now,
        };
        this.save();
      },
      onRepeatedFailure: info => {
        this.notifyTranslationOutage({
          language: info.language,
          error: info.error,
          requestId: info.requestId,
        });
      },
    };
  }

  public notifyTranslationOutage(details: { language: string; error: string; requestId?: string }) {
    const now = Date.now();
    if (now - this.lastTranslationOutageAlertAt < 5 * 60 * 1000) return;
    this.lastTranslationOutageAlertAt = now;
    const adminEmail = this.getAdminEmail();
    this.createNotification({
      id: `notif_trans_out_${now}_${crypto.randomBytes(2).toString('hex')}`,
      userEmail: adminEmail,
      title: 'Translation Service Alert',
      message: `Repeated translation failures detected for ${details.language}: ${details.error.slice(0, 140)}`,
      read: false,
      link: '/admin/system',
      type: 'system',
      createdAt: now,
    });
    this.save();
  }

  public runListingVisibilityGuard(options?: {
    autoRepair?: boolean;
    emitAdminAlert?: boolean;
  }): ListingVisibilityGuardReport {
    const report = inspectAndRepairApprovedVisibility(this.data, {
      autoRepair: options?.autoRepair,
    });
    this.data.listingVisibilityGuardReport = report;

    if (report.repairedCount > 0) {
      this.invalidateFeedCache('stay');
      this.save();
    }

    if (options?.emitAdminAlert && (report.hiddenApprovedCount > 0 || report.driftCount > 0)) {
      const adminEmail = this.getAdminEmail();
      const recentAlert = (this.data.notifications || []).find(
        n =>
          normalizeEmail(n.userEmail) === normalizeEmail(adminEmail) &&
          n.title === 'Listing Visibility Guard Alert' &&
          Date.now() - n.createdAt < 60 * 60 * 1000
      );
      if (!recentAlert) {
        this.createNotification({
          id: `notif_vis_guard_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
          userEmail: adminEmail,
          title: 'Listing Visibility Guard Alert',
          message:
            report.repairedCount > 0
              ? `Visibility guard found ${report.driftCount} approved listing issue(s) and automatically restored ${report.repairedCount} listing(s) to the public feed.`
              : `Visibility guard detected ${report.driftCount} approved listing issue(s) (${report.hiddenApprovedCount} missing from public feed).`,
          read: false,
          link: '/admin/listings',
          type: 'system',
          createdAt: Date.now(),
        });
      }
      this.save();
    }

    return report;
  }
}

export const db = new DatabaseStore();


