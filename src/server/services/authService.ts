import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import {
  AuthConsistencyReport,
  AuthPortal,
  CredentialRecord,
  PasswordFingerprint,
  PasswordResetTokenRecord,
  User,
} from '../../types';
import type { DatabaseSchema } from '../types';

export const BCRYPT_COST = 10;
export const LOGIN_LOCKOUT_THRESHOLD = 5;
export const LOGIN_LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_LOCKOUT_DURATION_MS = 5 * 60 * 1000;
export const PASSWORD_RESET_TOKEN_TTL_MS = 15 * 60 * 1000;

export function getOwnerEmail(): string {
  return (process.env.OWNER_EMAIL || 'kamalahari93@gmail.com').trim().toLowerCase();
}

export function normalizeEmail(email: string): string {
  return String(email || '').trim().toLowerCase();
}

/**
 * Shared identifier normalization for both Sign Up and Login:
 * trims leading/trailing whitespace, collapses internal whitespace runs, and lowercases.
 * Never alter user passwords with this function.
 */
export function normalizeIdentifier(identifier: string): string {
  return String(identifier || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Compact alphanumeric key used only for fuzzy username similarity guard & slug generation.
 */
export function normalizeUsername(username: string): string {
  return String(username || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function normalizeDisplayUsername(username: string): string {
  return String(username || '').trim().replace(/\s+/g, ' ');
}

function legacySha256Password(password: string): string {
  return crypto.createHash('sha256').update(password + 'airbus_salt_2026').digest('hex');
}

export function isBcryptHash(hash?: string | null): boolean {
  return typeof hash === 'string' && /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(hash);
}

export function isSupportedPasswordHash(hash?: string | null): boolean {
  if (typeof hash !== 'string' || !hash) return false;
  if (isBcryptHash(hash)) return true;
  if (hash.startsWith('legacy256$') && isBcryptHash(hash.slice('legacy256$'.length))) return true;
  if (/^[a-f0-9]{64}$/i.test(hash)) return true;
  return false;
}

export function hashPassword(password: string): string {
  // Never trim or alter the password string; preserve spaces, symbols, and Unicode verbatim
  return bcrypt.hashSync(String(password), BCRYPT_COST);
}

export function wrapLegacySha256WithBcrypt(sha256Hex: string): string {
  return `legacy256$${bcrypt.hashSync(sha256Hex, BCRYPT_COST)}`;
}

export function verifyPassword(password: string, storedHash?: string | null): boolean {
  const raw = String(password ?? '');
  const stored = String(storedHash ?? '');
  if (!raw || !stored) return false;
  if (/^\$2[aby]\$\d{2}\$/.test(stored)) {
    return bcrypt.compareSync(raw, stored);
  }
  if (stored.startsWith('legacy256$')) {
    return bcrypt.compareSync(legacySha256Password(raw), stored.slice('legacy256$'.length));
  }
  if (/^[a-f0-9]{64}$/i.test(stored)) {
    return legacySha256Password(raw) === stored;
  }
  return false;
}

export function validatePasswordStrength(password: string): string | null {
  const raw = String(password ?? '');
  const hasLetter = /[a-zA-Z]/.test(raw) || /\p{L}/u.test(raw);
  const hasNumber = /[0-9]/.test(raw) || /\p{Nd}/u.test(raw);
  const hasSymbol = /[^a-zA-Z0-9\s]/.test(raw) && /[^\p{L}\p{N}\s]/u.test(raw);
  if (raw.length < 8 || !hasLetter || !hasNumber || !hasSymbol) {
    return 'Password must be at least 8 characters and include a mix of letters, numbers, and other characters (e.g. !@#$%).';
  }
  return null;
}

export function buildPasswordFingerprint(password: string): PasswordFingerprint {
  const raw = String(password ?? '');
  const lower = raw.toLowerCase();
  const stripped = lower.replace(/[^a-z0-9]/g, '');
  const classes = [
    /[a-z]/.test(raw) ? 'l' : '',
    /[A-Z]/.test(raw) ? 'u' : '',
    /[0-9]/.test(raw) ? 'd' : '',
    /[^a-zA-Z0-9]/.test(raw) ? 's' : '',
  ]
    .filter(Boolean)
    .join('');

  const shingles = new Set<string>();
  for (const source of [lower, stripped]) {
    if (source.length >= 3) {
      for (let i = 0; i <= source.length - 3; i++) {
        const gram = source.slice(i, i + 3);
        const h = crypto
          .createHash('sha256')
          .update('airbus_sh_' + gram + '_2026')
          .digest('hex')
          .slice(0, 12);
        shingles.add(h);
      }
    }
  }

  return {
    exactHash: crypto.createHmac('sha256', 'airbus_fp_key_2026').update(raw).digest('hex'),
    lowerHash: crypto.createHash('sha256').update(lower + '_lower_2026').digest('hex'),
    strippedHash: crypto.createHash('sha256').update(stripped + '_strip_2026').digest('hex'),
    normalizedLength: stripped.length,
    charClasses: classes,
    shingleHashes: Array.from(shingles).sort(),
  };
}

export function passwordsTooSimilar(
  candidate: PasswordFingerprint,
  existing?: PasswordFingerprint
): boolean {
  if (!existing) return false;
  if (candidate.exactHash === existing.exactHash) return true;
  if (candidate.lowerHash === existing.lowerHash) return true;
  if (
    candidate.normalizedLength >= 4 &&
    existing.normalizedLength >= 4 &&
    candidate.strippedHash === existing.strippedHash
  ) {
    return true;
  }
  if (candidate.shingleHashes.length >= 2 && existing.shingleHashes.length >= 2) {
    const setB = new Set(existing.shingleHashes);
    let intersection = 0;
    for (const h of candidate.shingleHashes) {
      if (setB.has(h)) intersection++;
    }
    const union = candidate.shingleHashes.length + existing.shingleHashes.length - intersection;
    if (union > 0 && intersection / union >= 0.55) {
      return true;
    }
  }
  return false;
}

export class AuthError extends Error {
  public status: number;
  public code: string;
  public failedAttempts?: number;
  public showRecovery?: boolean;
  public requireReset?: boolean;
  public retryAfterSeconds?: number;
  public resetPortal?: AuthPortal | 'admin';

  constructor(
    message: string,
    opts: {
      status?: number;
      code: string;
      failedAttempts?: number;
      showRecovery?: boolean;
      requireReset?: boolean;
      retryAfterSeconds?: number;
      resetPortal?: AuthPortal | 'admin';
    }
  ) {
    super(message);
    this.name = 'AuthError';
    this.status = opts.status || 401;
    this.code = opts.code;
    this.failedAttempts = opts.failedAttempts;
    this.showRecovery = opts.showRecovery;
    this.requireReset = opts.requireReset;
    this.retryAfterSeconds = opts.retryAfterSeconds;
    this.resetPortal = opts.resetPortal;
  }
}

export function findUserCandidatesByIdentifier(
  data: DatabaseSchema,
  identifier: string
): User[] {
  const cleanNorm = normalizeIdentifier(identifier);
  const cleanEmail = normalizeEmail(identifier);
  if (!cleanNorm && !cleanEmail) return [];

  const matched: User[] = [];
  const seenIds = new Set<string>();

  for (const u of data.users || []) {
    const uEmail = normalizeEmail(u.email || '');
    const uName = normalizeIdentifier(u.username || '');
    const uDisplayName = normalizeIdentifier(u.name || '');
    if (
      (cleanEmail && uEmail === cleanEmail) ||
      (cleanNorm && (uName === cleanNorm || uDisplayName === cleanNorm || uEmail === cleanNorm))
    ) {
      if (!seenIds.has(u.id)) {
        seenIds.add(u.id);
        matched.push(u);
      }
    }
  }

  // Fallback check credential tables in case a linked user's username/email differed on cred
  for (const cred of [...(data.guestCredentials || []), ...(data.hostCredentials || [])]) {
    const cUser = normalizeIdentifier(cred.username || '');
    const cEmail = normalizeEmail(cred.userEmail || '');
    if ((cleanEmail && cEmail === cleanEmail) || (cleanNorm && (cUser === cleanNorm || cEmail === cleanNorm))) {
      const linked = (data.users || []).find(
        u => u.id === cred.userId || normalizeEmail(u.email) === cEmail
      );
      if (linked && !seenIds.has(linked.id)) {
        seenIds.add(linked.id);
        matched.push(linked);
      }
    }
  }

  return matched;
}

export function getEffectivePasswordHashForUser(
  data: DatabaseSchema,
  user: User
): { hash: string | null; cred?: CredentialRecord } {
  const portalStore =
    user.role === 'owner'
      ? data.hostCredentials || []
      : user.role === 'guest'
      ? data.guestCredentials || []
      : [];
  const cred = portalStore.find(
    c => c.userId === user.id || normalizeEmail(c.userEmail) === normalizeEmail(user.email)
  );

  // Prefer canonical bcrypt hash if either store already holds pure bcrypt
  if (isBcryptHash(user.passwordHash)) {
    return { hash: user.passwordHash!, cred };
  }
  if (cred && isBcryptHash(cred.passwordHash)) {
    return { hash: cred.passwordHash, cred };
  }
  if (isSupportedPasswordHash(user.passwordHash)) {
    return { hash: user.passwordHash!, cred };
  }
  if (cred && isSupportedPasswordHash(cred.passwordHash)) {
    return { hash: cred.passwordHash, cred };
  }
  return { hash: null, cred };
}

export function inspectAuthConsistency(data: DatabaseSchema): AuthConsistencyReport {
  const users = data.users || [];
  const guestCreds = data.guestCredentials || [];
  const hostCreds = data.hostCredentials || [];
  const wallets = data.wallets || {};
  const walletRecords = data.walletRecords || {};

  const issues: AuthConsistencyReport['issues'] = [];
  const usersById = new Map<string, User>();
  const usersByEmail = new Map<string, User>();
  users.forEach(u => {
    usersById.set(u.id, u);
    const e = normalizeEmail(u.email || '');
    if (e) usersByEmail.set(e, u);
  });

  let orphanCredentials = 0;
  let missingCredentialLinks = 0;
  let hashMismatches = 0;
  let missingOrCorruptedHashes = 0;
  let passwordResetRequiredCount = 0;
  let duplicateIdentifiers = 0;
  let missingWallets = 0;
  let rolePortalMismatches = 0;

  const seenEmails = new Map<string, string>();
  const seenUsernames = new Map<string, string>();

  for (const u of users) {
    const cleanEmail = normalizeEmail(u.email || '');
    const cleanUser = normalizeIdentifier(u.username || u.name || '');

    if (!cleanEmail) {
      issues.push({ kind: 'missing_email', userId: u.id, role: u.role, detail: 'User missing email' });
    } else if (seenEmails.has(cleanEmail)) {
      duplicateIdentifiers += 1;
      issues.push({
        kind: 'duplicate_email',
        userId: u.id,
        identifier: cleanEmail,
        role: u.role,
        detail: `Duplicate normalized email shared with user ${seenEmails.get(cleanEmail)}`,
      });
    } else {
      seenEmails.set(cleanEmail, u.id);
    }

    if (!cleanUser) {
      issues.push({ kind: 'missing_username', userId: u.id, role: u.role, detail: 'User missing username' });
    } else if (seenUsernames.has(cleanUser)) {
      duplicateIdentifiers += 1;
      issues.push({
        kind: 'duplicate_username',
        userId: u.id,
        identifier: cleanUser,
        role: u.role,
        detail: `Duplicate normalized username shared with user ${seenUsernames.get(cleanUser)}`,
      });
    } else {
      seenUsernames.set(cleanUser, u.id);
    }

    if (u.role === 'guest' && u.portal && u.portal !== 'guest') {
      rolePortalMismatches += 1;
      issues.push({
        kind: 'role_portal_mismatch',
        userId: u.id,
        identifier: u.username || u.email,
        role: u.role,
        detail: `Role is guest but portal is ${u.portal}`,
      });
    }
    if (u.role === 'owner' && u.portal && u.portal !== 'owner') {
      rolePortalMismatches += 1;
      issues.push({
        kind: 'role_portal_mismatch',
        userId: u.id,
        identifier: u.username || u.email,
        role: u.role,
        detail: `Role is owner but portal is ${u.portal}`,
      });
    }

    if (u.passwordResetRequired) {
      passwordResetRequiredCount += 1;
    }

    if (u.role !== 'admin') {
      const store = u.role === 'owner' ? hostCreds : guestCreds;
      const cred = store.find(c => c.userId === u.id || normalizeEmail(c.userEmail) === cleanEmail);
      if (!cred) {
        missingCredentialLinks += 1;
        issues.push({
          kind: 'missing_credential_record',
          userId: u.id,
          identifier: u.username || cleanEmail,
          role: u.role,
          detail: `No ${u.role} credential record found for user`,
        });
      } else {
        const userValid = isSupportedPasswordHash(u.passwordHash);
        const credValid = isSupportedPasswordHash(cred.passwordHash);
        if (!userValid && !credValid) {
          missingOrCorruptedHashes += 1;
          issues.push({
            kind: 'corrupted_password_hash',
            userId: u.id,
            identifier: u.username || cleanEmail,
            role: u.role,
            detail: 'Both user and credential password hashes are missing or corrupted',
          });
        } else if (u.passwordHash !== cred.passwordHash) {
          hashMismatches += 1;
          issues.push({
            kind: 'credential_hash_drift',
            userId: u.id,
            identifier: u.username || cleanEmail,
            role: u.role,
            detail: 'User passwordHash and portal credential passwordHash differ',
          });
        }
      }

      if (wallets[cleanEmail] === undefined && !walletRecords[cleanEmail]) {
        missingWallets += 1;
        issues.push({
          kind: 'missing_wallet',
          userId: u.id,
          identifier: cleanEmail,
          role: u.role,
          detail: 'User wallet record missing',
        });
      }
    } else if (!isSupportedPasswordHash(u.passwordHash)) {
      missingOrCorruptedHashes += 1;
      issues.push({
        kind: 'corrupted_password_hash',
        userId: u.id,
        identifier: u.email,
        role: u.role,
        detail: 'Admin password hash missing or corrupted',
      });
    }
  }

  for (const [portalName, list] of [
    ['guest', guestCreds],
    ['owner', hostCreds],
  ] as const) {
    for (const c of list) {
      const owner = usersById.get(c.userId) || usersByEmail.get(normalizeEmail(c.userEmail));
      if (!owner) {
        orphanCredentials += 1;
        issues.push({
          kind: 'orphan_credential',
          userId: c.userId,
          identifier: c.username || c.userEmail,
          role: portalName,
          detail: `Credential ${c.id} references nonexistent user ${c.userId}`,
        });
      } else {
        const expectedPortal = owner.role === 'owner' ? 'owner' : 'guest';
        if (expectedPortal !== portalName || owner.role === 'admin') {
          rolePortalMismatches += 1;
          issues.push({
            kind: 'wrong_portal_credential',
            userId: owner.id,
            identifier: c.username || c.userEmail,
            role: owner.role,
            detail: `Credential ${c.id} is in ${portalName} store for role ${owner.role}`,
          });
        }
      }
    }
  }

  return {
    checkedAt: Date.now(),
    totalUsers: users.length,
    guestUsers: users.filter(u => u.role === 'guest').length,
    hostUsers: users.filter(u => u.role === 'owner').length,
    adminUsers: users.filter(u => u.role === 'admin').length,
    orphanCredentials,
    missingCredentialLinks,
    hashMismatches,
    missingOrCorruptedHashes,
    passwordResetRequiredCount,
    duplicateIdentifiers,
    missingWallets,
    rolePortalMismatches,
    totalIssues: issues.length,
    issues: issues.slice(0, 100),
  };
}

export interface RepairAuthReport {
  checkedAt: number;
  backupPath: string | null;
  checkedUsers: number;
  checkedCredentials: number;
  fixedIdentifiers: number;
  removedOrphanCredentials: number;
  relinkedCredentials: number;
  synchronizedHashes: number;
  createdWallets: number;
  flaggedForReset: Array<{ userId: string; identifier: string; role: string; reason: string }>;
  needsManualReview: Array<{ userId?: string; identifier?: string; role?: string; detail: string }>;
  beforeIssues: number;
  afterIssues: number;
  changesApplied: number;
}

export function repairAuthDataset(
  data: DatabaseSchema,
  options: { backupPath?: string | null; dryRun?: boolean } = {}
): RepairAuthReport {
  const before = inspectAuthConsistency(data);
  if (!Array.isArray(data.users)) data.users = [];
  if (!Array.isArray(data.guestCredentials)) data.guestCredentials = [];
  if (!Array.isArray(data.hostCredentials)) data.hostCredentials = [];
  if (!data.wallets) data.wallets = {};
  if (!data.walletRecords) data.walletRecords = {};
  if (!data.failedLoginAttempts) data.failedLoginAttempts = {};
  if (!data.passwordResetTokens) data.passwordResetTokens = [];

  let fixedIdentifiers = 0;
  let removedOrphanCredentials = 0;
  let relinkedCredentials = 0;
  let synchronizedHashes = 0;
  let createdWallets = 0;
  let newlyFlaggedCount = 0;
  const flaggedForReset: RepairAuthReport['flaggedForReset'] = [];
  const needsManualReview: RepairAuthReport['needsManualReview'] = [];

  const usersById = new Map<string, User>();
  const usersByEmail = new Map<string, User>();
  const seenNormalizedEmails = new Map<string, User>();
  const seenNormalizedUsernames = new Map<string, User>();

  // 1. Normalize users & detect duplicates
  for (const u of data.users) {
    const cleanEmail = normalizeEmail(u.email || '');
    const cleanUser = normalizeDisplayUsername(u.username || u.name || (cleanEmail ? cleanEmail.split('@')[0] : u.id));
    const normUser = normalizeIdentifier(cleanUser);

    if (u.email !== cleanEmail && cleanEmail) {
      u.email = cleanEmail;
      fixedIdentifiers += 1;
    }
    if (u.username !== cleanUser && cleanUser) {
      u.username = cleanUser;
      fixedIdentifiers += 1;
    }
    if (u.normalizedUsername !== normUser && normUser) {
      u.normalizedUsername = normUser;
      fixedIdentifiers += 1;
    }
    if (u.normalizedEmail !== cleanEmail && cleanEmail) {
      u.normalizedEmail = cleanEmail;
      fixedIdentifiers += 1;
    }

    if (u.role === 'guest' && u.portal !== 'guest') {
      u.portal = 'guest';
      fixedIdentifiers += 1;
    } else if (u.role === 'owner' && u.portal !== 'owner') {
      u.portal = 'owner';
      fixedIdentifiers += 1;
    } else if (u.role === 'admin' && u.portal !== 'admin') {
      u.portal = 'admin';
      fixedIdentifiers += 1;
    }

    if (cleanEmail) {
      if (seenNormalizedEmails.has(cleanEmail)) {
        needsManualReview.push({
          userId: u.id,
          identifier: cleanEmail,
          role: u.role,
          detail: `Duplicate normalized email conflicts with ${seenNormalizedEmails.get(cleanEmail)!.id}`,
        });
      } else {
        seenNormalizedEmails.set(cleanEmail, u);
      }
    }

    if (normUser) {
      if (seenNormalizedUsernames.has(normUser)) {
        needsManualReview.push({
          userId: u.id,
          identifier: cleanUser,
          role: u.role,
          detail: `Duplicate normalized username conflicts with ${seenNormalizedUsernames.get(normUser)!.id}`,
        });
      } else {
        seenNormalizedUsernames.set(normUser, u);
      }
    }

    usersById.set(u.id, u);
    if (cleanEmail) usersByEmail.set(cleanEmail, u);
  }

  // 2. Clean orphan & wrong-portal credentials cleanly while harvesting any valid bcrypt hashes first
  const validHashByUserId = new Map<string, string>();
  const allExistingCreds = [...data.guestCredentials, ...data.hostCredentials];
  for (const c of allExistingCreds) {
    const owner = usersById.get(c.userId) || usersByEmail.get(normalizeEmail(c.userEmail));
    if (owner && isBcryptHash(c.passwordHash) && !isBcryptHash(owner.passwordHash)) {
      validHashByUserId.set(owner.id, c.passwordHash);
    }
  }

  const filterStore = (list: CredentialRecord[], portal: AuthPortal): CredentialRecord[] => {
    const kept: CredentialRecord[] = [];
    const seenUserForPortal = new Set<string>();
    for (const c of list) {
      const owner = usersById.get(c.userId) || usersByEmail.get(normalizeEmail(c.userEmail));
      if (!owner || owner.role === 'admin') {
        removedOrphanCredentials += 1;
        continue;
      }
      const expectedPortal: AuthPortal = owner.role === 'owner' ? 'owner' : 'guest';
      if (expectedPortal !== portal) {
        removedOrphanCredentials += 1;
        continue;
      }
      if (seenUserForPortal.has(owner.id)) {
        removedOrphanCredentials += 1;
        continue;
      }
      seenUserForPortal.add(owner.id);
      if (c.userId !== owner.id || normalizeEmail(c.userEmail) !== normalizeEmail(owner.email)) {
        c.userId = owner.id;
        c.userEmail = normalizeEmail(owner.email);
        relinkedCredentials += 1;
      }
      const targetUsername = normalizeDisplayUsername(owner.username || owner.name || c.username);
      const targetNorm = normalizeUsername(targetUsername);
      const targetIdNorm = normalizeIdentifier(targetUsername);
      if (c.username !== targetUsername || c.normalizedUsername !== targetNorm || c.normalizedIdentifier !== targetIdNorm) {
        c.username = targetUsername;
        c.normalizedUsername = targetNorm;
        c.normalizedIdentifier = targetIdNorm;
        fixedIdentifiers += 1;
      }
      kept.push(c);
    }
    return kept;
  };

  data.guestCredentials = filterStore(data.guestCredentials, 'guest');
  data.hostCredentials = filterStore(data.hostCredentials, 'owner');

  // 3. Synchronize hashes, repair missing credential records & flag unrecoverable accounts
  for (const u of data.users) {
    const cleanEmail = normalizeEmail(u.email);
    if (u.role !== 'admin') {
      if (data.wallets[cleanEmail] === undefined && !data.walletRecords[cleanEmail]) {
        data.wallets[cleanEmail] = 0;
        data.walletRecords[cleanEmail] = {
          email: cleanEmail,
          balance: 0,
          holdBalance: 0,
          lifetimeEarnings: 0,
          lifetimeSpent: 0,
          updatedAt: Date.now(),
        };
        createdWallets += 1;
      }
    }

    if (u.role === 'admin') {
      if (!isSupportedPasswordHash(u.passwordHash)) {
        if (!u.passwordResetRequired) {
          u.passwordResetRequired = true;
          u.passwordResetReason = 'Missing or invalid password hash detected during auth audit.';
          newlyFlaggedCount += 1;
        }
        flaggedForReset.push({
          userId: u.id,
          identifier: cleanEmail,
          role: u.role,
          reason: 'corrupted_or_missing_hash',
        });
      }
      continue;
    }

    const portal: AuthPortal = u.role === 'owner' ? 'owner' : 'guest';
    const store = portal === 'owner' ? data.hostCredentials : data.guestCredentials;
    let cred = store.find(c => c.userId === u.id || normalizeEmail(c.userEmail) === cleanEmail);

    const rescuedHash = validHashByUserId.get(u.id);
    if (rescuedHash && !isBcryptHash(u.passwordHash)) {
      u.passwordHash = rescuedHash;
      synchronizedHashes += 1;
    }

    const userValid = isSupportedPasswordHash(u.passwordHash);
    const credValid = cred ? isSupportedPasswordHash(cred.passwordHash) : false;

    let canonicalHash: string | undefined;
    if (isBcryptHash(u.passwordHash)) {
      canonicalHash = u.passwordHash;
    } else if (cred && isBcryptHash(cred.passwordHash)) {
      canonicalHash = cred.passwordHash;
    } else if (userValid) {
      canonicalHash = u.passwordHash;
    } else if (cred && credValid) {
      canonicalHash = cred.passwordHash;
    }

    if (!canonicalHash) {
      // Never guess or silently reset password — mark for one-time expiring reset flow
      if (!u.passwordResetRequired) {
        u.passwordResetRequired = true;
        u.passwordResetReason = 'Account missing a valid password hash; one-time reset required on next login.';
        newlyFlaggedCount += 1;
      }
      flaggedForReset.push({
        userId: u.id,
        identifier: u.username || cleanEmail,
        role: u.role,
        reason: 'missing_or_corrupted_hash',
      });
      continue;
    }

    if (u.passwordHash !== canonicalHash) {
      u.passwordHash = canonicalHash;
      synchronizedHashes += 1;
    }

    if (!cred) {
      const displayName = normalizeDisplayUsername(u.username || u.name || cleanEmail.split('@')[0]);
      cred = {
        id: `cred_${portal}_${u.id}`,
        portal,
        username: displayName,
        normalizedUsername: normalizeUsername(displayName),
        normalizedIdentifier: normalizeIdentifier(displayName),
        userEmail: cleanEmail,
        userId: u.id,
        passwordHash: canonicalHash,
        passwordFingerprint: {
          exactHash: canonicalHash,
          lowerHash: canonicalHash,
          strippedHash: canonicalHash,
          normalizedLength: 10,
          charClasses: 'luds',
          shingleHashes: [],
        },
        createdAt: u.createdAt || Date.now(),
        updatedAt: Date.now(),
      };
      store.push(cred);
      relinkedCredentials += 1;
    } else if (cred.passwordHash !== canonicalHash) {
      cred.passwordHash = canonicalHash;
      cred.updatedAt = Date.now();
      synchronizedHashes += 1;
    }
  }

  const after = inspectAuthConsistency(data);
  data.authConsistencyReport = after;

  const changesApplied =
    fixedIdentifiers +
    removedOrphanCredentials +
    relinkedCredentials +
    synchronizedHashes +
    createdWallets +
    newlyFlaggedCount;

  return {
    checkedAt: Date.now(),
    backupPath: options.backupPath || null,
    checkedUsers: data.users.length,
    checkedCredentials: (data.guestCredentials?.length || 0) + (data.hostCredentials?.length || 0),
    fixedIdentifiers,
    removedOrphanCredentials,
    relinkedCredentials,
    synchronizedHashes,
    createdWallets,
    flaggedForReset,
    needsManualReview,
    beforeIssues: before.totalIssues,
    afterIssues: after.totalIssues,
    changesApplied,
  };
}

export function createPasswordResetRecord(opts: {
  user: User;
  issuedBy: 'self_flagged' | 'admin';
  ttlMs?: number;
}): { rawToken: string; record: PasswordResetTokenRecord } {
  const rawToken = crypto.randomBytes(24).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const now = Date.now();
  const ttl = Math.max(60_000, opts.ttlMs || PASSWORD_RESET_TOKEN_TTL_MS);
  const portal: AuthPortal | 'admin' =
    opts.user.role === 'admin' ? 'admin' : opts.user.role === 'owner' ? 'owner' : 'guest';
  return {
    rawToken,
    record: {
      id: `prt_${now}_${crypto.randomBytes(4).toString('hex')}`,
      tokenHash,
      userId: opts.user.id,
      userEmail: normalizeEmail(opts.user.email),
      portal,
      issuedBy: opts.issuedBy,
      createdAt: now,
      expiresAt: now + ttl,
      usedAt: null,
    },
  };
}

export function hashResetToken(rawToken: string): string {
  return crypto.createHash('sha256').update(String(rawToken || '').trim()).digest('hex');
}
