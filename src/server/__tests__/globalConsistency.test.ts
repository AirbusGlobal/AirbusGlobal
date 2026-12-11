import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

process.env.AIRBUS_TEST_NO_LISTEN = '1';

import { app } from '../../../server';
import { db } from '../db';
import { hashPassword } from '../services/authService';
import { getListingDisplayPricing, calculateQuote, diffCalendarDays } from '../../shared/pricingEngine';
import { runBookingNightsAudit } from '../../scripts/auditBookingNights';

const DB_FILE = path.resolve(process.cwd(), 'data', 'airbus-db.json');

let server: http.Server;
let baseUrl = '';
let dbSnapshotRaw: string | null = null;

function genPw(tag = 'pw'): string {
  return `Ab!${tag}_${crypto.randomBytes(8).toString('base64url')}#9`;
}

async function apiJson<T = any>(
  route: string,
  options: {
    method?: string;
    token?: string;
    body?: any;
    headers?: Record<string, string>;
  } = {}
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {
    ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    ...(options.headers || {}),
  };
  const res = await fetch(`${baseUrl}${route}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

function restoreDbFromSnapshot() {
  if (dbSnapshotRaw !== null) {
    fs.writeFileSync(DB_FILE, dbSnapshotRaw, 'utf-8');
    (db as any).data = JSON.parse(dbSnapshotRaw);
    (db as any).rebuildAuthIndexes();
  }
}

describe('AirBus Global Consistency — Pricing, Nights, Negotiations, Live Chat SSE & Likes (12 Checks)', () => {
  const hostEmail = `gc_host_${crypto.randomBytes(4).toString('hex')}@airbus.ke`;
  const hostPw = genPw('gch');
  const guestAEmail = `gc_ga_${crypto.randomBytes(4).toString('hex')}@airbus.ke`;
  const guestAPw = genPw('gcga');
  const guestBEmail = `gc_gb_${crypto.randomBytes(4).toString('hex')}@airbus.ke`;
  const guestBPw = genPw('gcgb');
  const guestCEmail = `gc_gc_${crypto.randomBytes(4).toString('hex')}@airbus.ke`;
  const guestCPw = genPw('gcgc');

  let hostToken = '';
  let guestAToken = '';
  let guestBToken = '';
  let guestCToken = '';

  const promoStayId = `s_gc_promo_${crypto.randomBytes(3).toString('hex')}`;
  const pendingStayId = `s_gc_pend_${crypto.randomBytes(3).toString('hex')}`;
  const normalStayId = `s_gc_norm_${crypto.randomBytes(3).toString('hex')}`;

  before(async () => {
    dbSnapshotRaw = fs.existsSync(DB_FILE) ? fs.readFileSync(DB_FILE, 'utf-8') : null;
    const raw = db.getRaw();
    const now = Date.now();

    raw.users.push(
      {
        id: `u_gc_host_${crypto.randomBytes(3).toString('hex')}`,
        name: 'GC Host',
        username: 'GCHost',
        normalizedUsername: `gchost_${crypto.randomBytes(2).toString('hex')}`,
        normalizedEmail: hostEmail,
        portal: 'owner',
        email: hostEmail,
        role: 'owner',
        passwordHash: hashPassword(hostPw),
        passwordResetRequired: false,
        idVerified: true,
        emailVerified: true,
        createdAt: now,
      },
      {
        id: `u_gc_ga_${crypto.randomBytes(3).toString('hex')}`,
        name: 'Guest Alice',
        username: 'GuestAlice',
        normalizedUsername: `guestalice_${crypto.randomBytes(2).toString('hex')}`,
        normalizedEmail: guestAEmail,
        portal: 'guest',
        email: guestAEmail,
        role: 'guest',
        passwordHash: hashPassword(guestAPw),
        passwordResetRequired: false,
        idVerified: true,
        emailVerified: true,
        createdAt: now,
      },
      {
        id: `u_gc_gb_${crypto.randomBytes(3).toString('hex')}`,
        name: 'Guest Bob',
        username: 'GuestBob',
        normalizedUsername: `guestbob_${crypto.randomBytes(2).toString('hex')}`,
        normalizedEmail: guestBEmail,
        portal: 'guest',
        email: guestBEmail,
        role: 'guest',
        passwordHash: hashPassword(guestBPw),
        passwordResetRequired: false,
        idVerified: true,
        emailVerified: true,
        createdAt: now,
      },
      {
        id: `u_gc_gc_${crypto.randomBytes(3).toString('hex')}`,
        name: 'Guest Charlie',
        username: 'GuestCharlie',
        normalizedUsername: `guestcharlie_${crypto.randomBytes(2).toString('hex')}`,
        normalizedEmail: guestCEmail,
        portal: 'guest',
        email: guestCEmail,
        role: 'guest',
        passwordHash: hashPassword(guestCPw),
        passwordResetRequired: false,
        idVerified: true,
        emailVerified: true,
        createdAt: now,
      }
    );

    raw.hostPlans = raw.hostPlans || {};
    raw.hostPlans[hostEmail] = {
      tier: 'Gold',
      status: 'active',
      expiresAt: now + 30 * 86400 * 1000,
      hasPaidSubscription: true,
    };

    raw.stays.push(
      {
        id: promoStayId,
        title: '2 Bedroom Studio Apartment in Cape Town (Test)',
        type: 'Entire Apartment',
        location: 'Cape Town, South Africa',
        country: 'South Africa',
        countryCode: 'ZA',
        price: 18000,
        currency: 'KES',
        cleaningFee: 2700,
        maxGuests: 4,
        beds: 2,
        baths: 2,
        minNights: 1,
        rating: 4.9,
        reviewCount: 12,
        owner: 'GC Host',
        ownerEmail: hostEmail,
        ownerPhone: '+254700000100',
        videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-living-room-with-a-modern-decor-42256-large.mp4',
        thumbnailUrl: 'https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?auto=format&fit=crop&w=800&q=80',
        photos: [],
        amenities: ['Wi-Fi', 'Kitchen'],
        lat: -33.9249,
        lng: 18.4241,
        instantBook: true,
        status: 'live',
        isApprovedByAdmin: true,
        moderationState: 'APPROVED',
        blackFridayOptIn: true,
        blackFridayDiscountPercent: 50,
        isEscapeOffer: true,
        escapeDiscountPercent: 25,
        blockedDates: ['2026-08-15'],
        views: 10,
        likesCount: 0,
        createdAt: now,
      } as any,
      {
        id: normalStayId,
        title: 'Westlands Glass Loft (Test)',
        type: 'Loft',
        location: 'Westlands, Nairobi',
        country: 'Kenya',
        countryCode: 'KE',
        price: 10000,
        currency: 'KES',
        cleaningFee: 1500,
        maxGuests: 2,
        beds: 1,
        baths: 1,
        minNights: 1,
        rating: 4.8,
        reviewCount: 4,
        owner: 'GC Host',
        ownerEmail: hostEmail,
        ownerPhone: '+254700000100',
        videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-living-room-with-a-modern-decor-42256-large.mp4',
        thumbnailUrl: 'https://images.unsplash.com/photo-1502672260266-1c1ef2d93688?auto=format&fit=crop&w=800&q=80',
        photos: [],
        amenities: ['Wi-Fi'],
        lat: -1.2647,
        lng: 36.801,
        instantBook: true,
        status: 'live',
        isApprovedByAdmin: true,
        moderationState: 'APPROVED',
        views: 5,
        likesCount: 0,
        createdAt: now - 1000,
      } as any,
      {
        id: pendingStayId,
        title: 'Pending Kilimani Villa (Test)',
        type: 'Villa',
        location: 'Kilimani, Nairobi',
        country: 'Kenya',
        countryCode: 'KE',
        price: 12000,
        currency: 'KES',
        cleaningFee: 1500,
        maxGuests: 4,
        beds: 2,
        baths: 2,
        minNights: 1,
        rating: 4.7,
        reviewCount: 0,
        owner: 'GC Host',
        ownerEmail: hostEmail,
        ownerPhone: '+254700000100',
        videoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-living-room-with-a-modern-decor-42256-large.mp4',
        thumbnailUrl: 'https://images.unsplash.com/photo-1512917774080-9991f1c4c750?auto=format&fit=crop&w=800&q=80',
        photos: [],
        amenities: ['Wi-Fi'],
        lat: -1.29,
        lng: 36.79,
        instantBook: true,
        status: 'pending_review',
        isApprovedByAdmin: false,
        moderationState: 'PENDING',
        views: 0,
        likesCount: 0,
        createdAt: now - 2000,
      } as any
    );

    (db as any).rebuildAuthIndexes();
    db.reconcileEngagementCounts({ autoRepair: false });

    server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, () => resolve(s));
    });
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const [lH, lA, lB, lC] = await Promise.all([
      apiJson('/api/auth/login', { method: 'POST', body: { email: hostEmail, password: hostPw, portal: 'owner' } }),
      apiJson('/api/auth/login', { method: 'POST', body: { email: guestAEmail, password: guestAPw, portal: 'guest' } }),
      apiJson('/api/auth/login', { method: 'POST', body: { email: guestBEmail, password: guestBPw, portal: 'guest' } }),
      apiJson('/api/auth/login', { method: 'POST', body: { email: guestCEmail, password: guestCPw, portal: 'guest' } }),
    ]);

    hostToken = lH.data.token;
    guestAToken = lA.data.token;
    guestBToken = lB.data.token;
    guestCToken = lC.data.token;
    assert.ok(hostToken && guestAToken && guestBToken && guestCToken, 'All test tokens must issue');
  });

  after(async () => {
    await new Promise<void>(resolve => {
      if (server) server.close(() => resolve());
      else resolve();
    });
    restoreDbFromSnapshot();
  });

  it('Check 1: One price everywhere (feed, map/display pricing, and server quote match; no double promo stacking)', async () => {
    const staysRes = await apiJson(`/api/stays?limit=50`);
    assert.equal(staysRes.status, 200);
    const feedPromo = (staysRes.data.stays as any[]).find(s => s.id === promoStayId);
    assert.ok(feedPromo, 'Promo stay should appear in public feed');

    // Display pricing used by StayCard + StayMap
    const displayPricing = getListingDisplayPricing(feedPromo);
    assert.equal(displayPricing.basePricePerNight, 18000);
    assert.equal(displayPricing.finalPricePerNight, 9000);
    assert.equal(displayPricing.appliedDiscounts.length, 1, 'Must never render duplicate discount badges/strikethroughs');
    assert.equal(displayPricing.appliedDiscounts[0].percent, 50);

    // Server quote matches display pricing
    const quoteRes = await apiJson('/api/quotes', {
      method: 'POST',
      token: guestAToken,
      body: { stayId: promoStayId, checkIn: '2026-06-10', checkOut: '2026-06-12' },
    });
    assert.equal(quoteRes.status, 200);
    assert.equal(quoteRes.data.quote.finalPricePerNight, displayPricing.finalPricePerNight);
    assert.equal(quoteRes.data.quote.quoteSource, 'PROMO');
    assert.equal(quoteRes.data.quote.subtotal, 18000);
    assert.equal(quoteRes.data.quote.cleaningFee, 1350);
    assert.equal(quoteRes.data.quote.total, 19350);

    // Also inspect real s5 if seeded
    const s5 = (staysRes.data.stays as any[]).find(s => s.id === 's5');
    if (s5) {
      const s5Display = getListingDisplayPricing(s5);
      const s5QuoteRes = await apiJson('/api/quotes', {
        method: 'POST',
        token: guestAToken,
        body: { stayId: 's5', checkIn: '2026-06-10', checkOut: '2026-06-12' },
      });
      assert.equal(s5QuoteRes.status, 200);
      assert.equal(s5Display.appliedDiscounts.length <= 1, true);
      assert.equal(s5QuoteRes.data.quote.finalPricePerNight, s5Display.finalPricePerNight);
    }
  });

  it('Check 2: Checkout rejects stale quote with 409 PRICE_CHANGED and updatedQuote, plus 409 QUOTE_EXPIRED', async () => {
    const q1 = await apiJson('/api/quotes', {
      method: 'POST',
      token: guestAToken,
      body: { stayId: normalStayId, checkIn: '2026-07-01', checkOut: '2026-07-03' },
    });
    assert.equal(q1.status, 200);
    const quoteId = q1.data.quote.quoteId;
    assert.equal(q1.data.quote.total, 21500);

    // Mutate stay price behind the scenes (host edits nightly price from 10000 -> 11500)
    const patchRes = await apiJson(`/api/stays/${normalStayId}`, {
      method: 'PATCH',
      token: hostToken,
      body: { price: 11500 },
    });
    assert.equal(patchRes.status, 200);

    const staleBook = await apiJson('/api/bookings', {
      method: 'POST',
      token: guestAToken,
      body: {
        stayId: normalStayId,
        checkIn: '2026-07-01',
        checkOut: '2026-07-03',
        guests: 2,
        quoteId,
        expectedTotal: q1.data.quote.total,
      },
    });
    assert.equal(staleBook.status, 409);
    assert.equal(staleBook.data.code, 'PRICE_CHANGED');
    assert.ok(staleBook.data.updatedQuote);
    assert.equal(staleBook.data.updatedQuote.finalPricePerNight, 11500);
    assert.equal(staleBook.data.updatedQuote.total, 24725);

    // Force quote expiry on a fresh quote
    const q2 = await apiJson('/api/quotes', {
      method: 'POST',
      token: guestAToken,
      body: { stayId: normalStayId, checkIn: '2026-07-01', checkOut: '2026-07-03' },
    });
    const stored = db.getQuoteById(q2.data.quote.quoteId);
    assert.ok(stored);
    stored!.expiresAt = Date.now() - 5000;

    const expiredBook = await apiJson('/api/bookings', {
      method: 'POST',
      token: guestAToken,
      body: {
        stayId: normalStayId,
        checkIn: '2026-07-01',
        checkOut: '2026-07-03',
        guests: 2,
        quoteId: q2.data.quote.quoteId,
      },
    });
    assert.equal(expiredBook.status, 409);
    assert.equal(expiredBook.data.code, 'QUOTE_EXPIRED');
    assert.ok(expiredBook.data.updatedQuote);

    // Restore base price 10000 for subsequent checks
    await apiJson(`/api/stays/${normalStayId}`, {
      method: 'PATCH',
      token: hostToken,
      body: { price: 10000 },
    });
  });

  it('Check 3: Nights count (2026-06-10 -> 2026-06-12 = 2 nights) matches quote and immutable booking snapshot', async () => {
    assert.equal(diffCalendarDays('2026-06-10', '2026-06-12'), 2);
    const localQuote = calculateQuote({
      stay: db.getStayById(promoStayId, null, true)!,
      checkIn: '2026-06-10',
      checkOut: '2026-06-12',
    });
    assert.equal(localQuote.nights, 2);
    assert.equal(localQuote.total, 19350);

    const quoteRes = await apiJson('/api/quotes', {
      method: 'POST',
      token: guestAToken,
      body: { stayId: promoStayId, checkIn: '2026-06-10', checkOut: '2026-06-12' },
    });
    const bookRes = await apiJson('/api/bookings', {
      method: 'POST',
      token: guestAToken,
      body: {
        stayId: promoStayId,
        checkIn: '2026-06-10',
        checkOut: '2026-06-12',
        guests: 2,
        quoteId: quoteRes.data.quote.quoteId,
        expectedTotal: quoteRes.data.quote.total,
      },
    });
    assert.equal(bookRes.status, 201);
    assert.equal(bookRes.data.booking.nights, 2);
    assert.equal(bookRes.data.booking.subtotal, 18000);
    assert.equal(bookRes.data.booking.cleaningFee, 1350);
    assert.equal(bookRes.data.booking.total, 19350);
    assert.equal(bookRes.data.booking.priceSnapshot.finalPricePerNight, 9000);
    assert.equal(bookRes.data.booking.priceSnapshot.total, 19350);
  });

  it('Check 4: Invalid dates return 400; overlapping booking and host-blocked dates return 409', async () => {
    const sameDay = await apiJson('/api/bookings', {
      method: 'POST',
      token: guestBToken,
      body: { stayId: promoStayId, checkIn: '2026-06-20', checkOut: '2026-06-20', guests: 1 },
    });
    assert.equal(sameDay.status, 400);

    const inverted = await apiJson('/api/bookings', {
      method: 'POST',
      token: guestBToken,
      body: { stayId: promoStayId, checkIn: '2026-06-22', checkOut: '2026-06-20', guests: 1 },
    });
    assert.equal(inverted.status, 400);

    // Overlaps 2026-06-10 -> 2026-06-12 booked in Check 3
    const overlap = await apiJson('/api/bookings', {
      method: 'POST',
      token: guestBToken,
      body: { stayId: promoStayId, checkIn: '2026-06-11', checkOut: '2026-06-14', guests: 2 },
    });
    assert.equal(overlap.status, 409);

    // Overlaps host-blocked date 2026-08-15
    const blocked = await apiJson('/api/bookings', {
      method: 'POST',
      token: guestBToken,
      body: { stayId: promoStayId, checkIn: '2026-08-14', checkOut: '2026-08-16', guests: 2 },
    });
    assert.equal(blocked.status, 409);
  });

  it('Check 5: Negotiation accept produces exact guest copy, notification, and applies agreed rate to quote', async () => {
    const offerRes = await apiJson(`/api/threads/${normalStayId}/message`, {
      method: 'POST',
      token: guestAToken,
      body: {
        type: 'offer',
        amount: 8000,
        checkIn: '2026-09-10',
        checkOut: '2026-09-12',
      },
    });
    assert.equal(offerRes.status, 201);
    const threadId = offerRes.data.thread.id;
    assert.equal(offerRes.data.negotiation.state, 'OFFERED');

    const acceptRes = await apiJson(`/api/threads/${threadId}/reply`, {
      method: 'POST',
      token: hostToken,
      body: { action: 'accept' },
    });
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.data.negotiation.state, 'ACCEPTED');
    assert.equal(acceptRes.data.negotiation.agreedPricePerNight, 8000);
    // 2 nights @ 8000 (16000) + 15% cleaning fee (1200) = 17200
    const expectedText = 'Host approved your price of KES 8,000 / night. Your new total for 2 nights is KES 17,200.';
    assert.equal(acceptRes.data.message.text, expectedText);

    const notifsRes = await apiJson('/api/notifications', { token: guestAToken });
    assert.equal(notifsRes.status, 200);
    assert.ok(
      (notifsRes.data.notifications as any[]).some(n => n.message === expectedText),
      'Guest notification must contain exact negotiation acceptance copy'
    );

    const negQuote = await apiJson('/api/quotes', {
      method: 'POST',
      token: guestAToken,
      body: { stayId: normalStayId, checkIn: '2026-09-10', checkOut: '2026-09-12' },
    });
    assert.equal(negQuote.status, 200);
    assert.equal(negQuote.data.quote.quoteSource, 'NEGOTIATED');
    assert.equal(negQuote.data.quote.finalPricePerNight, 8000);
    assert.equal(negQuote.data.quote.total, 17200);
  });

  it('Check 6: Negotiation decline produces exact copy and preserves normal price', async () => {
    const offerRes = await apiJson(`/api/threads/${promoStayId}/message`, {
      method: 'POST',
      token: guestBToken,
      body: { type: 'offer', amount: 7000, checkIn: '2026-10-01', checkOut: '2026-10-03' },
    });
    assert.equal(offerRes.status, 201);
    const threadId = offerRes.data.thread.id;

    const declineRes = await apiJson(`/api/threads/${threadId}/reply`, {
      method: 'POST',
      token: hostToken,
      body: { action: 'decline' },
    });
    assert.equal(declineRes.status, 200);
    assert.equal(declineRes.data.negotiation.state, 'DECLINED');
    assert.equal(declineRes.data.message.text, 'Host declined your offer.');

    const quoteRes = await apiJson('/api/quotes', {
      method: 'POST',
      token: guestBToken,
      body: { stayId: promoStayId, checkIn: '2026-10-01', checkOut: '2026-10-03' },
    });
    assert.equal(quoteRes.data.quote.quoteSource, 'PROMO');
    assert.equal(quoteRes.data.quote.finalPricePerNight, 9000);
  });

  it('Check 7: Guest withdraw, host counter-offer, and 24h auto-expiry reversion', async () => {
    const offer1 = await apiJson(`/api/threads/${normalStayId}/message`, {
      method: 'POST',
      token: guestBToken,
      body: { type: 'offer', amount: 7500, checkIn: '2026-11-05', checkOut: '2026-11-07' },
    });
    assert.equal(offer1.status, 201);
    const threadId = offer1.data.thread.id;

    // Guest withdraws their own pending offer
    const withdrawRes = await apiJson(`/api/threads/${threadId}/reply`, {
      method: 'POST',
      token: guestBToken,
      body: { action: 'withdraw' },
    });
    assert.equal(withdrawRes.status, 200);
    assert.equal(withdrawRes.data.negotiation.state, 'WITHDRAWN');

    // Guest submits new offer; host counters
    const offer2 = await apiJson(`/api/threads/${normalStayId}/message`, {
      method: 'POST',
      token: guestBToken,
      body: { type: 'offer', amount: 7600, checkIn: '2026-11-05', checkOut: '2026-11-07' },
    });
    assert.equal(offer2.status, 201);

    const counterRes = await apiJson(`/api/threads/${threadId}/reply`, {
      method: 'POST',
      token: hostToken,
      body: { action: 'counter', counterAmount: 8500 },
    });
    assert.equal(counterRes.status, 200);
    assert.equal(counterRes.data.negotiation.state, 'COUNTERED');
    assert.equal(counterRes.data.negotiation.currentOfferPerNight, 8500);
    assert.equal(counterRes.data.message.text, 'Host proposed KES 8,500 / night.');

    // Simulate 24h expiry on countered proposal -> must revert to EXPIRED and normal rate
    const rawNeg = db.getRaw().negotiations?.find((n: any) => n.threadId === threadId && n.state === 'COUNTERED');
    assert.ok(rawNeg);
    rawNeg!.expiresAt = Date.now() - 1000;

    // Reading quote/thread triggers auto-expiry reversion to EXPIRED and normal rate
    const expiredQuote = await apiJson('/api/quotes', {
      method: 'POST',
      token: guestBToken,
      body: { stayId: normalStayId, checkIn: '2026-11-05', checkOut: '2026-11-07' },
    });
    assert.equal(expiredQuote.data.quote.quoteSource, 'LISTED');
    assert.equal(expiredQuote.data.quote.finalPricePerNight, 10000);

    const threadAfter = await apiJson(`/api/threads/${threadId}`, { token: guestBToken });
    assert.equal(threadAfter.data.thread.negotiation.state, 'EXPIRED');
  });

  it('Check 8: Participant isolation (2 guests on same stay get separate threads; outsiders receive 403)', async () => {
    const aThreads = await apiJson('/api/threads', { token: guestAToken });
    const bThreads = await apiJson('/api/threads', { token: guestBToken });
    const aThread = (aThreads.data.threads as any[]).find(t => t.stayId === normalStayId);
    const bThread = (bThreads.data.threads as any[]).find(t => t.stayId === normalStayId);

    assert.ok(aThread && bThread);
    assert.notEqual(aThread.id, bThread.id);
    assert.equal(aThread.guestEmail, guestAEmail);
    assert.equal(bThread.guestEmail, guestBEmail);

    // Guest B cannot read, post, or reply on Guest A's thread
    const bReadA = await apiJson(`/api/threads/${aThread.id}`, { token: guestBToken });
    assert.equal(bReadA.status, 403);

    const bPostA = await apiJson(`/api/threads/${aThread.id}/message`, {
      method: 'POST',
      token: guestBToken,
      body: { type: 'text', text: 'Intruder message' },
    });
    assert.equal(bPostA.status, 403);

    const cActA = await apiJson(`/api/threads/${aThread.id}/reply`, {
      method: 'POST',
      token: guestCToken,
      body: { action: 'accept' },
    });
    assert.equal(cActA.status, 403);
  });

  it('Check 9: Real-time chat SSE delivery, idempotencyKey dedup, missed-event replay, and read sync', async () => {
    // Open SSE stream for host
    const streamController = new AbortController();
    const receivedFrames: Array<{ event: string; data: any }> = [];
    const sseReady = new Promise<void>(resolve => {
      const timer = setTimeout(() => resolve(), 600);
      fetch(`${baseUrl}/api/wallet/stream?token=${encodeURIComponent(hostToken)}`, {
        signal: streamController.signal,
      })
        .then(async response => {
          const reader = response.body?.getReader();
          if (!reader) return;
          const decoder = new TextDecoder();
          let buffer = '';
          let curEvent = 'message';
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';
            for (const rawLine of lines) {
              const line = rawLine.trimEnd();
              if (line.startsWith(':')) {
                clearTimeout(timer);
                resolve();
              } else if (line.startsWith('event:')) {
                curEvent = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                try {
                  receivedFrames.push({ event: curEvent, data: JSON.parse(line.slice(5).trim()) });
                } catch {}
              } else if (line === '') {
                curEvent = 'message';
              }
            }
          }
        })
        .catch(() => {});
    });

    await sseReady;
    const beforeTs = Date.now() - 10;
    const idem = `idem_chat_${crypto.randomBytes(4).toString('hex')}`;

    const m1 = await apiJson(`/api/threads/${normalStayId}/message`, {
      method: 'POST',
      token: guestAToken,
      body: { type: 'text', text: 'Live SSE ping', idempotencyKey: idem },
    });
    assert.equal(m1.status, 201);
    const threadId = m1.data.thread.id;

    // Duplicate retry with same idempotencyKey must deduplicate cleanly
    const m1Dup = await apiJson(`/api/threads/${normalStayId}/message`, {
      method: 'POST',
      token: guestAToken,
      body: { type: 'text', text: 'Live SSE ping', idempotencyKey: idem },
    });
    assert.equal(m1Dup.status, 200);
    assert.equal(m1Dup.data.deduplicated, true);
    assert.equal(
      m1Dup.data.thread.messages.filter((m: any) => m.idempotencyKey === idem).length,
      1
    );

    // Wait briefly for SSE frame delivery to Host
    await new Promise(r => setTimeout(r, 200));
    streamController.abort();

    const sseChatFrame = receivedFrames.find(
      f => f.event === 'chat_message' && f.data?.message?.idempotencyKey === idem
    );
    assert.ok(sseChatFrame, 'Host SSE stream must receive chat_message live frame');

    // Missed-event replay catch-up for Host
    const missedRes = await apiJson(`/api/threads/missed?since=${beforeTs}`, { token: hostToken });
    assert.equal(missedRes.status, 200);
    assert.ok(
      (missedRes.data.events as any[]).some(e => e.message?.idempotencyKey === idem),
      'GET /api/threads/missed must include recent chat message for reconnect catch-up'
    );

    // Host marks thread read
    assert.equal(m1.data.thread.unreadHost, true);
    const readRes = await apiJson(`/api/threads/${threadId}/read`, {
      method: 'POST',
      token: hostToken,
    });
    assert.equal(readRes.status, 200);
    assert.equal(readRes.data.thread.unreadHost, false);
  });

  it('Check 10: Global Likes toggle, idempotency on double-tap, reload hydration (isLikedByViewer), and unlike', async () => {
    const like1 = await apiJson(`/api/listings/${normalStayId}/like`, {
      method: 'POST',
      token: guestAToken,
      body: { action: 'like' },
    });
    assert.equal(like1.status, 200);
    assert.equal(like1.data.isLiked, true);
    assert.equal(like1.data.likesCount, 1);

    // Host receives notification for new like
    const hostNotifs = await apiJson('/api/notifications', { token: hostToken });
    assert.ok(
      (hostNotifs.data.notifications as any[]).some(
        n => n.title === 'New Like on Your Listing' && String(n.message).includes('liked')
      ),
      'Host must receive notification when listing is liked'
    );

    // Explicit like again (double-tap) keeps count = 1, never creates duplicate record
    const likeDup = await apiJson(`/api/listings/${normalStayId}/like`, {
      method: 'POST',
      token: guestAToken,
      body: { action: 'like' },
    });
    assert.equal(likeDup.status, 200);
    assert.equal(likeDup.data.isLiked, true);
    assert.equal(likeDup.data.likesCount, 1);

    // Reload hydration via /api/stays & /api/listings/:id/stats
    const feedRes = await apiJson('/api/stays?limit=50', { token: guestAToken });
    const stayForA = (feedRes.data.stays as any[]).find(s => s.id === normalStayId);
    assert.equal(stayForA.isLikedByViewer, true);
    assert.equal(stayForA.likesCount, 1);

    // Anonymous feed returns isLikedByViewer: false
    const anonFeed = await apiJson('/api/stays?limit=50');
    const stayAnon = (anonFeed.data.stays as any[]).find(s => s.id === normalStayId);
    assert.equal(stayAnon.isLikedByViewer, false);
    assert.equal(stayAnon.likesCount, 1);

    const statsRes = await apiJson(`/api/listings/${normalStayId}/stats`, { token: guestAToken });
    assert.equal(statsRes.status, 200);
    assert.equal(statsRes.data.isLiked, true);
    assert.equal(statsRes.data.likesCount, 1);

    // Unlike restores 0
    const unlikeRes = await apiJson(`/api/listings/${normalStayId}/like`, {
      method: 'POST',
      token: guestAToken,
      body: { action: 'unlike' },
    });
    assert.equal(unlikeRes.status, 200);
    assert.equal(unlikeRes.data.isLiked, false);
    assert.equal(unlikeRes.data.likesCount, 0);
  });

  it('Check 11: Signed-out 401, host self-like 403, unapproved listing 403, and engagement reconciliation', async () => {
    const signedOutLike = await apiJson(`/api/listings/${normalStayId}/like`, { method: 'POST' });
    assert.equal(signedOutLike.status, 401);

    const selfLike = await apiJson(`/api/listings/${normalStayId}/like`, {
      method: 'POST',
      token: hostToken,
    });
    assert.equal(selfLike.status, 403);

    const pendingLike = await apiJson(`/api/listings/${pendingStayId}/like`, {
      method: 'POST',
      token: guestAToken,
    });
    assert.equal(pendingLike.status, 403);

    // Inject corrupted self-like & count drift directly into raw DB, then run reconcileEngagementCounts
    const raw = db.getRaw();
    if (!raw.targetLikes) raw.targetLikes = [];
    raw.targetLikes.push({
      id: `tlik_corrupt_${Date.now()}`,
      userId: hostEmail,
      targetType: 'listing',
      targetId: normalStayId,
      createdAt: Date.now(),
    });
    const stayObj = raw.stays.find((s: any) => s.id === normalStayId)!;
    stayObj.likesCount = 999;

    const recon = db.reconcileEngagementCounts({ autoRepair: true, actorEmail: 'test_audit' });
    assert.ok(recon.repairedCount >= 1 || stayObj.likesCount === 0);
    assert.equal(stayObj.likesCount, 0);
  });

  it('Check 12: Bookings nights audit creates backup and flags mismatches without silently altering totals', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'airbus-nights-audit-'));
    try {
      const tmpDb = path.join(tmpDir, 'airbus-db.json');
      const sampleDb = {
        stays: [
          {
            id: 's_audit_1',
            price: 18000,
            blackFridayOptIn: true,
            blackFridayDiscountPercent: 50,
            cleaningFee: 2700,
          },
        ],
        bookings: [
          {
            id: 'b_good',
            reference: 'GOOD1',
            stayId: 's_audit_1',
            guestEmail: 'a@airbus.ke',
            checkIn: '2026-06-10',
            checkOut: '2026-06-12',
            nights: 2,
            subtotal: 18000,
            cleaningFee: 2700,
            total: 20700,
          },
          {
            id: 'b_bad',
            reference: 'BAD1',
            stayId: 's_audit_1',
            guestEmail: 'b@airbus.ke',
            checkIn: '2026-06-10',
            checkOut: '2026-06-12',
            nights: 3, // Stored as 3 nights instead of 2
            subtotal: 54000,
            cleaningFee: 2700,
            total: 56700,
          },
        ],
      };
      fs.writeFileSync(tmpDb, JSON.stringify(sampleDb, null, 2), 'utf-8');

      const report = runBookingNightsAudit({ dbPath: tmpDb, dryRun: false });
      assert.equal(report.totalBookings, 2);
      assert.equal(report.validCount, 1);
      assert.equal(report.mismatchCount, 1);
      assert.equal(report.flaggedCount, 1);
      assert.ok(report.backupPath && fs.existsSync(report.backupPath), 'Audit must create backup file before writing');

      const updated = JSON.parse(fs.readFileSync(tmpDb, 'utf-8'));
      const badAfter = updated.bookings.find((b: any) => b.id === 'b_bad');
      assert.equal(badAfter.auditFlag, 'nights_mismatch_flagged');
      assert.equal(badAfter.total, 56700, 'Financial total must never be altered silently');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
