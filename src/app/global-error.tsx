"use client"

import type { CSSProperties } from "react"

import "./globals.css"

import {
  ErrorDetail,
  errorDigest,
} from "@/components/dashboard/route-error"
import {
  StatusPanel,
  primaryButtonClass,
  secondaryButtonClass,
} from "@/components/dashboard/ui"

/**
 * The root layout itself failed, so this draws the whole document. The
 * layout's fonts never loaded: the type tokens fall back to system faces
 * rather than to the browser's default serif. Home is a plain link — a full
 * load is the surest way back from a broken root.
 */
export default function GlobalError({
  error,
  retry,
}: {
  error: unknown
  retry: () => void
}) {
  const devMessage =
    process.env.NODE_ENV === "development" && error instanceof Error
      ? error.message
      : null

  return (
    <html lang="en" style={SYSTEM_FONTS}>
      <body className="bg-n-50 text-n-900 flex min-h-screen flex-col antialiased">
        <title>Something went wrong</title>
        <StatusPanel
          eyebrow="Something went wrong"
          title="This page didn't load"
          message="It may be a passing problem — trying again often fixes it."
          detail={
            <ErrorDetail digest={errorDigest(error)} devMessage={devMessage} />
          }
          actions={
            <>
              <button
                type="button"
                onClick={() => retry()}
                className={primaryButtonClass}
              >
                Try again
              </button>
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a full reload, on purpose */}
              <a href="/" className={secondaryButtonClass}>
                Back to the home page
              </a>
            </>
          }
        />
      </body>
    </html>
  )
}

const SYSTEM_FONTS = {
  "--font-inter": "system-ui, sans-serif",
  "--font-sora": "system-ui, sans-serif",
  "--font-jetbrains-mono": "ui-monospace, monospace",
} as CSSProperties
