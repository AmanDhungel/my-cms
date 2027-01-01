"use client"

import * as React from "react"
import Link from "next/link"

import {
  StatusPanel,
  primaryButtonClass,
  secondaryButtonClass,
} from "@/components/dashboard/ui"

/**
 * What an `error.tsx` shows. A server error reaches the browser as a generic
 * message plus a `digest` that matches the server's log line, so the digest
 * is what is shown — the message only in development, where it is the real
 * one and nobody but the developer sees it.
 */
export function RouteError({
  error,
  retry,
  home,
  homeLabel,
}: {
  error: unknown
  retry: () => void
  home: string
  homeLabel: string
}) {
  React.useEffect(() => {
    console.error(error)
  }, [error])

  const digest = errorDigest(error)
  const devMessage =
    process.env.NODE_ENV === "development" && error instanceof Error
      ? error.message
      : null

  return (
    <StatusPanel
      eyebrow="Something went wrong"
      title="This page didn't load"
      message="It may be a passing problem — trying again often fixes it. If it keeps happening, the reference below helps whoever looks into it."
      detail={<ErrorDetail digest={digest} devMessage={devMessage} />}
      actions={
        <>
          <button type="button" onClick={() => retry()} className={primaryButtonClass}>
            Try again
          </button>
          <Link href={home} className={secondaryButtonClass}>
            {homeLabel}
          </Link>
        </>
      }
    />
  )
}

/** The reference to quote, and in development the actual message. */
export function ErrorDetail({
  digest,
  devMessage,
}: {
  digest: string | null
  devMessage: string | null
}) {
  if (!digest && !devMessage) return null
  return (
    <div className="flex flex-col gap-1">
      {digest ? (
        <span className="text-n-500 font-mono text-[11.5px]">
          Reference: {digest}
        </span>
      ) : null}
      {devMessage ? (
        <span className="text-s-overdue font-mono text-[11.5px] break-words">
          {devMessage}
        </span>
      ) : null}
    </div>
  )
}

/** Only errors that passed through the server carry one. */
export function errorDigest(error: unknown) {
  if (
    error instanceof Error &&
    "digest" in error &&
    typeof error.digest === "string"
  ) {
    return error.digest
  }
  return null
}
