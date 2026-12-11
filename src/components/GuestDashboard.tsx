import React, { useState } from 'react';
import {
  User,
  Booking,
  Stay,
  ChatThread,
  Currency,
  CURRENCY_RATES,
} from '../types';
import {
  Calendar,
  Heart,
  MessageSquare,
  Sparkles,
  Download,
  XCircle,
  Clock,
  User as UserIcon,
  MapPin,
  ExternalLink,
  ShieldCheck,
  CheckCircle2,
  ArrowLeft,
  Bell,
  PhoneCall,
  Gift,
  List,
  CalendarDays,
  Wallet,
  Megaphone,
  Coins,
  Check,
  AlertCircle,
  Crown,
} from 'lucide-react';
import { StayCard } from './StayCard';
import { BookingCalendarView } from './BookingCalendarView';
import { api } from '../api';
import { LedgerEntry } from '../types';
import { diffCalendarDays, calculateQuote } from '../shared/pricingEngine';

interface GuestDashboardProps {
  user: User;
  bookings: Booking[];
  stays: Stay[];
  wishlistIds: string[];
  threads: ChatThread[];
  walletBalance?: number;
  onWalletBalanceUpdated?: (bal: number) => void;
  onOpenAdvertise?: () => void;
  onToggleSave: (stayId: string) => void;
  onSelectStay: (stayId: string) => void;
  onCheckAvailability: (stayId: string) => void;
  onBookNow: (stayId: string) => void;
  onChatHost: (stayId: string) => void;
  onOpenChatThread?: (thread: ChatThread) => void;
  onNegotiate: (stayId: string) => void;
  onAdvertiseStay?: (stay: Stay) => void;
  onUpdateStay?: (stayId: string, updates: Partial<Stay>) => void;
  onCancelBooking: (bookingId: string) => Promise<void>;
  onUpdateProfile: (data: any) => Promise<void>;
  currency: Currency;
  onBackToFeed?: () => void;
  onNavigateToShorts?: () => void;
  onNavigateToCollections?: () => void;
  showToast?: (msg: string) => void;
}

export const GuestDashboard: React.FC<GuestDashboardProps> = ({
  user,
  bookings,
  stays,
  wishlistIds,
  threads,
  walletBalance = 0,
  onWalletBalanceUpdated,
  onOpenAdvertise,
  onToggleSave,
  onSelectStay,
  onCheckAvailability,
  onBookNow,
  onChatHost,
  onOpenChatThread,
  onNegotiate,
  onAdvertiseStay,
  onUpdateStay,
  onCancelBooking,
  onUpdateProfile,
  currency,
  onBackToFeed,
  onNavigateToShorts,
  onNavigateToCollections,
  showToast,
}) => {
  const [activeTab, setActiveTab] = useState<'trips' | 'wallet' | 'wishlist' | 'messages' | 'recommended' | 'profile'>('trips');
  const [tripFilter, setTripFilter] = useState<'upcoming' | 'past' | 'cancelled'>('upcoming');
  const [tripsDisplayMode, setTripsDisplayMode] = useState<'list' | 'calendar'>('list');

  // Guest Wallet & Deposit (M-Pesa) State
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [walletTransactions, setWalletTransactions] = useState<any[]>([]);
  const [loadingWallet, setLoadingWallet] = useState(false);
  const [depositAmount, setDepositAmount] = useState('500');
  const [depositCode, setDepositCode] = useState('');
  const [depositing, setDepositing] = useState(false);
  const [depositMsg, setDepositMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [realtimeApprovedDeposit, setRealtimeApprovedDeposit] = useState<{
    id: string;
    amount: number;
    mpesaCode: string;
    balance?: number;
  } | null>(null);
  const seenApprovedTxIdsRef = React.useRef<Set<string> | null>(null);

  const loadGuestWallet = React.useCallback(async () => {
    if (!api.getToken('guest')) return;
    setLoadingWallet(true);
    try {
      const res = await api.getWallet('guest');
      if (res?.wallet?.balance !== undefined) {
        onWalletBalanceUpdated?.(res.wallet.balance);
      }
      if (Array.isArray(res?.ledger)) {
        setLedger(res.ledger);
      }
      if (Array.isArray(res?.transactions)) {
        const prevApproved = seenApprovedTxIdsRef.current;
        const approvedNow = res.transactions.filter((tx: any) => tx.status === 'approved');
        if (prevApproved !== null) {
          const newlyApproved = approvedNow.find((tx: any) => !prevApproved.has(tx.id));
          if (newlyApproved) {
            const amt = Number(
              newlyApproved.approvedAmount ?? newlyApproved.claimedAmount ?? newlyApproved.amountKes ?? newlyApproved.amount ?? 0
            );
            setRealtimeApprovedDeposit({
              id: newlyApproved.id,
              amount: amt,
              mpesaCode: newlyApproved.mpesaCode || newlyApproved.referenceId || newlyApproved.id,
              balance: res?.wallet?.balance,
            });
          }
        }
        seenApprovedTxIdsRef.current = new Set(approvedNow.map((tx: any) => tx.id));
        setWalletTransactions(res.transactions);
      }
    } catch {
      // Ignore network hiccup
    } finally {
      setLoadingWallet(false);
    }
  }, [onWalletBalanceUpdated]);

  React.useEffect(() => {
    if (activeTab === 'wallet') {
      loadGuestWallet();
    }
  }, [activeTab, walletBalance, loadGuestWallet]);

  React.useEffect(() => {
    const onPaymentUpdate = (e: Event) => {
      const detail = (e as CustomEvent<any>).detail;
      const targetEmail = String(detail?.targetEmail || '').toLowerCase();
      if (targetEmail && targetEmail !== user.email.toLowerCase()) return;
      if (detail?.eventType === 'payment_approved' && typeof detail?.approvedAmount === 'number') {
        setRealtimeApprovedDeposit({
          id: detail?.payment?.id || `approved_${Date.now()}`,
          amount: detail.approvedAmount,
          mpesaCode: detail?.payment?.mpesaCode || detail?.mpesaCode || 'M-Pesa',
          balance: typeof detail?.userWalletBalance === 'number' ? detail.userWalletBalance : undefined,
        });
      }
      loadGuestWallet();
    };
    window.addEventListener('airbus:payment-update', onPaymentUpdate as EventListener);
    const onActivityUpdate = () => {
      loadGuestWallet();
    };
    window.addEventListener('airbus:activity-update', onActivityUpdate as EventListener);
    return () => {
      window.removeEventListener('airbus:payment-update', onPaymentUpdate as EventListener);
      window.removeEventListener('airbus:activity-update', onActivityUpdate as EventListener);
    };
  }, [user.email, loadGuestWallet]);

  React.useEffect(() => {
    const hasPending = walletTransactions.some((tx: any) => tx.status === 'pending');
    if (activeTab !== 'wallet' && !hasPending) return;
    if (!api.getToken('guest')) return;
    const timer = window.setInterval(() => {
      if (!api.getToken('guest')) return;
      loadGuestWallet();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [activeTab, walletTransactions, loadGuestWallet]);

  // Profile form state
  const [name, setName] = useState(user.name);
  const [phone, setPhone] = useState(user.phone || '');
  const [location, setLocation] = useState(user.location || '');
  const [bio, setBio] = useState(user.bio || '');
  const [languages, setLanguages] = useState(user.languages || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState<string | null>(null);

  // Map stay lookup
  const stayMap = new Map<string, Stay>();
  stays.forEach(s => stayMap.set(s.id, s));

  const formatMoney = (price: number) => {
    const rate = CURRENCY_RATES[currency] || 1;
    const converted = Math.round(price * rate);
    return `${currency} ${converted.toLocaleString()}`;
  };

  const todayStr = new Date().toISOString().slice(0, 10);

  // Classify bookings
  const upcomingBookings = bookings.filter(
    b => b.status !== 'cancelled' && b.status !== 'declined' && b.checkOut >= todayStr
  );
  const pastBookings = bookings.filter(
    b => b.status !== 'cancelled' && b.status !== 'declined' && b.checkOut < todayStr
  );
  const cancelledBookings = bookings.filter(
    b => b.status === 'cancelled' || b.status === 'declined'
  );

  const awaitingHostCount = bookings.filter(b => b.status === 'requested').length;

  const currentTripList =
    tripFilter === 'upcoming'
      ? upcomingBookings
      : tripFilter === 'past'
      ? pastBookings
      : cancelledBookings;

  // Next upcoming stay
  const nextStayBooking = upcomingBookings.sort((a, b) => a.checkIn.localeCompare(b.checkIn))[0];
  const nextStay = nextStayBooking ? stayMap.get(nextStayBooking.stayId) : null;

  // Imminent 24-hour check-in bookings
  const nowMs = Date.now();
  const imminentCheckinBookings = upcomingBookings.filter(b => {
    if (b.status !== 'confirmed') return false;
    const checkInTime = new Date(`${b.checkIn}T14:00:00`).getTime() || new Date(b.checkIn).getTime();
    if (isNaN(checkInTime)) return false;
    const diff = checkInTime - nowMs;
    // Check-in within 24 hours or today
    return (diff > 0 && diff <= 24 * 3600 * 1000) || (diff <= 0 && diff >= -14 * 3600 * 1000);
  });

  // Saved stays
  const savedStays = wishlistIds.map(id => stayMap.get(id)).filter(Boolean) as Stay[];

  // Recommended stays
  const recommendedStays = stays.filter(s => s.rating >= 4.85).slice(0, 4);

  // Export .ICS calendar file
  const handleExportICS = (b: Booking) => {
    const s = stayMap.get(b.stayId);
    const d = (x: string) => x.replace(/-/g, '');
    const cleanTitle = (s?.title || 'AirBus Stay').replace(/,/g, '');
    const cleanLoc = (s?.location || 'Kenya').replace(/,/g, '');

    const icsContent = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//AirBus Video Stays//EN',
      'BEGIN:VEVENT',
      `UID:${b.id}@airbus.ke`,
      `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`,
      `DTSTART;VALUE=DATE:${d(b.checkIn)}`,
      `DTEND;VALUE=DATE:${d(b.checkOut)}`,
      `SUMMARY:AirBus Stay: ${cleanTitle}`,
      `LOCATION:${cleanLoc}`,
      `DESCRIPTION:Booking Ref: ${b.reference}. Guests: ${b.guests}.`,
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `airbus-trip-${b.reference}.ics`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setProfileMsg(null);
    try {
      await onUpdateProfile({ name, phone, location, bio, languages });
      setProfileMsg('Profile saved successfully!');
    } catch (err: any) {
      setProfileMsg(err.message || 'Error saving profile');
    } finally {
      setSavingProfile(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 py-8">
      {/* Ubiquitous Go Back to Feed Navigation */}
      <div className="mb-6 flex items-center justify-between">
        <button
          onClick={onBackToFeed}
          className="flex items-center gap-2 px-4 py-2 rounded-full bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 text-stone-700 dark:text-stone-300 hover:text-stone-900 dark:hover:text-white text-xs font-bold transition-all shadow-sm cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 text-[#e4002b]" />
          <span>Go Back to Stays Feed</span>
        </button>
      </div>

      {/* Welcome Banner */}
      <div className="bg-gradient-to-r from-stone-900 to-stone-800 text-white p-6 rounded-3xl shadow-lg border border-stone-700/50 mb-8">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className="bg-[#ff2e93] text-white text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full tracking-wider">
                Guest Mode
              </span>
              {user.idVerified && (
                <span className="bg-emerald-500/20 text-emerald-300 text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1 border border-emerald-500/30">
                  <ShieldCheck className="w-3 h-3 text-emerald-400" /> ID Verified
                </span>
              )}
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold font-heading tracking-tight">
              Hi {user.name.split(' ')[0]} 👋
            </h1>
            <p className="text-xs text-stone-300 mt-1 max-w-md">
              Manage your upcoming short-stay trips, private Guest Wallet (Till 943210), negotiations, and saved video listings.
            </p>
          </div>

          {/* Quick Metrics Badges */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('wallet')}
              className="bg-emerald-500/15 hover:bg-emerald-500/25 backdrop-blur-md px-3.5 py-2 rounded-2xl border border-emerald-400/30 text-center cursor-pointer transition-colors"
            >
              <div className="text-base font-extrabold text-emerald-300 font-mono">
                KES {walletBalance.toLocaleString()}
              </div>
              <div className="text-[10px] text-emerald-200 uppercase font-semibold">Guest Wallet</div>
            </button>

            <div className="bg-white/10 backdrop-blur-md px-3.5 py-2 rounded-2xl border border-white/10 text-center">
              <div className="text-base font-extrabold text-emerald-400">{upcomingBookings.length}</div>
              <div className="text-[10px] text-stone-300 uppercase font-semibold">Upcoming</div>
            </div>

            <div className="bg-white/10 backdrop-blur-md px-3.5 py-2 rounded-2xl border border-white/10 text-center">
              <div className="text-base font-extrabold text-amber-400">{awaitingHostCount}</div>
              <div className="text-[10px] text-stone-300 uppercase font-semibold">Awaiting Host</div>
            </div>

            <div className="bg-white/10 backdrop-blur-md px-3.5 py-2 rounded-2xl border border-white/10 text-center">
              <div className="text-base font-extrabold text-stone-200">{pastBookings.length}</div>
              <div className="text-[10px] text-stone-300 uppercase font-semibold">Completed</div>
            </div>

            <div className="bg-white/10 backdrop-blur-md px-3.5 py-2 rounded-2xl border border-white/10 text-center">
              <div className="text-base font-extrabold text-[#ff2e93]">{savedStays.length}</div>
              <div className="text-[10px] text-stone-300 uppercase font-semibold">Wishlist</div>
            </div>
          </div>
        </div>

        {/* Next Trip Card inside banner if exists */}
        {nextStay && nextStayBooking && (
          <div className="mt-6 pt-5 border-t border-white/10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-white/5 p-4 rounded-2xl">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl overflow-hidden bg-stone-700 shrink-0">
                <img
                  src={nextStay.thumbnailUrl || 'https://images.unsplash.com/photo-1545324418-cc1a3fa10c00?auto=format&fit=crop&w=400&q=80'}
                  alt={nextStay.title}
                  className="w-full h-full object-cover"
                />
              </div>
              <div>
                <div className="text-xs font-semibold text-emerald-400 flex items-center gap-1">
                  <Calendar className="w-3 h-3" /> Next Trip: {nextStayBooking.checkIn} → {nextStayBooking.checkOut}
                </div>
                <div className="text-sm font-bold text-white hover:underline cursor-pointer" onClick={() => onSelectStay(nextStay.id)}>
                  {nextStay.title}
                </div>
                <div className="text-[11px] text-stone-400">
                  Ref: <span className="font-mono text-stone-200">{nextStayBooking.reference}</span> · {nextStayBooking.guests} guests · {formatMoney(nextStayBooking.total)}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => onChatHost(nextStay.id)}
                className="px-3 py-1.5 bg-white/10 hover:bg-white/20 rounded-full text-xs font-bold transition-colors"
              >
                Chat Host
              </button>
              <button
                onClick={() => handleExportICS(nextStayBooking)}
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-full text-xs font-bold transition-colors flex items-center gap-1"
              >
                <Download className="w-3 h-3" /> Add to Calendar
              </button>
            </div>
          </div>
        )}

        {/* Guest VVVIP / AirBus Plus Membership Status */}
        {(() => {
          const vvvip = user.vvvipSubscription;
          const isVvvipActive = Boolean(
            user.isVVVIP &&
              (!vvvip || (vvvip.status === 'active' && vvvip.expiresAt > Date.now()))
          );
          const isVvvipExpired = Boolean(
            vvvip && (vvvip.status === 'expired' || vvvip.expiresAt <= Date.now())
          );
          const vvvipDaysLeft = vvvip?.expiresAt
            ? Math.max(0, Math.ceil((vvvip.expiresAt - Date.now()) / 864e5))
            : 0;

          return (
            <div className="mt-4 pt-4 border-t border-white/10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-300 flex items-center justify-center shrink-0">
                  <Crown className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-extrabold text-white">
                      {vvvip?.planName === 'AirBus Plus (VVVIP)' ? 'AirBus Plus' : (vvvip?.planName || 'AirBus Plus')}
                    </span>
                    <span
                      className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                        isVvvipActive
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                          : isVvvipExpired
                          ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                          : 'bg-white/10 text-stone-300'
                      }`}
                    >
                      {isVvvipActive
                        ? `Active (30-Day Pass · ${vvvipDaysLeft}d left)`
                        : isVvvipExpired
                        ? 'Expired · Renew Ksh 3,500'
                        : 'Standard Free'}
                    </span>
                  </div>
                  <div className="text-[11px] text-stone-400 mt-0.5">
                    {vvvip
                      ? `Private Membership Period: ${new Date(vvvip.startsAt).toLocaleDateString()} → ${new Date(vvvip.expiresAt).toLocaleDateString()}`
                      : 'Unlock exclusive VIP to VVVIP stays and extra concierge services for Ksh 3,500 per 30 days.'}
                  </div>
                </div>
              </div>

              {onNavigateToCollections && (
                <button
                  type="button"
                  onClick={onNavigateToCollections}
                  className="px-3.5 py-1.5 rounded-full bg-gradient-to-r from-amber-400 to-yellow-500 hover:brightness-105 text-black font-extrabold text-xs cursor-pointer shrink-0"
                >
                  {isVvvipActive ? 'View AirBus Plus' : isVvvipExpired ? 'Renew AirBus Plus (Ksh 3,500)' : 'Join AirBus Plus (Ksh 3,500)'}
                </button>
              )}
            </div>
          );
        })()}
      </div>

      {/* 24-Hour Stay Check-in Alert Banner */}
      {imminentCheckinBookings.map(b => {
        const stay = stayMap.get(b.stayId);
        if (!stay) return null;
        const checkInTime = new Date(`${b.checkIn}T14:00:00`).getTime() || new Date(b.checkIn).getTime();
        const diffMs = checkInTime - Date.now();
        const hoursLeft = Math.round((diffMs / (3600 * 1000)) * 10) / 10;
        const isToday = diffMs <= 0;

        return (
          <div
            key={`imminent-${b.id}`}
            className="mb-8 p-5 sm:p-6 rounded-3xl bg-gradient-to-r from-amber-500/15 via-rose-500/15 to-purple-500/15 border-2 border-amber-500/60 dark:border-amber-400/50 shadow-xl relative overflow-hidden animate-in fade-in slide-in-from-top-2 duration-300"
          >
            <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-amber-500 to-rose-500 text-white flex items-center justify-center shrink-0 shadow-md">
                  <Bell className="w-6 h-6 animate-bounce" />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="bg-[#e4002b] text-white text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full tracking-wider animate-pulse">
                      24-Hour Check-in Alert
                    </span>
                    <span className="bg-amber-100 dark:bg-amber-950/80 text-amber-900 dark:text-amber-200 text-xs font-extrabold px-2.5 py-0.5 rounded-full border border-amber-300 dark:border-amber-700">
                      {isToday ? 'Check-in Today!' : `Starts in ~${Math.max(1, Math.round(hoursLeft))} Hours`}
                    </span>
                    <span className="text-xs text-stone-500 font-mono">Ref: {b.reference}</span>
                  </div>
                  <h3 className="text-base sm:text-lg font-black text-stone-900 dark:text-white">
                    {stay.title}
                  </h3>
                  <div className="text-xs text-stone-600 dark:text-stone-300 flex items-center gap-1.5 flex-wrap">
                    <MapPin className="w-3.5 h-3.5 text-[#e4002b]" />
                    <span>{stay.location}</span>
                    <span>·</span>
                    <span>Check-in: <strong className="text-stone-900 dark:text-white">{b.checkIn} (from 2:00 PM)</strong></span>
                  </div>

                  {b.selectedGifts && b.selectedGifts.length > 0 && (
                    <div className="text-[11px] text-amber-800 dark:text-amber-300 flex items-center gap-1 pt-0.5">
                      <Gift className="w-3.5 h-3.5 text-amber-600" />
                      <span>Complimentary Host Perks: <strong>{b.selectedGifts.join(' · ')}</strong></span>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 w-full md:w-auto shrink-0 justify-end">
                {stay.whatsapp && (
                  <a
                    href={`https://wa.me/${stay.whatsapp.replace(/\+/g, '')}?text=${encodeURIComponent(`Hi ${stay.hostName || 'Host'}, I have an upcoming check-in (Ref: ${b.reference}) for ${stay.title} starting tomorrow.`)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-2 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-all shadow-sm flex items-center gap-1.5 cursor-pointer"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>WhatsApp Host</span>
                  </a>
                )}

                {stay.hostPhone && (
                  <a
                    href={`tel:${stay.hostPhone}`}
                    className="px-3.5 py-2 rounded-full bg-stone-100 dark:bg-stone-800 hover:bg-stone-200 dark:hover:bg-stone-700 text-stone-800 dark:text-stone-200 text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer border border-stone-300 dark:border-stone-700"
                  >
                    <PhoneCall className="w-3.5 h-3.5 text-stone-500" />
                    <span>Call Host</span>
                  </a>
                )}

                <button
                  onClick={() => onSelectStay(stay.id)}
                  className="px-4 py-2 rounded-full bg-[#e4002b] hover:bg-[#c90026] text-white text-xs font-extrabold transition-all shadow cursor-pointer flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Check-in Details &amp; Directions</span>
                </button>
              </div>
            </div>
          </div>
        );
      })}

      {/* Navigation Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-3 mb-6 border-b border-stone-200 dark:border-stone-800">
        <button
          onClick={() => setActiveTab('trips')}
          className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center gap-1.5 cursor-pointer shrink-0 ${
            activeTab === 'trips'
              ? 'bg-[#e4002b] text-white shadow-sm'
              : 'text-stone-600 dark:text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800'
          }`}
        >
          <Calendar className="w-4 h-4" />
          <span>My Trips ({bookings.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('wallet')}
          className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center gap-1.5 cursor-pointer shrink-0 ${
            activeTab === 'wallet'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'text-stone-600 dark:text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800'
          }`}
        >
          <Wallet className="w-4 h-4" />
          <span>Guest Wallet (KES {walletBalance.toLocaleString()})</span>
        </button>

        <button
          onClick={() => setActiveTab('wishlist')}
          className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center gap-1.5 cursor-pointer shrink-0 ${
            activeTab === 'wishlist'
              ? 'bg-[#e4002b] text-white shadow-sm'
              : 'text-stone-600 dark:text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800'
          }`}
        >
          <Heart className="w-4 h-4 text-[#ff2e93]" />
          <span>Wishlist ({savedStays.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('messages')}
          className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center gap-1.5 cursor-pointer shrink-0 ${
            activeTab === 'messages'
              ? 'bg-[#e4002b] text-white shadow-sm'
              : 'text-stone-600 dark:text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800'
          }`}
        >
          <MessageSquare className="w-4 h-4" />
          <span>Negotiations ({threads.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('recommended')}
          className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center gap-1.5 cursor-pointer shrink-0 ${
            activeTab === 'recommended'
              ? 'bg-[#e4002b] text-white shadow-sm'
              : 'text-stone-600 dark:text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800'
          }`}
        >
          <Sparkles className="w-4 h-4 text-amber-500" />
          <span>For You</span>
        </button>

        <button
          onClick={() => setActiveTab('profile')}
          className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center gap-1.5 cursor-pointer shrink-0 ${
            activeTab === 'profile'
              ? 'bg-[#e4002b] text-white shadow-sm'
              : 'text-stone-600 dark:text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800'
          }`}
        >
          <UserIcon className="w-4 h-4" />
          <span>Profile Settings</span>
        </button>
      </div>

      {/* TAB: PRIVATE GUEST WALLET & M-PESA DEPOSIT + WALLET-ONLY ADVERTS */}
      {activeTab === 'wallet' && (
        <div className="space-y-4">
          {realtimeApprovedDeposit && (
            <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-100 flex items-start justify-between gap-3 text-xs shadow-sm">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-extrabold text-sm">
                    M-Pesa Deposit Approved · +KES {realtimeApprovedDeposit.amount.toLocaleString()} Credited Automatically
                  </div>
                  <p className="text-[11px] text-emerald-800 dark:text-emerald-200 mt-0.5">
                    Code <strong className="font-mono">{realtimeApprovedDeposit.mpesaCode}</strong> was approved by Admin and credited to your Guest Wallet in real time.
                    {typeof realtimeApprovedDeposit.balance === 'number' && (
                      <span> New balance: <strong className="font-mono">KES {realtimeApprovedDeposit.balance.toLocaleString()}</strong>.</span>
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRealtimeApprovedDeposit(null)}
                className="px-2 py-1 rounded-full hover:bg-emerald-200/50 dark:hover:bg-emerald-800/50 text-emerald-700 dark:text-emerald-300 font-bold cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left: Balance Card & Advertise CTA */}
          <div className="space-y-4">
            <div className="p-6 rounded-3xl bg-gradient-to-br from-emerald-950 via-stone-900 to-stone-950 text-white border border-emerald-500/30 shadow-xl space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-black uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
                  <Wallet className="w-4 h-4" /> Private Guest Wallet
                </span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold">
                  Live Sync
                </span>
              </div>

              <div>
                <div className="text-3xl font-black font-mono text-white">
                  KES {walletBalance.toLocaleString()}
                </div>
                <div className="text-xs text-stone-400 mt-0.5">
                  Available Balance: <strong className="text-amber-400 font-mono">KES {walletBalance.toLocaleString()}</strong>
                </div>
              </div>

              <div className="pt-3 border-t border-white/10 space-y-2">
                <div className="text-xs text-stone-300">
                  Use your private Guest Wallet for AirBus Plus membership (Ksh 3,500) or Guest adverts (KES 100 / day).
                </div>
                {walletBalance <= 0 && (
                  <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <span>Your wallet balance is empty. Use Deposit (M-Pesa) on the right first.</span>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => onOpenAdvertise?.()}
                  disabled={walletBalance <= 0}
                  className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#e4002b] to-[#ff2e93] hover:opacity-95 text-white font-extrabold text-xs flex items-center justify-center gap-2 shadow cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Megaphone className="w-4 h-4" />
                  <span>Advertise on AirBus (Wallet Only)</span>
                </button>
              </div>
            </div>

            {/* Transaction Records & Deposit Status */}
            <div className="p-5 rounded-3xl bg-white dark:bg-[#15171e] border border-stone-200 dark:border-stone-800 shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-extrabold text-stone-900 dark:text-white flex items-center gap-1.5">
                  <Coins className="w-4 h-4 text-amber-500" />
                  <span>Wallet Transactions &amp; Deposits</span>
                </h4>
                {loadingWallet && <span className="text-[10px] text-stone-400">Refreshing...</span>}
              </div>

              {walletTransactions.length === 0 && ledger.length === 0 ? (
                <p className="text-xs text-stone-500 py-4 text-center">No wallet transactions yet.</p>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {(walletTransactions.length > 0 ? walletTransactions : ledger.map(tx => ({
                    id: tx.id,
                    date: tx.createdAt,
                    user: user.email,
                    type: tx.type,
                    direction: tx.toWallet?.toLowerCase() === user.email.toLowerCase() ? 'credit' : 'debit',
                    amount: tx.amount,
                    status: 'approved',
                    reference: tx.referenceId || tx.id,
                    note: tx.description || tx.type,
                  }))).slice(0, 20).map(tx => (
                    <div
                      key={tx.id}
                      className="p-2.5 rounded-xl bg-stone-50 dark:bg-stone-900/60 border border-stone-100 dark:border-stone-800 space-y-1 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-semibold text-stone-800 dark:text-stone-200 capitalize truncate">
                          {String(tx.type || '').replace(/_/g, ' ')}
                        </div>
                        <span
                          className={`font-mono font-bold shrink-0 ${
                            tx.direction === 'credit'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {tx.direction === 'credit' ? '+' : '-'}KES {Number(tx.amount || 0).toLocaleString()}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[10px] text-stone-400">
                        <span>{new Date(tx.date).toLocaleDateString()} · Ref: <span className="font-mono">{tx.reference}</span></span>
                        <span
                          className={`px-1.5 py-0.5 rounded-full font-bold uppercase ${
                            tx.status === 'approved'
                              ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : tx.status === 'pending'
                              ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                              : 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                          }`}
                        >
                          {tx.status}
                        </span>
                      </div>
                      {tx.status === 'rejected' && tx.rejectionReason && (
                        <div className="text-[10px] text-rose-500 font-semibold">
                          Reason: {tx.rejectionReason}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right: Deposit (M-Pesa) Form */}
          <div className="lg:col-span-2 bg-white dark:bg-[#15171e] p-6 rounded-3xl border border-stone-200 dark:border-stone-800 shadow-sm space-y-5">
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300">
                Deposit (M-Pesa) · Till 943210
              </span>
              <h3 className="text-lg font-extrabold text-stone-900 dark:text-white mt-2">
                Deposit (M-Pesa) to Your Guest Wallet
              </h3>
              <p className="text-xs text-stone-500 mt-1">
                Go to M-Pesa → Lipa na M-Pesa → Buy Goods &amp; Services → Till Number{' '}
                <strong className="font-mono text-stone-900 dark:text-white">943210</strong>. Enter the exact whole Ksh amount you sent and your M-Pesa confirmation code below. Admin will approve this exact amount into your wallet.
              </p>
            </div>

            <form
              onSubmit={async e => {
                e.preventDefault();
                setDepositMsg(null);
                const num = Number(depositAmount);
                if (!Number.isInteger(num) || num < 10) {
                  setDepositMsg({ type: 'error', text: 'Minimum deposit amount is KES 10 (whole integer Ksh).' });
                  return;
                }
                const cleanCode = depositCode.trim().toUpperCase();
                if (!/^[A-Z0-9]{8,15}$/.test(cleanCode)) {
                  setDepositMsg({ type: 'error', text: 'Enter a valid 8-15 character M-Pesa confirmation code (e.g. QWE123RTY4).' });
                  return;
                }
                setDepositing(true);
                try {
                  const res = await api.topupWallet(num, cleanCode);
                  setDepositCode('');
                  setDepositMsg({
                    type: 'success',
                    text: res?.message || `Deposit (M-Pesa) of KES ${num.toLocaleString()} (${cleanCode}) saved as Pending. Awaiting Admin approval.`,
                  });
                  showToast?.(`Deposit ${cleanCode} submitted for Admin approval.`);
                  await loadGuestWallet();
                } catch (err: any) {
                  setDepositMsg({ type: 'error', text: err.message || 'Deposit submission failed.' });
                } finally {
                  setDepositing(false);
                }
              }}
              className="space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold text-stone-700 dark:text-stone-300 block mb-1">
                    Deposit Amount (KES)
                  </label>
                  <input
                    type="number"
                    min={10}
                    step={1}
                    required
                    value={depositAmount}
                    onChange={e => setDepositAmount(e.target.value)}
                    placeholder="e.g. 500"
                    className="w-full px-3.5 py-2.5 bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-sm font-mono font-bold outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-stone-700 dark:text-stone-300 block mb-1">
                    M-Pesa Confirmation Code
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={15}
                    value={depositCode}
                    onChange={e => setDepositCode(e.target.value.toUpperCase())}
                    placeholder="e.g. QGH7X2K9LM"
                    className="w-full px-3.5 py-2.5 bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-sm font-mono uppercase tracking-wider outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {[100, 300, 500, 1000, 3500].map(preset => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setDepositAmount(String(preset))}
                    className={`px-3 py-1 rounded-full text-xs font-bold border transition-all cursor-pointer ${
                      depositAmount === String(preset)
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 border-stone-200 dark:border-stone-700'
                    }`}
                  >
                    KES {preset.toLocaleString()}
                  </button>
                ))}
              </div>

              {depositMsg && (
                <div
                  className={`p-3 rounded-xl text-xs flex items-start gap-2 ${
                    depositMsg.type === 'success'
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-400/50 text-emerald-800 dark:text-emerald-200'
                      : 'bg-rose-50 dark:bg-rose-950/60 border border-rose-400/50 text-rose-800 dark:text-rose-200'
                  }`}
                >
                  {depositMsg.type === 'success' ? (
                    <Check className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                  )}
                  <span>{depositMsg.text}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={depositing}
                className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs sm:text-sm shadow transition-all cursor-pointer disabled:opacity-50"
              >
                {depositing ? 'Submitting Deposit...' : 'Deposit (M-Pesa) — Submit for Approval'}
              </button>
            </form>
          </div>
          </div>
        </div>
      )}

      {/* TAB 1: MY TRIPS */}
      {activeTab === 'trips' && (
        <div className="space-y-6">
          {/* View Mode Toggle: List vs Calendar & Timeline */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-stone-200 dark:border-stone-800">
            {/* Subfilter Pills (applicable in list view) */}
            {tripsDisplayMode === 'list' ? (
              <div className="flex gap-2">
                {(['upcoming', 'past', 'cancelled'] as const).map(tab => (
                  <button
                    key={tab}
                    onClick={() => setTripFilter(tab)}
                    className={`px-3 py-1.5 rounded-full text-xs font-bold capitalize transition-all cursor-pointer ${
                      tripFilter === tab
                        ? 'bg-stone-900 text-white dark:bg-white dark:text-black shadow-sm'
                        : 'bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-400 hover:bg-stone-200'
                    }`}
                  >
                    {tab} (
                    {tab === 'upcoming'
                      ? upcomingBookings.length
                      : tab === 'past'
                      ? pastBookings.length
                      : cancelledBookings.length}
                    )
                  </button>
                ))}
              </div>
            ) : (
              <div className="text-xs text-stone-500">
                Viewing all <strong>{bookings.filter(b => b.status === 'confirmed').length} confirmed stays</strong> across the travel schedule.
              </div>
            )}

            {/* View Switcher Buttons */}
            <div className="flex items-center gap-1 bg-stone-100 dark:bg-stone-800 p-1 rounded-2xl shrink-0 self-start sm:self-auto">
              <button
                onClick={() => setTripsDisplayMode('list')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                  tripsDisplayMode === 'list'
                    ? 'bg-white dark:bg-stone-900 text-stone-900 dark:text-white shadow-2xs'
                    : 'text-stone-500 hover:text-stone-900 dark:hover:text-white'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                <span>List View</span>
              </button>

              <button
                onClick={() => setTripsDisplayMode('calendar')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                  tripsDisplayMode === 'calendar'
                    ? 'bg-[#e4002b] text-white shadow-2xs'
                    : 'text-stone-500 hover:text-stone-900 dark:hover:text-white'
                }`}
              >
                <CalendarDays className="w-3.5 h-3.5" />
                <span>Calendar &amp; Timeline</span>
                <span className="text-[10px] font-black px-1.5 py-0.2 rounded-full bg-white/20">
                  {bookings.filter(b => b.status === 'confirmed').length}
                </span>
              </button>
            </div>
          </div>

          {tripsDisplayMode === 'calendar' ? (
            <BookingCalendarView
              bookings={bookings}
              stays={stays}
              onSelectStay={onSelectStay}
              onChatHost={onChatHost}
              currency={currency}
            />
          ) : currentTripList.length === 0 ? (
            <div className="p-12 text-center bg-white dark:bg-[#15171e] rounded-3xl border border-dashed border-stone-300 dark:border-stone-800">
              <Calendar className="w-10 h-10 text-stone-400 mx-auto mb-3" />
              <h3 className="text-base font-bold text-stone-800 dark:text-stone-200">No {tripFilter} trips found</h3>
              <p className="text-xs text-stone-500 mt-1 max-w-sm mx-auto">
                Explore our video-first stays across Nairobi, Diani, Nyali, and Naivasha to reserve your next getaway.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {currentTripList.map(b => {
                const s = stayMap.get(b.stayId);
                const isConfirmed = b.status === 'confirmed';
                const isRequested = b.status === 'requested';

                return (
                  <div
                    key={b.id}
                    className="bg-white dark:bg-[#15171e] p-5 rounded-3xl border border-stone-200 dark:border-stone-800 shadow-sm flex flex-col justify-between gap-4"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2 mb-2">
                        <div>
                          <span
                            className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                              isConfirmed
                                ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                                : isRequested
                                ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                                : 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300'
                            }`}
                          >
                            {b.status}
                          </span>
                          <span className="text-xs text-stone-400 ml-2 font-mono font-medium">Ref: {b.reference}</span>
                        </div>
                        <div className="text-right">
                          <div className="text-sm font-extrabold text-stone-900 dark:text-white">
                            {formatMoney(b.total)}
                          </div>
                          <div className="text-[10px] text-stone-400">Total (pay host direct)</div>
                        </div>
                      </div>

                      <h3
                        onClick={() => s && onSelectStay(s.id)}
                        className="text-base font-bold text-stone-900 dark:text-white hover:text-[#e4002b] transition-colors cursor-pointer line-clamp-1"
                      >
                        {s ? s.title : 'AirBus Stay'}
                      </h3>

                      <div className="flex items-center gap-1.5 text-xs text-stone-500 dark:text-stone-400 mt-1">
                        <MapPin className="w-3.5 h-3.5 text-[#e4002b]" />
                        <span>{s ? s.location : 'Kenya'}</span>
                      </div>

                      <div className="mt-2.5 p-2.5 bg-stone-50 dark:bg-stone-900/60 rounded-xl text-xs space-y-1">
                        <div className="flex justify-between text-stone-700 dark:text-stone-300 font-medium">
                          <span>Dates:</span>
                          <span>
                            {b.checkIn} → {b.checkOut} ({b.nights || Math.max(1, diffCalendarDays(b.checkIn, b.checkOut))}{' '}
                            {(b.nights || Math.max(1, diffCalendarDays(b.checkIn, b.checkOut))) === 1 ? 'night' : 'nights'})
                          </span>
                        </div>
                        <div className="flex justify-between text-stone-500">
                          <span>Guests:</span>
                          <span>{b.guests} {b.guests === 1 ? 'guest' : 'guests'}</span>
                        </div>
                        {b.note && (
                          <div className="text-[11px] text-stone-400 italic pt-1 border-t border-stone-200 dark:border-stone-800">
                            Note to host: "{b.note}"
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-stone-100 dark:border-stone-800">
                      <button
                        onClick={() => onChatHost(b.stayId)}
                        className="px-3 py-1.5 bg-stone-100 dark:bg-stone-800 hover:bg-stone-200 text-stone-800 dark:text-stone-200 rounded-full text-xs font-bold transition-colors flex items-center gap-1 cursor-pointer"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>Message Host</span>
                      </button>

                      {isConfirmed && (
                        <button
                          onClick={() => handleExportICS(b)}
                          className="px-3 py-1.5 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 rounded-full text-xs font-bold transition-colors flex items-center gap-1 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>.ICS Calendar</span>
                        </button>
                      )}

                      {tripFilter === 'upcoming' && (
                        <button
                          onClick={() => {
                            if (window.confirm('Are you sure you want to cancel this trip? Cancellation is free before check-in.')) {
                              onCancelBooking(b.id);
                            }
                          }}
                          className="px-3 py-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-full text-xs font-bold transition-colors flex items-center gap-1 cursor-pointer ml-auto"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Cancel</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: WISHLIST */}
      {activeTab === 'wishlist' && (
        <div>
          {savedStays.length === 0 ? (
            <div className="p-12 text-center bg-white dark:bg-[#15171e] rounded-3xl border border-dashed border-stone-300 dark:border-stone-800">
              <Heart className="w-10 h-10 text-[#ff2e93] mx-auto mb-3" />
              <h3 className="text-base font-bold text-stone-800 dark:text-stone-200">No saved stays in your wishlist</h3>
              <p className="text-xs text-stone-500 mt-1 max-w-sm mx-auto">
                Click the heart icon on any video stay in the feed or shorts to save it for quick review and booking.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {savedStays.map(s => (
                <StayCard
                  key={s.id}
                  stay={s}
                  isSaved={true}
                  onToggleSave={onToggleSave}
                  onSelectStay={onSelectStay}
                  onCheckAvailability={onCheckAvailability}
                  onBookNow={onBookNow}
                  onChatHost={onChatHost}
                  onNegotiate={onNegotiate}
                  onAdvertiseStay={onAdvertiseStay}
                  onUpdateStay={onUpdateStay}
                  onHover={() => {}}
                  currency={currency}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: NEGOTIATIONS & MESSAGES */}
      {activeTab === 'messages' && (
        <div className="space-y-4">
          {threads.length === 0 ? (
            <div className="p-12 text-center bg-white dark:bg-[#15171e] rounded-3xl border border-dashed border-stone-300 dark:border-stone-800">
              <MessageSquare className="w-10 h-10 text-stone-400 mx-auto mb-3" />
              <h3 className="text-base font-bold text-stone-800 dark:text-stone-200">No conversations or offers yet</h3>
              <p className="text-xs text-stone-500 mt-1 max-w-sm mx-auto">
                Use the "Negotiate" or "Chat Host" buttons on any stay to send your counter-offer or ask questions.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {threads.map(t => {
                const s = stayMap.get(t.stayId);
                const lastMsg = t.messages[t.messages.length - 1];
                const neg = t.negotiation;
                const negState = neg?.state;
                const isPendingOffer =
                  negState === 'OFFERED' ||
                  negState === 'COUNTERED' ||
                  (!negState && t.messages.some(m => (m.type === 'offer' || m.type === 'counter') && m.status === 'pending'));

                let negSummary: string | null = null;
                if (negState === 'ACCEPTED' && neg?.agreedPricePerNight && s) {
                  const nights =
                    neg.nights ||
                    (t.checkIn && t.checkOut ? Math.max(1, diffCalendarDays(t.checkIn, t.checkOut)) : Math.max(1, s.minNights || 1));
                  const q = calculateQuote({
                    stay: s,
                    checkIn: t.checkIn,
                    checkOut: t.checkOut,
                    nightsOverride: nights,
                    activeNegotiation: neg,
                  });
                  negSummary = `Host approved your price of KES ${neg.agreedPricePerNight.toLocaleString()} / night. Your new total for ${nights} ${nights === 1 ? 'night' : 'nights'} is KES ${q.total.toLocaleString()}.`;
                } else if (negState === 'DECLINED') {
                  negSummary = 'Host declined your offer.';
                } else if (negState === 'COUNTERED' && neg?.currentOfferPerNight) {
                  negSummary = `Host proposed KES ${neg.currentOfferPerNight.toLocaleString()} / night.`;
                } else if (negState === 'EXPIRED') {
                  negSummary = 'Negotiation offer expired — listing reverted to normal price.';
                }

                return (
                  <div
                    key={t.id}
                    onClick={() => (onOpenChatThread ? onOpenChatThread(t) : onChatHost(t.stayId))}
                    className="p-4 bg-white dark:bg-[#15171e] rounded-2xl border border-stone-200 dark:border-stone-800 hover:border-[#ff2e93]/50 shadow-sm transition-all cursor-pointer flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        {t.unreadGuest && (
                          <span className="w-2 h-2 rounded-full bg-[#ff2e93] animate-pulse" />
                        )}
                        <h4 className="text-sm font-bold text-stone-900 dark:text-white">
                          {s ? s.title : `Stay ${t.stayId}`}
                        </h4>
                        {negState === 'ACCEPTED' && (
                          <span className="text-[10px] font-bold bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 px-2 py-0.5 rounded-full">
                            Approved
                          </span>
                        )}
                        {negState === 'DECLINED' && (
                          <span className="text-[10px] font-bold bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 px-2 py-0.5 rounded-full">
                            Declined
                          </span>
                        )}
                        {negState === 'COUNTERED' && (
                          <span className="text-[10px] font-bold bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 px-2 py-0.5 rounded-full">
                            Counter-Offer
                          </span>
                        )}
                        {isPendingOffer && negState !== 'COUNTERED' && (
                          <span className="text-[10px] font-bold bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 px-2 py-0.5 rounded-full">
                            Pending Offer
                          </span>
                        )}
                      </div>

                      <div className="text-xs text-stone-500 dark:text-stone-400 mt-1 line-clamp-2">
                        {negSummary ? (
                          <span className="font-semibold text-stone-800 dark:text-stone-200">{negSummary}</span>
                        ) : lastMsg ? (
                          lastMsg.type === 'offer' || lastMsg.type === 'counter' ? (
                            <span className="font-semibold text-[#ff2e93]">
                              {lastMsg.type === 'counter' ? 'Counter-offer:' : 'Offer:'} KES {lastMsg.amount?.toLocaleString()} / night ({lastMsg.status})
                            </span>
                          ) : (
                            <span>{lastMsg.from === 'host' ? 'Host: ' : 'You: '} {lastMsg.text}</span>
                          )
                        ) : (
                          'No messages yet.'
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button className="px-3.5 py-1.5 bg-[#e4002b] text-white rounded-full text-xs font-bold hover:bg-[#c90026] transition-colors cursor-pointer">
                        Open Chat
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: RECOMMENDED FOR YOU */}
      {activeTab === 'recommended' && (
        <div>
          <div className="mb-4">
            <h3 className="text-lg font-bold text-stone-900 dark:text-white">Curated for your preferences</h3>
            <p className="text-xs text-stone-500">Based on your highest-rated stay views and wishlist saves.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {recommendedStays.map(s => (
              <StayCard
                key={s.id}
                stay={s}
                isSaved={wishlistIds.includes(s.id)}
                onToggleSave={onToggleSave}
                onSelectStay={onSelectStay}
                onCheckAvailability={onCheckAvailability}
                onBookNow={onBookNow}
                onChatHost={onChatHost}
                onNegotiate={onNegotiate}
                onAdvertiseStay={onAdvertiseStay}
                onUpdateStay={onUpdateStay}
                onHover={() => {}}
                currency={currency}
              />
            ))}
          </div>
        </div>
      )}

      {/* TAB 5: PROFILE SETTINGS */}
      {activeTab === 'profile' && (
        <div className="max-w-xl mx-auto bg-white dark:bg-[#15171e] p-6 rounded-3xl border border-stone-200 dark:border-stone-800 shadow-sm">
          <div className="flex items-center gap-3 mb-6 pb-4 border-b border-stone-100 dark:border-stone-800">
            <div className="w-12 h-12 rounded-full bg-[#e4002b] text-white font-extrabold text-lg flex items-center justify-center">
              {user.name.charAt(0)}
            </div>
            <div>
              <h3 className="text-base font-bold text-stone-900 dark:text-white">{user.name}</h3>
              <div className="text-xs text-stone-400">{user.email} · Guest Mode</div>
            </div>
          </div>

          <form onSubmit={handleProfileSave} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-bold text-stone-700 dark:text-stone-300 block mb-1">Full Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  className="w-full px-3 py-2 bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-xs outline-none focus:border-[#e4002b]"
                  required
                />
              </div>

              <div>
                <label className="text-xs font-bold text-stone-700 dark:text-stone-300 block mb-1">Phone Number</label>
                <input
                  type="tel"
                  value={phone}
                  onChange={e => setPhone(e.target.value)}
                  placeholder="+254 712 345 678"
                  className="w-full px-3 py-2 bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-xs outline-none focus:border-[#e4002b]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-bold text-stone-700 dark:text-stone-300 block mb-1">Location</label>
                <input
                  type="text"
                  value={location}
                  onChange={e => setLocation(e.target.value)}
                  placeholder="e.g. Nairobi, Kenya"
                  className="w-full px-3 py-2 bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-xs outline-none focus:border-[#e4002b]"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-stone-700 dark:text-stone-300 block mb-1">Languages</label>
                <input
                  type="text"
                  value={languages}
                  onChange={e => setLanguages(e.target.value)}
                  placeholder="e.g. English, Swahili"
                  className="w-full px-3 py-2 bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-xs outline-none focus:border-[#e4002b]"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-stone-700 dark:text-stone-300 block mb-1">Bio</label>
              <textarea
                value={bio}
                onChange={e => setBio(e.target.value)}
                rows={3}
                placeholder="Tell hosts a little about yourself..."
                className="w-full px-3 py-2 bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-xs outline-none focus:border-[#e4002b]"
              />
            </div>

            {profileMsg && (
              <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 text-xs text-emerald-800 dark:text-emerald-300 rounded-xl">
                {profileMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={savingProfile}
              className="w-full py-2.5 bg-stone-900 dark:bg-white text-white dark:text-stone-900 rounded-xl text-xs font-bold hover:opacity-90 transition-all cursor-pointer"
            >
              {savingProfile ? 'Saving...' : 'Save Profile Changes'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
