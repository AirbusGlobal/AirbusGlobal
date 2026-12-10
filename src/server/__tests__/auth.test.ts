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
import {
  hashPassword,
  inspectAuthConsistency,
  normalizeEmail,
  normalizeIdentifier,
} from '../services/authService';
import { auditTargetEmails, runAuthRepairScript } from '../../scripts/repairAuthAccounts';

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

describe('AirBus Part A — Auth Sign Up / Login Consistency & Recovery Suite', () => {
  const adminEmail = `testadmin_${crypto.randomBytes(4).toString('hex')}@airbus.ke`;
  const adminPw = genPw('admin');
  let adminToken = '';

  before(async () => {
    dbSnapshotRaw = fs.existsSync(DB_FILE) ? fs.readFileSync(DB_FILE, 'utf-8') : null;

    // Seed an isolated temporary admin in memory/DB (rolled back completely in after())
    const raw = db.getRaw();
    raw.users.push({
      id: `u_test_admin_${crypto.randomBytes(4).toString('hex')}`,
      name: 'Test Admin',
      username: 'TestAdmin',
      normalizedUsername: 'testadmin',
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

    const adminLogin = await apiJson<{ user: any; token: string }>('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.1' },
      body: { email: adminEmail, password: adminPw },
    });
    assert.equal(adminLogin.status, 200, 'Ephemeral admin login must succeed');
    adminToken = adminLogin.data.token;
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    restoreDbFromSnapshot();
  });

  it('1. Host Sign Up -> persists to DB -> Login -> accesses Host endpoints & rejects Guest portal', async () => {
    const suffix = crypto.randomBytes(4).toString('hex');
    const hostUser = `Host_${suffix}`;
    const hostPw = genPw('host');

    const reg = await apiJson<{ user: any; token: string }>('/api/auth/register', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.2' },
      body: { portal: 'owner', username: hostUser, password: hostPw },
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.data.user.role, 'owner');
    assert.equal(reg.data.user.portal, 'owner');
    assert.equal(reg.data.user.passwordHash, undefined);

    // Verify immediate persistence in DB file
    const persisted = JSON.parse(fs.readFileSync(DB_FILE, 'utf-8'));
    const savedUser = persisted.users.find((u: any) => u.id === reg.data.user.id);
    const savedCred = persisted.hostCredentials.find((c: any) => c.userId === reg.data.user.id);
    assert.ok(savedUser, 'Host user must be persisted in data/airbus-db.json');
    assert.ok(savedCred, 'Host credential must be persisted in data/airbus-db.json');
    assert.match(savedUser.passwordHash, /^\$2[aby]\$/);
    assert.equal(savedUser.passwordHash, savedCred.passwordHash);

    // Login using exact Host credentials
    const login = await apiJson<{ user: any; token: string }>('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.2' },
      body: { portal: 'owner', username: hostUser, password: hostPw },
    });
    assert.equal(login.status, 200);
    assert.equal(login.data.user.id, reg.data.user.id);

    // Host accesses Host-protected endpoints
    const subsRes = await apiJson<{ stays: any[] }>('/api/stays/my-submissions', {
      token: login.data.token,
    });
    assert.equal(subsRes.status, 200);

    const planRes = await apiJson<{ plan: any }>('/api/host/plan', {
      token: login.data.token,
    });
    assert.equal(planRes.status, 200);

    // Email scope login also resolves same Host account
    const emailLogin = await apiJson<{ user: any; token: string }>('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.2' },
      body: { email: reg.data.user.email, password: hostPw },
    });
    assert.equal(emailLogin.status, 200);
    assert.equal(emailLogin.data.user.role, 'owner');

    // Guest portal rejects Host credential with WRONG_PORTAL
    const wrongPortal = await apiJson<{ error: string; code: string }>('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.2' },
      body: { portal: 'guest', username: hostUser, password: hostPw },
    });
    assert.equal(wrongPortal.status, 401);
    assert.equal(wrongPortal.data.code, 'WRONG_PORTAL');
  });

  it('2. Guest Sign Up -> Login -> accesses Guest endpoints & returns 403 on Host endpoints', async () => {
    const suffix = crypto.randomBytes(4).toString('hex');
    const guestUser = `Guest_${suffix}`;
    const guestPw = genPw('guest');

    const reg = await apiJson<{ user: any; token: string }>('/api/auth/register', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.3' },
      body: { portal: 'guest', username: guestUser, password: guestPw },
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.data.user.role, 'guest');

    const login = await apiJson<{ user: any; token: string }>('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.3' },
      body: { portal: 'guest', username: guestUser, password: guestPw },
    });
    assert.equal(login.status, 200);
    assert.equal(login.data.user.role, 'guest');

    const bookingsRes = await apiJson('/api/bookings', { token: login.data.token });
    assert.equal(bookingsRes.status, 200);

    const txRes = await apiJson('/api/wallet/transactions', { token: login.data.token });
    assert.equal(txRes.status, 200);

    const hostOnlySubs = await apiJson('/api/stays/my-submissions', { token: login.data.token });
    assert.equal(hostOnlySubs.status, 403);

    const hostOnlyPlan = await apiJson('/api/host/plan', { token: login.data.token });
    assert.equal(hostOnlyPlan.status, 403);

    const wrongPortal = await apiJson<{ code: string }>('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.3' },
      body: { portal: 'owner', username: guestUser, password: guestPw },
    });
    assert.equal(wrongPortal.status, 401);
    assert.equal(wrongPortal.data.code, 'WRONG_PORTAL');
  });

  it('3. Normalizes identifier whitespace & case across Sign Up and Login (username & email)', async () => {
    const suffix = crypto.randomBytes(3).toString('hex');
    const pw = genPw('norm');
    const rawUsername = `  AlIcE_${suffix}   NgUgI  `;
    const rawEmail = `  MixEd.${suffix}.User@Example.COM  `;

    const reg = await apiJson<{ user: any }>('/api/auth/register', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.4' },
      body: { portal: 'guest', username: rawUsername, email: rawEmail, password: pw },
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.data.user.email, normalizeEmail(rawEmail));
    assert.equal(reg.data.user.normalizedUsername, normalizeIdentifier(rawUsername));

    // Login with lowercase + collapsed spaces username
    const login1 = await apiJson<{ user: any }>('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.4' },
      body: { portal: 'guest', username: `alice_${suffix} ngugi`, password: pw },
    });
    assert.equal(login1.status, 200);
    assert.equal(login1.data.user.id, reg.data.user.id);

    // Login with uppercase + extra spaces username
    const login2 = await apiJson<{ user: any }>('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.4' },
      body: { portal: 'guest', username: `  ALICE_${suffix.toUpperCase()}    NGUGI  `, password: pw },
    });
    assert.equal(login2.status, 200);

    // Login with email (mixed case & spaces) via both portal & email login
    const loginEmail = await apiJson<{ user: any }>('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.4' },
      body: { email: `  MIXED.${suffix}.user@EXAMPLE.com `, password: pw },
    });
    assert.equal(loginEmail.status, 200);
    assert.equal(loginEmail.data.user.id, reg.data.user.id);
  });

  it('4. Preserves passwords with leading/trailing spaces, punctuation, and Unicode verbatim', async () => {
    const suffix = crypto.randomBytes(4).toString('hex');
    const username = `UnicodeHost_${suffix}`;
    const exactPassword = `  Café ${crypto.randomBytes(4).toString('hex')}!@# 9  `;

    const reg = await apiJson<{ user: any }>('/api/auth/register', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.5' },
      body: { portal: 'owner', username, password: exactPassword },
    });
    assert.equal(reg.status, 201);

    const exactLogin = await apiJson('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.5' },
      body: { portal: 'owner', username, password: exactPassword },
    });
    assert.equal(exactLogin.status, 200);

    // Trimmed version MUST fail, proving neither signup nor login strips password spaces
    const trimmedLogin = await apiJson<{ code: string }>('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.5' },
      body: { portal: 'owner', username, password: exactPassword.trim() },
    });
    assert.equal(trimmedLogin.status, 401);
    assert.equal(trimmedLogin.data.code, 'INVALID_CREDENTIALS');
  });

  it('5. Returns distinct auth error codes (missing user, wrong password, suspended, reset-required, lockout)', async () => {
    const suffix = crypto.randomBytes(4).toString('hex');
    const username = `ErrUser_${suffix}`;
    const pw = genPw('err');

    const reg = await apiJson<{ user: any }>('/api/auth/register', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.6' },
      body: { portal: 'guest', username, password: pw },
    });
    assert.equal(reg.status, 201);

    // Missing user -> USER_NOT_FOUND
    const missingRes = await apiJson<{ code: string }>('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.6' },
      body: { portal: 'guest', username: `NoSuch_${suffix}`, password: pw },
    });
    assert.equal(missingRes.status, 401);
    assert.equal(missingRes.data.code, 'USER_NOT_FOUND');

    // Wrong password -> INVALID_CREDENTIALS + exact UI message
    const wrongPwRes = await apiJson<{ error: string; code: string }>('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.6' },
      body: { portal: 'guest', username, password: genPw('wrong') },
    });
    assert.equal(wrongPwRes.status, 401);
    assert.equal(wrongPwRes.data.code, 'INVALID_CREDENTIALS');
    assert.equal(wrongPwRes.data.error, 'Username and password did not match.');

    // Lockout after 5 consecutive failures
    for (let i = 2; i <= 5; i++) {
      const attempt = await apiJson<{ code: string }>('/api/auth/login', {
        method: 'POST',
        headers: { 'x-forwarded-for': '10.10.1.6' },
        body: { portal: 'guest', username, password: genPw(`wrong_${i}`) },
      });
      if (i < 5) {
        assert.equal(attempt.status, 401);
      } else {
        assert.equal(attempt.status, 429);
        assert.equal(attempt.data.code, 'ACCOUNT_LOCKED');
      }
    }

    // Even valid password is blocked during lockout window
    const lockedRes = await apiJson<{ code: string }>('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.6' },
      body: { portal: 'guest', username, password: pw },
    });
    assert.equal(lockedRes.status, 429);
    assert.equal(lockedRes.data.code, 'ACCOUNT_LOCKED');

    // Clear lockout and verify suspended & passwordResetRequired gates
    const userRecord = db.getRaw().users.find((u) => u.id === reg.data.user.id)!;
    delete db.getRaw().failedLoginAttempts![`guest:${normalizeIdentifier(username)}`];
    userRecord.isSuspended = true;
    userRecord.suspendedReason = 'Compliance review hold.';
    db.save();

    const suspRes = await apiJson<{ code: string }>('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.6' },
      body: { portal: 'guest', username, password: pw },
    });
    assert.equal(suspRes.status, 403);
    assert.equal(suspRes.data.code, 'ACCOUNT_SUSPENDED');

    userRecord.isSuspended = false;
    userRecord.passwordResetRequired = true;
    db.save();

    const resetReqRes = await apiJson<{ code: string; requireReset: boolean }>('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.6' },
      body: { portal: 'guest', username, password: pw },
    });
    assert.equal(resetReqRes.status, 403);
    assert.equal(resetReqRes.data.code, 'PASSWORD_RESET_REQUIRED');
    assert.equal(resetReqRes.data.requireReset, true);
  });

  it('6. Enforces duplicate username/email rejection and preserves "Password Rejected choose a stronger password."', async () => {
    const suffix = crypto.randomBytes(4).toString('hex');
    const username = `UniqUser_${suffix}`;
    const email = `uniq_${suffix}@example.com`;
    const pw = genPw('uniq');

    const reg = await apiJson('/api/auth/register', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.7' },
      body: { portal: 'guest', username, email, password: pw },
    });
    assert.equal(reg.status, 201);

    // Duplicate username (case-insensitive)
    const dupUser = await apiJson('/api/auth/register', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.7' },
      body: { portal: 'owner', username: `  ${username.toUpperCase()} `, password: genPw('other1') },
    });
    assert.equal(dupUser.status, 409);

    // Duplicate email (case-insensitive)
    const dupEmail = await apiJson('/api/auth/register', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.7' },
      body: { portal: 'owner', username: `Other_${suffix}`, email: email.toUpperCase(), password: genPw('other2') },
    });
    assert.equal(dupEmail.status, 409);

    // Same password reused -> exact preserved message
    const dupPw = await apiJson<{ error: string; code: string }>('/api/auth/register', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.7' },
      body: { portal: 'owner', username: `Another_${suffix}`, password: pw },
    });
    assert.equal(dupPw.status, 409);
    assert.equal(dupPw.data.error, 'Password Rejected choose a stronger password.');
    assert.equal(dupPw.data.code, 'PASSWORD_REJECTED');

    // Weak password
    const weakPw = await apiJson<{ code: string }>('/api/auth/register', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.7' },
      body: { portal: 'owner', username: `Weak_${suffix}`, password: 'abc' },
    });
    assert.equal(weakPw.status, 400);
    assert.equal(weakPw.data.code, 'WEAK_PASSWORD');
  });

  it('7. Rolls back user, credentials, wallet, and session completely on DB write failure during Sign Up', () => {
    const suffix = crypto.randomBytes(4).toString('hex');
    const failUser = `Rollback_${suffix}`;
    const failEmail = `rollback_${suffix}@example.com`;
    const originalSave = (db as any).save.bind(db);

    const beforeUsersLen = db.getRaw().users.length;
    const beforeGuestCredsLen = (db.getRaw().guestCredentials || []).length;

    (db as any).save = () => {
      throw new Error('Simulated atomic disk write failure');
    };

    try {
      assert.throws(
        () =>
          db.registerPortalUser({
            portal: 'guest',
            username: failUser,
            email: failEmail,
            password: genPw('rb'),
          }),
        /Simulated atomic disk write failure/
      );
    } finally {
      (db as any).save = originalSave;
    }

    assert.equal(db.getRaw().users.length, beforeUsersLen, 'Orphan user must not remain');
    assert.equal(
      (db.getRaw().guestCredentials || []).length,
      beforeGuestCredsLen,
      'Orphan guest credential must not remain'
    );
    assert.equal(db.getRaw().wallets[failEmail], undefined, 'Orphan wallet must not remain');
    assert.equal(
      inspectAuthConsistency(db.getRaw()).totalIssues,
      0,
      'Auth consistency must remain clean after rollback'
    );
  });

  it('8. AuthModal keeps raw passwords untrimmed and retains Repeat Password & Eye toggles', () => {
    const modalSource = fs.readFileSync(path.resolve(process.cwd(), 'src/components/AuthModal.tsx'), 'utf-8');
    assert.equal(modalSource.includes('loginPassword.trim('), false);
    assert.equal(modalSource.includes('registerPassword.trim('), false);
    assert.equal(modalSource.includes('registerConfirmPassword.trim('), false);
    assert.equal(modalSource.includes('resetNewPassword.trim('), false);
    assert.equal(modalSource.includes('resetConfirmPassword.trim('), false);
    assert.ok(modalSource.includes('Repeat Password'), 'Repeat Password label must be preserved');
    assert.ok(modalSource.includes('<EyeOff') && modalSource.includes('<Eye'), 'Password Eye toggles must be preserved');
  });

  it('9. Enforces Login rate limiting and records failed Admin login attempts in audit logs', async () => {
    // Trigger admin failed login audit entry
    const failAdmin = await apiJson('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.90' },
      body: { email: adminEmail, password: genPw('badadmin') },
    });
    assert.equal(failAdmin.status, 401);
    const logs = db.getAuditLogs();
    assert.ok(
      logs.some((l) => l.action === 'admin_login_failed' && l.target === adminEmail),
      'Failed admin login must write admin_login_failed audit log entry'
    );

    // Exhaust rate limit on isolated test IP
    const rlIp = `10.200.${Math.floor(Math.random() * 200) + 1}.55`;
    let hitRateLimit = false;
    for (let i = 0; i < 35; i++) {
      const res = await apiJson<{ code: string }>('/api/auth/login', {
        method: 'POST',
        headers: { 'x-forwarded-for': rlIp },
        body: { portal: 'guest', username: `nonexistent_rl_${i}`, password: genPw('rl') },
      });
      if (res.status === 429 && res.data.code === 'RATE_LIMITED') {
        hitRateLimit = true;
        break;
      }
    }
    assert.equal(hitRateLimit, true, 'Excessive login attempts must trigger 429 RATE_LIMITED');
  });

  it('10. Supports expiring one-time password reset tokens and rejects replay or expired tokens', async () => {
    const suffix = crypto.randomBytes(4).toString('hex');
    const username = `ResetHost_${suffix}`;
    const oldPw = genPw('old');
    const newPw = genPw('new');

    const reg = await apiJson<{ user: any }>('/api/auth/register', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.10' },
      body: { portal: 'owner', username, password: oldPw },
    });
    assert.equal(reg.status, 201);

    // Issue one-time reset token via admin endpoint
    const issued = await apiJson<{ resetToken: string }>(`/api/admin/users/${encodeURIComponent(reg.data.user.email)}/reset-token`, {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(issued.status, 200);
    assert.ok(issued.data.resetToken, 'Admin-issued reset must return raw one-time token');

    // Confirm reset once -> updates password cleanly and signs in
    const confirm = await apiJson<{ user: any; token: string }>('/api/auth/password-reset/confirm', {
      method: 'POST',
      body: { token: issued.data.resetToken, newPassword: newPw },
    });
    assert.equal(confirm.status, 200);

    // Replay same token -> rejected
    const replay = await apiJson<{ code: string }>('/api/auth/password-reset/confirm', {
      method: 'POST',
      body: { token: issued.data.resetToken, newPassword: genPw('replay') },
    });
    assert.equal(replay.status, 400);
    assert.equal(replay.data.code, 'RESET_TOKEN_USED');

    // Old password no longer works; new password signs in cleanly
    const oldLogin = await apiJson('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.10' },
      body: { portal: 'owner', username, password: oldPw },
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await apiJson('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.10' },
      body: { portal: 'owner', username, password: newPw },
    });
    assert.equal(newLogin.status, 200);

    // Expired reset token is rejected
    const issued2 = await apiJson<{ resetToken: string }>(`/api/admin/users/${encodeURIComponent(reg.data.user.email)}/reset-token`, {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(issued2.status, 200);
    const activeTokenRec = (db.getRaw().passwordResetTokens || []).find((t) => !t.usedAt && t.userId === reg.data.user.id);
    assert.ok(activeTokenRec);
    activeTokenRec.expiresAt = Date.now() - 10_000;
    db.save();

    const expiredConfirm = await apiJson<{ code: string }>('/api/auth/password-reset/confirm', {
      method: 'POST',
      body: { token: issued2.data.resetToken, newPassword: genPw('exp') },
    });
    assert.equal(expiredConfirm.status, 400);
    assert.equal(expiredConfirm.data.code, 'RESET_TOKEN_EXPIRED');
  });

  it('11. Repair script fixes drifted/orphan/unnormalized accounts idempotently with backup and never invents passwords', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'airbus-auth-repair-'));
    try {
      const tmpDb = path.join(tmpDir, 'db.json');
      const validPw = genPw('rep');
      const validHash = hashPassword(validPw);

      const brokenDb = {
        users: [
          {
            id: 'u_drift',
            name: '  Drifted   Host  ',
            username: '  Drifted   Host  ',
            email: '  DRIFTED@EXAMPLE.COM ',
            role: 'owner',
            passwordHash: validHash,
            idVerified: false,
            emailVerified: false,
            createdAt: 1000,
          },
          {
            id: 'u_corrupt',
            name: 'CorruptGuest',
            username: 'CorruptGuest',
            email: 'corrupt@example.com',
            role: 'guest',
            passwordHash: 'broken-hash',
            idVerified: false,
            emailVerified: false,
            createdAt: 1000,
          },
        ],
        guestCredentials: [
          {
            id: 'cred_orphan',
            portal: 'guest',
            username: 'Orphan',
            normalizedUsername: 'orphan',
            userEmail: 'orphan@example.com',
            userId: 'u_missing',
            passwordHash: validHash,
            passwordFingerprint: { exactHash: 'x', lowerHash: 'x', strippedHash: 'x', normalizedLength: 8, charClasses: 'luds', shingleHashes: [] },
            createdAt: 1000,
            updatedAt: 1000,
          },
        ],
        hostCredentials: [
          {
            id: 'cred_drift',
            portal: 'owner',
            username: 'Drifted   Host',
            normalizedUsername: 'driftedhost',
            userEmail: 'DRIFTED@EXAMPLE.COM',
            userId: 'u_drift',
            passwordHash: 'stale_mismatch',
            passwordFingerprint: { exactHash: 'x', lowerHash: 'x', strippedHash: 'x', normalizedLength: 8, charClasses: 'luds', shingleHashes: [] },
            createdAt: 1000,
            updatedAt: 1000,
          },
        ],
        wallets: {},
        walletRecords: {},
        stays: [],
        bookings: [],
        notifications: [],
        reviews: [],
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
      fs.writeFileSync(tmpDb, JSON.stringify(brokenDb, null, 2), 'utf-8');

      const run1 = runAuthRepairScript({ dbPath: tmpDb, dryRun: false });
      assert.ok(run1.backupPath && fs.existsSync(run1.backupPath), 'Repair script must write pre-run backup');
      assert.ok(run1.report.changesApplied > 0);
      assert.equal(run1.report.removedOrphanCredentials, 1);
      assert.ok(run1.report.synchronizedHashes >= 1);

      const repairedData = JSON.parse(fs.readFileSync(tmpDb, 'utf-8'));
      const corruptUser = repairedData.users.find((u: any) => u.id === 'u_corrupt');
      assert.equal(corruptUser.passwordResetRequired, true, 'Corrupted hash must require reset rather than inventing a password');
      assert.equal(corruptUser.passwordHash, 'broken-hash');

      // Second run must be completely idempotent
      const run2 = runAuthRepairScript({ dbPath: tmpDb, dryRun: false });
      assert.equal(run2.report.changesApplied, 0, 'Second run of auth repair script must be idempotent');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('12. Enforces Admin authorization on admin/consistency endpoints and verifies kamalahari93@gmail.com readiness', async () => {
    const guestReg = await apiJson<{ token: string }>('/api/auth/register', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.1.12' },
      body: { portal: 'guest', username: `AdmBlk_${crypto.randomBytes(3).toString('hex')}`, password: genPw('ab') },
    });
    assert.equal(guestReg.status, 201);

    assert.equal((await apiJson('/api/admin/overview', { token: guestReg.data.token })).status, 403);
    assert.equal((await apiJson('/api/admin/auth/consistency', { token: guestReg.data.token })).status, 403);
    assert.equal((await apiJson('/api/admin/overview', { token: adminToken })).status, 200);
    assert.equal((await apiJson('/api/admin/auth/consistency', { token: adminToken })).status, 200);

    const audited = auditTargetEmails(db.getRaw());
    const adminEntry = audited.find((e) => e.email === 'kamalahari93@gmail.com');
    assert.ok(adminEntry, 'Admin target email must be audited');
    assert.equal(adminEntry.exists, true);
    assert.equal(adminEntry.role, 'admin');
    assert.equal(adminEntry.emailVerified, true);
    assert.equal(adminEntry.canLogIn, true);
  });
});
