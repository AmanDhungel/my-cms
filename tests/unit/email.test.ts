import assert from "node:assert/strict"
import { afterEach, describe, it } from "node:test"

import { appUrl, emailConfigured, escapeHtml } from "@/lib/email"

const saved = { ...process.env }
afterEach(() => {
  for (const key of ["APP_URL", "NODE_ENV", "RESEND_API_KEY", "EMAIL_FROM"]) {
    if (saved[key] === undefined) delete process.env[key]
    else process.env[key] = saved[key]
  }
})

const setEnv = (values: Record<string, string | undefined>) => {
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key]
    else (process.env as Record<string, string>)[key] = value
  }
}

describe("links in emails", () => {
  it("come from APP_URL, never from the request's host", () => {
    setEnv({ APP_URL: "https://app.example.com/anything", NODE_ENV: "production" })
    assert.equal(appUrl("https://attacker.example"), "https://app.example.com")
  })

  it("can't be built in production without APP_URL", () => {
    setEnv({ APP_URL: undefined, NODE_ENV: "production" })
    assert.equal(appUrl("https://attacker.example"), null)
  })

  it("use the request's origin only in development", () => {
    setEnv({ APP_URL: undefined, NODE_ENV: "development" })
    assert.equal(appUrl("http://localhost:3000"), "http://localhost:3000")
  })

  it("refuse a malformed APP_URL", () => {
    setEnv({ APP_URL: "not a url", NODE_ENV: "production" })
    assert.equal(appUrl("https://app.example.com"), null)
  })
})

describe("email setup", () => {
  it("needs both the key and the sender", () => {
    setEnv({ RESEND_API_KEY: "re_x", EMAIL_FROM: undefined })
    assert.equal(emailConfigured(), false)
    setEnv({ RESEND_API_KEY: "re_x", EMAIL_FROM: "EMS <no-reply@example.com>" })
    assert.equal(emailConfigured(), true)
  })
})

describe("escapeHtml", () => {
  it("neutralises markup in names", () => {
    assert.equal(escapeHtml(`<img src=x onerror="a('b')">&`), "&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;")
  })
})
