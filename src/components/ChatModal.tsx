import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Stay, ChatThread, ChatMessage, User, Booking } from '../types';
import { X, Send, BadgeDollarSign, Check, XCircle, RotateCcw, Clock } from 'lucide-react';
import { BookingStatusTracker } from './BookingStatusTracker';
import { getListingDisplayPricing, calculateQuote, diffCalendarDays } from '../shared/pricingEngine';
import { api } from '../api';

interface PendingLocalMessage extends ChatMessage {
  _localState: 'sending' | 'failed';
  _errorText?: string;
}

interface ChatModalProps {
  stay: Stay | null;
  thread: ChatThread | null;
  booking?: Booking | null;
  user: User | null;
  isOpen: boolean;
  onClose: () => void;
  onSendMessage: (msg: {
    type: 'text' | 'offer' | 'counter';
    text?: string;
    amount?: number;
    idempotencyKey?: string;
  }) => Promise<void>;
  onReplyOffer: (
    action: 'accept' | 'decline' | 'withdraw' | 'counter',
    opts?: { counterAmount?: number; idempotencyKey?: string }
  ) => Promise<void>;
}

export const ChatModal: React.FC<ChatModalProps> = ({
  stay,
  thread,
  booking = null,
  user,
  isOpen,
  onClose,
  onSendMessage,
  onReplyOffer,
}) => {
  const [inputText, setInputText] = useState('');
  const [offerInput, setOfferInput] = useState('');
  const [offerError, setOfferError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [pendingLocal, setPendingLocal] = useState<PendingLocalMessage[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);

  const serverMessages = thread?.messages || [];

  // Mark thread read automatically whenever modal is open with unread items or new messages arrive
  useEffect(() => {
    if (!isOpen || !thread?.id) return;
    api.markThreadRead(thread.id).catch(() => {});
  }, [isOpen, thread?.id, serverMessages.length]);

  // Clear local optimistic state when thread changes or modal closes
  useEffect(() => {
    if (!isOpen) {
      setPendingLocal([]);
    }
  }, [isOpen, thread?.id]);

  // Deduplicate by id + idempotencyKey and sort ascending by createdAt
  const mergedMessages = useMemo(() => {
    const serverIds = new Set(serverMessages.map(m => m.id));
    const serverKeys = new Set(serverMessages.map(m => m.idempotencyKey).filter(Boolean));
    const remainingPending = pendingLocal.filter(
      pm => !serverIds.has(pm.id) && (!pm.idempotencyKey || !serverKeys.has(pm.idempotencyKey))
    );
    return [...serverMessages, ...remainingPending].sort((a, b) => a.createdAt - b.createdAt);
  }, [serverMessages, pendingLocal]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [mergedMessages.length]);

  if (!isOpen || !stay) return null;

  const isHost =
    Boolean(user?.email) &&
    (user!.email.toLowerCase() === (stay.ownerEmail || '').toLowerCase() ||
      user!.email.toLowerCase() === (thread?.hostEmail || '').toLowerCase());
  const myRole: 'host' | 'guest' = isHost ? 'host' : 'guest';
  const otherRole = isHost ? 'guest' : 'host';

  const displayPricing = getListingDisplayPricing(stay);
  const listedNightly = displayPricing.finalPricePerNight;
  const neg = thread?.negotiation;
  const threadNights =
    booking?.nights ||
    neg?.nights ||
    diffCalendarDays(thread?.checkIn, thread?.checkOut) ||
    1;

  const pendingOffer = [...serverMessages]
    .reverse()
    .find(m => (m.type === 'offer' || m.type === 'counter') && m.status === 'pending');

  const canActOnOffer = Boolean(
    neg
      ? (neg.state === 'OFFERED' || neg.state === 'COUNTERED') && neg.proposedBy !== myRole
      : pendingOffer && pendingOffer.from !== myRole
  );
  const canWithdrawOffer = Boolean(
    neg && (neg.state === 'OFFERED' || neg.state === 'COUNTERED') && neg.proposedBy === myRole
  );

  const sendWithOptimistic = async (payload: {
    type: 'text' | 'offer' | 'counter';
    text?: string;
    amount?: number;
    idempotencyKey?: string;
  }) => {
    const idempotencyKey =
      payload.idempotencyKey || `ck_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const localId = `local_${idempotencyKey}`;
    const optimistic: PendingLocalMessage = {
      id: localId,
      from: myRole,
      type: payload.type,
      text: payload.text,
      amount: payload.amount,
      status: payload.type === 'offer' || payload.type === 'counter' ? 'pending' : undefined,
      idempotencyKey,
      createdAt: Date.now(),
      _localState: 'sending',
    };

    setPendingLocal(prev => [...prev.filter(p => p.id !== localId && p.idempotencyKey !== idempotencyKey), optimistic]);
    setLoading(true);
    try {
      await onSendMessage({ ...payload, idempotencyKey });
      setPendingLocal(prev => prev.filter(p => p.idempotencyKey !== idempotencyKey));
    } catch (err: any) {
      setPendingLocal(prev =>
        prev.map(p =>
          p.idempotencyKey === idempotencyKey
            ? { ...p, _localState: 'failed', _errorText: err?.message || 'Failed to send' }
            : p
        )
      );
      throw err;
    } finally {
      setLoading(false);
    }
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputText.trim();
    if (!trimmed) return;
    try {
      await sendWithOptimistic({ type: 'text', text: trimmed });
      setInputText('');
    } catch {
      // Keep unsent input or allow Retry directly from failed bubble
    }
  };

  const handleRetryFailed = async (pm: PendingLocalMessage) => {
    try {
      await sendWithOptimistic({
        type: pm.type === 'offer' || pm.type === 'counter' ? pm.type : 'text',
        text: pm.text,
        amount: pm.amount,
        idempotencyKey: pm.idempotencyKey,
      });
    } catch {
      // stays failed for another retry
    }
  };

  const handleSendOffer = async () => {
    setOfferError(null);
    const val = Number(offerInput);
    if (!val || val <= 0) {
      setOfferError('Please enter a valid offer amount.');
      return;
    }
    try {
      if (isHost && neg && (neg.state === 'OFFERED' || neg.state === 'COUNTERED')) {
        setLoading(true);
        await onReplyOffer('counter', {
          counterAmount: val,
          idempotencyKey: `cnt_${Date.now().toString(36)}`,
        });
      } else {
        await sendWithOptimistic({
          type: pendingOffer || neg?.state === 'OFFERED' || neg?.state === 'COUNTERED' ? 'counter' : 'offer',
          amount: val,
        });
      }
      setOfferInput('');
    } catch (err: any) {
      setOfferError(err?.message || 'Could not send offer.');
    } finally {
      setLoading(false);
    }
  };

  const handleAction = async (action: 'accept' | 'decline' | 'withdraw') => {
    setOfferError(null);
    setLoading(true);
    try {
      await onReplyOffer(action, {
        idempotencyKey: `act_${action}_${Date.now().toString(36)}`,
      });
    } catch (err: any) {
      setOfferError(err?.message || 'Action failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const acceptedQuote =
    neg?.state === 'ACCEPTED'
      ? calculateQuote({
          stay,
          checkIn: thread?.checkIn || neg.checkIn,
          checkOut: thread?.checkOut || neg.checkOut,
          nightsOverride: threadNights,
          activeNegotiation: neg,
        })
      : null;

  const quickReplies = isHost
    ? ['Thanks for your interest!', 'Yes, those dates are available.', 'Check-in is after 14:00.', 'Happy to discuss the price.']
    : ['Is this still available?', 'Is early check-in possible?', 'Can we negotiate the price?', 'Where is the main entrance?'];

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
      <div className="relative w-full max-w-lg bg-white dark:bg-[#15171e] text-stone-900 dark:text-stone-100 rounded-3xl shadow-2xl border border-stone-200 dark:border-stone-800 flex flex-col h-[min(640px,90vh)] overflow-hidden">
        {/* Header */}
        <div className="p-4 bg-stone-50 dark:bg-stone-900/80 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-stone-900 dark:text-white line-clamp-1">{stay.title}</h3>
            <div className="text-[11px] text-stone-500">
              You are the <span className="font-semibold text-[#e4002b] uppercase">{myRole}</span> · Listed {stay.currency || 'KES'} {listedNightly.toLocaleString()} / night
              {thread?.checkIn && thread?.checkOut && (
                <span> · {thread.checkIn} → {thread.checkOut} ({threadNights} {threadNights === 1 ? 'night' : 'nights'})</span>
              )}
            </div>
          </div>

          <button
            onClick={onClose}
            aria-label="Close chat modal"
            className="p-1.5 rounded-full hover:bg-stone-200 dark:hover:bg-stone-800 text-stone-400 hover:text-stone-700 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Visual Booking & Negotiation Progress Indicator */}
        <BookingStatusTracker booking={booking} thread={thread} variant="header" />

        {/* Authoritative Negotiation Summary Strip */}
        {neg?.state === 'ACCEPTED' && acceptedQuote && (
          <div className="px-4 py-2 bg-emerald-50 dark:bg-emerald-950/50 border-b border-emerald-200 dark:border-emerald-900 text-xs font-bold text-emerald-800 dark:text-emerald-200">
            Host approved your price of {stay.currency || 'KES'} {neg.agreedPricePerNight?.toLocaleString()} / night. Your new total for {acceptedQuote.nights} {acceptedQuote.nights === 1 ? 'night' : 'nights'} is {stay.currency || 'KES'} {acceptedQuote.total.toLocaleString()}.
          </div>
        )}
        {neg?.state === 'DECLINED' && (
          <div className="px-4 py-2 bg-rose-50 dark:bg-rose-950/50 border-b border-rose-200 dark:border-rose-900 text-xs font-bold text-rose-700 dark:text-rose-300">
            Host declined your offer.
          </div>
        )}
        {neg?.state === 'EXPIRED' && (
          <div className="px-4 py-2 bg-stone-100 dark:bg-stone-800 border-b border-stone-200 dark:border-stone-700 text-xs font-semibold text-stone-600 dark:text-stone-300 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" />
            <span>Negotiation offer expired · Price returned to {stay.currency || 'KES'} {listedNightly.toLocaleString()} / night.</span>
          </div>
        )}

        {/* Message Thread Body */}
        <div ref={scrollRef} className="flex-1 p-4 overflow-y-auto space-y-3">
          {mergedMessages.length === 0 ? (
            <div className="text-center py-12 text-stone-400 text-xs">
              Say hello or make an offer to the {otherRole}.
            </div>
          ) : (
            mergedMessages.map(m => {
              const isMe = m.from === myRole;
              const pendingMeta = m as PendingLocalMessage;

              if (m.type === 'offer' || m.type === 'counter') {
                return (
                  <div
                    key={m.id}
                    className={`flex flex-col ${isMe ? 'items-end' : 'items-start'} my-2`}
                  >
                    <div
                      className={`px-4 py-2.5 rounded-2xl max-w-[85%] text-xs font-semibold shadow-sm ${
                        isMe
                          ? 'bg-gradient-to-r from-[#ff2e93] to-[#8b5cf6] text-white'
                          : 'bg-stone-100 dark:bg-stone-800 text-stone-900 dark:text-white border border-stone-300 dark:border-stone-700'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 font-bold mb-0.5">
                        <BadgeDollarSign className="w-3.5 h-3.5" />
                        <span>
                          {m.from === 'host' && m.type === 'counter'
                            ? `Host proposed ${stay.currency || 'KES'} ${m.amount?.toLocaleString()} / night.`
                            : m.type === 'counter'
                            ? 'Counter-Offer:'
                            : 'Proposed Offer:'}
                        </span>
                      </div>
                      <div className="text-base font-black">
                        {stay.currency || 'KES'} {m.amount?.toLocaleString()} / night
                      </div>
                      <div className="text-[10px] opacity-80 capitalize mt-0.5">
                        {pendingMeta._localState === 'sending'
                          ? 'Sending...'
                          : pendingMeta._localState === 'failed'
                          ? 'Failed to send'
                          : `Status: ${m.status || 'pending'}`}
                      </div>
                    </div>
                  </div>
                );
              }

              if (m.type === 'accept' || m.type === 'decline' || m.type === 'withdraw' || m.type === 'expire') {
                const isAccept = m.type === 'accept';
                const isDecline = m.type === 'decline';
                return (
                  <div key={m.id} className="flex justify-center my-2">
                    <span
                      className={`text-xs font-bold px-3 py-1 rounded-full flex items-center gap-1 text-center ${
                        isAccept
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                          : isDecline
                          ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                          : 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300'
                      }`}
                    >
                      {isAccept ? <Check className="w-3.5 h-3.5 shrink-0" /> : <XCircle className="w-3.5 h-3.5 shrink-0" />}
                      <span>
                        {m.text ||
                          (isAccept
                            ? 'Offer Accepted'
                            : isDecline
                            ? 'Host declined your offer.'
                            : m.type === 'withdraw'
                            ? 'Offer withdrawn'
                            : 'Offer expired')}
                      </span>
                    </span>
                  </div>
                );
              }

              return (
                <div
                  key={m.id}
                  className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`px-3.5 py-2 rounded-2xl max-w-[80%] text-xs leading-relaxed ${
                      isMe
                        ? 'bg-[#e4002b] text-white rounded-br-none'
                        : 'bg-stone-100 dark:bg-stone-800 text-stone-800 dark:text-stone-200 rounded-bl-none'
                    } ${pendingMeta._localState === 'sending' ? 'opacity-75' : ''}`}
                  >
                    {m.text}
                  </div>
                  <div className="flex items-center gap-2 text-[9px] text-stone-400 mt-0.5 px-1">
                    {pendingMeta._localState === 'sending' ? (
                      <span>Sending...</span>
                    ) : pendingMeta._localState === 'failed' ? (
                      <span className="text-rose-500 font-bold flex items-center gap-1.5">
                        <span>Not sent</span>
                        <button
                          type="button"
                          onClick={() => handleRetryFailed(pendingMeta)}
                          className="underline cursor-pointer hover:text-rose-600"
                        >
                          Retry
                        </button>
                      </span>
                    ) : (
                      <span>
                        {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Pending Offer Decision Banner */}
        {canActOnOffer && (
          <div className="p-3 bg-amber-50 dark:bg-amber-950/50 border-t border-amber-200 dark:border-amber-900/60 flex items-center justify-between gap-2">
            <div className="text-xs">
              <span className="font-bold text-stone-900 dark:text-white">
                {neg?.state === 'COUNTERED' && neg.proposedBy === 'host'
                  ? `Host proposed ${stay.currency || 'KES'} ${neg.currentOfferPerNight.toLocaleString()} / night.`
                  : `Open Offer: ${stay.currency || 'KES'} ${(neg?.currentOfferPerNight || pendingOffer?.amount || 0).toLocaleString()} / night`}
              </span>
            </div>
            <div className="flex gap-1.5">
              <button
                onClick={() => handleAction('accept')}
                disabled={loading}
                className="px-3 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-full text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
              >
                Accept
              </button>
              <button
                onClick={() => handleAction('decline')}
                disabled={loading}
                className="px-3 py-1 bg-stone-200 dark:bg-stone-800 hover:bg-rose-100 text-rose-600 rounded-full text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
              >
                Decline
              </button>
            </div>
          </div>
        )}

        {/* Withdraw Banner for Proposer */}
        {canWithdrawOffer && !canActOnOffer && (
          <div className="px-4 py-2 bg-purple-50 dark:bg-purple-950/40 border-t border-purple-200 dark:border-purple-900/60 flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-purple-900 dark:text-purple-200">
              Your open offer: {stay.currency || 'KES'} {neg?.currentOfferPerNight.toLocaleString()} / night
            </span>
            <button
              type="button"
              onClick={() => handleAction('withdraw')}
              disabled={loading}
              className="px-2.5 py-1 rounded-full bg-white dark:bg-stone-800 border border-purple-300 dark:border-purple-700 text-[11px] font-bold text-stone-700 dark:text-stone-200 hover:text-rose-600 flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Withdraw</span>
            </button>
          </div>
        )}

        {/* Quick Response Chips */}
        <div className="px-4 py-2 border-t border-stone-100 dark:border-stone-800 flex gap-1.5 overflow-x-auto text-xs">
          {quickReplies.map((qr, i) => (
            <button
              key={i}
              onClick={() => setInputText(qr)}
              className="px-2.5 py-1 bg-stone-100 dark:bg-stone-800 hover:bg-stone-200 text-stone-600 dark:text-stone-400 rounded-full shrink-0 text-[11px] font-medium transition-colors cursor-pointer"
            >
              {qr}
            </button>
          ))}
        </div>

        {/* Send Input Bar & Offer / Counter Row */}
        <div className="p-3.5 bg-stone-50 dark:bg-stone-900/80 border-t border-stone-200 dark:border-stone-800 space-y-2">
          {/* Chat Form */}
          <form onSubmit={handleSendText} className="flex gap-2">
            <input
              type="text"
              value={inputText}
              onChange={e => setInputText(e.target.value)}
              placeholder="Type your message..."
              className="flex-1 px-3.5 py-2 bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-full text-xs outline-none focus:border-[#e4002b]"
            />
            <button
              type="submit"
              disabled={!inputText.trim()}
              className="px-4 py-2 bg-[#e4002b] text-white rounded-full text-xs font-bold hover:bg-[#c90026] disabled:opacity-50 cursor-pointer flex items-center gap-1"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Send</span>
            </button>
          </form>

          {/* Offer / Counter Input Row */}
          <div className="flex items-center gap-2">
            <input
              type="number"
              placeholder={pendingOffer || (neg && (neg.state === 'OFFERED' || neg.state === 'COUNTERED')) ? 'Counter offer (KES / night)' : 'Make offer (KES / night)'}
              value={offerInput}
              onChange={e => {
                setOfferInput(e.target.value);
                if (offerError) setOfferError(null);
              }}
              className="flex-1 px-3 py-1.5 bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-xl text-xs outline-none"
            />
            <button
              onClick={handleSendOffer}
              disabled={loading || !offerInput}
              className="px-3.5 py-1.5 bg-gradient-to-r from-[#ff2e93] to-[#8b5cf6] text-white rounded-xl text-xs font-bold hover:opacity-95 disabled:opacity-50 cursor-pointer"
            >
              {pendingOffer || (neg && (neg.state === 'OFFERED' || neg.state === 'COUNTERED')) ? 'Counter' : 'Offer'}
            </button>
          </div>
          {offerError && (
            <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium px-1">
              {offerError}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

