import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { diffCalendarDays, getListingDisplayPricing } from '../shared/pricingEngine';

export interface NightsMismatchItem {
  bookingId: string;
  reference: string;
  stayId: string;
  guestEmail: string;
  checkIn: string;
  checkOut: string;
  calendarNights: number;
  storedNights: number | null;
  subtotal: number;
  impliedNightsAtListedRate: number | null;
  impliedNightsAtPromoRate: number | null;
  reason: string;
}

export interface NightsAuditReport {
  dbPath: string;
  backupPath: string | null;
  dryRun: boolean;
  auditedAt: number;
  totalBookings: number;
  validCount: number;
  mismatchCount: number;
  flaggedCount: number;
  mismatches: NightsMismatchItem[];
}

export function runBookingNightsAudit(opts?: { dbPath?: string; dryRun?: boolean }): NightsAuditReport {
  const dbPath = opts?.dbPath || path.resolve(process.cwd(), 'data', 'airbus-db.json');
  const dryRun = Boolean(opts?.dryRun);
  const now = Date.now();

  if (!fs.existsSync(dbPath)) {
    throw new Error(`Database file not found at ${dbPath}`);
  }

  const rawText = fs.readFileSync(dbPath, 'utf-8');
  const parsed = JSON.parse(rawText);
  const staysMap = new Map<string, any>();
  for (const s of parsed.stays || []) {
    staysMap.set(s.id, s);
  }

  const bookings: any[] = Array.isArray(parsed.bookings) ? parsed.bookings : [];
  const mismatches: NightsMismatchItem[] = [];
  let validCount = 0;
  let flaggedCount = 0;
  let mutated = false;

  for (const b of bookings) {
    const calendarNights = diffCalendarDays(b.checkIn, b.checkOut);
    const storedNights = typeof b.nights === 'number' ? b.nights : null;
    const stay = staysMap.get(b.stayId);
    const listedRate = stay ? Math.max(1, Math.round(Number(stay.price || 0))) : 0;
    const promoRate = stay ? Math.max(1, getListingDisplayPricing(stay).finalPricePerNight) : 0;
    const subtotal = Number(b.subtotal || 0);

    const impliedNightsListed = listedRate > 0 ? Math.round((subtotal / listedRate) * 100) / 100 : null;
    const impliedNightsPromo = promoRate > 0 ? Math.round((subtotal / promoRate) * 100) / 100 : null;

    const reasons: string[] = [];
    if (calendarNights <= 0) {
      reasons.push(`Invalid date range (${b.checkIn} -> ${b.checkOut})`);
    } else {
      if (storedNights !== null && storedNights !== calendarNights) {
        reasons.push(`Stored nights (${storedNights}) != calendar nights (${calendarNights})`);
      }
      if (
        stay &&
        subtotal > 0 &&
        impliedNightsListed !== null &&
        impliedNightsPromo !== null &&
        Math.abs(impliedNightsListed - calendarNights) > 0.01 &&
        Math.abs(impliedNightsPromo - calendarNights) > 0.01 &&
        (!b.nightlyRate || Math.abs(subtotal - Number(b.nightlyRate) * calendarNights) > 1)
      ) {
        reasons.push(
          `Stored subtotal (${subtotal}) implies ${impliedNightsListed} nights at listed rate KES ${listedRate} (or ${impliedNightsPromo} at promo rate KES ${promoRate}) vs calendar ${calendarNights} nights`
        );
      }
    }

    if (reasons.length > 0) {
      mismatches.push({
        bookingId: b.id,
        reference: b.reference || b.id,
        stayId: b.stayId,
        guestEmail: b.guestEmail,
        checkIn: b.checkIn,
        checkOut: b.checkOut,
        calendarNights,
        storedNights,
        subtotal,
        impliedNightsAtListedRate: impliedNightsListed,
        impliedNightsAtPromoRate: impliedNightsPromo,
        reason: reasons.join('; '),
      });

      if (!dryRun) {
        if (!b.auditFlag) {
          b.auditFlag = 'nights_mismatch_flagged';
          b.auditFlagNote = reasons.join('; ');
          b.auditedAt = now;
          mutated = true;
        }
        flaggedCount += 1;
      }
    } else {
      validCount += 1;
      // Backfill missing nights metadata safely without altering any financial amounts
      if (!dryRun && storedNights === null && calendarNights > 0) {
        b.nights = calendarNights;
        mutated = true;
      }
    }
  }

  let backupPath: string | null = null;
  if (!dryRun && mutated) {
    const backupDir = path.resolve(path.dirname(dbPath), 'backups');
    fs.mkdirSync(backupDir, { recursive: true });
    backupPath = path.join(backupDir, `airbus-db.pre-nights-audit.${now}.json`);
    fs.writeFileSync(backupPath, rawText, 'utf-8');
    fs.writeFileSync(dbPath, JSON.stringify(parsed, null, 2), 'utf-8');
  }

  return {
    dbPath,
    backupPath,
    dryRun,
    auditedAt: now,
    totalBookings: bookings.length,
    validCount,
    mismatchCount: mismatches.length,
    flaggedCount,
    mismatches,
  };
}

const isDirectRun =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const dryRun = process.argv.includes('--dry-run');
  const report = runBookingNightsAudit({ dryRun });
  console.log(JSON.stringify(report, null, 2));
}
