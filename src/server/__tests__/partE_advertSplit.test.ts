import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

process.env.AIRBUS_TEST_NO_LISTEN = '1';

import { app } from '../../../server';
import { db } from '../db';
import { splitAdvertFee } from '../services/advertSplitService';
import { hashPassword } from '../services/authService';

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

function sumAllWallets(): number {
  let total = 0;
  const seen = new Set<string>();
  const raw = db.getRaw();
  for (const [k, w] of Object.entries(raw.walletRecords || {})) {
    const key = k.toLowerCase().trim();
    seen.add(key);
    total += Math.floor(Number((w as any)?.balance || 0));
  }
  for (const [k, b] of Object.entries(raw.wallets || {})) {
    const key = k.toLowerCase().trim();
    if (!seen.has(key)) {
      total += Math.floor(Number(b || 0));
    }
  }
  return total;
}

function setWalletBalance(email: string, targetBalance: number) {
  const clean = email.toLowerCase().trim();
  const w = db.ensureWallet(clean);
  w.holdBalance = 0;
  const current = Math.floor(Number(w.balance || 0));
  const diff = Math.floor(targetBalance) - current;
  if (diff > 0) {
    db.recordWalletTransaction({
      walletId: clean,
      direction: 'credit',
      amount: diff,
      type: 'test_seed',
      note: 'Test setup credit',
    });
  } else if (diff < 0) {
    db.recordWalletTransaction({
      walletId: clean,
      direction: 'debit',
      amount: Math.abs(diff),
      type: 'test_seed',
      note: 'Test setup adjustment',
    });
  }
  db.save();
}

function restoreDbFromSnapshot() {
  if (dbSnapshotRaw !== null) {
    fs.writeFileSync(DB_FILE, dbSnapshotRaw, 'utf-8');
    (db as any).data = JSON.parse(dbSnapshotRaw);
    (db as any).rebuildAuthIndexes();
  }
}

describe('AirBus Part E — Mandatory 50/50 Advert Revenue Split (Admin & Listing Owner) Suite', () => {
  const adminEmail = `adv_admin_${crypto.randomBytes(4).toString('hex')}@airbus.ke`;
  const adminPw = genPw('aadm');
  const carrierOwnerEmail = `adv_owner_${crypto.randomBytes(4).toString('hex')}@airbus.ke`;
  const carrierOwnerPw = genPw('aown');
  const advertiserEmail = `adv_payer_${crypto.randomBytes(4).toString('hex')}@airbus.ke`;
  const advertiserPw = genPw('apay');
  const suspendedOwnerEmail = `adv_susp_${crypto.randomBytes(4).toString('hex')}@airbus.ke`;
  const suspendedOwnerPw = genPw('asusp');

  let adminToken = '';
  let carrierOwnerToken = '';
  let advertiserToken = '';

  let approvedCarrierStayId = '';
  let approvedCarrierStayBId = '';
  let selfOwnedStayId = '';
  let pendingStayId = '';
  let declinedStayId = '';
  let suspendedOwnerStayId = '';
  let createdPaidAdId = '';

  before(async () => {
    dbSnapshotRaw = fs.existsSync(DB_FILE) ? fs.readFileSync(DB_FILE, 'utf-8') : null;

    const raw = db.getRaw();
    const now = Date.now();
    raw.users.push(
      {
        id: `u_p_adm_${crypto.randomBytes(4).toString('hex')}`,
        name: 'Finance Admin',
        username: 'FinAdmin',
        normalizedUsername: 'finadmin',
        normalizedEmail: adminEmail,
        portal: 'admin',
        email: adminEmail,
        role: 'admin',
        passwordHash: hashPassword(adminPw),
        passwordResetRequired: false,
        idVerified: true,
        emailVerified: true,
        createdAt: now,
      },
      {
        id: `u_p_own_${crypto.randomBytes(4).toString('hex')}`,
        name: 'Grace Njeri',
        username: 'GraceHost',
        normalizedUsername: 'gracehost',
        normalizedEmail: carrierOwnerEmail,
        portal: 'owner',
        email: carrierOwnerEmail,
        role: 'owner',
        passwordHash: hashPassword(carrierOwnerPw),
        passwordResetRequired: false,
        idVerified: true,
        emailVerified: true,
        createdAt: now,
      },
      {
        id: `u_p_pay_${crypto.randomBytes(4).toString('hex')}`,
        name: 'Brian Kamau',
        username: 'BrianAdv',
        normalizedUsername: 'brianadv',
        normalizedEmail: advertiserEmail,
        portal: 'guest',
        email: advertiserEmail,
        role: 'guest',
        passwordHash: hashPassword(advertiserPw),
        passwordResetRequired: false,
        idVerified: true,
        emailVerified: true,
        createdAt: now,
      },
      {
        id: `u_p_sus_${crypto.randomBytes(4).toString('hex')}`,
        name: 'Suspended Owner',
        username: 'SuspOwner',
        normalizedUsername: 'suspowner',
        normalizedEmail: suspendedOwnerEmail,
        portal: 'owner',
        email: suspendedOwnerEmail,
        role: 'owner',
        isSuspended: true,
        passwordHash: hashPassword(suspendedOwnerPw),
        passwordResetRequired: false,
        idVerified: true,
        emailVerified: true,
        createdAt: now,
      }
    );

    approvedCarrierStayId = `s_adv_live_a_${crypto.randomBytes(3).toString('hex')}`;
    approvedCarrierStayBId = `s_adv_live_b_${crypto.randomBytes(3).toString('hex')}`;
    selfOwnedStayId = `s_adv_self_${crypto.randomBytes(3).toString('hex')}`;
    pendingStayId = `s_adv_pend_${crypto.randomBytes(3).toString('hex')}`;
    declinedStayId = `s_adv_decl_${crypto.randomBytes(3).toString('hex')}`;
    suspendedOwnerStayId = `s_adv_susp_${crypto.randomBytes(3).toString('hex')}`;

    const mkStay = (
      id: string,
      owner: string,
      modState: 'APPROVED' | 'PENDING' | 'DECLINED'
    ) => ({
      id,
      title: `Carrier Stay ${id}`,
      ownerEmail: owner,
      hostName: owner === carrierOwnerEmail ? 'Grace Njeri' : 'Other Host',
      location: 'Westlands, Nairobi',
      country: 'Kenya',
      county: 'Nairobi',
      type: 'Apartment',
      pricePerNight: 9500,
      currency: 'KES',
      maxGuests: 4,
      bedrooms: 2,
      bathrooms: 2,
      description: 'Approved listing eligible to carry ads',
      thumbnailUrl: '/uploads/test.png',
      images: ['/uploads/test.png'],
      amenities: ['WiFi'],
      status: modState === 'APPROVED' ? 'live' : modState === 'PENDING' ? 'pending' : 'declined',
      publishState:
        modState === 'APPROVED'
          ? 'PUBLISHED'
          : modState === 'PENDING'
          ? 'PENDING_REVIEW'
          : 'DECLINED',
      moderationState: modState,
      moderationStatus:
        modState === 'APPROVED' ? 'approved' : modState === 'PENDING' ? 'pending' : 'rejected',
      isApprovedByAdmin: modState === 'APPROVED',
      approvedAt: modState === 'APPROVED' ? now : undefined,
      approvedBy: modState === 'APPROVED' ? adminEmail : undefined,
      createdAt: now,
      updatedAt: now,
    });

    raw.stays.unshift(
      mkStay(approvedCarrierStayId, carrierOwnerEmail, 'APPROVED') as any,
      mkStay(approvedCarrierStayBId, carrierOwnerEmail, 'APPROVED') as any,
      mkStay(selfOwnedStayId, advertiserEmail, 'APPROVED') as any,
      mkStay(pendingStayId, carrierOwnerEmail, 'PENDING') as any,
      mkStay(declinedStayId, carrierOwnerEmail, 'DECLINED') as any,
      mkStay(suspendedOwnerStayId, suspendedOwnerEmail, 'APPROVED') as any
    );

    // Ensure clean starting balances
    setWalletBalance('admin@airbus.ke', 10000);
    setWalletBalance(carrierOwnerEmail, 0);
    setWalletBalance(advertiserEmail, 20000);
    // Keep rate predictable at KES 100/day
    db.updateSettings({ adPricePerDay: 100, maxAdSlotsPerPost: 5 }, adminEmail);

    await new Promise<void>(resolve => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    const [aRes, oRes, pRes] = await Promise.all([
      apiJson<{ token: string }>('/api/auth/login', {
        method: 'POST',
        headers: { 'x-forwarded-for': '10.50.1.1' },
        body: { email: adminEmail, password: adminPw },
      }),
      apiJson<{ token: string }>('/api/auth/login', {
        method: 'POST',
        headers: { 'x-forwarded-for': '10.50.1.2' },
        body: { email: carrierOwnerEmail, password: carrierOwnerPw },
      }),
      apiJson<{ token: string }>('/api/auth/login', {
        method: 'POST',
        headers: { 'x-forwarded-for': '10.50.1.3' },
        body: { email: advertiserEmail, password: advertiserPw },
      }),
    ]);
    assert.equal(aRes.status, 200);
    assert.equal(oRes.status, 200);
    assert.equal(pRes.status, 200);
    adminToken = aRes.data.token;
    carrierOwnerToken = oRes.data.token;
    advertiserToken = pRes.data.token;
  });

  after(async () => {
    if (server) {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
    restoreDbFromSnapshot();
  });

  it('1. splitAdvertFee splits even amounts cleanly (1000 -> 500 owner / 500 admin)', () => {
    const res = splitAdvertFee(1000);
    assert.equal(res.fee, 1000);
    assert.equal(res.ownerShare, 500);
    assert.equal(res.adminShare, 500);
    assert.equal(res.ownerShare + res.adminShare, 1000);
  });

  it('2. splitAdvertFee awards deterministic odd-shilling remainder to Admin (1001 -> 500 owner / 501 admin)', () => {
    const res = splitAdvertFee(1001);
    assert.equal(res.fee, 1001);
    assert.equal(res.ownerShare, 500);
    assert.equal(res.adminShare, 501);
    assert.equal(res.ownerShare + res.adminShare, 1001);
  });

  it('3. splitAdvertFee holds integer + conservation invariants across integers 1..2000 and large amounts', () => {
    for (let f = 1; f <= 2000; f++) {
      const s = splitAdvertFee(f);
      assert.ok(Number.isInteger(s.ownerShare));
      assert.ok(Number.isInteger(s.adminShare));
      assert.ok(s.ownerShare >= 0 && s.adminShare >= 0);
      assert.equal(s.ownerShare + s.adminShare, f);
      assert.ok(s.adminShare >= s.ownerShare);
    }
    for (const big of [99999, 100000, 1234567]) {
      const s = splitAdvertFee(big);
      assert.equal(s.ownerShare + s.adminShare, big);
    }
  });

  it('4. Paying KES 1,000 advert splits 50/50 (+500 Owner, +500 Admin), writes transactions, and notifies owner', async () => {
    const advBefore = db.getWalletBalance(advertiserEmail);
    const ownBefore = db.getWalletBalance(carrierOwnerEmail);
    const admBefore = db.getWalletBalance('admin@airbus.ke');

    const res = await apiJson<{
      ad: any;
      walletBalance: number;
      ownerWalletBalance: number;
      adminWalletBalance: number;
      split: { fee: number; ownerShare: number; adminShare: number };
    }>('/api/ads', {
      method: 'POST',
      token: advertiserToken,
      body: {
        stayId: approvedCarrierStayId,
        title: '10-Day Safari Shuttle Promo',
        description: 'Direct airport transfer discounts',
        days: 10,
      },
    });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    createdPaidAdId = res.data.ad.id;

    assert.equal(res.data.split.fee, 1000);
    assert.equal(res.data.split.ownerShare, 500);
    assert.equal(res.data.split.adminShare, 500);
    assert.equal(res.data.ad.fee, 1000);
    assert.equal(res.data.ad.ownerShare, 500);
    assert.equal(res.data.ad.adminShare, 500);
    assert.equal(res.data.ad.ownerId, carrierOwnerEmail);
    assert.ok(res.data.ad.transaction_group_id);

    assert.equal(db.getWalletBalance(advertiserEmail), advBefore - 1000);
    assert.equal(db.getWalletBalance(carrierOwnerEmail), ownBefore + 500);
    assert.equal(db.getWalletBalance('admin@airbus.ke'), admBefore + 500);

    const ownerWallet = await apiJson<{ transactions: any[] }>('/api/wallet', {
      token: carrierOwnerToken,
    });
    assert.equal(ownerWallet.status, 200);
    assert.ok(
      ownerWallet.data.transactions.some(
        t => t.relatedAdvertId === createdPaidAdId && t.direction === 'credit' && t.amount === 500 && t.type === 'advert_earnings'
      )
    );

    const ownerNotifs = await apiJson<{ notifications: any[] }>('/api/notifications', {
      token: carrierOwnerToken,
    });
    assert.ok(
      ownerNotifs.data.notifications.some(n =>
        `${n.title || ''} ${n.message || ''}`.includes('Your listing earned Ksh 500 from an advert')
      )
    );
  });

  it('5. Insufficient balance rejects with 400 and leaves all balances and DB rows unchanged', async () => {
    setWalletBalance(advertiserEmail, 250);
    const ownBefore = db.getWalletBalance(carrierOwnerEmail);
    const admBefore = db.getWalletBalance('admin@airbus.ke');
    const adCountBefore = db.getAdRequests().length;
    const txCountBefore = db.getRaw().walletTransactions.length;

    const failRes = await apiJson<{ error: string; code?: string }>('/api/ads', {
      method: 'POST',
      token: advertiserToken,
      body: {
        stayId: approvedCarrierStayId,
        title: 'Underfunded Ad Attempt',
        days: 10,
      },
    });
    assert.equal(failRes.status, 400);
    assert.equal(failRes.data.code, 'INSUFFICIENT_BALANCE');
    assert.equal(db.getWalletBalance(advertiserEmail), 250);
    assert.equal(db.getWalletBalance(carrierOwnerEmail), ownBefore);
    assert.equal(db.getWalletBalance('admin@airbus.ke'), admBefore);
    assert.equal(db.getAdRequests().length, adCountBefore);
    assert.equal(db.getRaw().walletTransactions.length, txCountBefore);

    setWalletBalance(advertiserEmail, 20000);
  });

  it('6. Simulated mid-transaction failure rolls back partial debits/credits atomically with zero side effects', () => {
    const advBefore = db.getWalletBalance(advertiserEmail);
    const ownBefore = db.getWalletBalance(carrierOwnerEmail);
    const admBefore = db.getWalletBalance('admin@airbus.ke');
    const txBefore = db.getRaw().walletTransactions.length;
    const adsBefore = db.getAdRequests().length;

    assert.throws(() => {
      db.createAndPayAdRequest({
        advertiserEmail,
        stayId: approvedCarrierStayId,
        title: 'Atomic Rollback Test',
        description: 'Must roll back',
        days: 3,
        simulateMidTxFailure: true,
      });
    }, /Simulated mid-transaction failure/);

    assert.equal(db.getWalletBalance(advertiserEmail), advBefore);
    assert.equal(db.getWalletBalance(carrierOwnerEmail), ownBefore);
    assert.equal(db.getWalletBalance('admin@airbus.ke'), admBefore);
    assert.equal(db.getRaw().walletTransactions.length, txBefore);
    assert.equal(db.getAdRequests().length, adsBefore);
  });

  it('7. Duplicate Idempotency-Key double-click returns the original advert without charging twice', async () => {
    const idem = `idem_adv_${crypto.randomBytes(4).toString('hex')}`;
    const advBefore = db.getWalletBalance(advertiserEmail);
    const ownBefore = db.getWalletBalance(carrierOwnerEmail);
    const admBefore = db.getWalletBalance('admin@airbus.ke');

    const first = await apiJson<{ ad: any }>('/api/ads', {
      method: 'POST',
      token: advertiserToken,
      headers: { 'Idempotency-Key': idem },
      body: { stayId: approvedCarrierStayBId, title: 'Double Click Guard', days: 4 },
    });
    assert.equal(first.status, 201);

    const second = await apiJson<{ ad: any }>('/api/ads', {
      method: 'POST',
      token: advertiserToken,
      headers: { 'Idempotency-Key': idem },
      body: { stayId: approvedCarrierStayBId, title: 'Double Click Guard', days: 4 },
    });
    assert.ok(second.status === 200 || second.status === 201);
    assert.equal(second.data.ad.id, first.data.ad.id);

    assert.equal(db.getWalletBalance(advertiserEmail), advBefore - 400);
    assert.equal(db.getWalletBalance(carrierOwnerEmail), ownBefore + 200);
    assert.equal(db.getWalletBalance('admin@airbus.ke'), admBefore + 200);
  });

  it('8. Concurrent parallel advert submissions under walletMutex never overspend or let balance go negative', async () => {
    setWalletBalance(advertiserEmail, 500);
    const ownBefore = db.getWalletBalance(carrierOwnerEmail);
    const admBefore = db.getWalletBalance('admin@airbus.ke');

    const [r1, r2] = await Promise.all([
      apiJson<{ ad?: any; error?: string }>('/api/ads', {
        method: 'POST',
        token: advertiserToken,
        body: { stayId: approvedCarrierStayBId, title: 'Race One', days: 3 },
      }),
      apiJson<{ ad?: any; error?: string }>('/api/ads', {
        method: 'POST',
        token: advertiserToken,
        body: { stayId: approvedCarrierStayBId, title: 'Race Two', days: 3 },
      }),
    ]);

    const successes = [r1, r2].filter(r => r.status === 201);
    const failures = [r1, r2].filter(r => r.status === 400);
    assert.equal(successes.length, 1);
    assert.equal(failures.length, 1);
    assert.equal(db.getWalletBalance(advertiserEmail), 200);
    assert.equal(db.getWalletBalance(carrierOwnerEmail), ownBefore + 150);
    assert.equal(db.getWalletBalance('admin@airbus.ke'), admBefore + 150);

    setWalletBalance(advertiserEmail, 20000);
  });

  it('9. PENDING, DECLINED, and suspended-owner carrying listings reject advert payment with 403 before charging', async () => {
    const advBefore = db.getWalletBalance(advertiserEmail);
    for (const [label, stayId] of [
      ['PENDING', pendingStayId],
      ['DECLINED', declinedStayId],
      ['SUSPENDED_OWNER', suspendedOwnerStayId],
    ]) {
      const res = await apiJson<{ error: string }>('/api/ads', {
        method: 'POST',
        token: advertiserToken,
        body: { stayId, title: `Blocked ${label}`, days: 3 },
      });
      assert.equal(res.status, 403, `Expected 403 for ${label}, got ${res.status}`);
      assert.equal(db.getWalletBalance(advertiserEmail), advBefore);
    }
  });

  it('10. Tampered client ownerId, ownerShare, adminShare, or fee fields are ignored; server enforces 50/50 and verified DB owner', async () => {
    const advBefore = db.getWalletBalance(advertiserEmail);
    const ownBefore = db.getWalletBalance(carrierOwnerEmail);
    const admBefore = db.getWalletBalance('admin@airbus.ke');

    const res = await apiJson<{
      ad: any;
      split: { fee: number; ownerShare: number; adminShare: number };
    }>('/api/ads', {
      method: 'POST',
      token: advertiserToken,
      body: {
        stayId: approvedCarrierStayId,
        title: 'Tamper Check Ad',
        days: 2,
        ownerId: advertiserEmail, // attacker tries to route ownerShare to self
        ownerShare: 99999,
        adminShare: 0,
        fee: 1,
      },
    });
    assert.equal(res.status, 201);
    assert.equal(res.data.split.fee, 200);
    assert.equal(res.data.split.ownerShare, 100);
    assert.equal(res.data.split.adminShare, 100);
    assert.equal(res.data.ad.ownerId, carrierOwnerEmail);
    assert.equal(db.getWalletBalance(advertiserEmail), advBefore - 200);
    assert.equal(db.getWalletBalance(carrierOwnerEmail), ownBefore + 100);
    assert.equal(db.getWalletBalance('admin@airbus.ke'), admBefore + 100);
  });

  it('11. Admin refund writes reversal transactions preserving original rows, protects owner balance >= 0, and flags shortfall alerts', async () => {
    // Refund the KES 1,000 advert created in test #4 while simulating owner already withdrew/spent down to KES 120
    setWalletBalance(carrierOwnerEmail, 120);
    const advBefore = db.getWalletBalance(advertiserEmail);
    const admBefore = db.getWalletBalance('admin@airbus.ke');
    const txCountBefore = db.getRaw().walletTransactions.length;

    const refRes = await apiJson<{
      ad: any;
      refund: {
        adminReversedKes: number;
        ownerReversedKes: number;
        ownerShortfallKes: number;
        ownerAlertFlagged: boolean;
      };
      advertiserWalletBalance: number;
      ownerWalletBalance: number;
      adminWalletBalance: number;
    }>(`/api/admin/ads/${createdPaidAdId}/refund`, {
      method: 'POST',
      token: adminToken,
      body: { reason: 'Customer requested cancellation' },
    });
    assert.equal(refRes.status, 200, JSON.stringify(refRes.data));
    assert.equal(refRes.data.ad.status, 'refunded');
    assert.equal(refRes.data.refund.adminReversedKes, 500);
    assert.equal(refRes.data.refund.ownerReversedKes, 120);
    assert.equal(refRes.data.refund.ownerShortfallKes, 380);
    assert.equal(refRes.data.refund.ownerAlertFlagged, true);

    assert.equal(refRes.data.ownerWalletBalance, 0, 'Owner balance must never drop below zero');
    assert.equal(refRes.data.adminWalletBalance, admBefore - 500);
    assert.equal(refRes.data.advertiserWalletBalance, advBefore + 500 + 120);
    assert.ok(db.getRaw().walletTransactions.length >= txCountBefore + 3);

    const adminNotifs = (db.getRaw().notifications || []).filter(
      n => n.userEmail === 'admin@airbus.ke'
    );
    assert.ok(adminNotifs.some(n => n.title.includes('Advert Refund Shortfall Alert')));
  });

  it('12. Self-owned carrying listing logs full -fee debit AND explicit +50% ownerShare credit alongside +50% Admin credit', async () => {
    const selfBefore = db.getWalletBalance(advertiserEmail);
    const admBefore = db.getWalletBalance('admin@airbus.ke');

    const res = await apiJson<{
      ad: any;
      split: { fee: number; ownerShare: number; adminShare: number };
    }>('/api/ads', {
      method: 'POST',
      token: advertiserToken,
      body: {
        stayId: selfOwnedStayId,
        title: 'Self Promoted Listing',
        days: 2,
      },
    });
    assert.equal(res.status, 201);
    const adId = res.data.ad.id;
    assert.equal(res.data.split.fee, 200);
    assert.equal(res.data.split.ownerShare, 100);
    assert.equal(res.data.split.adminShare, 100);

    // Net self wallet = selfBefore - 200 + 100 = selfBefore - 100
    assert.equal(db.getWalletBalance(advertiserEmail), selfBefore - 100);
    assert.equal(db.getWalletBalance('admin@airbus.ke'), admBefore + 100);

    const myWallet = await apiJson<{ transactions: any[] }>('/api/wallet', {
      token: advertiserToken,
    });
    assert.ok(
      myWallet.data.transactions.some(
        t => t.relatedAdvertId === adId && t.direction === 'debit' && t.amount === 200 && t.type === 'advert_expense'
      )
    );
    assert.ok(
      myWallet.data.transactions.some(
        t => t.relatedAdvertId === adId && t.direction === 'credit' && t.amount === 100 && t.type === 'advert_earnings'
      )
    );
  });

  it('13. Admin Check Payments reconciliation passes on valid split adverts and detects tampered payout records', async () => {
    const cleanRec = await apiJson<{ healthy: boolean; anomalyCount: number; checkedAdverts: number }>(
      '/api/admin/finance/advert-reconciliation',
      { method: 'POST', token: adminToken }
    );
    assert.equal(cleanRec.status, 200);
    assert.equal(cleanRec.data.healthy, true);
    assert.equal(cleanRec.data.anomalyCount, 0);
    assert.ok(cleanRec.data.checkedAdverts >= 1);

    const revReport = await apiJson<{
      totals: { all: { advertCount: number; totalFees: number; totalAdminShare: number; totalOwnerShare: number } };
    }>('/api/admin/finance/advert-revenue?period=all', { token: adminToken });
    assert.equal(revReport.status, 200);
    assert.ok(revReport.data.totals.all.totalFees > 0);
    assert.equal(
      revReport.data.totals.all.totalAdminShare + revReport.data.totals.all.totalOwnerShare,
      revReport.data.totals.all.totalFees
    );

    // Corrupt one advert's ownerShare to verify anomaly detection
    const targetAd = db.getRaw().adRequests.find(a => a.status === 'active' && a.approvedPaymentId)!;
    const savedShare = targetAd.ownerShare;
    targetAd.ownerShare = (savedShare || 0) + 77;
    db.save();

    const dirtyRec = await apiJson<{ healthy: boolean; anomalyCount: number; anomalies: any[] }>(
      '/api/admin/finance/advert-reconciliation',
      { method: 'POST', token: adminToken }
    );
    assert.equal(dirtyRec.status, 200);
    assert.equal(dirtyRec.data.healthy, false);
    assert.ok(dirtyRec.data.anomalyCount >= 1);
    assert.ok(dirtyRec.data.anomalies.some(a => a.adId === targetAd.id));

    targetAd.ownerShare = savedShare;
    db.save();
  });

  it('14. Global wallet money conservation: total coins across all wallets never changes across paid adverts and refunds', async () => {
    setWalletBalance(advertiserEmail, 5000);
    setWalletBalance(carrierOwnerEmail, 500);
    setWalletBalance('admin@airbus.ke', 10000);

    const totalBefore = sumAllWallets();

    const p1 = await apiJson<{ ad: any }>('/api/ads', {
      method: 'POST',
      token: advertiserToken,
      body: { stayId: approvedCarrierStayBId, title: 'Conservation Ad 1', days: 5 },
    });
    assert.equal(p1.status, 201);
    assert.equal(sumAllWallets(), totalBefore, 'Total money must remain conserved after paid advert');

    const r1 = await apiJson('/api/admin/ads/' + p1.data.ad.id + '/refund', {
      method: 'POST',
      token: adminToken,
      body: { reason: 'Conservation check refund' },
    });
    assert.equal(r1.status, 200);
    assert.equal(sumAllWallets(), totalBefore, 'Total money must remain conserved after advert refund');
  });
});
