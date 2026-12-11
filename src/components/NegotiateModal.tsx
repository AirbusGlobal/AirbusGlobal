import React, { useState, useEffect } from 'react';
import { Stay, Currency, CURRENCY_RATES, Booking, ChatThread } from '../types';
import { X, BadgeDollarSign, ArrowRight, Check, XCircle, RotateCcw } from 'lucide-react';
import { BookingStatusTracker } from './BookingStatusTracker';
import {
  getListingDisplayPricing,
  calculateQuote,
  diffCalendarDays,
  addCalendarDays,
  getTodayDateOnly,
} from '../shared/pricingEngine';

interface NegotiateModalProps {
  stay: Stay | null;
  booking?: Booking | null;
  thread?: ChatThread | null;
  isOpen: boolean;
  onClose: () => void;
  onSubmitOffer: (amount: number, opts?: { checkIn?: string; checkOut?: string }) => Promise<void>;
  onReplyOffer?: (action: 'accept' | 'decline' | 'withdraw', opts?: { threadId?: string }) => Promise<void>;
  checkIn?: string;
  checkOut?: string;
  onDatesChange?: (checkIn: string, checkOut: string) => void;
  currency: Currency;
}

export const NegotiateModal: React.FC<NegotiateModalProps> = ({
  stay,
  booking = null,
  thread = null,
  isOpen,
  onClose,
  onSubmitOffer,
  onReplyOffer,
  checkIn: propCheckIn,
  checkOut: propCheckOut,
  onDatesChange,
  currency,
}) => {
  const todayStr = getTodayDateOnly();
  const defaultOut = addCalendarDays(todayStr, Math.max(1, stay?.minNights || 1));

  const [localCheckIn, setLocalCheckIn] = useState<string>(propCheckIn || thread?.checkIn || todayStr);
  const [localCheckOut, setLocalCheckOut] = useState<string>(propCheckOut || thread?.checkOut || defaultOut);

  const displayPricing = stay ? getListingDisplayPricing(stay) : null;
  const listedRate = displayPricing?.finalPricePerNight || stay?.price || 0;

  const [offerAmount, setOfferAmount] = useState<number>(listedRate ? Math.round(listedRate * 0.9) : 0);
  const [submitting, setSubmitting] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const nextIn = propCheckIn || thread?.checkIn || todayStr;
    const minOut = addCalendarDays(nextIn, Math.max(1, stay?.minNights || 1));
    const candidateOut = propCheckOut || thread?.checkOut || minOut;
    const validOut = diffCalendarDays(nextIn, candidateOut) >= 1 ? candidateOut : minOut;
    setLocalCheckIn(nextIn);
    setLocalCheckOut(validOut);
  }, [propCheckIn, propCheckOut, thread?.checkIn, thread?.checkOut, stay?.id, isOpen]);

  useEffect(() => {
    if (listedRate > 0) {
      setOfferAmount(Math.round(listedRate * 0.9));
      setError(null);
    }
  }, [stay?.id, listedRate, isOpen]);

  if (!isOpen || !stay) return null;

  const formatMoney = (val: number) => {
    const rate = CURRENCY_RATES[currency] || 1;
    const converted = Math.round(val * rate);
    return `${currency} ${converted.toLocaleString()}`;
  };

  const nights = Math.max(1, diffCalendarDays(localCheckIn, localCheckOut) || 1);
  const discountPercent = listedRate > 0 ? Math.round(((listedRate - offerAmount) / listedRate) * 100) : 0;

  const neg = thread?.negotiation;
  const acceptedQuote =
    neg?.state === 'ACCEPTED'
      ? calculateQuote({
          stay,
          checkIn: localCheckIn,
          checkOut: localCheckOut,
          activeNegotiation: neg,
        })
      : null;

  const handleDateInChange = (val: string) => {
    const minOut = addCalendarDays(val, Math.max(1, stay.minNights || 1));
    const nextOut = diffCalendarDays(val, localCheckOut) >= 1 ? localCheckOut : minOut;
    setLocalCheckIn(val);
    setLocalCheckOut(nextOut);
    onDatesChange?.(val, nextOut);
  };

  const handleDateOutChange = (val: string) => {
    setLocalCheckOut(val);
    if (diffCalendarDays(localCheckIn, val) >= 1) {
      onDatesChange?.(localCheckIn, val);
    }
  };

  const handleAction = async (action: 'accept' | 'decline' | 'withdraw') => {
    if (!onReplyOffer || !thread) return;
    setError(null);
    setActionLoading(true);
    try {
      await onReplyOffer(action, { threadId: thread.id });
    } catch (err: any) {
      setError(err?.message || 'Unable to process action');
    } finally {
      setActionLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (diffCalendarDays(localCheckIn, localCheckOut) < 1) {
      setError('Check-out date must be after check-in date.');
      return;
    }
    if (!offerAmount || offerAmount <= 0) {
      setError('Please enter a valid positive offer amount.');
      return;
    }
    if (listedRate > 0 && offerAmount > listedRate * 1.5) {
      setError('Offer cannot be excessively higher than the listed price.');
      return;
    }
    if (listedRate > 0 && offerAmount < listedRate * 0.4) {
      setError('Offers below 40% of listing rate are unlikely to be accepted. Please enter a realistic offer.');
      return;
    }
    setSubmitting(true);
    try {
      await onSubmitOffer(offerAmount, { checkIn: localCheckIn, checkOut: localCheckOut });
      onClose();
    } catch (err: any) {
      setError(err.message || 'Error submitting offer');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-200 overflow-y-auto">
      <div className="relative w-full max-w-md bg-white dark:bg-[#15171e] text-stone-900 dark:text-stone-100 rounded-3xl p-6 shadow-2xl border border-stone-200 dark:border-stone-800 my-auto">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1.5 rounded-full hover:bg-stone-100 dark:hover:bg-stone-800 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-2 mb-1">
          <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-[#ff2e93] to-[#8b5cf6] text-white flex items-center justify-center">
            <BadgeDollarSign className="w-4 h-4" />
          </div>
          <h2 className="text-xl font-extrabold font-heading">Negotiate Rate</h2>
        </div>

        <p className="text-xs text-stone-500 mb-3">
          Listed at <span className="font-bold text-stone-800 dark:text-stone-200">{formatMoney(listedRate)} / night</span> for {stay.title}. Send the host your offer directly.
        </p>

        {/* Visual Booking & Negotiation Progress Indicator */}
        <BookingStatusTracker booking={booking} thread={thread} variant="card" className="mb-4" />

        {/* Live Negotiation Outcome Banner */}
        {neg && (
          <div className="mb-4 space-y-2">
            {neg.state === 'ACCEPTED' && acceptedQuote && (
              <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 font-semibold">
                Host approved your price of {stay.currency} {neg.agreedPricePerNight?.toLocaleString()} / night. Your new total for {acceptedQuote.nights} {acceptedQuote.nights === 1 ? 'night' : 'nights'} is {stay.currency} {acceptedQuote.total.toLocaleString()}.
              </div>
            )}
            {neg.state === 'DECLINED' && (
              <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 font-semibold">
                Host declined your offer. Standard listed rate ({formatMoney(listedRate)} / night) applies.
              </div>
            )}
            {neg.state === 'EXPIRED' && (
              <div className="p-3 rounded-2xl bg-stone-100 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 text-xs text-stone-700 dark:text-stone-300 font-semibold">
                Previous offer expired. Pricing has returned to {formatMoney(listedRate)} / night.
              </div>
            )}
            {neg.state === 'COUNTERED' && neg.proposedBy === 'host' && (
              <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 space-y-2">
                <div className="text-xs font-bold text-amber-950 dark:text-amber-200">
                  Host proposed {stay.currency} {neg.currentOfferPerNight.toLocaleString()} / night.
                </div>
                {onReplyOffer && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={actionLoading}
                      onClick={() => handleAction('accept')}
                      className="flex-1 py-1.5 px-3 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Accept</span>
                    </button>
                    <button
                      type="button"
                      disabled={actionLoading}
                      onClick={() => handleAction('decline')}
                      className="flex-1 py-1.5 px-3 rounded-full bg-stone-200 dark:bg-stone-800 hover:bg-rose-100 text-rose-600 text-xs font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Decline</span>
                    </button>
                  </div>
                )}
              </div>
            )}
            {neg.state === 'OFFERED' && neg.proposedBy === 'guest' && (
              <div className="p-3 rounded-2xl bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-purple-900 dark:text-purple-200">
                  Pending offer: {stay.currency} {neg.currentOfferPerNight.toLocaleString()} / night
                </span>
                {onReplyOffer && (
                  <button
                    type="button"
                    disabled={actionLoading}
                    onClick={() => handleAction('withdraw')}
                    className="px-2.5 py-1 rounded-full bg-white dark:bg-stone-800 border border-purple-300 dark:border-purple-700 text-[11px] font-bold text-stone-700 dark:text-stone-200 hover:text-rose-600 flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Withdraw</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Date Selection for Negotiated Stay */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[10px] font-bold text-stone-500 uppercase block mb-1">Check-in</label>
              <input
                type="date"
                value={localCheckIn}
                min={todayStr}
                onChange={e => handleDateInChange(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-xs outline-none focus:border-[#ff2e93]"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold text-stone-500 uppercase block mb-1">
                Check-out ({nights} {nights === 1 ? 'night' : 'nights'})
              </label>
              <input
                type="date"
                value={localCheckOut}
                min={addCalendarDays(localCheckIn, 1)}
                onChange={e => handleDateOutChange(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-xs outline-none focus:border-[#ff2e93]"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-stone-700 dark:text-stone-300 block mb-1">
              Your Offer Per Night ({stay.currency})
            </label>
            <div className="relative">
              <input
                type="number"
                min="100"
                step="100"
                value={offerAmount}
                onChange={e => setOfferAmount(Number(e.target.value) || 0)}
                className="w-full px-4 py-3 bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-base font-extrabold outline-none focus:border-[#ff2e93]"
                required
              />
              <span className="absolute right-4 top-3.5 text-xs font-bold text-stone-400">
                {stay.currency}
              </span>
            </div>
          </div>

          {/* Quick preset buttons */}
          <div className="flex gap-2">
            {[0.95, 0.9, 0.85, 0.8].map(ratio => {
              const val = Math.round((listedRate * ratio) / 50) * 50;
              const disc = Math.round((1 - ratio) * 100);
              return (
                <button
                  key={ratio}
                  type="button"
                  onClick={() => setOfferAmount(val)}
                  className={`flex-1 py-1.5 px-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                    offerAmount === val
                      ? 'bg-[#ff2e93] text-white border-[#ff2e93]'
                      : 'border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-400 hover:bg-stone-50'
                  }`}
                >
                  -{disc}%
                </button>
              );
            })}
          </div>

          {discountPercent > 0 && (
            <div className="p-3 bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800/60 rounded-xl text-xs text-purple-900 dark:text-purple-300 flex items-center justify-between">
              <span>Proposed Savings:</span>
              <span className="font-extrabold text-[#ff2e93]">
                {discountPercent}% OFF (save {formatMoney(listedRate - offerAmount)} / night)
              </span>
            </div>
          )}

          {error && (
            <div className="p-2.5 bg-rose-50 dark:bg-rose-950/60 border border-rose-300 text-xs text-rose-700 dark:text-rose-300 rounded-xl">
              {error}
            </div>
          )}

          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 font-bold rounded-full text-xs hover:bg-stone-200 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 py-2.5 bg-gradient-to-r from-[#ff2e93] to-[#8b5cf6] text-white font-extrabold rounded-full text-xs hover:opacity-95 shadow-md transition-all cursor-pointer flex items-center justify-center gap-1.5"
            >
              <span>{submitting ? 'Sending...' : 'Send Offer to Host'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

