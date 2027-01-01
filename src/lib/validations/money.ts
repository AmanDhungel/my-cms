/**
 * Money is rupees and paisa: two decimals, nothing finer. A third decimal
 * can't be paid, and it would leave a hair on every sum the app works out in
 * whole paisa (lib/allocations.ts toPaisa).
 *
 * Only amounts of money use this. A per-unit price or cost may carry more —
 * a box of 1,000 screws for 333 is 0.333 each — and the line's total is
 * rounded where it is worked out.
 */
export function hasPaisaPrecision(value: number) {
  // Tolerant of binary noise: 0.1 + 0.2 is still 30 paisa.
  return Math.abs(value * 100 - Math.round(value * 100)) < 1e-6
}

export const PAISA_MESSAGE = "Use at most two decimals"
