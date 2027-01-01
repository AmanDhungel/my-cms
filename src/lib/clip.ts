/**
 * Shortens text to fit a stored field, ending in "…" when anything was cut.
 *
 * Notifications and audit rows are built from things people typed — a ticket
 * title, a request message — and those can run longer than the row allows.
 * Both writers swallow their errors, so a row refused for length is simply a
 * row lost; trimming it to fit keeps the event.
 */
export function clip(value: string, max: number) {
  // The schemas trim before they measure, so this measures the same thing.
  const text = value.trim()
  if (text.length <= max) return text

  let cut = text.slice(0, Math.max(0, max - 1))
  // Never end on half of a surrogate pair (an emoji cut in two).
  const last = cut.charCodeAt(cut.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1)
  return `${cut.trimEnd()}…`
}

/** The same, for a field that may be absent. */
export function clipOptional(value: string | null | undefined, max: number) {
  return value === null || value === undefined ? undefined : clip(value, max)
}
