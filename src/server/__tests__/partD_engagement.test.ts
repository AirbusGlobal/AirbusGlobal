import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

process.env.AIRBUS_TEST_NO_LISTEN = '1';

import { app } from '../../../server';
import { db } from '../db';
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

function restoreDbFromSnapshot() {
  if (dbSnapshotRaw !== null) {
    fs.writeFileSync(DB_FILE, dbSnapshotRaw, 'utf-8');
    (db as any).data = JSON.parse(dbSnapshotRaw);
    (db as any).rebuildAuthIndexes();
  }
}

describe('AirBus Part D — Live Following, 24h Deduplicated Views, Likes & Reconciliation Suite', () => {
  const adminEmail = `eng_admin_${crypto.randomBytes(4).toString('hex')}@airbus.ke`;
  const adminPw = genPw('eadm');
  const hostEmail = `eng_host_${crypto.randomBytes(4).toString('hex')}@airbus.ke`;
  const hostPw = genPw('ehst');
  const guestEmail = `eng_guest_${crypto.randomBytes(4).toString('hex')}@airbus.ke`;
  const guestPw = genPw('egst');

  let adminToken = '';
  let hostToken = '';
  let guestToken = '';
  let approvedStayId = '';
  let pendingStayId = '';
  let declinedStayId = '';

  before(async () => {
    dbSnapshotRaw = fs.existsSync(DB_FILE) ? fs.readFileSync(DB_FILE, 'utf-8') : null;

    const raw = db.getRaw();
    const now = Date.now();
    raw.users.push(
      {
        id: `u_e_adm_${crypto.randomBytes(4).toString('hex')}`,
        name: 'Eng Admin',
        username: 'EngAdmin',
        normalizedUsername: 'engadmin',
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
        id: `u_e_hst_${crypto.randomBytes(4).toString('hex')}`,
        name: 'Eng Host',
        username: 'EngHost',
        normalizedUsername: 'enghost',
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
        id: `u_e_gst_${crypto.randomBytes(4).toString('hex')}`,
        name: 'Eng Guest',
        username: 'EngGuest',
        normalizedUsername: 'engguest',
        normalizedEmail: guestEmail,
        portal: 'guest',
        email: guestEmail,
        role: 'guest',
        passwordHash: hashPassword(guestPw),
        passwordResetRequired: false,
        idVerified: true,
        emailVerified: true,
        createdAt: now,
      }
    );

    approvedStayId = `s_eng_live_${crypto.randomBytes(4).toString('hex')}`;
    pendingStayId = `s_eng_pend_${crypto.randomBytes(4).toString('hex')}`;
    declinedStayId = `s_eng_decl_${crypto.randomBytes(4).toString('hex')}`;

    const baseStay = {
      ownerEmail: hostEmail,
      hostName: 'Eng Host',
      location: 'Kilimani, Nairobi',
      country: 'Kenya',
      county: 'Nairobi',
      type: 'Apartment',
      pricePerNight: 7500,
      currency: 'KES',
      maxGuests: 4,
      bedrooms: 2,
      bathrooms: 2,
      description: 'Verified test residence',
      thumbnailUrl: '/uploads/test.png',
      images: ['/uploads/test.png'],
      amenities: ['WiFi'],
      views: 0,
      likesCount: 0,
      hostFollowerCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    raw.stays.unshift(
      {
        ...(baseStay as any),
        id: approvedStayId,
        title: 'Live Test Apartment Kilimani',
        status: 'live',
        publishState: 'PUBLISHED',
        moderationState: 'APPROVED',
        moderationStatus: 'approved',
        isApprovedByAdmin: true,
        approvedAt: now,
        approvedBy: adminEmail,
      },
      {
        ...(baseStay as any),
        id: pendingStayId,
        title: 'Pending Test Apartment Kilimani',
        status: 'pending',
        publishState: 'PENDING_REVIEW',
        moderationState: 'PENDING',
        moderationStatus: 'pending',
        isApprovedByAdmin: false,
      },
      {
        ...(baseStay as any),
        id: declinedStayId,
        title: 'Declined Test Apartment Kilimani',
        status: 'declined',
        publishState: 'DECLINED',
        moderationState: 'DECLINED',
        moderationStatus: 'rejected',
        isApprovedByAdmin: false,
      }
    );
    db.save();

    await new Promise<void>(resolve => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    const [aRes, hRes, gRes] = await Promise.all([
      apiJson<{ token: string }>('/api/auth/login', {
        method: 'POST',
        headers: { 'x-forwarded-for': '10.40.1.1' },
        body: { email: adminEmail, password: adminPw },
      }),
      apiJson<{ token: string }>('/api/auth/login', {
        method: 'POST',
        headers: { 'x-forwarded-for': '10.40.1.2' },
        body: { email: hostEmail, password: hostPw },
      }),
      apiJson<{ token: string }>('/api/auth/login', {
        method: 'POST',
        headers: { 'x-forwarded-for': '10.40.1.3' },
        body: { email: guestEmail, password: guestPw },
      }),
    ]);
    assert.equal(aRes.status, 200);
    assert.equal(hRes.status, 200);
    assert.equal(gRes.status, 200);
    adminToken = aRes.data.token;
    hostToken = hRes.data.token;
    guestToken = gRes.data.token;
  });

  after(async () => {
    if (server) {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
    restoreDbFromSnapshot();
  });

  it('1. Like and unlike toggle updates listing like count persistently and hydrates viewer state', async () => {
    const likeRes = await apiJson<{ isLiked: boolean; likesCount: number }>(
      `/api/listings/${approvedStayId}/like`,
      { method: 'POST', token: guestToken }
    );
    assert.equal(likeRes.status, 200);
    assert.equal(likeRes.data.isLiked, true);
    assert.equal(likeRes.data.likesCount, 1);

    const statsAfterLike = await apiJson<{ isLiked: boolean; likesCount: number }>(
      `/api/listings/${approvedStayId}/stats`,
      { token: guestToken }
    );
    assert.equal(statsAfterLike.status, 200);
    assert.equal(statsAfterLike.data.isLiked, true);
    assert.equal(statsAfterLike.data.likesCount, 1);

    const unlikeRes = await apiJson<{ isLiked: boolean; likesCount: number }>(
      `/api/listings/${approvedStayId}/like`,
      { method: 'POST', token: guestToken }
    );
    assert.equal(unlikeRes.status, 200);
    assert.equal(unlikeRes.data.isLiked, false);
    assert.equal(unlikeRes.data.likesCount, 0);
  });

  it('2. Repeated explicit like action (rapid double tap) never double-counts per user', async () => {
    const r1 = await apiJson<{ isLiked: boolean; likesCount: number }>(
      `/api/listings/${approvedStayId}/like`,
      { method: 'POST', token: guestToken, body: { action: 'like' } }
    );
    const r2 = await apiJson<{ isLiked: boolean; likesCount: number }>(
      `/api/listings/${approvedStayId}/like`,
      { method: 'POST', token: guestToken, body: { action: 'like' } }
    );
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r1.data.likesCount, 1);
    assert.equal(r2.data.likesCount, 1);

    // Leave clean
    await apiJson(`/api/listings/${approvedStayId}/like`, {
      method: 'POST',
      token: guestToken,
      body: { action: 'unlike' },
    });
  });

  it('3. Follow/unfollow updates live follower count, GET followers/following lists, and blocks self-follow', async () => {
    const selfRes = await apiJson<{ error: string }>(`/api/owners/${hostEmail}/follow`, {
      method: 'POST',
      token: hostToken,
    });
    assert.equal(selfRes.status, 400);

    const followRes = await apiJson<{ isFollowing: boolean; followerCount: number }>(
      `/api/owners/${hostEmail}/follow`,
      { method: 'POST', token: guestToken, body: { action: 'follow' } }
    );
    assert.equal(followRes.status, 200);
    assert.equal(followRes.data.isFollowing, true);
    assert.equal(followRes.data.followerCount, 1);

    // Repeat follow does not duplicate
    const followDup = await apiJson<{ followerCount: number }>(
      `/api/owners/${hostEmail}/follow`,
      { method: 'POST', token: guestToken, body: { action: 'follow' } }
    );
    assert.equal(followDup.data.followerCount, 1);

    const followersList = await apiJson<{
      followerCount: number;
      followers: Array<{ email: string }>;
    }>(`/api/owners/${hostEmail}/followers`);
    assert.equal(followersList.status, 200);
    assert.equal(followersList.data.followerCount, 1);
    assert.ok(followersList.data.followers.some(f => f.email === guestEmail));

    const myFollowing = await apiJson<{
      count: number;
      following: Array<{ email: string }>;
    }>('/api/users/me/following', { token: guestToken });
    assert.equal(myFollowing.status, 200);
    assert.equal(myFollowing.data.count, 1);
    assert.ok(myFollowing.data.following.some(h => h.email === hostEmail));

    const unfollowRes = await apiJson<{ isFollowing: boolean; followerCount: number }>(
      `/api/owners/${hostEmail}/follow`,
      { method: 'POST', token: guestToken, body: { action: 'unfollow' } }
    );
    assert.equal(unfollowRes.status, 200);
    assert.equal(unfollowRes.data.isFollowing, false);
    assert.equal(unfollowRes.data.followerCount, 0);
  });

  it('4. Views deduplicate within 24h for the same session/user, count unique sessions, and exclude owner self-views', async () => {
    const sess1 = `sess_${crypto.randomBytes(6).toString('hex')}`;
    const sess2 = `sess_${crypto.randomBytes(6).toString('hex')}`;

    // Owner self-view must NOT increment
    const ownerView = await apiJson<{ recorded: boolean; viewsCount: number; skippedOwner?: boolean }>(
      `/api/listings/${approvedStayId}/view`,
      { method: 'POST', token: hostToken, body: { sessionId: sess1 } }
    );
    assert.equal(ownerView.status, 200);
    assert.equal(ownerView.data.recorded, false);
    assert.equal(ownerView.data.skippedOwner, true);
    assert.equal(ownerView.data.viewsCount, 0);

    // First guest/session view counts (+1)
    const v1 = await apiJson<{ recorded: boolean; viewsCount: number }>(
      `/api/listings/${approvedStayId}/view`,
      { method: 'POST', body: { sessionId: sess1 } }
    );
    assert.equal(v1.status, 200);
    assert.equal(v1.data.recorded, true);
    assert.equal(v1.data.viewsCount, 1);

    // Immediate refresh by same session is deduplicated
    const v1Dup = await apiJson<{ recorded: boolean; viewsCount: number; deduplicated?: boolean }>(
      `/api/listings/${approvedStayId}/view`,
      { method: 'POST', body: { sessionId: sess1 } }
    );
    assert.equal(v1Dup.status, 200);
    assert.equal(v1Dup.data.recorded, false);
    assert.equal(v1Dup.data.deduplicated, true);
    assert.equal(v1Dup.data.viewsCount, 1);

    // Authenticated guest with another session ID counts once (+1 -> 2), repeat does not
    const v2 = await apiJson<{ recorded: boolean; viewsCount: number }>(
      `/api/listings/${approvedStayId}/view`,
      { method: 'POST', token: guestToken, body: { sessionId: sess2 } }
    );
    assert.equal(v2.status, 200);
    assert.equal(v2.data.recorded, true);
    assert.equal(v2.data.viewsCount, 2);
  });

  it('5. Reconciliation repairs corrupted stored likesCount, views, and hostFollowerCount back to source-of-truth counts', async () => {
    await apiJson(`/api/listings/${approvedStayId}/like`, {
      method: 'POST',
      token: guestToken,
      body: { action: 'like' },
    });

    const stay = db.getRaw().stays.find(s => s.id === approvedStayId)!;
    stay.likesCount = 9999;
    stay.views = 8888;
    stay.hostFollowerCount = 7777;
    db.save();

    const recRes = await apiJson<{
      repairedCount: number;
      mismatchCount: number;
      mismatches: Array<{ targetId: string; field: string; expected: number }>;
    }>('/api/admin/engagement/reconcile', {
      method: 'POST',
      token: adminToken,
      body: { autoRepair: true },
    });
    assert.equal(recRes.status, 200);
    assert.ok(recRes.data.repairedCount >= 3);

    const stats = db.getListingStats(approvedStayId, guestEmail);
    const fixedStay = db.getRaw().stays.find(s => s.id === approvedStayId)!;
    assert.equal(fixedStay.likesCount, stats.likesCount);
    assert.equal(fixedStay.views, stats.viewsCount);
    assert.equal(fixedStay.hostFollowerCount, stats.followerCount);
  });

  it('6. Unauthenticated engagement fails with 401 and PENDING/DECLINED listings block non-owner public engagement', async () => {
    const unauthFollow = await apiJson(`/api/owners/${hostEmail}/follow`, { method: 'POST' });
    assert.equal(unauthFollow.status, 401);

    const unauthLike = await apiJson(`/api/listings/${approvedStayId}/like`, { method: 'POST' });
    assert.equal(unauthLike.status, 401);

    const tdProfiles = db.getTripDatingProfiles();
    assert.ok(tdProfiles.length > 0);
    const unauthTdLike = await apiJson(`/api/trip-dating/profiles/${tdProfiles[0].id}/like`, {
      method: 'POST',
    });
    assert.equal(unauthTdLike.status, 401);

    const pendLike = await apiJson(`/api/listings/${pendingStayId}/like`, {
      method: 'POST',
      token: guestToken,
    });
    assert.equal(pendLike.status, 403);

    const declView = await apiJson(`/api/listings/${declinedStayId}/view`, {
      method: 'POST',
      token: guestToken,
      body: { sessionId: 'anon_decl_check' },
    });
    assert.equal(declView.status, 403);
  });
});
