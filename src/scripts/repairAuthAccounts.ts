import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { pathToFileURL } from 'url';
import {
  getEffectivePasswordHashForUser,
  isSupportedPasswordHash,
  normalizeEmail,
  repairAuthDataset,
  RepairAuthReport,
} from '../server/services/authService';
import { DatabaseSchema } from '../server/types';

export const TARGET_AUDIT_EMAILS = [
  'redbee316@gmail.com',
  'kamalahari93@gmail.com',
  'jobsimjjiyu8@gmail.com',
] as const;

export interface EmailAuditEntry {
  email: string;
  exists: boolean;
  role: string;
  duplicated: boolean;
  canLogIn: boolean;
  passwordResetRequired: boolean;
  emailVerified: boolean;
  suspended: boolean;
  note: string;
}

export interface FullAuthRepairOutput {
  dryRun: boolean;
  dbPath: string;
  backupPath: string | null;
  report: RepairAuthReport;
  auditedTargetEmails: EmailAuditEntry[];
}

export function auditTargetEmails(data: DatabaseSchema, emails: readonly string[] = TARGET_AUDIT_EMAILS): EmailAuditEntry[] {
  const users = Array.isArray(data.users) ? data.users : [];
  const guestCreds = Array.isArray(data.guestCredentials) ? data.guestCredentials : [];
  const hostCreds = Array.isArray(data.hostCredentials) ? data.hostCredentials : [];

  return emails.map((rawEmail) => {
    const clean = normalizeEmail(rawEmail);
    const matchingUsers = users.filter((u) => normalizeEmail(u.email) === clean || normalizeEmail(u.normalizedEmail || '') === clean);
    const matchingGuestCreds = guestCreds.filter((c) => normalizeEmail(c.userEmail) === clean);
    const matchingHostCreds = hostCreds.filter((c) => normalizeEmail(c.userEmail) === clean);

    if (matchingUsers.length === 0 && matchingGuestCreds.length === 0 && matchingHostCreds.length === 0) {
      return {
        email: clean,
        exists: false,
        role: 'none',
        duplicated: false,
        canLogIn: false,
        passwordResetRequired: false,
        emailVerified: false,
        suspended: false,
        note: 'No user or portal credential record exists in database for this email.',
      };
    }

    const primary = matchingUsers[0];
    if (!primary) {
      return {
        email: clean,
        exists: true,
        role: matchingHostCreds.length > 0 ? 'owner (orphan cred)' : 'guest (orphan cred)',
        duplicated: matchingGuestCreds.length + matchingHostCreds.length > 1,
        canLogIn: false,
        passwordResetRequired: true,
        emailVerified: false,
        suspended: false,
        note: 'Only an orphan credential record existed without a linked user record.',
      };
    }

    const { hash } = getEffectivePasswordHashForUser(data, primary);
    const hasValidHash = isSupportedPasswordHash(hash);
    const duplicated =
      matchingUsers.length > 1 ||
      matchingGuestCreds.length > 1 ||
      matchingHostCreds.length > 1 ||
      (matchingGuestCreds.length > 0 && matchingHostCreds.length > 0);
    const adminBlocked = primary.role === 'admin' && primary.emailVerified !== true;
    const canLogIn =
      hasValidHash &&
      !primary.isSuspended &&
      !primary.passwordResetRequired &&
      !adminBlocked;

    const reasons: string[] = [];
    if (!hasValidHash) reasons.push('missing or invalid password hash');
    if (primary.passwordResetRequired) reasons.push('passwordResetRequired is set');
    if (primary.isSuspended) reasons.push('account suspended');
    if (adminBlocked) reasons.push('admin emailVerified is not true');
    if (duplicated) reasons.push('duplicate records detected');

    return {
      email: clean,
      exists: true,
      role: primary.role,
      duplicated,
      canLogIn,
      passwordResetRequired: Boolean(primary.passwordResetRequired),
      emailVerified: Boolean(primary.emailVerified),
      suspended: Boolean(primary.isSuspended),
      note: canLogIn
        ? primary.role === 'admin'
          ? 'Verified admin account ready for Account Email login + /admin access.'
          : 'Active account with valid hash and linked credential.'
        : `Blocked: ${reasons.join('; ')}.`,
    };
  });
}

export function runAuthRepairScript(options?: { dbPath?: string; dryRun?: boolean }): FullAuthRepairOutput {
  const dryRun = Boolean(options?.dryRun);
  const dbPath = path.resolve(options?.dbPath || path.join(process.cwd(), 'data', 'airbus-db.json'));

  if (!fs.existsSync(dbPath)) {
    throw new Error(`Database file not found at ${dbPath}`);
  }

  const rawText = fs.readFileSync(dbPath, 'utf-8');
  const data = JSON.parse(rawText) as DatabaseSchema;

  let backupPath: string | null = null;
  if (!dryRun) {
    const backupsDir = path.join(path.dirname(dbPath), 'backups');
    if (!fs.existsSync(backupsDir)) {
      fs.mkdirSync(backupsDir, { recursive: true });
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    backupPath = path.join(backupsDir, `airbus-db.auth-backup-${stamp}.json`);
    fs.writeFileSync(backupPath, rawText, 'utf-8');
  }

  const report = repairAuthDataset(data, { backupPath, dryRun });
  if (!dryRun && report.changesApplied > 0) {
    const tmpFile = `${dbPath}.repair-${process.pid}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmpFile, dbPath);
  }

  const auditedTargetEmails = auditTargetEmails(data, TARGET_AUDIT_EMAILS);
  return {
    dryRun,
    dbPath,
    backupPath,
    report,
    auditedTargetEmails,
  };
}

const isCli =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isCli) {
  const dryRun = process.argv.includes('--dry-run');
  const dbArg = process.argv.find((a) => a.startsWith('--db='));
  const dbPath = dbArg ? dbArg.slice('--db='.length) : undefined;
  const result = runAuthRepairScript({ dryRun, dbPath });
  console.log(JSON.stringify(result, null, 2));
}
