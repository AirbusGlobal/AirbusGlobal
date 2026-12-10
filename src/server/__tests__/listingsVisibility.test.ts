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
import { runListingRepairScript } from '../../scripts/repairApprovedListings';

const DB_FILE = path.resolve(process.cwd(), 'data', 'airbus-db.json');
const RAW_UPLOADS_DIR = path.resolve(process.cwd(), 'uploads', 'raw');

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

let server: http.Server;
let baseUrl = '';
let dbSnapshotRaw: string | null = null;
const createdUploadFiles: string[] = [];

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

describe('AirBus Part B — Canonical Public Visibility, Immutable Newest-First Order & Guard Suite', () => {
  const adminEmail = `visadmin_${crypto.randomBytes(4).toString('hex')}@airbus.ke`;
  const adminPw = genPw('vadmin');
  let adminToken = '';
  let hostToken = '';
  let hostEmail = '';
  let guestToken = '';
  let uploadedImageUrl = '';

  before(async () => {
    dbSnapshotRaw = fs.existsSync(DB_FILE) ? fs.readFileSync(DB_FILE, 'utf-8') : null;

    // Seed ephemeral admin for HTTP test calls (restored in after())
    db.getRaw().users.push({
      id: `u_vis_admin_${crypto.randomBytes(4).toString('hex')}`,
      name: 'Vis Admin',
      username: 'VisAdmin',
      normalizedUsername: 'visadmin',
      normalizedEmail: adminEmail,
      portal: 'admin',
      email: adminEmail,
      role: 'admin',
      passwordHash: hashPassword(adminPw),
      passwordResetRequired: false,
      idVerified: true,
      emailVerified: true,
      createdAt: Date.now(),
    });
    db.save();

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    const admRes = await apiJson<{ token: string }>('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.20.1.1' },
      body: { email: adminEmail, password: adminPw },
    });
    assert.equal(admRes.status, 200);
    adminToken = admRes.data.token;

    const hostReg = await apiJson<{ user: any; token: string }>('/api/auth/register', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.20.1.2' },
      body: {
        portal: 'owner',
        username: `VisHost_${crypto.randomBytes(4).toString('hex')}`,
        password: genPw('vhost'),
      },
    });
    assert.equal(hostReg.status, 201);
    hostToken = hostReg.data.token;
    hostEmail = hostReg.data.user.email;

    // Grant Gold plan so Host can create & edit listings freely
    const planRes = await apiJson('/api/admin/plan', {
      method: 'POST',
      token: adminToken,
      body: { hostEmail, tier: 'Gold', durationDays: 30 },
    });
    assert.equal(planRes.status, 200);

    const guestReg = await apiJson<{ token: string }>('/api/auth/register', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.20.1.3' },
      body: {
        portal: 'guest',
        username: `VisGuest_${crypto.randomBytes(4).toString('hex')}`,
        password: genPw('vguest'),
      },
    });
    assert.equal(guestReg.status, 201);
    guestToken = guestReg.data.token;

    const uploadRes = await apiJson<{ url: string }>('/api/uploads/media', {
      method: 'POST',
      token: hostToken,
      body: { dataUrl: TINY_PNG_DATA_URL, filename: 'vis-test.png', kind: 'photo' },
    });
    assert.equal(uploadRes.status, 201);
    uploadedImageUrl = uploadRes.data.url;
    createdUploadFiles.push(uploadedImageUrl);
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    restoreDbFromSnapshot();
    for (const relUrl of createdUploadFiles) {
      const cleaned = relUrl.startsWith('/uploads/')
        ? path.resolve(process.cwd(), relUrl.replace(/^\//, ''))
        : path.join(RAW_UPLOADS_DIR, path.basename(relUrl));
      for (const candidate of [cleaned, path.join(RAW_UPLOADS_DIR, path.basename(relUrl))]) {
        if (fs.existsSync(candidate)) {
          try {
            fs.unlinkSync(candidate);
          } catch {
            // ignore cleanup failure
          }
        }
      }
    }
  });

  async function createTestStay(overrides: Record<string, any> = {}) {
    const res = await apiJson<{ stay: any }>('/api/stays', {
      method: 'POST',
      token: hostToken,
      body: {
        title: `Test Villa ${crypto.randomBytes(3).toString('hex')}`,
        location: 'Kilimani, Nairobi',
        lat: -1.29,
        lng: 36.78,
        price: 12000,
        images: [uploadedImageUrl],
        thumbnailUrl: uploadedImageUrl,
        whatsapp: '+254700000111',
        ...overrides,
      },
    });
    assert.equal(res.status, 201);
    return res.data.stay;
  }

  it('1. Approved listings (including Plus cards) immediately become publicly visible and sorted above older unboosted items', async () => {
    const stay = await createTestStay({ title: 'Newest Public Penthouse', isPlusVVVIP: true });
    assert.equal(stay.moderationState, 'PENDING');

    // Pending stays MUST NOT appear on public feed or public detail
    const pendingDetail = await apiJson(`/api/stays/${stay.id}`);
    assert.equal(pendingDetail.status, 404);
    const pendingFeed = await apiJson<{ stays: any[] }>('/api/stays?limit=50');
    assert.equal(pendingFeed.data.stays.some((s) => s.id === stay.id), false);

    // Approve via Admin Review Queue
    const approveRes = await apiJson<{ stay: any }>(`/api/admin/review-queue/stays/${stay.id}`, {
      method: 'POST',
      token: adminToken,
      body: { action: 'approve' },
    });
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.data.stay.moderationState, 'APPROVED');

    // Must be immediately visible for logged-out viewers, guests, and hosts
    for (const tok of [undefined, guestToken, hostToken]) {
      const feedRes = await apiJson<{ stays: any[] }>('/api/stays?limit=50', { token: tok });
      assert.equal(feedRes.status, 200);
      const found = feedRes.data.stays.find((s) => s.id === stay.id);
      assert.ok(found, 'Approved stay must appear publicly for all viewer roles');

      // Non-owner, non-VVVIP viewers see the Plus card with plusLocked=true & redacted contact
      if (tok !== hostToken) {
        assert.equal(found.plusLocked, true);
        assert.equal(found.whatsapp, undefined);
      } else {
        assert.equal(found.plusLocked, false);
      }

      // First unboosted card in the feed MUST be our brand-new approved stay
      const firstUnboosted = feedRes.data.stays.find(
        (s) => !(s.isPromoted && Number(s.boost_end || 0) > Date.now())
      );
      assert.equal(firstUnboosted?.id, stay.id, 'Newest approved listing must appear first among unboosted cards');
    }

    // Public detail endpoint returns 200
    const liveDetail = await apiJson<{ stay: any }>(`/api/stays/${stay.id}`);
    assert.equal(liveDetail.status, 200);
    assert.equal(liveDetail.data.stay.id, stay.id);
    assert.equal(liveDetail.data.stay.plusLocked, true);
  });

  it('2. Approved listings remain publicly visible even after the host subscription expires', async () => {
    const stay = await createTestStay({ title: 'Subscription Expiry Resilient Stay' });
    await apiJson(`/api/admin/review-queue/stays/${stay.id}`, {
      method: 'POST',
      token: adminToken,
      body: { action: 'approve' },
    });

    // Force host subscription expiry both via moderateSubscription and cron check
    try {
      db.moderateSubscription(`sub_host_${hostEmail}`, 'expire', adminEmail, 0, 'Test expiry');
      db.checkSubscriptionExpirations();

      const feedRes = await apiJson<{ stays: any[] }>('/api/stays?limit=50');
      const stillVisible = feedRes.data.stays.find((s) => s.id === stay.id);
      assert.ok(stillVisible, 'Expired host subscription MUST NOT hide approved public listings');

      const checkLive = await apiJson<{ inPublicFeed: boolean }>(`/api/stays/check-live/${stay.id}`);
      assert.equal(checkLive.status, 200);
      assert.equal(checkLive.data.inPublicFeed, true);
    } finally {
      // Restore active Gold plan for remaining tests
      await apiJson('/api/admin/plan', {
        method: 'POST',
        token: adminToken,
        body: { hostEmail, tier: 'Gold', durationDays: 30 },
      });
    }
  });

  it('3. createdAt is immutable on edit/resubmit/approve & boosts pin temporarily without altering base rank', async () => {
    const stayOlder = await createTestStay({ title: 'Older Created Stay' });
    await new Promise((r) => setTimeout(r, 15));
    const stayNewer = await createTestStay({ title: 'Newer Created Stay' });

    const originalOlderCreatedAt = stayOlder.createdAt;
    const originalNewerCreatedAt = stayNewer.createdAt;
    assert.ok(originalNewerCreatedAt > originalOlderCreatedAt);

    // Approve Newer FIRST, then edit & approve Older SECOND (attempts to inject newer createdAt must be stripped)
    await apiJson(`/api/admin/stays/${stayNewer.id}/approve`, { method: 'POST', token: adminToken });

    const patchRes = await apiJson<{ stay: any }>(`/api/stays/${stayOlder.id}`, {
      method: 'PATCH',
      token: hostToken,
      body: {
        title: 'Older Created Stay Edited',
        createdAt: Date.now() + 999999,
      },
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.data.stay.createdAt, originalOlderCreatedAt, 'PATCH must preserve immutable createdAt');

    await apiJson(`/api/stays/${stayOlder.id}/resubmit`, {
      method: 'POST',
      token: hostToken,
      body: { title: 'Older Created Stay Resubmitted' },
    });
    const approveOlder = await apiJson<{ stay: any }>(`/api/admin/stays/${stayOlder.id}/approve`, {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(approveOlder.data.stay.createdAt, originalOlderCreatedAt, 'Resubmit/approve must keep original createdAt');

    const feedRes = await apiJson<{ stays: any[] }>('/api/stays?limit=50');
    const idxNewer = feedRes.data.stays.findIndex((s) => s.id === stayNewer.id);
    const idxOlder = feedRes.data.stays.findIndex((s) => s.id === stayOlder.id);
    assert.ok(idxNewer >= 0 && idxOlder >= 0);
    assert.ok(idxNewer < idxOlder, 'Newer createdAt MUST remain ahead of older createdAt even if approved earlier');

    // Active boost pins Older to top, and expiry returns it below Newer
    const rawOlder = db.getRaw().stays.find((s) => s.id === stayOlder.id)!;
    rawOlder.isPromoted = true;
    rawOlder.boost_start = Date.now();
    rawOlder.boost_end = Date.now() + 3600_000;
    db.invalidateFeedCache('stay');

    const boostedFeed = await apiJson<{ stays: any[] }>('/api/stays?limit=50');
    assert.equal(boostedFeed.data.stays[0].id, stayOlder.id, 'Active boost must pin stay to top');

    rawOlder.isPromoted = false;
    rawOlder.boost_end = Date.now() - 1000;
    db.invalidateFeedCache('stay');

    const unboostedFeed = await apiJson<{ stays: any[] }>('/api/stays?limit=50');
    const postIdxNewer = unboostedFeed.data.stays.findIndex((s) => s.id === stayNewer.id);
    const postIdxOlder = unboostedFeed.data.stays.findIndex((s) => s.id === stayOlder.id);
    assert.ok(postIdxNewer < postIdxOlder, 'Expired boost must revert strictly to immutable createdAt DESC rank');
  });

  it('4. Keyset cursor pagination skips 0 items and repeats 0 items even when new stay inserts mid-pagination', async () => {
    // Seed 3 more approved stays to ensure >= 3 pages with limit=2
    for (let i = 0; i < 3; i++) {
      await new Promise((r) => setTimeout(r, 5));
      const s = await createTestStay({ title: `Paged Stay ${i}` });
      await apiJson(`/api/admin/stays/${s.id}/approve`, { method: 'POST', token: adminToken });
    }

    const page1 = await apiJson<{ stays: any[]; nextCursor: string | null; hasMore: boolean; totalCount: number }>(
      '/api/stays?limit=2'
    );
    assert.equal(page1.status, 200);
    assert.equal(page1.data.stays.length, 2);
    assert.equal(page1.data.hasMore, true);
    assert.ok(page1.data.nextCursor);

    // Insert & approve a brand-new stay at the top AFTER page 1 was fetched
    const midStay = await createTestStay({ title: 'Mid-Pagination Top Stay' });
    await apiJson(`/api/admin/stays/${midStay.id}/approve`, { method: 'POST', token: adminToken });

    const seenIds = new Set<string>(page1.data.stays.map((s) => s.id));
    let cursor: string | null = page1.data.nextCursor;
    let pagesFetched = 1;

    while (cursor) {
      const nextPage: { status: number; data: { stays: any[]; nextCursor: string | null; hasMore: boolean } } =
        await apiJson<{ stays: any[]; nextCursor: string | null; hasMore: boolean }>(
          `/api/stays?limit=2&cursor=${encodeURIComponent(cursor)}`
        );
      assert.equal(nextPage.status, 200);
      pagesFetched += 1;
      for (const s of nextPage.data.stays) {
        assert.equal(seenIds.has(s.id), false, `Cursor pagination must never repeat stay ${s.id}`);
        seenIds.add(s.id);
      }
      cursor = nextPage.data.hasMore ? nextPage.data.nextCursor : null;
      if (pagesFetched > 30) break;
    }

    assert.ok(pagesFetched >= 3, 'Must traverse at least 3 pages');
    // Every pre-existing approved stay (every stay older than midStay) must have been seen
    const fullAfter = await apiJson<{ stays: any[] }>('/api/stays?limit=50');
    const preMidIds = fullAfter.data.stays.filter((s) => s.id !== midStay.id).map((s) => s.id);
    for (const expectedId of preMidIds) {
      assert.ok(seenIds.has(expectedId), `Keyset pagination skipped pre-existing approved stay ${expectedId}`);
    }
  });

  it('5. Scheduled Visibility Guard detects hidden/drifted approved stays, auto-repairs, and alerts Admin', async () => {
    const stay = await createTestStay({ title: 'Guard Drift Test Stay', isAirbusWork: true });
    await apiJson(`/api/admin/stays/${stay.id}/approve`, { method: 'POST', token: adminToken });

    // Deliberately introduce visibility drift + drop listing_collections join
    const rawStay = db.getRaw().stays.find((s) => s.id === stay.id)!;
    rawStay.status = 'expired' as any;
    rawStay.isDelisted = true;
    rawStay.ownerSubscriptionExpired = true;
    db.getRaw().listing_collections = (db.getRaw().listing_collections || []).filter(
      (j) => j.listing_id !== stay.id
    );
    db.invalidateFeedCache('stay');
    db.save();

    // Inspection detects the drift
    const inspectRes = await apiJson<{ report: any }>('/api/admin/listings/visibility-guard', {
      token: adminToken,
    });
    assert.equal(inspectRes.status, 200);
    assert.ok(inspectRes.data.report.driftCount >= 1);
    assert.ok(inspectRes.data.report.issues.some((i: any) => i.stayId === stay.id));

    // Scheduled guard auto-repairs and emits Admin notification
    const guardReport = db.runListingVisibilityGuard({ autoRepair: true, emitAdminAlert: true });
    assert.ok(guardReport.repairedCount >= 1);
    assert.equal(guardReport.hiddenApprovedCount, 0);

    const adminNotif = (db.getRaw().notifications || []).find(
      (n) => n.title === 'Listing Visibility Guard Alert'
    );
    assert.ok(adminNotif, 'Guard must create Admin alert notification when drift/hidden issues occur');

    // Also verify POST /api/admin/listings/visibility-guard/repair requires admin role
    const guestForbidden = await apiJson('/api/admin/listings/visibility-guard/repair', {
      method: 'POST',
      token: guestToken,
    });
    assert.equal(guestForbidden.status, 403);
    const adminRepair = await apiJson<{ report: any }>('/api/admin/listings/visibility-guard/repair', {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(adminRepair.status, 200);
    assert.equal(adminRepair.data.report.hiddenApprovedCount, 0);
  });

  it('6. Listing repair script repairs drifted approved stays without mutating createdAt and is idempotent', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'airbus-listing-repair-'));
    try {
      const tmpDb = path.join(tmpDir, 'db.json');
      const createdOlder = 1700000001000;
      const createdNewer = 1700000002000;

      const sampleDb = {
        users: [],
        stays: [
          {
            id: 'stay_drifted_old',
            title: 'Drifted Approved Old',
            location: 'Kilimani',
            lat: -1.29,
            lng: 36.78,
            price: 5000,
            rating: 4.9,
            type: 'Villa',
            guests: 2,
            beds: 1,
            area: 80,
            category: 'Trending',
            status: 'expired',
            publishState: 'DRAFT_OR_DRIFT',
            moderationState: 'APPROVED',
            moderationStatus: 'pending',
            isApprovedByAdmin: false,
            isDelisted: true,
            ownerSubscriptionExpired: true,
            isAirbusWork: true,
            isFeatured: false,
            instantBook: true,
            hasVideo: false,
            hasPhotos: true,
            images: ['/uploads/raw/a.png'],
            thumbnailUrl: '/uploads/raw/a.png',
            features: [],
            highlights: [],
            description: 'Test',
            gradientHue: [10, 20],
            createdAt: createdOlder,
          },
          {
            id: 'stay_clean_new',
            title: 'Clean Approved New',
            location: 'Westlands',
            lat: -1.26,
            lng: 36.8,
            price: 6000,
            rating: 4.9,
            type: 'Loft',
            guests: 2,
            beds: 1,
            area: 70,
            category: 'Trending',
            status: 'live',
            publishState: 'PUBLISHED',
            moderationState: 'APPROVED',
            moderationStatus: 'approved',
            isApprovedByAdmin: true,
            isDelisted: false,
            ownerSubscriptionExpired: false,
            isFeatured: false,
            instantBook: true,
            hasVideo: false,
            hasPhotos: true,
            images: ['/uploads/raw/b.png'],
            thumbnailUrl: '/uploads/raw/b.png',
            features: [],
            highlights: [],
            description: 'Test',
            gradientHue: [30, 40],
            createdAt: createdNewer,
          },
        ],
        bookings: [],
        notifications: [],
        reviews: [],
        wallets: {},
        transactions: [],
        auditLogs: [],
        stayComments: [],
        stayDrafts: [],
        hostPlans: {},
        promotions: [],
        boosts: [],
        adverts: [],
        advertPlacements: [],
        commissionLedger: [],
        disputes: [],
        payouts: [],
        escrowRecords: [],
        tripDatingProfiles: [],
        referrals: {},
        referralCodes: {},
        authSessions: {},
        newsletterSubscribers: [],
        contentPages: {},
        listing_collections: [],
      };
      fs.writeFileSync(tmpDb, JSON.stringify(sampleDb, null, 2), 'utf-8');

      const run1 = runListingRepairScript({ dbPath: tmpDb, dryRun: false });
      assert.ok(run1.backupPath && fs.existsSync(run1.backupPath), 'Backup must be created before repair');
      assert.equal(run1.beforeIssues, 1);
      assert.equal(run1.afterIssues, 0);
      assert.equal(run1.repairedCount, 1);
      assert.equal(run1.orderVerifiedNewestFirst, true);

      const saved = JSON.parse(fs.readFileSync(tmpDb, 'utf-8'));
      const repairedOld = saved.stays.find((s: any) => s.id === 'stay_drifted_old');
      assert.equal(repairedOld.createdAt, createdOlder, 'Repair script must never alter createdAt');
      assert.equal(repairedOld.status, 'live');
      assert.equal(repairedOld.isDelisted, false);
      assert.ok(
        saved.listing_collections.some((j: any) => j.listing_id === 'stay_drifted_old' && j.collection_id === 'work'),
        'Repair script must restore missing collection joins'
      );

      // Second run must be idempotent
      const run2 = runListingRepairScript({ dbPath: tmpDb, dryRun: false });
      assert.equal(run2.changesApplied, 0);
      assert.equal(run2.afterIssues, 0);
      assert.equal(run2.orderVerifiedNewestFirst, true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
