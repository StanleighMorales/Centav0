/** Maximum usable amount, capped by every applicable balance (account, fund, or debt). */
export function maxAvailable(...limits: number[]): number {
  if (limits.length === 0 || limits.some((value) => !Number.isFinite(value))) return 0;
  return Math.max(0, Math.round(Math.min(...limits) * 100) / 100);
}
