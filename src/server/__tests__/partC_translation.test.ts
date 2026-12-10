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

describe('AirBus Part C — Global Card Translate, DB Cache, Safety & RTL Suite', () => {
  const adminEmail = `tr_admin_${crypto.randomBytes(4).toString('hex')}@airbus.ke`;
  const adminPw = genPw('tradm');
  const guestEmail = `tr_guest_${crypto.randomBytes(4).toString('hex')}@airbus.ke`;
  const guestPw = genPw('trgst');
  let guestToken = '';

  before(async () => {
    dbSnapshotRaw = fs.existsSync(DB_FILE) ? fs.readFileSync(DB_FILE, 'utf-8') : null;

    const raw = db.getRaw();
    raw.users.push({
      id: `u_tr_adm_${crypto.randomBytes(4).toString('hex')}`,
      name: 'Translate Admin',
      username: 'TrAdmin',
      normalizedUsername: 'tradmin',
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
    raw.users.push({
      id: `u_tr_gst_${crypto.randomBytes(4).toString('hex')}`,
      name: 'Amina Wanjiku',
      username: 'AminaTr',
      normalizedUsername: 'aminatr',
      normalizedEmail: guestEmail,
      portal: 'guest',
      email: guestEmail,
      role: 'guest',
      passwordHash: hashPassword(guestPw),
      passwordResetRequired: false,
      idVerified: true,
      emailVerified: true,
      createdAt: Date.now(),
    });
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

    const loginRes = await apiJson<{ token: string }>('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.30.1.1' },
      body: { email: guestEmail, password: guestPw },
    });
    assert.equal(loginRes.status, 200);
    guestToken = loginRes.data.token;
  });

  after(async () => {
    if (server) {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
    restoreDbFromSnapshot();
  });

  it('1. Batch translate converts card fields (title, description, location, tags, buttons) and persists User.preferredLanguage', async () => {
    const sampleTexts = [
      'Luxury Oceanfront Villa with Swimming Pool',
      'Book Now',
      'Superhost',
      'Beachfront',
      'Free parking',
      'High-Speed WiFi',
    ];

    const trRes = await apiJson<{
      language: string;
      rtl: boolean;
      failed: boolean;
      translations: Record<string, string>;
    }>('/api/translate/batch', {
      method: 'POST',
      token: guestToken,
      body: {
        targetLanguage: 'Swahili',
        texts: sampleTexts,
      },
    });
    assert.equal(trRes.status, 200);
    assert.equal(trRes.data.language, 'Swahili');
    assert.equal(trRes.data.rtl, false);
    assert.equal(trRes.data.failed, false);
    assert.equal(Object.keys(trRes.data.translations).length, sampleTexts.length);
    assert.notEqual(trRes.data.translations['Book Now'], 'Book Now');
    assert.notEqual(trRes.data.translations['Beachfront'], 'Beachfront');

    const prefRes = await apiJson<{ language: string; savedToAccount: boolean }>(
      '/api/preferences/language',
      {
        method: 'PUT',
        token: guestToken,
        body: { language: 'Swahili' },
      }
    );
    assert.equal(prefRes.status, 200);
    assert.equal(prefRes.data.language, 'Swahili');
    assert.equal(prefRes.data.savedToAccount, true);

    const meRes = await apiJson<{ user: { preferredLanguage?: string } }>('/api/auth/me', {
      token: guestToken,
    });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.data.user.preferredLanguage, 'Swahili');
  });

  it('2. Repeat batch translation for identical text+language returns persistent DB cache hit cleanly', async () => {
    const texts = [
      `Unique Oceanfront Penthouse Tour ${Date.now()}`,
      'Swimming Pool',
      'Chat Host',
    ];

    const first = await apiJson<{
      engine: string;
      cacheHits: number;
      cacheMisses: number;
      translations: Record<string, string>;
    }>('/api/translate/batch', {
      method: 'POST',
      token: guestToken,
      body: { targetLanguage: 'French', texts },
    });
    assert.equal(first.status, 200);
    assert.ok(first.data.cacheMisses >= 1);

    const second = await apiJson<{
      engine: string;
      cacheHits: number;
      cacheMisses: number;
      translations: Record<string, string>;
    }>('/api/translate/batch', {
      method: 'POST',
      token: guestToken,
      body: { targetLanguage: 'French', texts },
    });
    assert.equal(second.status, 200);
    assert.equal(second.data.engine, 'db-cache');
    assert.equal(second.data.cacheHits, texts.length);
    assert.equal(second.data.cacheMisses, 0);
    assert.deepEqual(second.data.translations, first.data.translations);
  });

  it('3. Failure preserves original text (never blank), notifies admins after repeated failures, and Show original works', async () => {
    const srcText = `Uncached Hillside Sanctuary Retreat ${Date.now()}`;
    let failRes: any = null;
    for (let i = 0; i < 3; i++) {
      failRes = await apiJson<{
        failed: boolean;
        error?: string;
        translations: Record<string, string>;
      }>('/api/translate/batch', {
        method: 'POST',
        token: guestToken,
        headers: { 'x-test-fail-translate': '1' },
        body: {
          targetLanguage: 'Spanish',
          texts: [`${srcText} #${i}`],
          simulateFailure: true,
        },
      });
      assert.equal(failRes.status, 200);
      assert.equal(failRes.data.failed, true);
      assert.ok(failRes.data.error);
      assert.equal(failRes.data.translations[`${srcText} #${i}`], `${srcText} #${i}`);
    }

    const canonicalAdmin = (db as any).getAdminEmail?.() || 'admin@airbus.ke';
    const adminNotifs = (db.getRaw().notifications || []).filter(
      n => n.userEmail === canonicalAdmin || n.userEmail === adminEmail || n.userEmail === 'admin@airbus.ke'
    );
    assert.ok(
      adminNotifs.some(n => n.title.toLowerCase().includes('translation')),
      `Expected admin notification after 3 consecutive translation failures (checked ${canonicalAdmin})`
    );

    // Selecting English ("Show original") returns identity text immediately
    const origRes = await apiJson<{
      language: string;
      translations: Record<string, string>;
    }>('/api/translate/batch', {
      method: 'POST',
      token: guestToken,
      body: {
        targetLanguage: 'English',
        texts: [srcText],
      },
    });
    assert.equal(origRes.status, 200);
    assert.equal(origRes.data.language, 'English');
    assert.equal(origRes.data.translations[srcText], srcText);
  });

  it('4. Source text edit changes sha256 hash and invalidates stale DB cache automatically', async () => {
    const tag = Date.now().toString(36);
    const originalTitle = `Modern Garden Cottage ${tag}`;
    const editedTitle = `Updated Ocean Villa ${tag}`;

    const r1 = await apiJson<{ cacheMisses: number; cacheHits: number }>('/api/translate/batch', {
      method: 'POST',
      token: guestToken,
      body: { targetLanguage: 'German', texts: [originalTitle] },
    });
    assert.equal(r1.status, 200);
    assert.equal(r1.data.cacheMisses, 1);

    const r2 = await apiJson<{ cacheMisses: number; cacheHits: number; engine: string }>(
      '/api/translate/batch',
      {
        method: 'POST',
        token: guestToken,
        body: { targetLanguage: 'German', texts: [originalTitle] },
      }
    );
    assert.equal(r2.status, 200);
    assert.equal(r2.data.engine, 'db-cache');
    assert.equal(r2.data.cacheHits, 1);

    const r3 = await apiJson<{ cacheMisses: number; cacheHits: number }>('/api/translate/batch', {
      method: 'POST',
      token: guestToken,
      body: { targetLanguage: 'German', texts: [editedTitle] },
    });
    assert.equal(r3.status, 200);
    assert.equal(r3.data.cacheMisses, 1);
    assert.equal(r3.data.cacheHits, 0);
  });

  it('5. Protected tokens (host names, KES prices, phone numbers, M-Pesa codes) remain unaltered and Arabic returns rtl=true', async () => {
    const hostName = 'David Mutua';
    const mpesaCode = 'QWE829XYZ1';
    const phone = '+254712345678';
    const line = `Hosted by ${hostName} — Book Now from KES 12,500 per night. Call ${phone} ref ${mpesaCode}.`;

    const res = await apiJson<{
      language: string;
      rtl: boolean;
      translations: Record<string, string>;
    }>('/api/translate/batch', {
      method: 'POST',
      token: guestToken,
      body: {
        targetLanguage: 'Arabic',
        texts: [line, 'Book Now', 'Swimming Pool'],
        protectedTokens: [hostName],
      },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.language, 'Arabic');
    assert.equal(res.data.rtl, true);

    const out = res.data.translations[line];
    assert.ok(out, 'Translated line should be non-empty');
    assert.ok(out.includes(hostName), `Host name "${hostName}" must stay verbatim in: ${out}`);
    assert.ok(out.includes('KES'), `Currency code KES must stay verbatim in: ${out}`);
    assert.ok(out.includes('12,500'), `Numeric price 12,500 must stay verbatim in: ${out}`);
    assert.ok(out.includes(phone), `Phone number must stay verbatim in: ${out}`);
    assert.ok(out.includes(mpesaCode), `M-Pesa code must stay verbatim in: ${out}`);
    assert.ok(!out.includes('<script'), 'Output must sanitize unsafe HTML');
  });
});
