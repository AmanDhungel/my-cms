import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { clip, clipOptional } from "@/lib/clip"
import {
  classifyDeparture,
  classifyOvertime,
  departureOvertime,
  type ShiftToday,
} from "@/lib/overtime"
import {
  addDaysToKey,
  autoCloseOf,
  instantInZone,
  rangeBoundInZone,
  shiftWindow,
} from "@/lib/time"

// Kathmandu is UTC+05:45 all year; London moves an hour for summer time.
const KTM = "Asia/Kathmandu"
const LONDON = "Europe/London"
const at = (iso: string) => new Date(iso)
const day = { startMin: 9 * 60, endMin: 17 * 60 }
const night = { startMin: 22 * 60, endMin: 6 * 60 }
const every =
  (shift: ShiftToday) =>
  (): ShiftToday =>
    shift

describe("day keys and wall-clock instants", () => {
  it("adds days across month, year and leap-day edges", () => {
    assert.equal(addDaysToKey("2026-12-31", 1), "2027-01-01")
    assert.equal(addDaysToKey("2026-03-01", -1), "2026-02-28")
    assert.equal(addDaysToKey("2028-03-01", -1), "2028-02-29")
    assert.equal(addDaysToKey("2026-12-12", 0), "2026-12-12")
  })

  it("finds the instant of a wall-clock time in the zone", () => {
    assert.equal(
      instantInZone("2026-12-12", 9 * 60, KTM).toISOString(),
      "2026-12-12T03:15:00.000Z"
    )
    // Minutes past 24h land on the next calendar day.
    assert.equal(
      instantInZone("2026-12-12", 24 * 60 + 30, KTM).toISOString(),
      "2026-12-12T18:45:00.000Z"
    )
  })

  it("follows summer time", () => {
    assert.equal(
      instantInZone("2026-07-01", 9 * 60, LONDON).toISOString(),
      "2026-07-01T08:00:00.000Z"
    )
    assert.equal(
      instantInZone("2026-12-01", 9 * 60, LONDON).toISOString(),
      "2026-12-01T09:00:00.000Z"
    )
  })

  it("ends an overnight shift on the next morning", () => {
    const { start, end } = shiftWindow("2026-12-12", night, KTM)
    assert.equal(start.toISOString(), "2026-12-12T16:15:00.000Z")
    assert.equal(end.toISOString(), "2026-12-13T00:15:00.000Z")
  })
})

describe("auto-closing a day left open", () => {
  it("closes at the shift's end", () => {
    const close = autoCloseOf("2026-12-12", at("2026-12-12T09:05:00+05:45"), day, KTM)
    assert.equal(close.outAt.toISOString(), "2026-12-12T11:15:00.000Z")
    assert.equal(close.due.toISOString(), close.outAt.toISOString())
  })

  it("closes an overnight shift the next morning", () => {
    const close = autoCloseOf("2026-12-12", at("2026-12-12T22:10:00+05:45"), night, KTM)
    assert.equal(close.outAt.toISOString(), "2026-12-13T00:15:00.000Z")
  })

  it("never gives a departure before the arrival", () => {
    const inAt = at("2026-12-12T19:00:00+05:45")
    const close = autoCloseOf("2026-12-12", inAt, day, KTM)
    assert.equal(close.outAt.toISOString(), inAt.toISOString())
    assert.ok(close.outAt.getTime() >= inAt.getTime())
    // ...and not while they may still be working that evening.
    assert.equal(close.due.toISOString(), "2026-12-12T18:15:00.000Z")
  })
})

describe("report date filters", () => {
  it("reads a bare date as that whole day in the workspace's zone", () => {
    assert.equal(
      rangeBoundInZone("2026-12-12", "start", KTM)?.toISOString(),
      "2026-12-11T18:15:00.000Z"
    )
    assert.equal(
      rangeBoundInZone("2026-12-12", "end", KTM)?.toISOString(),
      "2026-12-12T18:14:59.999Z"
    )
  })

  it("passes a full timestamp through and drops junk", () => {
    assert.equal(
      rangeBoundInZone("2026-12-12T10:00:00Z", "start", KTM)?.toISOString(),
      "2026-12-12T10:00:00.000Z"
    )
    assert.equal(rangeBoundInZone("not a date", "end", KTM), null)
    assert.equal(rangeBoundInZone("", "end", KTM), null)
    assert.equal(rangeBoundInZone(undefined, "end", KTM), null)
  })
})

describe("overtime on departure", () => {
  it("counts leaving after midnight as past the shift, not early for tomorrow", () => {
    const inAt = at("2026-12-12T16:00:00+05:45")
    const out = at("2026-12-13T00:30:00+05:45")

    // The clock-face check reads 00:30 as before a 09:00 start...
    assert.equal(classifyOvertime(out, { kind: "work", ...day }, KTM).when, "before")
    // ...the visit-based one knows it is 7½ hours after the 17:00 end.
    assert.deepEqual(classifyDeparture(inAt, out, every({ kind: "work", ...day }), KTM), {
      overtime: true,
      minutes: 450,
      when: "after",
    })
    assert.deepEqual(departureOvertime(inAt, out, every({ kind: "work", ...day }), KTM), {
      late: true,
      minutes: 450,
    })
  })

  it("counts whole minutes past the end", () => {
    const inAt = at("2026-12-12T10:00:00+05:45")
    const shift = every({ kind: "work", ...day })
    assert.equal(classifyDeparture(inAt, at("2026-12-12T17:00:59+05:45"), shift, KTM).overtime, false)
    assert.deepEqual(classifyDeparture(inAt, at("2026-12-12T17:01:00+05:45"), shift, KTM), {
      overtime: true,
      minutes: 1,
      when: "after",
    })
  })

  it("treats an overnight shift as one stretch", () => {
    const shift = every({ kind: "work", ...night })
    const inAt = at("2026-12-12T23:00:00+05:45")
    assert.equal(classifyDeparture(inAt, at("2026-12-13T05:00:00+05:45"), shift, KTM).overtime, false)
    assert.deepEqual(classifyDeparture(inAt, at("2026-12-13T07:10:00+05:45"), shift, KTM), {
      overtime: true,
      minutes: 70,
      when: "after",
    })
    // A check-in after midnight belongs to the shift that began the night before.
    const late = at("2026-12-13T02:00:00+05:45")
    assert.equal(classifyDeparture(late, at("2026-12-13T05:30:00+05:45"), shift, KTM).overtime, false)
  })

  it("judges by the check-in day's own shift", () => {
    // Off on the 12th, working the 13th: a visit that starts on the rest day
    // stays a rest-day visit even though it ends on a working day.
    const shiftFor = (key: string): ShiftToday =>
      key === "2026-12-12" ? { kind: "off" } : { kind: "work", ...day }
    const inAt = at("2026-12-12T22:00:00+05:45")
    const out = at("2026-12-13T00:30:00+05:45")
    assert.equal(classifyDeparture(inAt, out, shiftFor, KTM).when, "off")
    assert.deepEqual(departureOvertime(inAt, out, shiftFor, KTM), { late: true, minutes: 150 })
  })

  it("doesn't count leaving early, or a day with no hours set", () => {
    const inAt = at("2026-12-12T07:00:00+05:45")
    const out = at("2026-12-12T08:30:00+05:45")
    assert.equal(classifyDeparture(inAt, out, every({ kind: "work", ...day }), KTM).when, "before")
    assert.deepEqual(departureOvertime(inAt, out, every({ kind: "work", ...day }), KTM), {
      late: false,
      minutes: 0,
    })
    assert.deepEqual(departureOvertime(inAt, out, every(null), KTM), { late: false, minutes: 0 })
  })
})

describe("clipping stored text", () => {
  it("leaves short text alone, trimmed", () => {
    assert.equal(clip("  Fix the pump  ", 20), "Fix the pump")
  })

  it("cuts long text to the limit with an ellipsis", () => {
    const out = clip("x".repeat(600), 500)
    assert.equal(out.length, 500)
    assert.ok(out.endsWith("…"))
  })

  it("never splits an emoji", () => {
    // "ab" + a two-unit emoji: a cut after three units would strand half of it.
    assert.equal(clip("ab\u{1F600}cd", 4), "ab…")
  })

  it("passes absence through", () => {
    assert.equal(clipOptional(null, 10), undefined)
    assert.equal(clipOptional(undefined, 10), undefined)
    assert.equal(clipOptional("hello", 10), "hello")
  })
})
