import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { pathToFileURL } from 'url';
import {
  buildPublicFeedIndex,
  inspectAndRepairApprovedVisibility,
} from '../server/services/listingsFeedService';
import { DatabaseSchema } from '../server/types';

export interface ListingRepairOutput {
  dryRun: boolean;
  dbPath: string;
  backupPath: string | null;
  checkedStays: number;
  approvedStays: number;
  visibleInPublicFeedBefore: number;
  visibleInPublicFeedAfter: number;
  beforeIssues: number;
  afterIssues: number;
  repairedCount: number;
  changesApplied: number;
  orderVerifiedNewestFirst: boolean;
  issues: Array<{
    stayId: string;
    title: string;
    reasons: string[];
    repaired: boolean;
  }>;
}

export function runListingRepairScript(options?: {
  dbPath?: string;
  dryRun?: boolean;
}): ListingRepairOutput {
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
    backupPath = path.join(backupsDir, `airbus-db.listings-backup-${stamp}.json`);
    fs.writeFileSync(backupPath, rawText, 'utf-8');
  }

  const now = Date.now();
  const visibleBefore = buildPublicFeedIndex(data.stays || [], now).length;
  const beforeReport = inspectAndRepairApprovedVisibility(data, { autoRepair: false, now });
  const repairReport = inspectAndRepairApprovedVisibility(data, {
    autoRepair: !dryRun,
    now,
  });

  if (!dryRun && repairReport.repairedCount > 0) {
    const tmpFile = `${dbPath}.listing-repair-${process.pid}-${Date.now()}-${crypto
      .randomBytes(2)
      .toString('hex')}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmpFile, dbPath);
  }

  const afterFeed = buildPublicFeedIndex(data.stays || [], now);
  const afterReport = inspectAndRepairApprovedVisibility(data, { autoRepair: false, now });

  // Verify non-boosted portion of public feed strictly follows immutable createdAt DESC, id DESC
  const unboosted = afterFeed.filter(s => !(s.isPromoted && Number(s.boost_end || 0) > now));
  let orderVerifiedNewestFirst = true;
  for (let i = 1; i < unboosted.length; i += 1) {
    const prev = unboosted[i - 1];
    const curr = unboosted[i];
    if ((prev.createdAt || 0) < (curr.createdAt || 0)) {
      orderVerifiedNewestFirst = false;
      break;
    }
    if ((prev.createdAt || 0) === (curr.createdAt || 0) && prev.id.localeCompare(curr.id) < 0) {
      orderVerifiedNewestFirst = false;
      break;
    }
  }

  return {
    dryRun,
    dbPath,
    backupPath,
    checkedStays: repairReport.totalStays,
    approvedStays: repairReport.approvedStays,
    visibleInPublicFeedBefore: visibleBefore,
    visibleInPublicFeedAfter: afterFeed.length,
    beforeIssues: beforeReport.driftCount + beforeReport.hiddenApprovedCount,
    afterIssues: dryRun
      ? beforeReport.driftCount + beforeReport.hiddenApprovedCount
      : afterReport.driftCount + afterReport.hiddenApprovedCount,
    repairedCount: dryRun ? 0 : repairReport.repairedCount,
    changesApplied: dryRun ? 0 : repairReport.repairedCount,
    orderVerifiedNewestFirst,
    issues: repairReport.issues,
  };
}

const isCli =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isCli) {
  const dryRun = process.argv.includes('--dry-run');
  const dbArg = process.argv.find(a => a.startsWith('--db='));
  const dbPath = dbArg ? dbArg.slice('--db='.length) : undefined;
  const result = runListingRepairScript({ dryRun, dbPath });
  console.log(JSON.stringify(result, null, 2));
}
