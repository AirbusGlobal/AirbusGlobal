import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Stay, Currency, CURRENCY_RATES, AdRequest } from '../types';
import { api } from '../api';
import {
  Heart,
  Star,
  Play,
  Zap,
  Award,
  MessageSquare,
  BadgeDollarSign,
  Calendar,
  ExternalLink,
  PhoneCall,
  Volume2,
  VolumeX,
  Eye,
  ThumbsUp,
  Youtube,
  Gift,
  Video,
  Images,
  Megaphone,
  Clock,
  Users,
  UserPlus,
  UserCheck,
  RotateCcw,
  Loader2,
  X,
} from 'lucide-react';
import { VerifiedBadge } from './VerifiedBadge';
import { SharedVideoPlayer } from './shared/SharedVideoPlayer';
import { useCardTranslation } from '../context/TranslationContext';
import { formatCount } from '../utils/formatCount';
import { getListingDisplayPricing } from '../shared/pricingEngine';

interface StayCardProps {
  stay: Stay;
  isSaved: boolean;
  onToggleSave: (stayId: string) => void;
  onSelectStay: (stayId: string) => void;
  onCheckAvailability: (stayId: string) => void;
  onBookNow: (stayId: string) => void;
  onChatHost: (stayId: string) => void;
  onNegotiate: (stayId: string) => void;
  onAdvertiseStay?: (stay: Stay) => void;
  onUpdateStay?: (stayId: string, patch: Partial<Stay>) => void;
  onHover: (stayId: string | null) => void;
  currency: Currency;
  workView?: boolean;
  blackFridayActive?: boolean;
}

function formatAdRemaining(endTs: number | null | undefined, nowMs: number): string {
  if (!endTs || endTs <= nowMs) return 'Ending';
  const diffMs = endTs - nowMs;
  const days = Math.floor(diffMs / 86_400_000);
  if (days >= 1) return `${days}d left`;
  const hours = Math.floor(diffMs / 3_600_000);
  if (hours >= 1) return `${hours}h left`;
  const mins = Math.max(1, Math.ceil(diffMs / 60_000));
  return `${mins}m left`;
}

function countryCodeToFlag(code?: string): string {
  if (!code || code.length !== 2) return '🌍';
  return code
    .toUpperCase()
    .split('')
    .map(c => String.fromCodePoint(127397 + c.charCodeAt(0)))
    .join('');
}

export const StayCard: React.FC<StayCardProps> = ({
  stay,
  isSaved,
  onToggleSave,
  onSelectStay,
  onCheckAvailability,
  onBookNow,
  onChatHost,
  onNegotiate,
  onAdvertiseStay,
  onUpdateStay,
  onHover,
  currency,
  workView = false,
  blackFridayActive = false,
}) => {
  const [isVideoPlaying, setIsVideoPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const videoRef = useRef<HTMLVideoElement>(null);
  const recordedAdViewsRef = useRef<Set<string>>(new Set());

  // Live engagement counts synced with backend + SSE
  const ownerKey = (stay.ownerEmail || stay.owner || '').toLowerCase();
  const [viewsCount, setViewsCount] = useState<number>(stay.views || 0);
  const [likesCount, setLikesCount] = useState<number>(stay.likesCount || 0);
  const [isLiked, setIsLiked] = useState<boolean>(Boolean(stay.isLikedByViewer));
  const [followerCount, setFollowerCount] = useState<number>(stay.hostFollowerCount || 0);
  const [isFollowing, setIsFollowing] = useState<boolean>(Boolean(stay.isFollowingHost));
  const [followersModalOpen, setFollowersModalOpen] = useState(false);
  const [followersList, setFollowersList] = useState<
    Array<{ followerEmail: string; name: string; username?: string; role?: string; followedAt: number }>
  >([]);
  const [loadingFollowers, setLoadingFollowers] = useState(false);

  useEffect(() => {
    setViewsCount(stay.views || 0);
    setLikesCount(stay.likesCount || 0);
    if (typeof stay.isLikedByViewer === 'boolean') setIsLiked(stay.isLikedByViewer);
    setFollowerCount(stay.hostFollowerCount || 0);
    if (typeof stay.isFollowingHost === 'boolean') setIsFollowing(stay.isFollowingHost);
  }, [
    stay.id,
    stay.views,
    stay.likesCount,
    stay.isLikedByViewer,
    stay.hostFollowerCount,
    stay.isFollowingHost,
  ]);

  useEffect(() => {
    const onEngagement = (evt: Event) => {
      const payload = (evt as CustomEvent).detail || {};
      if ((payload.targetType === 'listing' || payload.targetType === 'stay') && payload.targetId === stay.id) {
        if (typeof payload.viewsCount === 'number') setViewsCount(payload.viewsCount);
        if (typeof payload.likesCount === 'number') setLikesCount(payload.likesCount);
      } else if (
        payload.targetType === 'host' &&
        ownerKey &&
        String(payload.ownerEmail || payload.targetId || '').toLowerCase() === ownerKey
      ) {
        if (typeof payload.followerCount === 'number') setFollowerCount(payload.followerCount);
      }
    };
    window.addEventListener('airbus:engagement-update', onEngagement);
    return () => window.removeEventListener('airbus:engagement-update', onEngagement);
  }, [stay.id, ownerKey]);

  const displayPricing = useMemo(() => getListingDisplayPricing(stay), [stay]);

  const liveAds = useMemo<AdRequest[]>(() => {
    const raw = stay.activeAds || [];
    return raw.filter(ad => {
      const targetId = ad.stayId || ad.listingId;
      if (targetId !== stay.id) return false;
      if (ad.status !== 'active' && ad.status !== 'approved') return false;
      const endTs = ad.end_at ?? ad.expiresAt;
      return !endTs || endTs > nowMs;
    });
  }, [stay.activeAds, stay.id, nowMs]);

  useEffect(() => {
    setNowMs(Date.now());
  }, [stay.activeAds, stay.id]);

  useEffect(() => {
    if (liveAds.length === 0) return;
    const now = Date.now();
    const soonestEnd = liveAds
      .map(ad => ad.end_at ?? ad.expiresAt)
      .filter((t): t is number => typeof t === 'number' && t > now)
      .sort((a, b) => a - b)[0];
    if (!soonestEnd) return;
    const delayMs = Math.max(50, Math.min(2_147_483_647, soonestEnd - now + 100));
    const timer = window.setTimeout(() => {
      setNowMs(Date.now());
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [liveAds]);

  useEffect(() => {
    for (const ad of liveAds) {
      if (!recordedAdViewsRef.current.has(ad.id)) {
        recordedAdViewsRef.current.add(ad.id);
        api.recordAdView(ad.id).catch(() => {});
      }
    }
  }, [liveAds]);

  // Format currency
  const formatMoney = (price: number) => {
    const rate = CURRENCY_RATES[currency] || 1;
    const converted = Math.round(price * rate);
    return `${currency} ${converted.toLocaleString()}`;
  };

  // Badge logic matching original
  const isSuperhost = stay.rating >= 4.85 && stay.reviewsCount >= 40;
  const isOwnerExpired = !!stay.ownerSubscriptionExpired || stay.status === 'expired' || stay.status === 'delisted' || !!stay.isDelisted;
  const isPlusLocked = Boolean(stay.plusLocked);
  const bookingLocked = isOwnerExpired || isPlusLocked;

  // Dynamic CSS gradient matching hue
  const cardGradient = `linear-gradient(135deg, hsl(${stay.gradientHue[0]}, 55%, 32%), hsl(${stay.gradientHue[1]}, 60%, 20%))`;

  const effectiveVideoUrl = stay.media?.video?.url || stay.videoUrl;
  const effectiveThumbnail =
    stay.thumbnailUrl ||
    stay.media?.video?.thumbnail ||
    (stay.media?.photos && stay.media.photos[0]?.url) ||
    (stay.images && stay.images[0]);
  const hasVideoTour = Boolean(effectiveVideoUrl);
  const photosCount = stay.media?.photos?.length || stay.images?.length || 0;

  const handleMouseEnter = () => {
    onHover(stay.id);
    if (videoRef.current) {
      videoRef.current.play().catch(() => {});
      setIsVideoPlaying(true);
    }
  };

  const handleMouseLeave = () => {
    onHover(null);
    if (videoRef.current) {
      videoRef.current.pause();
      setIsVideoPlaying(false);
    }
  };

  const commentsCount = (stay.comments || []).length;

  useEffect(() => {
    if (stay.isPromoted) {
      api.recordPromoImpression(stay.id).catch(() => {});
    }
  }, [stay.id, stay.isPromoted]);

  const handleToggleCardLike = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const prevLiked = isLiked;
    const prevCount = likesCount;
    const nextLiked = !prevLiked;
    const optimisticCount = nextLiked ? prevCount + 1 : Math.max(0, prevCount - 1);
    setIsLiked(nextLiked);
    setLikesCount(optimisticCount);
    try {
      const res = await api.toggleLikeStay(stay.id);
      setIsLiked(res.liked);
      setLikesCount(res.likesCount);
      onUpdateStay?.(stay.id, { isLikedByViewer: res.liked, likesCount: res.likesCount });
    } catch (err: any) {
      setIsLiked(prevLiked);
      setLikesCount(prevCount);
      if (err?.status === 401) {
        window.dispatchEvent(new CustomEvent('airbus:require-auth', { detail: { returnStayId: stay.id } }));
      } else if (err?.message) {
        window.dispatchEvent(new CustomEvent('airbus:toast', { detail: { message: err.message, type: 'error' } }));
      }
    }
  };

  const handleToggleCardFollow = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!ownerKey) return;
    const prevFollowing = isFollowing;
    const prevCount = followerCount;
    const nextFollowing = !prevFollowing;
    setIsFollowing(nextFollowing);
    setFollowerCount(nextFollowing ? prevCount + 1 : Math.max(0, prevCount - 1));
    try {
      const res = await api.toggleFollowHost(ownerKey);
      setIsFollowing(res.isFollowing);
      setFollowerCount(res.followerCount);
    } catch (err: any) {
      setIsFollowing(prevFollowing);
      setFollowerCount(prevCount);
      if (err?.status === 401) {
        window.dispatchEvent(new CustomEvent('airbus:require-auth'));
      }
    }
  };

  const handleOpenFollowersList = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!ownerKey) return;
    setFollowersModalOpen(true);
    setLoadingFollowers(true);
    try {
      const res = await api.getOwnerFollowers(ownerKey);
      setFollowersList(res.followers || []);
      if (typeof res.followerCount === 'number') setFollowerCount(res.followerCount);
    } catch {
      setFollowersList([]);
    } finally {
      setLoadingFollowers(false);
    }
  };

  // Global Card Translation (translates title, description/message, location, tags, buttons & badges without altering names/prices)
  const translatableCardTexts = useMemo(() => {
    const items: Array<string | undefined | null> = [
      stay.title,
      stay.location,
      stay.country,
      stay.category,
      stay.type,
      stay.hostMessage,
      stay.escapeOfferTitle,
      ...(stay.welcomeGifts || []).slice(0, 2),
      ...(stay.plusServices || []).slice(0, 3),
      'Promoted Boost',
      'Instant',
      'Superhost',
      'AirBus Verified',
      'Host',
      'Availability',
      'Book now',
      'Chat host',
      'Negotiate',
      'Book direct on WhatsApp',
      'VVVIP Locked',
      'Unavailable',
      'Advertise Here (@ KES 100/day)',
      'Sponsored',
      'Visit',
      'Call',
      'Follow',
      'Following',
      'followers',
      'guests',
      'bed',
      'beds',
      'from',
      '/ month',
      ...liveAds.flatMap(ad => [ad.title, ad.description, ad.tag]),
    ];
    return items;
  }, [stay, liveAds]);

  const {
    t,
    loading: translatingCard,
    failed: translationFailed,
    retry: retryTranslation,
    isRtl,
  } = useCardTranslation(translatableCardTexts, {
    protectedTokens: [stay.hostName, stay.whatsapp, stay.hostPhone],
  });

  const handleCardClick = () => {
    if (stay.isPromoted) {
      api.recordPromoClick(stay.id).catch(() => {});
    }
    onSelectStay(stay.id);
  };

  return (
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className={`group bg-white dark:bg-[#15171e] rounded-2xl overflow-hidden border ${
        stay.isPromoted
          ? 'border-amber-400/60 dark:border-amber-500/50 shadow-md shadow-amber-500/5 ring-1 ring-amber-400/20'
          : 'border-[#e6e6e1] dark:border-[#262934] shadow-sm'
      } hover:shadow-xl transition-all duration-300 flex flex-col justify-between`}
    >
      {/* Media Thumbnail Container with Video Preview */}
      <div
        className="relative aspect-[16/10] overflow-hidden cursor-pointer flex items-center justify-center text-white"
        style={{ background: cardGradient }}
        onClick={handleCardClick}
      >
        {/* Background Image / YouTube thumbnail fallback */}
        {effectiveThumbnail && (
          <img
            src={effectiveThumbnail}
            alt={stay.title}
            className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-500 ${
              isVideoPlaying ? 'opacity-0' : 'opacity-85 group-hover:scale-105 transition-transform duration-700'
            }`}
          />
        )}

        {/* Video Element for MP4 / MOV */}
        {effectiveVideoUrl && !stay.youtubeVideoId && (
          <SharedVideoPlayer
            externalRef={videoRef}
            src={effectiveVideoUrl}
            poster={effectiveThumbnail}
            compact
            controls={false}
            loop
            muted={isMuted}
            playsInline
            preload="metadata"
            className={`absolute inset-0 w-full h-full transition-opacity duration-300 ${
              isVideoPlaying ? 'opacity-100' : 'opacity-0'
            }`}
            videoClassName="w-full h-full object-cover"
          />
        )}

        {/* Gradient Overlay for Legibility */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-black/30 pointer-events-none" />

        {/* Top Badges */}
        <div className="absolute top-2.5 left-2.5 flex flex-wrap gap-1.5 z-10 max-w-[78%]">
          {stay.isPromoted && (
            <span className="bg-gradient-to-r from-amber-500 via-rose-500 to-purple-600 text-white font-black text-[10px] px-2.5 py-0.5 rounded-full uppercase tracking-wider shadow-lg flex items-center gap-1 border border-white/20 animate-pulse">
              <span>🚀</span> {t('Promoted Boost')}
            </span>
          )}
          {stay.isPlusVVVIP && (
            <span className="bg-stone-950/90 text-amber-300 font-black text-[10px] px-2 py-0.5 rounded-full uppercase tracking-wider border border-amber-400/50 shadow-sm">
              AirBus Plus {isPlusLocked ? '· 🔒 VVVIP' : '· VVVIP'}
            </span>
          )}
          <span className="bg-[#fbbf24] text-stone-950 font-black text-[10px] px-2 py-0.5 rounded-full uppercase tracking-wider shadow-sm">
            {t(stay.category)}
          </span>
          <span className="bg-black/60 backdrop-blur-sm text-white font-bold text-[10px] px-2 py-0.5 rounded-full">
            {t(stay.type)}
          </span>

          {hasVideoTour && photosCount > 0 ? (
            <span className="bg-black/60 backdrop-blur-sm text-stone-200 font-bold text-[10px] px-2 py-0.5 rounded-full flex items-center gap-1 border border-white/10">
              <Video className="w-2.5 h-2.5 text-[#ff2e93]" />
              <span>Tour + {photosCount}P</span>
            </span>
          ) : hasVideoTour ? (
            <span className="bg-black/60 backdrop-blur-sm text-stone-200 font-bold text-[10px] px-2 py-0.5 rounded-full flex items-center gap-1 border border-white/10">
              <Video className="w-2.5 h-2.5 text-[#ff2e93]" />
              <span>Video</span>
            </span>
          ) : (
            <span className="bg-black/60 backdrop-blur-sm text-stone-200 font-bold text-[10px] px-2 py-0.5 rounded-full flex items-center gap-1 border border-white/10">
              <Images className="w-2.5 h-2.5 text-[#22d3ee]" />
              <span>{photosCount}P</span>
            </span>
          )}

          {stay.youtubeVideoId && (
            <span className="bg-[#ff0000]/90 text-white font-bold text-[10px] px-2 py-0.5 rounded-full flex items-center gap-1 shadow-sm">
              <Youtube className="w-2.5 h-2.5" /> YouTube
            </span>
          )}

          {stay.instantBook && (
            <span className="bg-emerald-500/90 text-white font-bold text-[10px] px-2 py-0.5 rounded-full flex items-center gap-0.5">
              <Zap className="w-2.5 h-2.5" /> {t('Instant')}
            </span>
          )}

          {isSuperhost && (
            <span className="bg-[#e4002b]/90 text-white font-bold text-[10px] px-2 py-0.5 rounded-full flex items-center gap-0.5">
              <Award className="w-2.5 h-2.5" /> {t('Superhost')}
            </span>
          )}
        </div>

        {/* AirBus Verified Animated Neon Badge (Upper-Right Corner, 8-12px Inset) */}
        <VerifiedBadge isAbsolute size="md" />

        {/* Heart Wishlist Button (Adjacent to Verified Badge, fully accessible) */}
        <button
          onClick={e => {
            e.stopPropagation();
            onToggleSave(stay.id);
          }}
          className={`absolute top-2.5 right-[3.5rem] md:right-[4.25rem] z-10 w-8 h-8 rounded-full flex items-center justify-center transition-all ${
            isSaved
              ? 'bg-[#e4002b] text-white shadow-md scale-105'
              : 'bg-black/50 backdrop-blur-sm text-white hover:bg-black/70'
          }`}
          title={isSaved ? 'Remove from wishlist' : 'Save to wishlist'}
        >
          <Heart className={`w-4 h-4 ${isSaved ? 'fill-current' : ''}`} />
        </button>

        {/* Center Play Icon Badge */}
        {!isVideoPlaying && (
          <div className="w-11 h-11 rounded-full bg-black/50 backdrop-blur-sm border border-white/20 flex items-center justify-center shadow-lg group-hover:scale-110 transition-transform">
            <Play className="w-5 h-5 text-white ml-0.5 fill-white" />
          </div>
        )}

        {/* Audio Toggle (when native video is playing) */}
        {isVideoPlaying && (
          <button
            onClick={e => {
              e.stopPropagation();
              setIsMuted(!isMuted);
            }}
            className="absolute bottom-2.5 left-2.5 z-10 bg-black/60 backdrop-blur-sm text-white p-1.5 rounded-full hover:bg-black/80"
            title={isMuted ? 'Unmute video' : 'Mute video'}
          >
            {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>
        )}

        {/* Live Social Badges (Views & Likes) */}
        <div className="absolute bottom-2.5 left-2.5 z-10 flex items-center gap-1.5 text-[10px] font-bold text-white/90 drop-shadow">
          <span
            className="flex items-center gap-0.5 bg-black/50 backdrop-blur-sm px-1.5 py-0.5 rounded"
            title={`${viewsCount.toLocaleString()} views`}
          >
            <Eye className="w-3 h-3 text-stone-300" />
            {formatCount(viewsCount)}
          </span>
          <button
            type="button"
            onClick={handleToggleCardLike}
            className={`flex items-center gap-0.5 px-1.5 py-0.5 rounded transition-colors cursor-pointer ${
              isLiked
                ? 'bg-[#ff2e93] text-white'
                : 'bg-black/50 backdrop-blur-sm text-white/90 hover:bg-black/75'
            }`}
            title={isLiked ? 'Unlike listing' : 'Like listing'}
          >
            <ThumbsUp className={`w-3 h-3 ${isLiked ? 'fill-current text-white' : 'text-pink-400'}`} />
            {formatCount(likesCount)}
          </button>
          {commentsCount > 0 && (
            <span className="flex items-center gap-0.5 bg-black/50 backdrop-blur-sm px-1.5 py-0.5 rounded">
              <MessageSquare className="w-3 h-3 text-amber-300" />
              {formatCount(commentsCount)}
            </span>
          )}
        </div>

        {/* Bottom Right Price Pill (Single authoritative pricing engine — max 1 discount & 1 strikethrough) */}
        <div className="absolute right-2.5 bottom-2.5 text-right font-extrabold text-sm drop-shadow-[0_1px_4px_rgba(0,0,0,0.8)] z-10 flex flex-col items-end">
          {!workView && displayPricing.hasDiscount && displayPricing.primaryDiscount && (
            <div className="flex items-center gap-1.5 mb-0.5">
              <span className="line-through text-stone-300/80 text-xs font-normal">
                {formatMoney(displayPricing.basePricePerNight)}
              </span>
              <span
                className={`${
                  displayPricing.primaryDiscount.kind === 'black_friday'
                    ? 'bg-rose-600 text-white'
                    : 'bg-amber-500 text-black'
                } font-black text-[10px] px-1.5 py-0.2 rounded shadow`}
              >
                {displayPricing.primaryDiscount.label}
              </span>
            </div>
          )}
          <div>
            <span className="text-[11px] font-normal opacity-85 mr-1">from</span>
            <span className="text-white text-base tracking-tight font-black">
              {workView && stay.monthlyPrice
                ? formatMoney(stay.monthlyPrice)
                : formatMoney(displayPricing.finalPricePerNight)}
            </span>
            <span className="text-[11px] font-normal opacity-85 ml-1">
              {workView && stay.monthlyPrice ? '/ month' : '/ night'}
            </span>
          </div>
          {stay.isWorldWide && stay.localCurrency && stay.localCurrencyPrice && (
            <div className="text-[10px] text-stone-200/90 font-semibold">
              Local: {stay.localCurrency} {stay.localCurrencyPrice.toLocaleString()}/night
            </div>
          )}
        </div>
      </div>

      {/* Body Content */}
      <div className="p-3.5 flex flex-col flex-1 justify-between gap-2.5">
        <div>
          {(translatingCard || translationFailed) && (
            <div className="mb-1.5 flex items-center justify-between gap-2 text-[10px]">
              {translatingCard ? (
                <span className="inline-flex items-center gap-1 text-purple-600 dark:text-purple-400 font-semibold">
                  <Loader2 className="w-2.5 h-2.5 animate-spin" />
                  <span>Translating...</span>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    retryTranslation();
                  }}
                  className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300 hover:underline font-semibold cursor-pointer"
                >
                  <RotateCcw className="w-2.5 h-2.5" />
                  <span>Translation unavailable — Retry</span>
                </button>
              )}
            </div>
          )}

          <div className="flex items-start justify-between gap-2 mb-1">
            <h3
              onClick={() => onSelectStay(stay.id)}
              className="text-sm font-bold text-stone-900 dark:text-white leading-snug line-clamp-1 hover:text-[#e4002b] transition-colors cursor-pointer"
            >
              {t(stay.title)}
            </h3>
            {stay.reviewsCount > 0 ? (
              <div className="flex items-center gap-1 text-xs font-bold text-stone-800 dark:text-stone-200 shrink-0">
                <Star className="w-3 h-3 text-amber-500 fill-amber-500" />
                <span>{stay.rating.toFixed(1)}</span>
                <span className="text-[11px] text-stone-400 font-normal">({stay.reviewsCount})</span>
              </div>
            ) : (
              <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold bg-emerald-50 dark:bg-emerald-950/60 px-1.5 py-0.5 rounded">
                NEW
              </span>
            )}
          </div>

          <div className="text-xs text-stone-500 dark:text-stone-400 flex items-center gap-1.5 line-clamp-1">
            <span>{stay.isWorldWide ? countryCodeToFlag(stay.countryCode) : '📍'}</span>
            <span>{t(stay.location)}</span>
            {stay.country && (
              <span className="text-[10px] font-semibold text-stone-400">· {t(stay.country)}</span>
            )}
          </div>

          <div className="text-xs text-stone-500 dark:text-stone-400 mt-1">
            {stay.guests} {t('guests')} · {stay.beds} {t(stay.beds === 1 ? 'bed' : 'beds')} · {stay.area} m²
            {stay.wifiSpeedMbps ? ` · ${stay.wifiSpeedMbps} Mbps Fiber` : ''}
          </div>

          {stay.isEscapeOffer && stay.escapeValidFrom && stay.escapeValidTo && (
            <div className="text-[11px] text-amber-600 dark:text-amber-400 font-semibold mt-1">
              {t(stay.escapeOfferTitle || 'Special Escape Offer')} · {stay.escapeValidFrom} → {stay.escapeValidTo}
            </div>
          )}

          {stay.isPlusVVVIP && stay.plusServices && stay.plusServices.length > 0 && (
            <div className="text-[11px] text-amber-500 font-semibold mt-1 line-clamp-1">
              AirBus Plus: {stay.plusServices.slice(0, 3).map(s => t(s)).join(' · ')}
            </div>
          )}

          <div className="text-[11px] text-stone-400 dark:text-stone-500 mt-1 flex items-center justify-between gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block"></span>
              {t('AirBus Verified')}
            </span>
            <div className="flex items-center gap-1.5">
              {stay.hostName && (
                <span className="text-[10px] text-stone-400 truncate max-w-[125px]">
                  {t('Host')}: <span className="text-stone-600 dark:text-stone-300 font-semibold">{stay.hostName}</span>
                </span>
              )}
              {ownerKey && (
                <>
                  <button
                    type="button"
                    onClick={handleOpenFollowersList}
                    className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-stone-500 dark:text-stone-400 hover:text-stone-800 dark:hover:text-stone-200 cursor-pointer"
                    title="View host followers"
                  >
                    <Users className="w-2.5 h-2.5" />
                    <span>{formatCount(followerCount)}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleCardFollow}
                    className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-bold cursor-pointer transition-colors ${
                      isFollowing
                        ? 'bg-stone-200 dark:bg-stone-800 text-stone-700 dark:text-stone-300'
                        : 'bg-[#e4002b]/10 text-[#e4002b] hover:bg-[#e4002b]/20'
                    }`}
                  >
                    {isFollowing ? <UserCheck className="w-2.5 h-2.5" /> : <UserPlus className="w-2.5 h-2.5" />}
                    <span>{t(isFollowing ? 'Following' : 'Follow')}</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Welcome Gifts Chip */}
          {stay.welcomeGifts && stay.welcomeGifts.length > 0 && (
            <div className="mt-2 flex items-center gap-1.5 overflow-hidden">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20 truncate">
                <Gift className="w-3 h-3 text-amber-500 shrink-0" />
                <span className="truncate">🎁 {t(stay.welcomeGifts[0])}</span>
                {stay.welcomeGifts.length > 1 && (
                  <span className="text-[9px] opacity-75 font-semibold shrink-0">
                    +{stay.welcomeGifts.length - 1}
                  </span>
                )}
              </span>
            </div>
          )}

          {/* Host Personal Message Preview */}
          {stay.hostMessage && (
            <p className="mt-1.5 text-[11px] text-stone-500 dark:text-stone-400 italic line-clamp-1 border-l-2 border-[#e4002b]/40 pl-2">
              “{t(stay.hostMessage)}”
            </p>
          )}
        </div>

        {/* 4 Action Buttons Grid */}
        <div className="space-y-1.5 pt-1">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => onCheckAvailability(stay.id)}
              className="px-2.5 py-1.5 rounded-full text-[11px] font-semibold border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-800 hover:bg-stone-50 dark:hover:bg-stone-700 text-stone-800 dark:text-stone-200 transition-all flex items-center justify-center gap-1 cursor-pointer"
            >
              <Calendar className="w-3 h-3 text-stone-400" />
              <span>{t('Availability')}</span>
            </button>

            {bookingLocked ? (
              <button
                disabled
                className="px-2.5 py-1.5 rounded-full text-[11px] font-bold bg-stone-200 dark:bg-stone-800 text-stone-500 dark:text-stone-400 cursor-not-allowed flex items-center justify-center gap-1"
                title={
                  isPlusLocked
                    ? 'AirBus Plus VVVIP membership is required to book this listing'
                    : 'This listing is temporarily unavailable (host subscription inactive)'
                }
              >
                <span>{t(isPlusLocked ? 'VVVIP Locked' : 'Unavailable')}</span>
              </button>
            ) : (
              <button
                onClick={() => onBookNow(stay.id)}
                className="px-2.5 py-1.5 rounded-full text-[11px] font-bold bg-[#e4002b] hover:bg-[#c90026] text-white transition-all shadow-sm flex items-center justify-center gap-1 cursor-pointer"
              >
                <span>{t('Book now')}</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => onChatHost(stay.id)}
              disabled={isPlusLocked}
              className={`px-2.5 py-1.5 rounded-full text-[11px] font-semibold border border-stone-200 dark:border-stone-700 transition-all flex items-center justify-center gap-1 ${
                isPlusLocked
                  ? 'bg-stone-100 dark:bg-stone-900 text-stone-400 cursor-not-allowed'
                  : 'bg-white dark:bg-stone-800 hover:bg-stone-50 dark:hover:bg-stone-700 text-stone-800 dark:text-stone-200 cursor-pointer'
              }`}
            >
              <MessageSquare className="w-3 h-3 text-stone-400" />
              <span>{t('Chat host')}</span>
            </button>

            <button
              onClick={() => onNegotiate(stay.id)}
              disabled={bookingLocked}
              className={`px-2.5 py-1.5 rounded-full text-[11px] font-bold transition-all shadow-sm flex items-center justify-center gap-1 ${
                bookingLocked
                  ? 'bg-stone-200 dark:bg-stone-800 text-stone-400 cursor-not-allowed'
                  : 'bg-gradient-to-r from-[#ff2e93] to-[#8b5cf6] text-white hover:opacity-95 cursor-pointer'
              }`}
            >
              <BadgeDollarSign className="w-3 h-3" />
              <span>{t('Negotiate')}</span>
            </button>
          </div>

          {/* Direct WhatsApp button if phone is present AND subscription is active */}
          {stay.whatsapp && !bookingLocked && (
            <a
              href={`https://wa.me/${stay.whatsapp.replace(/[^0-9]/g, '')}?text=Hello!%20I'm%20inquiring%20about%20your%20stay%20on%20AirBus:%20${encodeURIComponent(
                stay.title
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-1.5 px-3 bg-[#16a34a] hover:bg-[#15803d] text-white text-[11px] font-bold rounded-lg flex items-center justify-center gap-1.5 transition-colors shadow-sm"
            >
              <PhoneCall className="w-3 h-3" />
              <span>{t('Book direct on WhatsApp')}</span>
            </a>
          )}

          {isPlusLocked ? (
            <div className="w-full py-1.5 px-2 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-[10px] font-semibold rounded-lg text-center border border-amber-300/70 dark:border-amber-800/60">
              🔒 AirBus Plus VVVIP membership required for booking &amp; host contact
            </div>
          ) : (
            isOwnerExpired && (
              <div className="w-full py-1.5 px-2 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 text-[10px] font-semibold rounded-lg text-center border border-amber-200 dark:border-amber-900/50">
                🔒 Host contact &amp; booking temporarily paused
              </div>
            )
          )}
        </div>
      </div>

      {/* Listing Card Footer — Scoped Strictly to This Listing (Active Paid Adverts + Advertise CTA) */}
      <footer
        onClick={e => e.stopPropagation()}
        className="border-t border-stone-200/80 dark:border-stone-800 bg-stone-50/90 dark:bg-[#101218] px-3.5 py-2.5 space-y-2"
      >
        {liveAds.length > 0 && (
          <div className="space-y-1.5">
            {liveAds.map(ad => {
              const endTs = ad.end_at ?? ad.expiresAt;
              const safeHref =
                ad.targetUrl && (ad.targetUrl.startsWith('http://') || ad.targetUrl.startsWith('https://'))
                  ? ad.targetUrl
                  : ad.contactPhone
                  ? `tel:${ad.contactPhone}`
                  : undefined;

              return (
                <div
                  key={ad.id}
                  className="flex items-center gap-2.5 p-2 rounded-xl bg-white dark:bg-[#181b24] border border-stone-200 dark:border-stone-800/90"
                >
                  <div className="w-9 h-9 rounded-lg overflow-hidden bg-gradient-to-br from-purple-600/20 to-pink-500/20 shrink-0 border border-stone-200 dark:border-stone-700">
                    {ad.imageUrl && (
                      <img
                        src={ad.imageUrl}
                        alt={ad.title}
                        referrerPolicy="no-referrer"
                        onError={e => {
                          (e.currentTarget as HTMLImageElement).style.display = 'none';
                        }}
                        className="w-full h-full object-cover"
                      />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[10px] leading-none">
                      <span className="font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400">
                        {t('Sponsored')}
                      </span>
                      {ad.tag && (
                        <>
                          <span className="text-stone-300 dark:text-stone-600">·</span>
                          <span className="text-stone-500 dark:text-stone-400 truncate">{t(ad.tag)}</span>
                        </>
                      )}
                      {endTs && (
                        <span className="ml-auto inline-flex items-center gap-0.5 text-[10px] font-medium text-stone-400 shrink-0">
                          <Clock className="w-2.5 h-2.5" />
                          {formatAdRemaining(endTs, nowMs)}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] font-bold text-stone-900 dark:text-white truncate mt-0.5">
                      {t(ad.title)}
                    </p>
                    {ad.description && (
                      <p className="text-[10px] text-stone-500 dark:text-stone-400 truncate">
                        {t(ad.description)}
                      </p>
                    )}
                  </div>
                  {safeHref && (
                    <a
                      href={safeHref}
                      target={safeHref.startsWith('http') ? '_blank' : undefined}
                      rel={safeHref.startsWith('http') ? 'noopener noreferrer' : undefined}
                      onClick={e => {
                        e.stopPropagation();
                        api.recordAdClick(ad.id).catch(() => {});
                      }}
                      className="px-2.5 py-1 rounded-full bg-stone-900 dark:bg-white text-white dark:text-stone-900 text-[10px] font-bold whitespace-nowrap shrink-0 flex items-center gap-1 hover:opacity-90"
                    >
                      <span>{t(safeHref.startsWith('tel:') ? 'Call' : 'Visit')}</span>
                      <ExternalLink className="w-2.5 h-2.5" />
                    </a>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <button
          type="button"
          onClick={e => {
            e.stopPropagation();
            if (onAdvertiseStay) {
              onAdvertiseStay(stay);
            } else {
              onSelectStay(stay.id);
            }
          }}
          className="w-full py-1.5 px-3 rounded-lg border border-purple-500/30 bg-purple-500/5 hover:bg-purple-500/15 text-purple-700 dark:text-purple-300 text-[11px] font-bold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
        >
          <Megaphone className="w-3 h-3 shrink-0" />
          <span>{t('Advertise Here (@ KES 100/day)')}</span>
        </button>
      </footer>

      {followersModalOpen && (
        <div
          onClick={() => setFollowersModalOpen(false)}
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={e => e.stopPropagation()}
            className="w-full max-w-sm bg-white dark:bg-[#15171e] border border-stone-200 dark:border-stone-800 rounded-2xl p-4 shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between border-b border-stone-100 dark:border-stone-800 pb-2">
              <div className="text-xs font-extrabold text-stone-900 dark:text-white">
                {stay.hostName || 'Host'} · {formatCount(followerCount)} {t('followers')}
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
