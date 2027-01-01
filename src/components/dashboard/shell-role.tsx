"use client"

import * as React from "react"

type Shell = "owner" | "crew"

/**
 * Which shell is drawn around the page. A `loading.tsx` renders inside the
 * shell but can't read the session without holding itself up, so the shell
 * says which one it is and a shared fallback picks its shape from that.
 */
const ShellContext = React.createContext<Shell>("owner")

export function ShellRoleProvider({
  shell,
  children,
}: {
  shell: Shell
  children: React.ReactNode
}) {
  return <ShellContext value={shell}>{children}</ShellContext>
}

/** Renders `crew` inside the crew shell and `owner` everywhere else. */
export function ByShell({
  owner,
  crew,
}: {
  owner: React.ReactNode
  crew: React.ReactNode
}) {
  return React.use(ShellContext) === "crew" ? crew : owner
}
