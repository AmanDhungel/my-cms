/**
 * An account's statement: opening balance, each money in and out in date
 * order with the balance after it, and the closing balance — in whole paisa.
 * Pure; the route feeds it the account's movements.
 */

export type AccountMovement = {
  id: string
  on: string
  /** For ordering two movements on one day. */
  at: number
  direction: "in" | "out"
  paisa: number
}

export function buildAccountStatement<T extends AccountMovement>(
  openingPaisa: number,
  movements: readonly T[],
  options: { from?: string | null; to?: string | null } = {}
) {
  const sorted = [...movements].sort((a, b) => (a.on !== b.on ? (a.on < b.on ? -1 : 1) : a.at - b.at))
  let balance = openingPaisa
  let opening = openingPaisa
  let moneyIn = 0
  let moneyOut = 0
  const rows: (T & { running: number })[] = []
  for (const movement of sorted) {
    balance += movement.direction === "in" ? movement.paisa : -movement.paisa
    if (options.from && movement.on < options.from) {
      opening = balance
      continue
    }
    if (options.to && movement.on > options.to) continue
    if (movement.direction === "in") moneyIn += movement.paisa
    else moneyOut += movement.paisa
    rows.push({ ...movement, running: balance })
  }
  return { opening, closing: opening + moneyIn - moneyOut, moneyIn, moneyOut, rows }
}

/**
 * The balance after each of an account's latest movements, worked back from
 * where it stands: `closingPaisa` is the balance after the last of them. Lets
 * a long statement send its newest rows with the right running balance
 * without reading every movement before them. `movements` must be the latest
 * ones of the period — nothing later may be missing.
 */
export function runBackFrom<T extends AccountMovement>(
  closingPaisa: number,
  movements: readonly T[]
): { opening: number; rows: (T & { running: number })[] } {
  const sorted = [...movements].sort((a, b) => (a.on !== b.on ? (a.on < b.on ? -1 : 1) : a.at - b.at))
  let balance = closingPaisa
  const rows: (T & { running: number })[] = []
  for (let index = sorted.length - 1; index >= 0; index--) {
    const movement = sorted[index]
    rows.unshift({ ...movement, running: balance })
    balance -= movement.direction === "in" ? movement.paisa : -movement.paisa
  }
  // What stood before the first row shown.
  return { opening: balance, rows }
}
