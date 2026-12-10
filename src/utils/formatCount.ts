/**
 * Formats integer engagement metrics gently across all UI cards & detail headers.
 * - < 10,000 => exact comma-separated (e.g. "1,234")
 * - >= 10,000 => gentle abbreviated with 1 decimal (e.g. "12.4K", "1.2M")
 */
export function formatCount(value: number | null | undefined): string {
  const num = Math.max(0, Math.floor(Number(value || 0)));
  if (!Number.isFinite(num)) return '0';
  if (num < 10_000) {
    return num.toLocaleString();
  }
  if (num < 1_000_000) {
    const k = num / 1000;
    const rounded = Math.round(k * 10) / 10;
    return `${rounded % 1 === 0 ? rounded.toFixed(0) : rounded.toFixed(1)}K`;
  }
  const m = num / 1_000_000;
  const rounded = Math.round(m * 10) / 10;
  return `${rounded % 1 === 0 ? rounded.toFixed(0) : rounded.toFixed(1)}M`;
}

/**
 * Formats compact thousands even for 1,000+ when compact badge mode is requested (e.g. 1,234 -> 1.2K),
 * while exact formatCount keeps 1,234 cleanly readable.
 */
export function formatCompactCount(value: number | null | undefined): string {
  const num = Math.max(0, Math.floor(Number(value || 0)));
  if (!Number.isFinite(num)) return '0';
  if (num < 1000) return num.toLocaleString();
  if (num < 1_000_000) {
    const k = num / 1000;
    const rounded = Math.round(k * 10) / 10;
    return `${rounded % 1 === 0 ? rounded.toFixed(0) : rounded.toFixed(1)}K`;
  }
  const m = num / 1_000_000;
  const rounded = Math.round(m * 10) / 10;
  return `${rounded % 1 === 0 ? rounded.toFixed(0) : rounded.toFixed(1)}M`;
}
