import React, { useState, useEffect, useRef } from 'react';
import {
  Stay,
  StayTranslationFields,
  Booking,
  Review,
  User,
  Currency,
  CURRENCY_RATES,
  VideoComment,
  AdRequest,
  ShortIntentType,
  ChatThread,
} from '../types';
import { ListingMediaViewer } from './ListingMediaViewer';
import { BookingStatusTracker } from './BookingStatusTracker';
import { AMENITY_GROUPS } from '../constants';
import {
  X,
  Star,
  MapPin,
  Calendar,
  Users,
  ShieldCheck,
  CheckCircle2,
  Heart,
  Share2,
  Flag,
  MessageSquare,
  BadgeDollarSign,
  PhoneCall,
  ExternalLink,
  Volume2,
  VolumeX,
  Play,
  Pause,
  ArrowLeft,
  Eye,
  ThumbsUp,
  UserPlus,
  UserCheck,
  Sparkles,
  Send,
  CornerDownRight,
  Youtube,
  Tv,
  Image as ImageIcon,
  TrendingUp,
  Megaphone,
  Gift,
  ChevronRight,
  ArrowRight,
  Music,
  Mic,
  Languages,
  RotateCcw,
  Loader2,
} from 'lucide-react';
import { api } from '../api';
import { PriceTrendCard } from './PriceTrendCard';
import { AdvertModal } from './AdvertModal';
import { ViralityModal } from './ViralityModal';
import { ComplimentaryGiftsSelector } from './ComplimentaryGiftsSelector';
import { StayWeatherWidget } from './StayWeatherWidget';
import { formatCount } from '../utils/formatCount';
import { useTranslationContext, isLanguageRtl, isOriginalEnglish } from '../context/TranslationContext';
import {
  getListingDisplayPricing,
  calculateQuote,
  diffCalendarDays,
  addCalendarDays,
  getTodayDateOnly,
  PriceQuote,
} from '../shared/pricingEngine';


interface StayDetailModalProps {
  stay: Stay | null;
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  isSaved: boolean;
  onToggleSave: (stayId: string) => void;
  onBook: (bookingData: {
    stayId: string;
    checkIn: string;
    checkOut: string;
    guests: number;
    note?: string;
    paymentType?: 'full' | 'instalments';
    instalmentCount?: 2 | 3;
    instalmentSurcharge?: number;
    instalments?: any[];
    depositAcknowledged?: boolean;
    depositAmount?: number;
    selectedGifts?: string[];
    quoteId?: string;
    expectedTotal?: number;
  }) => Promise<Booking>;
  onChatHost: (stayId: string) => void;
  onNegotiate: (stayId: string) => void;
  onReplyOffer?: (
    threadId: string,
    action: 'accept' | 'decline' | 'withdraw',
    opts?: any
  ) => Promise<void>;
  onPostReview: (data: { stayId: string; rating: number; comment: string }) => Promise<void>;
  reviews: Review[];
  currency: Currency;
  relatedStays: Stay[];
  onSelectRelatedStay: (stayId: string) => void;
  onUpdateStay?: (stayId: string, updates: Partial<Stay>) => void;
  userWalletBalance?: number;
  onOpenTopup?: () => void;
  onOpenAuth?: () => void;
  onRefreshWallet?: () => void;
  showToast?: (msg: string) => void;
  initialIntent?: ShortIntentType | null;
  fromShort?: boolean;
  onBackToShort?: () => void;
  activeBooking?: Booking | null;
  activeThread?: ChatThread | null;
  initialCheckIn?: string;
  initialCheckOut?: string;
  onDatesChange?: (checkIn: string, checkOut: string) => void;
}

export const StayDetailModal: React.FC<StayDetailModalProps> = ({
  stay,
  isOpen,
  onClose,
  user,
  isSaved,
  onToggleSave,
  onBook,
  onChatHost,
  onNegotiate,
  onReplyOffer,
  onPostReview,
  reviews,
  currency,
  relatedStays,
  onSelectRelatedStay,
  onUpdateStay,
  userWalletBalance = 0,
  onOpenTopup,
  onOpenAuth,
  onRefreshWallet,
  showToast,
  initialIntent = null,
  fromShort = false,
  onBackToShort,
  activeBooking = null,
  activeThread = null,
  initialCheckIn,
  initialCheckOut,
  onDatesChange,
}) => {
  const todayStr = getTodayDateOnly();
  const minDefaultNights = Math.max(1, stay?.minNights || 1);
  const resolvedDefaultIn = initialCheckIn && diffCalendarDays(initialCheckIn, initialCheckOut) >= 1 ? initialCheckIn : todayStr;
  const resolvedDefaultOut =
    initialCheckOut && diffCalendarDays(resolvedDefaultIn, initialCheckOut) >= 1
      ? initialCheckOut
      : addCalendarDays(resolvedDefaultIn, minDefaultNights);

  const [checkIn, setCheckIn] = useState(resolvedDefaultIn);
  const [checkOut, setCheckOut] = useState(resolvedDefaultOut);
  const [guestCount, setGuestCount] = useState(stay?.guests ? Math.min(2, stay.guests) : 2);
  const [guestNote, setGuestNote] = useState('');
  const [bookingLoading, setBookingLoading] = useState(false);
  const [confirmedBooking, setConfirmedBooking] = useState<Booking | null>(null);
  const [checkoutStep, setCheckoutStep] = useState<'details' | 'payment' | 'confirmation'>('details');
  const [selectedGifts, setSelectedGifts] = useState<string[]>(
    stay?.welcomeGifts && stay.welcomeGifts.length > 0
      ? stay.welcomeGifts.slice(0, 3)
      : ['Kenyan Safari Kahawa & Fresh Ground AA Coffee Beans']
  );
  const [giftPickerOpen, setGiftPickerOpen] = useState(false);

  // Authoritative server quote + 409 price-change warning
  const [serverQuote, setServerQuote] = useState<(PriceQuote & { quoteId?: string; _key?: string }) | null>(null);
  const [quoteWarning, setQuoteWarning] = useState<string | null>(null);
  const [negActionLoading, setNegActionLoading] = useState(false);

  // Instalment & Deposit checkout states
  const [paymentType, setPaymentType] = useState<'full' | 'instalments'>('full');
  const [instalmentCount, setInstalmentCount] = useState<2 | 3>(2);
  const [instalmentConfirmed, setInstalmentConfirmed] = useState(false);
  const [depositConfirmed, setDepositConfirmed] = useState(false);

  // Review states
  const [ratingInput, setRatingInput] = useState(5);
  const [commentInput, setCommentInput] = useState('');
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewMsg, setReviewMsg] = useState<string | null>(null);

  // Video states
  const [isMuted, setIsMuted] = useState(true);
  const [isPlaying, setIsPlaying] = useState(true);
  const [mediaMode, setMediaMode] = useState<'video' | 'gallery'>('video');

  // Social metrics states (Local reactive for instant feedback)
  const isInitiallyLiked = Boolean(
    stay?.isLikedByViewer || (user && stay && (stay.likedByUserEmails || []).includes(user.email))
  );
  const isInitiallyFollowing = user && stay?.owner ? (stay.hostFollowedByUserEmails || []).includes(user.email) : false;

  const [liked, setLiked] = useState(isInitiallyLiked);
  const [likesCount, setLikesCount] = useState(stay?.likesCount || 0);
  const [isFollowing, setIsFollowing] = useState(isInitiallyFollowing);
  const [followerCount, setFollowerCount] = useState(stay?.hostFollowerCount || 12);
  const [viewsCount, setViewsCount] = useState(stay?.views || 0);

  // AirBus.AI Concierge & Translation State
  const [aiQuestion, setAiQuestion] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiAnswer, setAiAnswer] = useState<string | null>(null);
  const [translationLang, setTranslationLang] = useState<string>('English');
  const [customLangInput, setCustomLangInput] = useState<string>('');
  const [translatedFields, setTranslatedFields] = useState<StayTranslationFields | null>(null);
  const [translating, setTranslating] = useState<boolean>(false);
  const [translateError, setTranslateError] = useState<string | null>(null);
  const { targetLanguage: globalLanguage, showOriginal: globalShowOriginal } = useTranslationContext();

  // Followers list modal
  const [followersModalOpen, setFollowersModalOpen] = useState(false);
  const [followersList, setFollowersList] = useState<
    Array<{ followerEmail: string; name: string; username?: string; role?: string; followedAt: number }>
  >([]);
  const [loadingFollowers, setLoadingFollowers] = useState(false);

  // Comments State
  const [comments, setComments] = useState<VideoComment[]>(stay?.comments || []);
  const [newCommentText, setNewCommentText] = useState('');
  const [activeReplyId, setActiveReplyId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [postingComment, setPostingComment] = useState(false);

  // Ads & Virality Modals
  const [advertModalOpen, setAdvertModalOpen] = useState(false);
  const [viralityModalOpen, setViralityModalOpen] = useState(false);
  const [activeAds, setActiveAds] = useState<AdRequest[]>([]);

  const loadActiveAds = () => {
    if (stay?.id) {
      api
        .getAds({ stayId: stay.id, status: 'active' })
        .then(res => {
          const now = Date.now();
          const fresh = (res.ads || []).filter(ad => {
            const targetId = ad.stayId || ad.listingId;
            const endTs = ad.end_at ?? ad.expiresAt;
            return targetId === stay.id && (!endTs || endTs > now);
          });
          setActiveAds(fresh);
          onUpdateStay?.(stay.id, { activeAds: fresh });
        })
        .catch(() => {});
    }
  };

  useEffect(() => {
    loadActiveAds();
  }, [stay?.id]);

  // Auto-remove expired adverts immediately in the UI when their paid period ends
  useEffect(() => {
    if (activeAds.length === 0) return;
    const now = Date.now();
    const soonestEnd = activeAds
      .map(ad => ad.end_at ?? ad.expiresAt)
      .filter((t): t is number => typeof t === 'number' && t > now)
      .sort((a, b) => a - b)[0];
    if (!soonestEnd) return;
    const delayMs = Math.max(50, Math.min(2_147_483_647, soonestEnd - now + 100));
    const timer = window.setTimeout(() => {
      loadActiveAds();
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [activeAds, stay?.id]);

  // Record view on open
  useEffect(() => {
    if (stay?.id) {
      api.recordStayView(stay.id)
        .then(res => {
          if (res.views) {
            setViewsCount(res.views);
            onUpdateStay?.(stay.id, { views: res.views });
          }
        })
        .catch(() => {});
    }
  }, [stay?.id]);

  // Load real-time stats
  useEffect(() => {
    if (!stay?.id) return;
    api.getListingStats(stay.id)
      .then(res => {
        if (res) {
          setFollowerCount(res.followerCount ?? followerCount);
          setIsFollowing(res.isFollowing ?? isFollowing);
          setLikesCount(res.likesCount ?? likesCount);
          setLiked(res.isLiked ?? liked);
          setViewsCount(res.viewsCount ?? viewsCount);
        }
      })
      .catch(() => {});
  }, [stay?.id]);

  // Sync dates when caller provides search dates or stay changes
  useEffect(() => {
    if (!isOpen || !stay) return;
    const minNights = Math.max(1, stay.minNights || 1);
    if (initialCheckIn && initialCheckOut && diffCalendarDays(initialCheckIn, initialCheckOut) >= 1) {
      setCheckIn(initialCheckIn);
      setCheckOut(initialCheckOut);
    } else if (activeThread?.checkIn && activeThread?.checkOut && diffCalendarDays(activeThread.checkIn, activeThread.checkOut) >= 1) {
      setCheckIn(activeThread.checkIn);
      setCheckOut(activeThread.checkOut);
    } else if (diffCalendarDays(checkIn, checkOut) < 1) {
      setCheckIn(todayStr);
      setCheckOut(addCalendarDays(todayStr, minNights));
    }
    setQuoteWarning(null);
  }, [isOpen, stay?.id, initialCheckIn, initialCheckOut]);

  // Fetch authoritative server quote when stay, dates, paymentType, or negotiation state change
  useEffect(() => {
    if (!isOpen || !stay?.id) return;
    const n = diffCalendarDays(checkIn, checkOut);
    if (n < 1) return;
    let cancelled = false;
    const reqKey = `${stay.id}|${checkIn}|${checkOut}|${paymentType}|${instalmentCount}|${activeThread?.negotiation?.state || ''}|${activeThread?.negotiation?.agreedPricePerNight || ''}`;
    api
      .calculateQuote({
        stayId: stay.id,
        checkIn,
        checkOut,
        paymentType,
        instalmentCount,
      })
      .then(res => {
        if (cancelled || !res?.quote) return;
        setServerQuote({ ...res.quote, _key: reqKey });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    isOpen,
    stay?.id,
    stay?.price,
    stay?.blackFridayOptIn,
    stay?.blackFridayDiscountPercent,
    stay?.isEscapeOffer,
    stay?.escapeOfferPrice,
    checkIn,
    checkOut,
    paymentType,
    instalmentCount,
    user?.email,
    activeThread?.negotiation?.state,
    activeThread?.negotiation?.agreedPricePerNight,
    activeThread?.updatedAt,
  ]);

  // Sync state if stay changes
  useEffect(() => {
    if (stay) {
      setGuestCount(Math.min(2, stay.guests));
      setSelectedGifts(
        stay.welcomeGifts && stay.welcomeGifts.length > 0
          ? stay.welcomeGifts.slice(0, 3)
          : ['Kenyan Safari Kahawa & Fresh Ground AA Coffee Beans']
      );
      setComments(stay.comments || []);
      setLikesCount(stay.likesCount || 0);
      setFollowerCount(stay.hostFollowerCount || 12);
      setViewsCount(stay.views || 0);
      setLiked(Boolean(stay.isLikedByViewer || (user && (stay.likedByUserEmails || []).includes(user.email))));
      setIsFollowing(user && stay.owner ? (stay.hostFollowedByUserEmails || []).includes(user.email) : false);
      setTranslationLang('English');
      setCustomLangInput('');
      setTranslatedFields(null);
      setTranslateError(null);
      setConfirmedBooking(null);
      setCheckoutStep('details');
      setQuoteWarning(null);
    }
  }, [stay?.id, user?.email]);

  // Listen for live SSE engagement updates (views, likes, followers)
  useEffect(() => {
    if (!stay?.id) return;
    const ownerKey = (stay.ownerEmail || stay.owner || '').toLowerCase();
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent).detail;
      if (!detail) return;
      if ((detail.targetType === 'listing' || detail.targetType === 'stay') && detail.targetId === stay.id) {
        if (typeof detail.viewsCount === 'number') setViewsCount(detail.viewsCount);
        if (typeof detail.likesCount === 'number') setLikesCount(detail.likesCount);
      } else if (
        (detail.targetType === 'host' || detail.targetType === 'owner_follow') &&
        String(detail.targetId || '').toLowerCase() === ownerKey
      ) {
        if (typeof detail.followerCount === 'number') setFollowerCount(detail.followerCount);
      }
    };
    window.addEventListener('airbus:engagement-update', handler);
    return () => window.removeEventListener('airbus:engagement-update', handler);
  }, [stay?.id, stay?.ownerEmail, stay?.owner]);

  // Follow global language bar preference automatically when modal opens or language changes
  useEffect(() => {
    if (!isOpen || !stay) return;
    if (globalShowOriginal || isOriginalEnglish(globalLanguage)) {
      setTranslationLang('English');
      setTranslatedFields(null);
      setTranslateError(null);
      return;
    }
    let cancelled = false;
    setTranslating(true);
    setTranslateError(null);
    const pricingForLang = getListingDisplayPricing(stay, activeThread, { checkIn, checkOut });
    api
      .translateStay(stay.id, {
        targetLanguage: globalLanguage,
        priceText: `${currency} ${Math.round(pricingForLang.finalPricePerNight * (CURRENCY_RATES[currency] || 1)).toLocaleString()} / night`,
      })
      .then(res => {
        if (cancelled) return;
        setTranslationLang(res.language || globalLanguage);
        setTranslatedFields(res.isOriginal ? null : res.translated);
      })
      .catch(err => {
        if (cancelled) return;
        setTranslateError(err?.message || 'Translation temporarily unavailable.');
      })
      .finally(() => {
        if (!cancelled) setTranslating(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, stay?.id, globalLanguage, globalShowOriginal]);

  // Gold Host Optional Listing Audio state (ALWAYS starts paused on arrival; never autoplays with sound)
  const activeListingAudio =
    stay?.listingAudio && stay.listingAudio.active && stay.listingAudio.mode !== 'none' && !stay.listingAudioLocked
      ? stay.listingAudio
      : null;
  const [listingAudioPlaying, setListingAudioPlaying] = useState(false);
  const [listingAudioMuted, setListingAudioMuted] = useState<boolean>(() => {
    try {
      return localStorage.getItem('airbus_listing_audio_muted') === 'true';
    } catch {
      return false;
    }
  });
  const listingMusicRef = useRef<HTMLAudioElement | null>(null);
  const listingVoRef = useRef<HTMLAudioElement | null>(null);

  // Refs for Short-to-Listing deep-link intent targeting
  const bookingSectionRef = useRef<HTMLDivElement | null>(null);
  const checkInInputRef = useRef<HTMLInputElement | null>(null);
  const whatsappCtaRef = useRef<HTMLAnchorElement | null>(null);
  const [highlightedIntent, setHighlightedIntent] = useState<ShortIntentType | null>(null);

  // Sync Listing Audio play/pause & mute state; guarantee full stop when modal closes or stay changes
  useEffect(() => {
    const musicEl = listingMusicRef.current;
    const voEl = listingVoRef.current;

    if (!isOpen || !activeListingAudio) {
      musicEl?.pause();
      voEl?.pause();
      setListingAudioPlaying(false);
      return;
    }

    if (musicEl) {
      if (listingAudioPlaying && !listingAudioMuted && activeListingAudio.trackUrl && (activeListingAudio.musicVolume ?? 70) > 0) {
        if (musicEl.getAttribute('src') !== activeListingAudio.trackUrl) {
          musicEl.src = activeListingAudio.trackUrl;
        }
        const duckFactor = activeListingAudio.voiceOverUrl && activeListingAudio.autoDuckMusic ? 0.35 : 1;
        musicEl.volume = Math.min(1, Math.max(0, ((activeListingAudio.musicVolume ?? 70) / 100) * duckFactor));
        musicEl.play().catch(() => {});
      } else {
        musicEl.pause();
      }
    }

    if (voEl) {
      if (listingAudioPlaying && !listingAudioMuted && activeListingAudio.voiceOverUrl && (activeListingAudio.voiceOverVolume ?? 100) > 0) {
        if (voEl.getAttribute('src') !== activeListingAudio.voiceOverUrl) {
          voEl.src = activeListingAudio.voiceOverUrl;
        }
        voEl.volume = Math.min(1, Math.max(0, (activeListingAudio.voiceOverVolume ?? 100) / 100));
        voEl.play().catch(() => {});
      } else {
        voEl.pause();
      }
    }
  }, [isOpen, stay?.id, activeListingAudio?.id, activeListingAudio?.trackUrl, activeListingAudio?.voiceOverUrl, listingAudioPlaying, listingAudioMuted]);

  useEffect(() => {
    return () => {
      listingMusicRef.current?.pause();
      listingVoRef.current?.pause();
    };
  }, []);

  // Reset listing audio playback on stay switch or modal close
  useEffect(() => {
    setListingAudioPlaying(false);
  }, [stay?.id, isOpen]);

  // Execute Short-to-Listing deep-link intent once opened on the target listing
  useEffect(() => {
    if (!isOpen || !stay || !initialIntent) {
      setHighlightedIntent(null);
      return;
    }

    setHighlightedIntent(initialIntent);
    const timer = window.setTimeout(() => {
      if (initialIntent === 'availability') {
        setCheckoutStep('details');
        bookingSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        checkInInputRef.current?.focus();
      } else if (initialIntent === 'book') {
        setCheckoutStep('details');
        bookingSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else if (initialIntent === 'chat') {
        onChatHost(stay.id);
      } else if (initialIntent === 'negotiate') {
        onNegotiate(stay.id);
      } else if (initialIntent === 'whatsapp') {
        whatsappCtaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        whatsappCtaRef.current?.focus();
      }
    }, 120);

    return () => window.clearTimeout(timer);
  }, [isOpen, stay?.id, initialIntent]);

  if (!isOpen || !stay) return null;

  const formatMoney = (val: number) => {
    const rate = CURRENCY_RATES[currency] || 1;
    const converted = Math.round(val * rate);
    return `${currency} ${converted.toLocaleString()}`;
  };

  const isOwnerExpired = Boolean(stay.ownerSubscriptionExpired || stay.status === 'expired');
  const isPlusLocked = Boolean(stay.plusLocked);
  const bookingLocked = isOwnerExpired || isPlusLocked;

  // Shared authoritative pricing & calendar nights math
  const nights = diffCalendarDays(checkIn, checkOut);
  const effectiveNights = Math.max(1, nights);
  const displayPricing = getListingDisplayPricing(stay, activeThread, { checkIn, checkOut });
  const localQuote = calculateQuote({
    stay,
    checkIn,
    checkOut,
    nightsOverride: effectiveNights,
    activeNegotiation: activeThread,
    paymentType,
  });
  const expectedQuoteKey = `${stay.id}|${checkIn}|${checkOut}|${paymentType}|${instalmentCount}|${activeThread?.negotiation?.state || ''}|${activeThread?.negotiation?.agreedPricePerNight || ''}`;
  const activeQuote = serverQuote && serverQuote._key === expectedQuoteKey ? serverQuote : localQuote;

  const nightlyRate = activeQuote.finalPricePerNight;
  const subtotal = activeQuote.subtotal;
  const cleaningFee = activeQuote.cleaningFee;
  const baseTotal = activeQuote.baseTotal;
  const instalmentSurcharge = Math.round(baseTotal * 0.10);
  const totalWithSurcharge = baseTotal + instalmentSurcharge;
  const grandTotal = activeQuote.total;

  // Calculate instalment due dates and amounts
  const getInstalmentSchedule = () => {
    const checkInTime = new Date(checkIn).getTime();
    const nowTime = Date.now();
    const oneDayMs = 864e5;

    if (instalmentCount === 2) {
      const part1 = Math.round(totalWithSurcharge / 2);
      const part2 = totalWithSurcharge - part1;
      const due2Date = new Date(Math.max(nowTime + oneDayMs, checkInTime - oneDayMs)).toISOString().slice(0, 10);
      return [
        { number: 1, amount: part1, dueDate: 'Due upon reservation confirmation', label: '1st Instalment (50%)' },
        { number: 2, amount: part2, dueDate: `Due before check-in (${due2Date})`, label: '2nd Instalment (50%)' },
      ];
    } else {
      const part1 = Math.round(totalWithSurcharge / 3);
      const part2 = Math.round(totalWithSurcharge / 3);
      const part3 = totalWithSurcharge - (part1 + part2);
      const midTime = nowTime + Math.max(oneDayMs, (checkInTime - nowTime) / 2);
      const due2Date = new Date(midTime).toISOString().slice(0, 10);
      const due3Date = new Date(Math.max(midTime + oneDayMs, checkInTime - oneDayMs)).toISOString().slice(0, 10);
      return [
        { number: 1, amount: part1, dueDate: 'Due upon reservation confirmation', label: '1st Instalment (34%)' },
        { number: 2, amount: part2, dueDate: `Due midway before check-in (${due2Date})`, label: '2nd Instalment (33%)' },
        { number: 3, amount: part3, dueDate: `Due before check-in (${due3Date})`, label: '3rd Instalment (33%)' },
      ];
    }
  };

  // Handle like toggle with optimistic updates
  const handleToggleLike = async () => {
    if (!user) {
      window.dispatchEvent(new CustomEvent('airbus:require-auth', { detail: { returnStayId: stay.id } }));
      onOpenAuth?.();
      showToast?.('Please sign in to like this listing.');
      return;
    }
    const prevLiked = liked;
    const prevCount = likesCount;
    const newLiked = !prevLiked;
    const newCount = newLiked ? prevCount + 1 : Math.max(0, prevCount - 1);
    setLiked(newLiked);
    setLikesCount(newCount);

    try {
      const res = await api.toggleListingLike(stay.id);
      setLiked(res.isLiked);
      setLikesCount(res.likesCount);
      onUpdateStay?.(stay.id, { likesCount: res.likesCount, isLikedByViewer: res.isLiked });
    } catch (e: any) {
      setLiked(prevLiked);
      setLikesCount(prevCount);
      if (e?.status === 401) {
        window.dispatchEvent(new CustomEvent('airbus:require-auth', { detail: { returnStayId: stay.id } }));
        onOpenAuth?.();
      } else if (e?.message) {
        showToast?.(e.message);
      }
    }
  };

  // Handle follow toggle with optimistic updates
  const handleToggleFollow = async () => {
    if (!user) {
      onOpenAuth?.();
      showToast?.('Please sign in to follow this host.');
      return;
    }
    const hostEmail = stay.ownerEmail || stay.owner || 'host@airbus.ke';
    const prevFollowing = isFollowing;
    const prevCount = followerCount;
    const newFollowing = !prevFollowing;
    const newCount = newFollowing ? prevCount + 1 : Math.max(0, prevCount - 1);
    setIsFollowing(newFollowing);
    setFollowerCount(newCount);

    try {
      const res = await api.toggleFollow(hostEmail);
      setIsFollowing(res.isFollowing);
      setFollowerCount(res.followerCount);
      onUpdateStay?.(stay.id, { hostFollowerCount: res.followerCount });
    } catch (e: any) {
      setIsFollowing(prevFollowing);
      setFollowerCount(prevCount);
      if (e?.status === 401) {
        onOpenAuth?.();
      } else if (e?.message) {
        showToast?.(e.message);
      }
    }
  };

  const handleOpenFollowers = async () => {
    const hostEmail = stay.ownerEmail || stay.owner || '';
    if (!hostEmail) return;
    setFollowersModalOpen(true);
    setLoadingFollowers(true);
    try {
      const res = await api.getOwnerFollowers(hostEmail);
      setFollowersList(res.followers || []);
      if (typeof res.followerCount === 'number') setFollowerCount(res.followerCount);
    } catch {
      setFollowersList([]);
    } finally {
      setLoadingFollowers(false);
    }
  };

  // Ask AirBus.AI
  const handleAskAi = async (customPrompt?: string) => {
    const query = customPrompt || aiQuestion;
    if (!query.trim()) return;
    setAiLoading(true);
    setAiAnswer(null);

    try {
      const res = await api.askStayAi(stay.id, query);
      setAiAnswer(res.answer);
    } catch (err: any) {
      setAiAnswer('AirBus.AI: ' + (err.message || 'Unable to connect to concierge right now.'));
    } finally {
      setAiLoading(false);
    }
  };

  // airbus.ai Translate into ANY language
  const handleTranslateStay = async (requestedLang: string) => {
    if (!stay) return;
    const cleanLang = requestedLang.trim();
    if (!cleanLang) {
      setTranslateError('Please select or type any language to translate into.');
      return;
    }
    const lower = cleanLang.toLowerCase();
    if (lower === 'english' || lower === 'en') {
      setTranslationLang('English');
      setTranslatedFields(null);
      setTranslateError(null);
      return;
    }
    setTranslating(true);
    setTranslateError(null);
    try {
      const res = await api.translateStay(stay.id, {
        targetLanguage: cleanLang,
        priceText: `${formatMoney(nightlyRate)} / night`,
      });
      setTranslationLang(res.language || cleanLang);
      setTranslatedFields(res.isOriginal ? null : res.translated);
    } catch (err: any) {
      setTranslateError(err?.message || 'airbus.ai translation failed. Please try again.');
    } finally {
      setTranslating(false);
    }
  };

  // Add Comment
  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCommentText.trim()) return;
    setPostingComment(true);

    try {
      const res = await api.addStayComment(stay.id, newCommentText.trim());
      setComments(res.comments);
      setNewCommentText('');
      onUpdateStay?.(stay.id, { comments: res.comments });
    } catch (err: any) {
      alert(err.message || 'Could not post comment.');
    } finally {
      setPostingComment(false);
    }
  };

  // Add Nested Reply
  const handleAddReply = async (commentId: string) => {
    if (!replyText.trim()) return;
    try {
      const res = await api.addCommentReply(stay.id, commentId, replyText.trim());
      setComments(res.comments);
      setActiveReplyId(null);
      setReplyText('');
      onUpdateStay?.(stay.id, { comments: res.comments });
    } catch (err: any) {
      alert(err.message || 'Could not post reply.');
    }
  };

  const handleBookingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setQuoteWarning(null);
    if (isPlusLocked) {
      alert('AirBus Plus VVVIP membership is required to book this listing.');
      return;
    }
    if (isOwnerExpired) {
      alert('This listing is temporarily unavailable.');
      return;
    }
    if (!checkIn || !checkOut || nights < 1) {
      alert('Check-out date must be after check-in date.');
      return;
    }
    if (stay.depositRequired && !depositConfirmed) {
      alert('Please read and agree to the host deposit terms before booking.');
      return;
    }
    if (paymentType === 'instalments' && !instalmentConfirmed) {
      alert('Please confirm the 10% instalment premium agreement before booking.');
      return;
    }
    setBookingLoading(true);
    try {
      const b = await onBook({
        stayId: stay.id,
        checkIn,
        checkOut,
        guests: guestCount,
        note: guestNote,
        paymentType,
        instalmentCount: paymentType === 'instalments' ? instalmentCount : undefined,
        instalmentSurcharge: paymentType === 'instalments' ? instalmentSurcharge : 0,
        instalments: paymentType === 'instalments' ? getInstalmentSchedule() : undefined,
        depositAcknowledged: Boolean(stay.depositRequired),
        depositAmount: stay.depositRequired ? stay.depositAmount : undefined,
        selectedGifts,
        quoteId: activeQuote && 'quoteId' in activeQuote ? (activeQuote as any).quoteId : undefined,
        expectedTotal: grandTotal,
      });
      setConfirmedBooking(b);
      setCheckoutStep('confirmation');
    } catch (err: any) {
      if ((err?.code === 'PRICE_CHANGED' || err?.code === 'QUOTE_EXPIRED') && err?.updatedQuote) {
        setServerQuote({ ...err.updatedQuote, _key: expectedQuoteKey });
        setQuoteWarning(
          err.message ||
            `Price updated to ${stay.currency || 'KES'} ${Number(err.updatedQuote.total).toLocaleString()}. Please review the updated breakdown and confirm again.`
        );
      } else {
        setQuoteWarning(err?.message || 'Booking request failed.');
      }
    } finally {
      setBookingLoading(false);
    }
  };

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentInput.trim()) {
      alert('Please enter a review comment.');
      return;
    }
    setReviewLoading(true);
    setReviewMsg(null);
    try {
      await onPostReview({
        stayId: stay.id,
        rating: ratingInput,
        comment: commentInput.trim(),
      });
      setCommentInput('');
      setReviewMsg('Thank you! Your verified review has been posted.');
    } catch (err: any) {
      setReviewMsg(err.message || 'Error posting review.');
    } finally {
      setReviewLoading(false);
    }
  };

  const handleShare = async () => {
    const url = window.location.href;
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(url);
      alert('Stay link copied to clipboard!');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-200">
      <div className="relative w-full max-w-4xl bg-white dark:bg-[#15171e] text-stone-900 dark:text-stone-100 rounded-3xl overflow-hidden shadow-2xl border border-stone-200 dark:border-stone-800 my-auto">
        {/* Modal Top Header with Ubiquitous Go Back / Back to Short Button */}
        <div className="sticky top-0 z-30 bg-white/95 dark:bg-[#15171e]/95 backdrop-blur-md px-4 sm:px-6 py-3 border-b border-stone-100 dark:border-stone-800 flex items-center justify-between">
          <button
            onClick={() => {
              if (fromShort && onBackToShort) onBackToShort();
              else onClose();
            }}
            className="flex items-center gap-2 px-3 py-1.5 min-h-[44px] rounded-full bg-stone-100 dark:bg-stone-800 hover:bg-stone-200 dark:hover:bg-stone-700 text-stone-700 dark:text-stone-200 text-xs font-bold transition-all cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 text-[#e4002b]" />
            <span>{fromShort ? 'Back to Short' : 'Go Back'}</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              onClick={() => onToggleSave(stay.id)}
              className={`p-2 rounded-full border transition-all cursor-pointer ${
                isSaved
                  ? 'bg-[#e4002b] text-white border-[#e4002b]'
                  : 'border-stone-200 dark:border-stone-700 text-stone-500 hover:text-stone-900 dark:hover:text-white'
              }`}
              title={isSaved ? 'Saved to Wishlist' : 'Save to Wishlist'}
            >
              <Heart className={`w-4 h-4 ${isSaved ? 'fill-current' : ''}`} />
            </button>

            <button
              onClick={handleShare}
              className="p-2 rounded-full border border-stone-200 dark:border-stone-700 text-stone-500 hover:text-stone-900 dark:hover:text-white transition-all cursor-pointer"
              title="Share stay"
            >
              <Share2 className="w-4 h-4" />
            </button>

            <button
              onClick={onClose}
              className="p-2 rounded-full hover:bg-stone-100 dark:hover:bg-stone-800 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
              title="Close modal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Scrollable Body */}
        <div className="p-4 sm:p-6 space-y-6 max-h-[calc(90vh-65px)] overflow-y-auto">
          {/* Media Player Section using unified ListingMediaViewer */}
          <ListingMediaViewer
            media={stay.media}
            videoUrl={stay.videoUrl}
            thumbnailUrl={stay.thumbnailUrl}
            images={stay.images}
            title={stay.title}
            aspectRatio="video"
            autoPlay={true}
          />

          {/* Gold Host Optional Listing Audio Bar (Starts paused — never autoplays with sound) */}
          {activeListingAudio && (
            <div className="p-3 rounded-2xl bg-gradient-to-r from-amber-500/10 via-stone-50 to-rose-500/10 dark:from-amber-950/30 dark:via-stone-900 dark:to-rose-950/30 border border-amber-500/30 flex flex-wrap items-center justify-between gap-3">
              <audio ref={listingMusicRef} loop preload="none" />
              <audio ref={listingVoRef} preload="none" />

              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-600 dark:text-amber-300 flex items-center justify-center shrink-0">
                  {activeListingAudio.voiceOverUrl && !activeListingAudio.trackUrl ? (
                    <Mic className="w-4 h-4" />
                  ) : (
                    <Music className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-stone-900 dark:text-white truncate">
                    {activeListingAudio.trackTitle
                      ? `${activeListingAudio.trackTitle}${activeListingAudio.trackArtist ? ` — ${activeListingAudio.trackArtist}` : ''}`
                      : 'Host Listing Voice-Over'}
                  </div>
                  <div className="text-[10px] text-stone-500 truncate">
                    {activeListingAudio.voiceOverUrl && activeListingAudio.trackTitle
                      ? 'Includes Host Voice-Over + Soundtrack'
                      : 'Optional Listing Audio (Tap Play to listen)'}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setListingAudioPlaying(p => !p)}
                  className="min-w-[44px] min-h-[44px] px-3.5 rounded-full bg-[#e4002b] hover:bg-[#c90026] text-white text-xs font-extrabold flex items-center gap-1.5 shadow cursor-pointer"
                  aria-label={listingAudioPlaying ? 'Pause listing audio' : 'Play listing audio'}
                >
                  {listingAudioPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
                  <span>{listingAudioPlaying ? 'Pause' : 'Play'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setListingAudioMuted(prev => {
                      const next = !prev;
                      try {
                        localStorage.setItem('airbus_listing_audio_muted', String(next));
                      } catch {}
                      return next;
                    });
                  }}
                  className="min-w-[44px] min-h-[44px] px-3 rounded-full bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 text-stone-700 dark:text-stone-200 text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
                  aria-label={listingAudioMuted ? 'Unmute listing audio' : 'Mute listing audio'}
                >
                  {listingAudioMuted ? <VolumeX className="w-4 h-4 text-rose-500" /> : <Volume2 className="w-4 h-4 text-emerald-500" />}
                  <span className="hidden sm:inline">{listingAudioMuted ? 'Muted' : 'Sound'}</span>
                </button>
              </div>
            </div>
          )}

          {/* YouTube-Style Channel & Engagement Social Bar */}
          <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-2xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800">
            {/* Host Channel Info */}
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-full bg-gradient-to-tr from-[#e4002b] to-[#8b5cf6] flex items-center justify-center text-white font-extrabold text-sm shadow-md">
                {(stay.hostName || 'H')[0].toUpperCase()}
              </div>

              <div>
                <div className="flex items-center gap-1.5 font-bold text-stone-900 dark:text-white text-sm">
                  <span>{stay.hostName || 'AirBus Verified Host'}</span>
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 fill-emerald-500/20" />
                </div>
                <button
                  type="button"
                  onClick={handleOpenFollowers}
                  className="text-[11px] text-stone-500 dark:text-stone-400 hover:text-stone-800 dark:hover:text-stone-200 underline-offset-2 hover:underline cursor-pointer text-left"
                  title="View host followers"
                >
                  {formatCount(followerCount)} followers · Verified 30-day host
                </button>
              </div>

              {/* Follow Button */}
              <button
                onClick={handleToggleFollow}
                className={`ml-2 px-3.5 py-1.5 rounded-full text-xs font-bold transition-all flex items-center gap-1 cursor-pointer ${
                  isFollowing
                    ? 'bg-stone-200 dark:bg-stone-800 text-stone-700 dark:text-stone-300'
                    : 'bg-[#e4002b] hover:bg-[#c90026] text-white shadow-sm'
                }`}
              >
                {isFollowing ? <UserCheck className="w-3.5 h-3.5" /> : <UserPlus className="w-3.5 h-3.5" />}
                <span>{isFollowing ? 'Following' : 'Follow'}</span>
              </button>
            </div>

            {/* Engagement Metrics (Views, Thumbs Up Likes, Comments) */}
            <div className="flex items-center gap-2">
              {/* Views */}
              <div
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 text-xs font-bold text-stone-600 dark:text-stone-300"
                title={`${viewsCount.toLocaleString()} views`}
              >
                <Eye className="w-3.5 h-3.5 text-stone-400" />
                <span>{formatCount(viewsCount)} views</span>
              </div>

              {/* Likes */}
              <button
                onClick={handleToggleLike}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold border transition-all cursor-pointer ${
                  liked
                    ? 'bg-[#ff2e93] text-white border-[#ff2e93] shadow-sm'
                    : 'bg-white dark:bg-stone-800 border-stone-200 dark:border-stone-700 text-stone-700 dark:text-stone-300 hover:bg-stone-100'
                }`}
              >
                <ThumbsUp className={`w-3.5 h-3.5 ${liked ? 'fill-current' : ''}`} />
                <span>{formatCount(likesCount)}</span>
              </button>

              {/* Virality Graph Button */}
              <button
                onClick={() => setViralityModalOpen(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-gradient-to-r from-purple-500/10 to-pink-500/10 hover:from-purple-500/20 hover:to-pink-500/20 border border-purple-500/30 text-xs font-bold text-purple-700 dark:text-purple-300 transition-all cursor-pointer shadow-xs active:scale-95"
                title="View virality graph and creator engagement insights"
              >
                <TrendingUp className="w-3.5 h-3.5 text-[#ff2e93]" />
                <span className="hidden sm:inline">Virality Graph</span>
              </button>
            </div>
          </div>

          {/* Title & Location Header + airbus.ai Translation Bar */}
          {(() => {
            const displayTitle = translatedFields?.title || stay.title;
            const displayLocation = translatedFields?.location || stay.location;
            const displayType = translatedFields?.type || stay.type;
            const isTranslatedRtl = Boolean(translatedFields && isLanguageRtl(translationLang));
            return (
              <div dir={isTranslatedRtl ? 'rtl' : 'ltr'} className="space-y-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="bg-[#fbbf24] text-stone-950 font-black text-[10px] px-2 py-0.5 rounded-full uppercase">
                      {stay.category}
                    </span>
                    <span className="bg-stone-100 dark:bg-stone-800 font-bold text-stone-600 dark:text-stone-300 text-xs px-2.5 py-0.5 rounded-full">
                      {displayType}
                    </span>
                    <div className="flex items-center gap-1 text-xs font-bold text-amber-500">
                      <Star className="w-3.5 h-3.5 fill-current" />
                      <span>{stay.rating.toFixed(1)}</span>
                      <span className="text-stone-400 font-normal">({stay.reviewsCount} reviews)</span>
                    </div>
                  </div>

                  <h1 className="text-xl sm:text-2xl font-black font-heading tracking-tight text-stone-900 dark:text-white">
                    {displayTitle}
                  </h1>

                  <div className="flex items-center gap-1 text-xs text-stone-500 dark:text-stone-400">
                    <MapPin className="w-3.5 h-3.5 text-[#e4002b]" />
                    <span>{displayLocation}</span>
                    <span>·</span>
                    <span>{stay.guests} guests max</span>
                    <span>·</span>
                    <span>{stay.beds} beds</span>
                    <span>·</span>
                    <span>{stay.area} m²</span>
                  </div>
                </div>

                {/* airbus.ai Any-Language Translation Selector */}
                <div className="p-3 rounded-2xl bg-stone-50 dark:bg-stone-900/80 border border-stone-200 dark:border-stone-800 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-purple-600/15 text-purple-700 dark:text-purple-300 text-[10px] font-black uppercase tracking-wider">
                        <Languages className="w-3.5 h-3.5" />
                        airbus.ai Translate
                      </span>
                      <span className="text-[11px] text-stone-500 dark:text-stone-400">
                        Viewing in <strong className="text-stone-800 dark:text-stone-200">{translationLang}</strong>
                      </span>
                    </div>
                    {translatedFields && (
                      <button
                        type="button"
                        onClick={() => handleTranslateStay('English')}
                        className="px-2.5 py-1 rounded-full bg-stone-200 dark:bg-stone-800 hover:bg-stone-300 dark:hover:bg-stone-700 text-stone-800 dark:text-stone-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Show Original (English)</span>
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {['English', 'Swahili', 'French', 'Spanish', 'Arabic', 'Chinese', 'German'].map(lang => (
                      <button
                        key={lang}
                        type="button"
                        disabled={translating}
                        onClick={() => handleTranslateStay(lang)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all cursor-pointer disabled:opacity-50 ${
                          translationLang.toLowerCase() === lang.toLowerCase()
                            ? 'bg-purple-600 text-white border-purple-600 shadow-xs'
                            : 'bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 border-stone-200 dark:border-stone-700 hover:border-purple-400'
                        }`}
                      >
                        {lang}
                      </button>
                    ))}

                    <div className="flex items-center gap-1.5 flex-1 min-w-[210px]">
                      <input
                        type="text"
                        value={customLangInput}
                        onChange={e => setCustomLangInput(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleTranslateStay(customLangInput);
                          }
                        }}
                        placeholder="Any language (e.g. Kikuyu, Dholuo, Japanese)..."
                        aria-label="Translate listing to any language"
                        className="flex-1 px-2.5 py-1 bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-xl text-[11px] outline-none focus:border-purple-500"
                      />
                      <button
                        type="button"
                        disabled={translating || !customLangInput.trim()}
                        onClick={() => handleTranslateStay(customLangInput)}
                        className="px-3 py-1 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-[11px] font-bold disabled:opacity-50 cursor-pointer inline-flex items-center gap-1"
                      >
                        {translating ? <Loader2 className="w-3 h-3 animate-spin" /> : <Languages className="w-3 h-3" />}
                        <span>{translating ? 'Translating...' : 'Translate'}</span>
                      </button>
                    </div>
                  </div>

                  {translateError && (
                    <div className="text-[11px] text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-lg px-2.5 py-1">
                      {translateError}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Live Weather Widget & 3-Day Forecast */}
          <StayWeatherWidget
            lat={stay.lat}
            lng={stay.lng}
            locationName={stay.location}
          />

          {/* Benevolent AirBus.AI Concierge Box */}
          <div className="p-4 sm:p-5 rounded-3xl bg-gradient-to-r from-purple-950/20 via-pink-950/20 to-stone-900/40 border border-purple-500/30 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-full bg-gradient-to-tr from-[#ff2e93] to-[#8b5cf6] flex items-center justify-center text-white">
                  <Sparkles className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-extrabold text-stone-900 dark:text-white">
                  Ask AirBus.AI Concierge
                </h3>
              </div>
              <span className="text-[10px] bg-purple-500/20 text-purple-300 px-2 py-0.5 rounded-full font-bold">
                Live Property Intelligence
              </span>
            </div>

            <p className="text-xs text-stone-600 dark:text-stone-300">
              Get benevolent, authentic answers and review summaries specifically for {stay.title}.
            </p>

            {/* Quick Prompt Chips */}
            <div className="flex flex-wrap gap-1.5">
              {[
                'Is there fast WiFi for work?',
                'Is it safe & quiet for families?',
                'What are nearest landmarks?',
                'Summarize the best reviews',
              ].map(q => (
                <button
                  key={q}
                  onClick={() => handleAskAi(q)}
                  disabled={aiLoading}
                  className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-white/80 dark:bg-stone-800/80 hover:bg-white dark:hover:bg-stone-700 text-stone-700 dark:text-stone-200 border border-purple-300/40 transition-colors cursor-pointer disabled:opacity-50"
                >
                  ✨ {q}
                </button>
              ))}
            </div>

            {/* Custom Question Input */}
            <div className="flex items-center gap-2 pt-1">
              <input
                type="text"
                value={aiQuestion}
                onChange={e => setAiQuestion(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleAskAi()}
                placeholder="Ask anything about this stay (e.g. kitchen appliances, parking, security)..."
                className="flex-1 px-3.5 py-2 bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-xl text-xs outline-none focus:border-[#ff2e93]"
              />
              <button
                onClick={() => handleAskAi()}
                disabled={aiLoading || !aiQuestion.trim()}
                className="px-4 py-2 bg-gradient-to-r from-[#ff2e93] to-[#8b5cf6] text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {aiLoading ? <Sparkles className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                <span>Ask</span>
              </button>
            </div>

            {/* AI Response Display */}
            {aiAnswer && (
              <div className="p-3.5 rounded-2xl bg-white/90 dark:bg-stone-900/90 border border-purple-500/30 text-xs space-y-1.5 animate-in fade-in duration-200">
                <div className="flex items-center gap-1 text-[11px] font-bold text-purple-600 dark:text-purple-400">
                  <Sparkles className="w-3 h-3" />
                  <span>AirBus.AI Recommendation</span>
                </div>
                <div className="text-stone-800 dark:text-stone-200 leading-relaxed whitespace-pre-wrap">
                  {aiAnswer}
                </div>
              </div>
            )}
          </div>

          {/* Description & Amenities Grid */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
            {/* Left Column: Description, Amenities, Host Rules */}
            <div className="md:col-span-7 space-y-5">
              {(translatedFields?.description ?? stay.description) && (
                <div>
                  <h3 className="text-sm font-extrabold text-stone-900 dark:text-white mb-2">About this stay</h3>
                  <p className="text-xs text-stone-600 dark:text-stone-300 leading-relaxed whitespace-pre-line">
                    {translatedFields?.description ?? stay.description}
                  </p>
                </div>
              )}

              {/* Host Personal Welcome Note */}
              {(translatedFields?.hostMessage ?? stay.hostMessage) && (
                <div className="p-4 rounded-2xl bg-gradient-to-r from-rose-50 to-amber-50 dark:from-[#1e1b24] dark:to-[#221c21] border border-rose-200/60 dark:border-rose-900/40">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-full bg-[#e4002b] text-white flex items-center justify-center font-bold text-sm shrink-0 shadow-sm">
                      {stay.hostName?.charAt(0) || 'H'}
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-stone-900 dark:text-white">
                          Host Greeting from {stay.hostName || 'Host'}
                        </span>
                        <span className="text-[10px] bg-rose-500/10 text-rose-600 dark:text-rose-400 font-semibold px-2 py-0.5 rounded-full">
                          Personal Message
                        </span>
                      </div>
                      <p className="text-xs text-stone-700 dark:text-stone-300 italic leading-relaxed">
                        “{translatedFields?.hostMessage ?? stay.hostMessage}”
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Complimentary Host Welcome Gifts */}
              {((translatedFields?.welcomeGifts && translatedFields.welcomeGifts.length > 0) ||
                (stay.welcomeGifts && stay.welcomeGifts.length > 0)) && (
                <div className="p-4 rounded-2xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-300/60 dark:border-amber-800/40 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-xl bg-amber-500 text-white flex items-center justify-center shadow-sm">
                        <Gift className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="text-xs font-black text-amber-950 dark:text-amber-200 uppercase tracking-wide">
                          Complimentary Host Welcome Gifts
                        </h4>
                        <p className="text-[10px] text-amber-700 dark:text-amber-400">
                          Included free with your reservation to make your stay memorable
                        </p>
                      </div>
                    </div>
                    <span className="text-[10px] bg-amber-500 text-white font-bold px-2 py-0.5 rounded-full">
                      Free Perk
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                    {(translatedFields?.welcomeGifts?.length ? translatedFields.welcomeGifts : stay.welcomeGifts || []).map((gift, idx) => (
                      <div
                        key={idx}
                        className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white dark:bg-stone-900 border border-amber-200 dark:border-amber-900/60 text-xs font-semibold text-stone-800 dark:text-stone-200 shadow-xs"
                      >
                        <span className="text-base">🎁</span>
                        <span className="truncate">{gift}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Amenities grouped under matching columns (including host custom amenities) */}
              {(() => {
                const isTranslated = Boolean(translatedFields?.features?.length);
                const featureList = isTranslated
                  ? translatedFields!.features!
                  : stay.features || [];

                if (isTranslated) {
                  return (
                    <div>
                      <h3 className="text-sm font-extrabold text-stone-900 dark:text-white mb-2">
                        What this place offers ({featureList.length})
                      </h3>
                      <div className="grid grid-cols-2 gap-2">
                        {featureList.map((feat, idx) => (
                          <div
                            key={`${feat}_${idx}`}
                            className="flex items-center gap-2 p-2 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 text-xs font-medium text-stone-700 dark:text-stone-300"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                            <span>{feat}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                }

                const groupedColumns: { category: string; items: string[] }[] = [];
                const seenLower = new Set<string>();
                const featureLowerSet = new Set(
                  featureList.map(f => String(f || '').trim().toLowerCase()).filter(Boolean)
                );

                for (const [category, presets] of Object.entries(AMENITY_GROUPS)) {
                  const colItems: string[] = [];
                  for (const preset of presets) {
                    const lower = preset.toLowerCase();
                    if (featureLowerSet.has(lower) && !seenLower.has(lower)) {
                      seenLower.add(lower);
                      colItems.push(preset);
                    }
                  }
                  const customForCat = stay.customAmenitiesByCategory?.[category] || [];
                  for (const custom of customForCat) {
                    const clean = String(custom || '').trim();
                    const lower = clean.toLowerCase();
                    if (clean && !seenLower.has(lower)) {
                      seenLower.add(lower);
                      colItems.push(clean);
                    }
                  }
                  if (colItems.length > 0) {
                    groupedColumns.push({ category, items: colItems });
                  }
                }

                const uncategorized: string[] = [];
                for (const f of featureList) {
                  const clean = String(f || '').trim();
                  const lower = clean.toLowerCase();
                  if (clean && !seenLower.has(lower)) {
                    seenLower.add(lower);
                    uncategorized.push(clean);
                  }
                }
                if (uncategorized.length > 0) {
                  groupedColumns.push({ category: 'Additional Features', items: uncategorized });
                }

                const totalUniqueCount = groupedColumns.reduce((acc, col) => acc + col.items.length, 0);

                return (
                  <div>
                    <h3 className="text-sm font-extrabold text-stone-900 dark:text-white mb-2.5">
                      What this place offers ({totalUniqueCount})
                    </h3>
                    {groupedColumns.length === 0 ? (
                      <p className="text-xs text-stone-400">No amenities listed yet.</p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {groupedColumns.map(col => (
                          <div
                            key={col.category}
                            className="p-3 rounded-2xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-2"
                          >
                            <div className="text-[10px] font-black uppercase tracking-wider text-stone-500 dark:text-stone-400">
                              {col.category}
                            </div>
                            <div className="space-y-1.5">
                              {col.items.map((feat, idx) => (
                                <div
                                  key={`${col.category}_${feat}_${idx}`}
                                  className="flex items-center gap-2 text-xs font-medium text-stone-700 dark:text-stone-300"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                                  <span>{feat}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Direct Settlement */}
              <div className="pt-2">
                <div className="p-3.5 rounded-2xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800">
                  <h4 className="text-xs font-bold text-stone-900 dark:text-white mb-1">Direct Settlement</h4>
                  <p className="text-[11px] text-stone-500 leading-normal">
                    {translatedFields?.directSettlementText ||
                      'Free cancellation before check-in. Guests pay hosts directly after property tour and key handover.'}
                  </p>
                </div>
              </div>
            </div>

            {/* Right Column: Reservation & Price Trend */}
            <div className="md:col-span-5 space-y-4">
              {/* 30-Day Price Trend Sparkline */}
              <PriceTrendCard
                stayId={stay.id}
                currency={currency}
                onNegotiate={() => onNegotiate(stay.id)}
              />

              <div
                ref={bookingSectionRef}
                className={`bg-stone-50 dark:bg-stone-900 p-5 rounded-3xl border shadow-sm space-y-4 sticky top-16 transition-all ${
                  highlightedIntent === 'book' || highlightedIntent === 'availability'
                    ? 'border-[#e4002b] ring-2 ring-[#e4002b]/40'
                    : 'border-stone-200 dark:border-stone-800'
                }`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <div>
                    {displayPricing.hasDiscount && displayPricing.primaryDiscount && (
                      <div className="flex items-center gap-1.5 mb-0.5">
                        <span className="text-xs line-through text-stone-400 font-semibold">
                          {formatMoney(displayPricing.basePricePerNight)}
                        </span>
                        <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-rose-500/15 text-[#e4002b]">
                          {displayPricing.primaryDiscount.label}
                        </span>
                      </div>
                    )}
                    <span className="text-2xl font-black text-stone-900 dark:text-white">
                      {formatMoney(nightlyRate)}
                    </span>
                    <span className="text-xs text-stone-500 ml-1">
                      {translatedFields?.priceText ? `(${translatedFields.priceText})` : '/ night'}
                    </span>
                  </div>
                  <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                    {translatedFields?.instantBookLabel
                      ? `${stay.instantBook ? '⚡ ' : ''}${translatedFields.instantBookLabel}`
                      : stay.instantBook
                      ? '⚡ Instant Confirmation'
                      : 'Host approval'}
                  </span>
                </div>

                {/* Live Negotiation Outcome Banner */}
                {activeThread?.negotiation && (
                  <div className="text-xs">
                    {activeThread.negotiation.state === 'ACCEPTED' && (
                      <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 font-semibold">
                        Host approved your price of {stay.currency || 'KES'} {activeThread.negotiation.agreedPricePerNight?.toLocaleString()} / night. Your new total for {effectiveNights} {effectiveNights === 1 ? 'night' : 'nights'} is {stay.currency || 'KES'} {grandTotal.toLocaleString()}.
                      </div>
                    )}
                    {activeThread.negotiation.state === 'DECLINED' && (
                      <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 font-semibold">
                        Host declined your offer. Standard rate applies.
                      </div>
                    )}
                    {activeThread.negotiation.state === 'COUNTERED' && activeThread.negotiation.proposedBy === 'host' && (
                      <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 space-y-2">
                        <div className="font-bold text-amber-950 dark:text-amber-200">
                          Host proposed {stay.currency || 'KES'} {activeThread.negotiation.currentOfferPerNight.toLocaleString()} / night.
                        </div>
                        {onReplyOffer && (
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={negActionLoading}
                              onClick={async () => {
                                setNegActionLoading(true);
                                try {
                                  await onReplyOffer(activeThread.id, 'accept');
                                } finally {
                                  setNegActionLoading(false);
                                }
                              }}
                              className="flex-1 py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer disabled:opacity-50"
                            >
                              Accept
                            </button>
                            <button
                              type="button"
                              disabled={negActionLoading}
                              onClick={async () => {
                                setNegActionLoading(true);
                                try {
                                  await onReplyOffer(activeThread.id, 'decline');
                                } finally {
                                  setNegActionLoading(false);
                                }
                              }}
                              className="flex-1 py-1.5 rounded-full bg-stone-200 dark:bg-stone-800 text-rose-600 font-bold cursor-pointer disabled:opacity-50"
                            >
                              Decline
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                    {activeThread.negotiation.state === 'EXPIRED' && (
                      <div className="p-2.5 rounded-xl bg-stone-100 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 text-stone-700 dark:text-stone-300 font-semibold">
                        Negotiation offer expired · Standard rate restored.
                      </div>
                    )}
                  </div>
                )}

                {/* VISUAL BOOKING / NEGOTIATION STATUS TRACKER (Requested -> Negotiating -> Confirmed -> Completed) */}
                {(confirmedBooking || activeBooking || activeThread) && (
                  <BookingStatusTracker
                    booking={confirmedBooking || activeBooking}
                    thread={activeThread}
                    variant="card"
                  />
                )}

                {/* VISUAL CHECKOUT PROGRESS BAR (Details -> Payment -> Confirmation) */}
                <div className="pt-1 pb-2">
                  <div className="flex items-center justify-between text-[11px] font-bold mb-2">
                    <button
                      type="button"
                      onClick={() => !confirmedBooking && setCheckoutStep('details')}
                      className={`flex items-center gap-1.5 transition-colors cursor-pointer ${
                        checkoutStep === 'details'
                          ? 'text-[#e4002b] font-black'
                          : confirmedBooking || checkoutStep === 'payment'
                          ? 'text-stone-800 dark:text-stone-200'
                          : 'text-stone-400'
                      }`}
                    >
                      <span
                        className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                          checkoutStep === 'details'
                            ? 'bg-[#e4002b] text-white shadow-xs'
                            : checkoutStep === 'payment' || confirmedBooking
                            ? 'bg-emerald-600 text-white'
                            : 'bg-stone-200 dark:bg-stone-700 text-stone-500'
                        }`}
                      >
                        {checkoutStep !== 'details' ? '✓' : '1'}
                      </span>
                      <span>1. Details</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => !confirmedBooking && setCheckoutStep('payment')}
                      className={`flex items-center gap-1.5 transition-colors cursor-pointer ${
                        checkoutStep === 'payment'
                          ? 'text-[#e4002b] font-black'
                          : confirmedBooking
                          ? 'text-stone-800 dark:text-stone-200'
                          : 'text-stone-400'
                      }`}
                    >
                      <span
                        className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                          checkoutStep === 'payment'
                            ? 'bg-[#e4002b] text-white shadow-xs'
                            : confirmedBooking
                            ? 'bg-emerald-600 text-white'
                            : 'bg-stone-200 dark:bg-stone-700 text-stone-500'
                        }`}
                      >
                        {confirmedBooking ? '✓' : '2'}
                      </span>
                      <span>2. Payment</span>
                    </button>

                    <div
                      className={`flex items-center gap-1.5 ${
                        checkoutStep === 'confirmation' || confirmedBooking
                          ? 'text-emerald-600 dark:text-emerald-400 font-black'
                          : 'text-stone-400'
                      }`}
                    >
                      <span
                        className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                          checkoutStep === 'confirmation' || confirmedBooking
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'bg-stone-200 dark:bg-stone-700 text-stone-500'
                        }`}
                      >
                        3
                      </span>
                      <span>3. Confirmation</span>
                    </div>
                  </div>

                  {/* Progress Line */}
                  <div className="w-full h-1.5 bg-stone-200 dark:bg-stone-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[#e4002b] via-amber-500 to-emerald-500 transition-all duration-300"
                      style={{
                        width:
                          checkoutStep === 'details'
                            ? '33.3%'
                            : checkoutStep === 'payment'
                            ? '66.6%'
                            : '100%',
                      }}
                    />
                  </div>
                </div>

                {/* STEP 3: CONFIRMATION SCREEN */}
                {checkoutStep === 'confirmation' || confirmedBooking ? (
                  <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-center space-y-3 animate-in fade-in duration-200">
                    <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
                    <div>
                      <h4 className="text-base font-extrabold text-emerald-900 dark:text-emerald-200">
                        {confirmedBooking?.status === 'requested'
                          ? 'Booking Request Submitted'
                          : 'Booking Confirmed! 🎉'}
                      </h4>
                      <p className="text-xs text-emerald-700 dark:text-emerald-300 mt-0.5">
                        Reference:{' '}
                        <span className="font-mono font-bold bg-white dark:bg-stone-900 px-2 py-0.5 rounded border border-emerald-300">
                          {confirmedBooking?.reference || 'AB-82910'}
                        </span>
                      </p>
                    </div>

                    {/* Confirmed Complimentary Gifts Badge */}
                    {selectedGifts.length > 0 && (
                      <div className="p-3 bg-white dark:bg-stone-900 rounded-xl border border-emerald-200 dark:border-emerald-800 text-left space-y-1">
                        <div className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                          <Gift className="w-3 h-3 text-amber-500" />
                          <span>Complimentary Welcome Gifts Reserved (Free):</span>
                        </div>
                        <ul className="text-xs text-stone-700 dark:text-stone-300 space-y-0.5 pl-3 list-disc">
                          {selectedGifts.map((g, idx) => (
                            <li key={idx} className="font-semibold">
                              {g}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="p-2.5 rounded-xl bg-emerald-100/60 dark:bg-emerald-900/40 text-[11px] text-emerald-800 dark:text-emerald-300">
                      Check-in:{' '}
                      <strong>
                        {checkIn} → {checkOut} ({nights} nights)
                      </strong>
                      <br />
                      Settle payment directly with your host at check-in.
                    </div>

                    {/* Prominent Platform Liability Disclaimer */}
                    <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[10px] text-amber-900 dark:text-amber-200 text-left leading-relaxed">
                      <strong>Platform Notice: </strong>Airbus does not hold any money, provides no escrow, and is not liable for any money lost. We advise guests to pay on arrival, after confirming the listing exists. Agree on payment and viewing directly with the host, outside the platform.
                    </div>
                  </div>
                ) : checkoutStep === 'details' ? (
                  /* STEP 1: DETAILS (Dates, Guests, Complimentary Gifts) */
                  <div className="space-y-3 animate-in fade-in duration-150">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[10px] font-bold text-stone-500 uppercase">Check-in</label>
                        <input
                          ref={checkInInputRef}
                          type="date"
                          value={checkIn}
                          min={todayStr}
                          onChange={e => {
                            const nextIn = e.target.value;
                            const nextOut =
                              diffCalendarDays(nextIn, checkOut) >= 1
                                ? checkOut
                                : addCalendarDays(nextIn, Math.max(1, stay.minNights || 1));
                            setCheckIn(nextIn);
                            setCheckOut(nextOut);
                            setQuoteWarning(null);
                            onDatesChange?.(nextIn, nextOut);
                          }}
                          className="w-full mt-1 px-2.5 py-1.5 bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-xl text-xs outline-none focus:border-[#e4002b]"
                          required
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-stone-500 uppercase">
                          Check-out {nights >= 1 ? `(${nights} ${nights === 1 ? 'night' : 'nights'})` : ''}
                        </label>
                        <input
                          type="date"
                          value={checkOut}
                          min={addCalendarDays(checkIn, 1)}
                          onChange={e => {
                            const nextOut = e.target.value;
                            setCheckOut(nextOut);
                            setQuoteWarning(null);
                            if (diffCalendarDays(checkIn, nextOut) >= 1) {
                              onDatesChange?.(checkIn, nextOut);
                            }
                          }}
                          className="w-full mt-1 px-2.5 py-1.5 bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-xl text-xs outline-none"
                          required
                        />
                      </div>
                    </div>
                    {nights < 1 && (
                      <div className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                        Check-out date must be after check-in date.
                      </div>
                    )}

                    <div>
                      <label className="text-[10px] font-bold text-stone-500 uppercase">
                        Guests (max {stay.guests})
                      </label>
                      <input
                        type="number"
                        min="1"
                        max={stay.guests}
                        value={guestCount}
                        onChange={e => setGuestCount(Number(e.target.value))}
                        className="w-full mt-1 px-2.5 py-1.5 bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-xl text-xs outline-none"
                        required
                      />
                    </div>

                    {/* Complimentary Gifts & Perks Included */}
                    <div className="p-3 bg-amber-50/80 dark:bg-amber-950/20 rounded-2xl border border-amber-200 dark:border-amber-800/40 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-amber-950 dark:text-amber-200 flex items-center gap-1.5">
                          <Gift className="w-4 h-4 text-amber-600" />
                          <span>Complimentary Welcome Gifts (Free)</span>
                        </span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-200 dark:bg-amber-900/60 text-amber-800 dark:text-amber-300">
                          {selectedGifts.length}/3 Included
                        </span>
                      </div>
                      <p className="text-[11px] text-stone-600 dark:text-stone-300">
                        Awarded complimentary gifts for this reservation. You can choose up to 3 from our catalog of 10,000 items:
                      </p>

                      <div className="space-y-1">
                        {selectedGifts.map((gift, idx) => (
                          <div
                            key={idx}
                            className="flex items-center gap-1.5 text-xs font-bold text-stone-800 dark:text-stone-200 bg-white dark:bg-stone-900 px-2.5 py-1 rounded-xl border border-amber-300/60 dark:border-amber-800/60"
                          >
                            <Sparkles className="w-3 h-3 text-amber-500 shrink-0" />
                            <span className="truncate">{gift}</span>
                          </div>
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={() => setGiftPickerOpen(true)}
                        className="w-full py-1.5 px-3 bg-white dark:bg-stone-900 hover:bg-amber-100/50 dark:hover:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-[11px] font-bold rounded-xl border border-amber-300 dark:border-amber-800 transition-colors flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Gift className="w-3.5 h-3.5 text-amber-600" />
                        <span>Browse 10,000 Gifts &amp; Celebration Cakes</span>
                      </button>
                    </div>

                    <div>
                      <label className="text-[10px] font-bold text-stone-500 uppercase">
                        Special Requests / Host Greeting (Optional)
                      </label>
                      <input
                        type="text"
                        value={guestNote}
                        onChange={e => setGuestNote(e.target.value)}
                        placeholder="e.g. Arriving late 10PM, celebrating anniversary..."
                        className="w-full mt-1 px-2.5 py-1.5 bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-xl text-xs outline-none"
                      />
                    </div>

                    {/* Continue to Payment Step Button */}
                    {bookingLocked ? (
                      <button
                        type="button"
                        disabled
                        className="w-full py-3 rounded-full bg-stone-300 dark:bg-stone-800 text-stone-500 dark:text-stone-400 font-extrabold text-xs cursor-not-allowed shadow-none"
                      >
                        {isPlusLocked
                          ? 'AirBus Plus VVVIP Membership Required to Book'
                          : 'This listing is temporarily unavailable'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          if (!checkIn || !checkOut || checkOut <= checkIn) {
                            alert('Please select valid check-in and check-out dates.');
                            return;
                          }
                          setCheckoutStep('payment');
                        }}
                        className="w-full py-3 rounded-full bg-[#e4002b] hover:bg-[#c90026] text-white font-extrabold text-xs shadow-lg transition-all cursor-pointer flex items-center justify-center gap-1.5"
                      >
                        <span>Continue to Booking &amp; Payment (Step 2 of 3)</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ) : (
                  /* STEP 2: PAYMENT & BOOKING CONFIRMATION */
                  <form onSubmit={handleBookingSubmit} className="space-y-3 animate-in fade-in duration-150">
                    <div className="flex items-center justify-between pb-1 border-b border-stone-200 dark:border-stone-800">
                      <button
                        type="button"
                        onClick={() => setCheckoutStep('details')}
                        className="text-xs font-bold text-stone-500 hover:text-stone-800 dark:hover:text-stone-200 flex items-center gap-1 cursor-pointer"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        <span>Back to Details</span>
                      </button>
                      <span className="text-[11px] text-stone-400">
                        {effectiveNights} {effectiveNights === 1 ? 'night' : 'nights'} · {guestCount} guests
                      </span>
                    </div>

                    {quoteWarning && (
                      <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-[11px] text-rose-700 dark:text-rose-300 font-semibold">
                        {quoteWarning}
                      </div>
                    )}

                    {/* Prominent Platform Liability Disclaimer */}
                    <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                      <span className="font-extrabold block mb-0.5">⚠️ Platform Payment Policy:</span>
                      Airbus does not hold any money, provides no escrow, and is not liable for any money lost. We advise guests to pay on arrival, after confirming the listing exists. Agree on payment and viewing directly with the host, outside the platform.
                    </div>

                    {/* Optional Security Deposit Terms Box */}
                    {stay.depositRequired && (
                      <div className="p-3.5 rounded-2xl bg-amber-50/80 dark:bg-amber-950/20 border border-amber-300/60 dark:border-amber-800/40 space-y-2 text-xs">
                        <div className="flex items-center justify-between font-bold text-amber-950 dark:text-amber-200">
                          <span>Security Deposit Required</span>
                          <span className="font-mono text-sm">{formatMoney(stay.depositAmount || 0)}</span>
                        </div>
                        {stay.depositReason && (
                          <p className="text-[11px] text-stone-600 dark:text-stone-300">
                            <strong>Reason: </strong>{stay.depositReason}
                          </p>
                        )}
                        {stay.depositRefundTerms && (
                          <p className="text-[11px] text-stone-600 dark:text-stone-300">
                            <strong>Refund Terms: </strong>{stay.depositRefundTerms}
                          </p>
                        )}
                        <div className="p-2 rounded-xl bg-amber-100/60 dark:bg-amber-900/40 text-[10px] text-amber-800 dark:text-amber-300">
                          <strong>Platform Disclaimer: </strong>AirBus is not an escrow service. Deposits are collected and refunded directly between host and guest. AirBus does not hold deposit funds.
                        </div>
                        <label className="flex items-start gap-2 pt-1 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={depositConfirmed}
                            onChange={e => setDepositConfirmed(e.target.checked)}
                            className="mt-0.5 rounded text-[#e4002b] focus:ring-[#e4002b]"
                          />
                          <span className="text-[11px] font-semibold text-stone-800 dark:text-stone-200">
                            I agree to the host deposit of {formatMoney(stay.depositAmount || 0)} settled directly with the host.
                          </span>
                        </label>
                      </div>
                    )}

                    {/* Optional "Pay in Instalments" (Mdogo Mdogo) Option */}
                    {stay.instalmentsAccepted && (
                      <div className="p-3.5 rounded-2xl bg-stone-100 dark:bg-stone-800/60 border border-stone-200 dark:border-stone-700 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-stone-900 dark:text-white">Payment Method</span>
                          <span className="text-[10px] font-bold bg-purple-500/10 text-purple-600 dark:text-purple-300 px-2 py-0.5 rounded-full">
                            Mdogo Mdogo Available
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setPaymentType('full')}
                            className={`py-2 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                              paymentType === 'full'
                                ? 'bg-[#e4002b] text-white shadow-xs'
                                : 'bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 text-stone-700 dark:text-stone-300'
                            }`}
                          >
                            Pay in Full
                          </button>

                          <button
                            type="button"
                            onClick={() => setPaymentType('instalments')}
                            className={`py-2 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                              paymentType === 'instalments'
                                ? 'bg-[#e4002b] text-white shadow-xs'
                                : 'bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 text-stone-700 dark:text-stone-300'
                            }`}
                          >
                            Pay in Instalments
                          </button>
                        </div>

                        {paymentType === 'instalments' && (
                          <div className="space-y-3 pt-2 border-t border-stone-200 dark:border-stone-700 text-xs animate-in fade-in duration-150">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] font-semibold text-stone-600 dark:text-stone-400">
                                Number of Instalments:
                              </span>
                              <div className="flex gap-1.5">
                                {[2, 3].map(count => (
                                  <button
                                    key={count}
                                    type="button"
                                    onClick={() => setInstalmentCount(count as 2 | 3)}
                                    className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer transition-all ${
                                      instalmentCount === count
                                        ? 'bg-stone-900 dark:bg-white text-white dark:text-stone-900'
                                        : 'bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-400'
                                    }`}
                                  >
                                    {count} parts
                                  </button>
                                ))}
                              </div>
                            </div>

                            {/* Schedule Breakdown */}
                            <div className="p-3 bg-white dark:bg-stone-900 rounded-xl border border-stone-200 dark:border-stone-700 space-y-2">
                              <div className="text-[11px] font-bold text-stone-500 uppercase tracking-wider flex justify-between">
                                <span>Schedule</span>
                                <span className="text-purple-600 dark:text-purple-400">+10% Premium</span>
                              </div>
                              <div className="space-y-1.5 text-xs">
                                {getInstalmentSchedule().map(item => (
                                  <div key={item.number} className="flex items-center justify-between">
                                    <div>
                                      <span className="font-bold text-stone-800 dark:text-stone-200">{item.label}</span>
                                      <span className="text-[10px] text-stone-400 block">{item.dueDate}</span>
                                    </div>
                                    <span className="font-mono font-bold text-stone-900 dark:text-white">
                                      {formatMoney(item.amount)}
                                    </span>
                                  </div>
                                ))}
                              </div>
                              <div className="text-[10px] text-stone-400 pt-1 border-t border-stone-100 dark:border-stone-800">
                                Note: All instalments must be fully completed before check-in.
                              </div>
                            </div>

                            {/* Confirmation Checkbox */}
                            <label className="flex items-start gap-2 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={instalmentConfirmed}
                                onChange={e => setInstalmentConfirmed(e.target.checked)}
                                className="mt-0.5 rounded text-[#e4002b] focus:ring-[#e4002b]"
                              />
                              <span className="text-[11px] font-semibold text-stone-800 dark:text-stone-200">
                                I agree to the 10% instalment premium ({formatMoney(instalmentSurcharge)}) and agree to settle before check-in.
                              </span>
                            </label>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Price Breakdown */}
                    <div className="space-y-1.5 text-xs text-stone-500 pt-2 border-t border-stone-200 dark:border-stone-800">
                      <div className="flex justify-between">
                        <span>
                          {formatMoney(nightlyRate)} × {effectiveNights} {effectiveNights === 1 ? 'night' : 'nights'}
                        </span>
                        <span>{formatMoney(subtotal)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>Cleaning fee (15%)</span>
                        <span>{formatMoney(cleaningFee)}</span>
                      </div>
                      {paymentType === 'instalments' && (
                        <div className="flex justify-between text-purple-600 dark:text-purple-400 font-semibold">
                          <span>Instalment Surcharge (+10%)</span>
                          <span>{formatMoney(instalmentSurcharge)}</span>
                        </div>
                      )}
                      <div className="flex justify-between font-extrabold text-stone-900 dark:text-white pt-1 border-t border-stone-200 dark:border-stone-800 text-sm">
                        <span>Total (Pay host on arrival)</span>
                        <span>{formatMoney(grandTotal)}</span>
                      </div>
                      <div className="mt-2 p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-[11px] font-medium text-emerald-800 dark:text-emerald-200 leading-relaxed">
                        AirBus has no escrow, so we don&apos;t collect a host booking fee. You pay the host on arrival.
                      </div>
                    </div>

                    {/* Booking Button */}
                    {bookingLocked ? (
                      <button
                        type="button"
                        disabled
                        className="w-full py-3 rounded-full bg-stone-300 dark:bg-stone-800 text-stone-500 dark:text-stone-400 font-extrabold text-xs cursor-not-allowed shadow-none"
                      >
                        {isPlusLocked
                          ? 'AirBus Plus VVVIP Membership Required'
                          : 'This listing is temporarily unavailable'}
                      </button>
                    ) : (
                      <button
                        type="submit"
                        disabled={
                          bookingLoading ||
                          (Boolean(stay.depositRequired) && !depositConfirmed) ||
                          (paymentType === 'instalments' && !instalmentConfirmed)
                        }
                        className="w-full py-3 rounded-full bg-[#e4002b] hover:bg-[#c90026] text-white font-extrabold text-xs shadow-lg transition-all cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5"
                      >
                        <span>
                          {bookingLoading
                            ? 'Confirming Reservation...'
                            : stay.depositRequired && !depositConfirmed
                            ? 'Agree to Deposit Terms to Book'
                            : paymentType === 'instalments' && !instalmentConfirmed
                            ? 'Confirm Instalments to Book'
                            : stay.instantBook
                            ? 'Confirm Booking (Instant)'
                            : 'Request to Book'}
                        </span>
                        <CheckCircle2 className="w-4 h-4" />
                      </button>
                    )}
                  </form>
                )}

                {/* Direct Action Buttons */}
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-stone-200 dark:border-stone-800">
                  <button
                    onClick={() => onChatHost(stay.id)}
                    disabled={isPlusLocked}
                    className="py-2 px-3 rounded-full border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-800 hover:bg-stone-100 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <MessageSquare className="w-3.5 h-3.5 text-stone-400" />
                    <span>Chat Host</span>
                  </button>

                  <button
                    onClick={() => onNegotiate(stay.id)}
                    disabled={bookingLocked}
                    className="py-2 px-3 rounded-full bg-gradient-to-r from-[#ff2e93] to-[#8b5cf6] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <BadgeDollarSign className="w-3.5 h-3.5" />
                    <span>Negotiate</span>
                  </button>
                </div>

                {/* Direct WhatsApp button ONLY when owner subscription is active */}
                {stay.whatsapp && !bookingLocked && (
                  <a
                    ref={whatsappCtaRef}
                    href={`https://wa.me/${stay.whatsapp.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(
                      `Hello! I'm inquiring about your stay on AirBus: ${stay.title} (${formatMoney(nightlyRate)} / night, ${checkIn} to ${checkOut}, ${effectiveNights} ${effectiveNights === 1 ? 'night' : 'nights'}).`
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`w-full min-h-[44px] py-2 px-3 bg-[#16a34a] hover:bg-[#15803d] text-white text-xs font-bold rounded-full flex items-center justify-center gap-1.5 transition-all shadow-sm ${
                      highlightedIntent === 'whatsapp' ? 'ring-4 ring-emerald-300 animate-pulse' : ''
                    }`}
                  >
                    <PhoneCall className="w-3.5 h-3.5" />
                    <span>{highlightedIntent === 'whatsapp' ? 'Book direct on WhatsApp →' : 'Chat on WhatsApp'}</span>
                  </a>
                )}

                {isPlusLocked ? (
                  <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-2xl text-[11px] text-amber-800 dark:text-amber-300 text-center">
                    🔒 AirBus Plus VVVIP membership (Ksh 3,500) is required to unlock host contact details &amp; booking.
                  </div>
                ) : (
                  isOwnerExpired && (
                    <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-2xl text-[11px] text-amber-700 dark:text-amber-300 text-center">
                      Host contact details hidden. Host subscription has expired.
                    </div>
                  )
                )}
              </div>
            </div>
          </div>

          {/* Video Discussion & Nested Comments Section */}
          <div className="pt-6 border-t border-stone-200 dark:border-stone-800 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-[#e4002b]" />
                <h3 className="text-base font-extrabold text-stone-900 dark:text-white">
                  Property Discussion ({comments.length})
                </h3>
              </div>
            </div>

            {/* Post Comment Input */}
            <form onSubmit={handleAddComment} className="flex gap-2">
              <input
                type="text"
                value={newCommentText}
                onChange={e => setNewCommentText(e.target.value)}
                placeholder={user ? `Comment as ${user.name}...` : 'Sign in to join the conversation...'}
                disabled={!user || postingComment}
                className="flex-1 px-4 py-2 bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-2xl text-xs outline-none focus:border-[#e4002b]"
              />
              <button
                type="submit"
                disabled={!user || postingComment || !newCommentText.trim()}
                className="px-4 py-2 bg-[#e4002b] text-white rounded-2xl text-xs font-bold hover:bg-[#c90026] disabled:opacity-50 cursor-pointer"
              >
                Post
              </button>
            </form>

            {/* Comments List */}
            <div className="space-y-3 pt-2">
              {comments.length === 0 ? (
                <p className="text-xs text-stone-400 italic">No comments on this stay yet. Be the first to start the conversation!</p>
              ) : (
                comments.map(c => (
                  <div key={c.id} className="p-3.5 rounded-2xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 rounded-full bg-stone-300 dark:bg-stone-700 flex items-center justify-center text-[10px] font-bold">
                          {c.userName[0].toUpperCase()}
                        </div>
                        <span className="text-xs font-bold text-stone-800 dark:text-stone-200">{c.userName}</span>
                        {c.isHost && (
                          <span className="text-[10px] bg-[#e4002b] text-white font-bold px-1.5 py-0.2 rounded">
                            Host
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] text-stone-400">{new Date(c.createdAt).toLocaleDateString()}</span>
                    </div>

                    <p className="text-xs text-stone-700 dark:text-stone-300 pl-8">{c.text}</p>

                    {/* Reply Action */}
                    <div className="pl-8 pt-1 flex items-center gap-3 text-[11px]">
                      <button
                        onClick={() => setActiveReplyId(activeReplyId === c.id ? null : c.id)}
                        className="text-stone-500 hover:text-[#e4002b] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <CornerDownRight className="w-3 h-3" />
                        <span>Reply</span>
                      </button>
                    </div>

                    {/* Nested Replies */}
                    {c.replies && c.replies.length > 0 && (
                      <div className="pl-8 pt-2 space-y-2 border-l-2 border-stone-200 dark:border-stone-800 ml-4">
                        {c.replies.map(rep => (
                          <div key={rep.id} className="text-xs space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-stone-800 dark:text-stone-200">{rep.userName}</span>
                              {rep.isHost && (
                                <span className="text-[9px] bg-[#e4002b] text-white font-bold px-1 rounded">Host</span>
                              )}
                              <span className="text-[10px] text-stone-400">{new Date(rep.createdAt).toLocaleDateString()}</span>
                            </div>
                            <p className="text-stone-600 dark:text-stone-300">{rep.text}</p>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Nested Reply Input Box */}
                    {activeReplyId === c.id && (
                      <div className="pl-8 pt-2 flex gap-2">
                        <input
                          type="text"
                          value={replyText}
                          onChange={e => setReplyText(e.target.value)}
                          placeholder="Write a reply..."
                          className="flex-1 px-3 py-1.5 bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-xl text-xs outline-none"
                        />
                        <button
                          onClick={() => handleAddReply(c.id)}
                          className="px-3 py-1.5 bg-[#e4002b] text-white rounded-xl text-xs font-bold cursor-pointer"
                        >
                          Send
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Guest Reviews Section */}
          <div className="pt-6 border-t border-stone-200 dark:border-stone-800 space-y-4">
            <h3 className="text-base font-extrabold text-stone-900 dark:text-white">
              Verified Guest Reviews ({reviews.length})
            </h3>

            {/* Review Form */}
            <div className="p-4 rounded-2xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-3">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold">Your Rating:</span>
                <div className="flex items-center gap-1">
                  {[1, 2, 3, 4, 5].map(star => (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setRatingInput(star)}
                      className="cursor-pointer"
                    >
                      <Star
                        className={`w-4 h-4 ${
                          star <= ratingInput ? 'text-amber-500 fill-amber-500' : 'text-stone-300 dark:text-stone-700'
                        }`}
                      />
                    </button>
                  ))}
                </div>
              </div>

              <textarea
                value={commentInput}
                onChange={e => setCommentInput(e.target.value)}
                placeholder="Share your stay experience (unlocked for verified guests)..."
                rows={2}
                className="w-full px-3 py-2 bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-xl text-xs outline-none focus:border-[#e4002b]"
              />

              <div className="flex items-center justify-between">
                {reviewMsg && <span className="text-xs font-bold text-emerald-600">{reviewMsg}</span>}
                <button
                  onClick={handleReviewSubmit}
                  disabled={reviewLoading}
                  className="ml-auto px-4 py-1.5 bg-[#e4002b] hover:bg-[#c90026] text-white rounded-full text-xs font-bold transition-all cursor-pointer disabled:opacity-50"
                >
                  {reviewLoading ? 'Posting...' : 'Post Review'}
                </button>
              </div>
            </div>

            {/* Reviews Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {reviews.length === 0 ? (
                <p className="text-xs text-stone-400 italic">No reviews yet for this stay.</p>
              ) : (
                reviews.map(r => (
                  <div
                    key={r.id}
                    className="p-3.5 rounded-2xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-stone-800 dark:text-stone-200">
                        {r.guestName || r.userName || 'Verified Guest'}
                      </span>
                      <div className="flex items-center text-amber-500 text-xs">
                        <Star className="w-3 h-3 fill-current mr-0.5" />
                        <span>{r.rating}</span>
                      </div>
                    </div>
                    <p className="text-xs text-stone-600 dark:text-stone-400">{r.comment}</p>
                    <span className="text-[10px] text-stone-400">{new Date(r.createdAt).toLocaleDateString()}</span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Video Sponsor Ads Footer Strip (Up to 10 slots) */}
          <div className="pt-6 border-t border-stone-200 dark:border-stone-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-full bg-gradient-to-tr from-[#ff2e93] to-[#8b5cf6] flex items-center justify-center text-white">
                  <Megaphone className="w-3.5 h-3.5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-xs font-black uppercase tracking-wider text-stone-900 dark:text-white">
                      Featured Sponsors & Local Experiences
                    </h3>
                    <span className="text-[10px] px-2 py-0.5 rounded-full font-extrabold bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300">
                      {activeAds.length}/10 Slots
                    </span>
                  </div>
                  <p className="text-[11px] text-stone-500">Chauffeurs, island cruises, breakfast deliveries & tour guides</p>
                </div>
              </div>
              <button
                disabled={activeAds.length >= 10}
                onClick={() => {
                  if (activeAds.length >= 10) return;
                  if (!user) onOpenAuth?.();
                  else setAdvertModalOpen(true);
                }}
                className={`px-3.5 py-1.5 rounded-full text-white text-[11px] font-extrabold flex items-center gap-1.5 shadow-sm transition-all cursor-pointer ${
                  activeAds.length >= 10
                    ? 'bg-stone-400 dark:bg-stone-700 opacity-60 cursor-not-allowed'
                    : 'bg-gradient-to-r from-[#ff2e93] to-[#8b5cf6] hover:opacity-95'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>
                  {activeAds.length >= 10
                    ? 'Slots full'
                    : `Advertise Here (@ KES 100/day)`}
                </span>
              </button>
            </div>

            {activeAds.length === 0 ? (
              <div className="p-5 rounded-2xl bg-stone-50 dark:bg-stone-900/60 border border-dashed border-stone-300 dark:border-stone-700 text-center space-y-1.5">
                <p className="text-xs font-bold text-stone-700 dark:text-stone-300">Sponsor Slots Available for this Listing</p>
                <p className="text-[11px] text-stone-500 max-w-sm mx-auto">
                  Place your advert exclusively on this listing&apos;s footer and its related Short videos for your paid duration.
                </p>
                <button
                  onClick={() => {
                    if (!user) onOpenAuth?.();
                    else setAdvertModalOpen(true);
                  }}
                  className="mt-1 px-4 py-1.5 rounded-full bg-stone-200 dark:bg-stone-800 text-stone-800 dark:text-stone-200 text-xs font-bold hover:bg-stone-300 cursor-pointer"
                >
                  Reserve Slot #1
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {activeAds.map(ad => (
                  <div
                    key={ad.id}
                    className="p-3.5 rounded-2xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 flex flex-col justify-between space-y-2.5 shadow-xs hover:border-purple-400 dark:hover:border-purple-600 transition-all"
                  >
                    <div className="flex items-start gap-2.5">
                      <img
                        src={ad.imageUrl}
                        alt={ad.title}
                        className="w-14 h-14 rounded-xl object-cover shrink-0 border border-stone-200 dark:border-stone-700"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[9px] font-black uppercase px-1.5 py-0.5 bg-stone-200 dark:bg-stone-700 text-stone-700 dark:text-stone-300 rounded">
                            AD
                          </span>
                          <span className="text-[10px] font-bold text-[#ff2e93] truncate">
                            {ad.tag || 'Sponsor'}
                          </span>
                        </div>
                        <h4 className="text-xs font-bold text-stone-900 dark:text-white truncate mt-0.5">{ad.title}</h4>
                        <p className="text-[11px] text-stone-500 dark:text-stone-400 line-clamp-2 leading-snug">{ad.description}</p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-stone-100 dark:border-stone-800 text-xs">
                      {ad.contactPhone ? (
                        <a
                          href={`tel:${ad.contactPhone}`}
                          className="text-[11px] font-bold text-stone-700 dark:text-stone-300 flex items-center gap-1 hover:text-[#e4002b]"
                        >
                          <PhoneCall className="w-3 h-3 text-stone-400" />
                          <span>Contact</span>
                        </a>
                      ) : (
                        <span className="text-[10px] text-stone-400">Verified Sponsor</span>
                      )}
                      <a
                        href={ad.targetUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[11px] font-extrabold text-[#8b5cf6] hover:underline flex items-center gap-1"
                      >
                        <span>Open Link</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Complimentary Gifts Selector Modal */}
      <ComplimentaryGiftsSelector
        isModal
        isOpen={giftPickerOpen}
        onClose={() => setGiftPickerOpen(false)}
        selectedGifts={selectedGifts}
        onChange={setSelectedGifts}
        title={`Complimentary Gifts for ${stay.title}`}
      />

      {/* Sponsor Advert Modal */}
      <AdvertModal
        stayId={stay.id}
        stayTitle={stay.title}
        stayThumbnail={stay.thumbnailUrl || stay.images?.[0]}
        isOpen={advertModalOpen}
        onClose={() => setAdvertModalOpen(false)}
        user={user}
        userWalletBalance={userWalletBalance}
        onOpenAuth={() => onOpenAuth?.()}
        onOpenTopup={() => onOpenTopup?.()}
        onAdCreated={newAd => {
          if (newAd) {
            setActiveAds(prev => {
              const next = [newAd, ...prev.filter(a => a.id !== newAd.id)];
              onUpdateStay?.(stay.id, { activeAds: next });
              return next;
            });
          } else {
            loadActiveAds();
          }
          onRefreshWallet?.();
        }}
        showToast={showToast || (() => {})}
      />

      {/* Virality Analytics Modal */}
      <ViralityModal
        stayOrPostId={stay.id}
        title={stay.title}
        isOpen={viralityModalOpen}
        onClose={() => setViralityModalOpen(false)}
      />

      {/* Followers List Modal */}
      {followersModalOpen && (
        <div
          onClick={() => setFollowersModalOpen(false)}
          className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={e => e.stopPropagation()}
            className="w-full max-w-sm bg-white dark:bg-[#15171e] border border-stone-200 dark:border-stone-800 rounded-2xl p-4 shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between border-b border-stone-100 dark:border-stone-800 pb-2">
              <div className="text-xs font-extrabold text-stone-900 dark:text-white">
                {stay.hostName || 'Host'} · {formatCount(followerCount)} followers
              </div>
              <button
                type="button"
                onClick={() => setFollowersModalOpen(false)}
                className="p-1 rounded-full text-stone-400 hover:text-stone-700 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {loadingFollowers ? (
              <div className="py-6 text-center text-xs text-stone-400">Loading followers...</div>
            ) : followersList.length === 0 ? (
              <div className="py-6 text-center text-xs text-stone-400">No followers yet.</div>
            ) : (
              <ul className="max-h-60 overflow-y-auto divide-y divide-stone-100 dark:divide-stone-800 text-xs">
                {followersList.map(f => (
                  <li key={f.followerEmail} className="py-2 flex items-center justify-between">
                    <div>
                      <div className="font-bold text-stone-900 dark:text-white">{f.name}</div>
                      {f.username && <div className="text-[10px] text-stone-400">@{f.username}</div>}
                    </div>
                    <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-full bg-stone-100 dark:bg-stone-800 text-stone-500">
                      {f.role === 'owner' ? 'Host' : f.role || 'Guest'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

