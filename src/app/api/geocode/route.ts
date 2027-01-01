import type { NextRequest } from "next/server"

import { handleApiError, HttpError, ok } from "@/lib/api-response"
import { requireRole } from "@/lib/auth/guards"
import type { GeocodeHit } from "@/lib/geo"
import { enforceLimit } from "@/lib/security/rate-limit"

export const runtime = "nodejs"

type NominatimHit = {
  lat: string
  lon: string
  display_name: string
  type?: string
}

/**
 * Nominatim's usage policy asks for an identifying User-Agent. Deployments
 * set their own (with a contact) through GEOCODE_USER_AGENT; the default
 * names only the software.
 */
const USER_AGENT =
  process.env.GEOCODE_USER_AGENT?.trim() || "EMS field ticket management (self-hosted)"

/** The policy's ceiling is one request a second; a little under it. */
const SPACING_MS = 1100
/** Past this wait in the queue, ask the person to try again instead. */
const MAX_WAIT_MS = 4000
const TIMEOUT_MS = 6000

/** Searches repeat (the same street, the same depot); answers don't move. */
const CACHE_TTL_MS = 30 * 60_000
const CACHE_MAX = 300
const cache = new Map<string, { at: number; results: GeocodeHit[] }>()

/** When the next upstream call may go, shared by every request this process serves. */
let nextSlot = 0

/**
 * Place search for the ticket map, proxied rather than called from the browser.
 *
 * Going through the server keeps the lookup on the same origin and lets it
 * carry an identifying User-Agent, which a browser won't let us set. It also
 * lets the policy be kept: at most one upstream request a second across
 * everyone (queued, not dropped), a per-person limit, a timeout so a slow
 * provider can't hold the request open, and a short cache. The map only
 * searches when asked (Enter or the button), never as someone types.
 */
export async function GET(request: NextRequest) {
  try {
    // Only people who can create tickets need this, so it isn't an open proxy.
    const viewer = await requireRole("owner", "supervisor")

    const query = (request.nextUrl.searchParams.get("q") ?? "")
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 120)

    if (query.length < 3) {
      return ok({ results: [] as GeocodeHit[] })
    }

    // A GET isn't counted by the proxy's mutation limit, so it is counted here.
    await enforceLimit("geocode", viewer.id)

    const key = query.toLowerCase()
    const cached = cache.get(key)
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
      return ok({ results: cached.results })
    }

    await waitForSlot()

    const url = new URL("https://nominatim.openstreetmap.org/search")
    url.searchParams.set("q", query)
    url.searchParams.set("format", "jsonv2")
    url.searchParams.set("limit", "6")

    let response: Response
    try {
      response = await fetch(url, {
        headers: {
          "User-Agent": USER_AGENT,
          "Accept-Language": "en",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (error) {
      // A timeout or a refused connection is an empty result, not a broken
      // dialog — the map still works by clicking.
      console.error("[geocode]", error instanceof Error ? error.name : error)
      return ok({ results: [] as GeocodeHit[], unavailable: true })
    }

    if (!response.ok) {
      console.error("[geocode]", response.status)
      return ok({ results: [] as GeocodeHit[], unavailable: true })
    }

    const hits = (await response.json()) as NominatimHit[]
    const results = hits
      .map((hit) => ({
        label: hit.display_name,
        lat: Number(hit.lat),
        lng: Number(hit.lon),
      }))
      .filter((hit) => Number.isFinite(hit.lat) && Number.isFinite(hit.lng))

    remember(key, results)
    return ok({ results })
  } catch (error) {
    return handleApiError(error)
  }
}

/**
 * Takes the next one-second slot, waiting for it if somebody else has the
 * current one. A queue that would take too long is refused instead.
 */
async function waitForSlot() {
  const now = Date.now()
  const slot = Math.max(now, nextSlot)
  const wait = slot - now
  if (wait > MAX_WAIT_MS) {
    throw new HttpError(429, "Place search is busy. Try again in a few seconds.", undefined, {
      "Retry-After": String(Math.ceil(wait / 1000)),
    })
  }
  nextSlot = slot + SPACING_MS
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
}

function remember(key: string, results: GeocodeHit[]) {
  if (cache.size >= CACHE_MAX) {
    // Maps keep insertion order, so the first key is the oldest.
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(key, { at: Date.now(), results })
}
