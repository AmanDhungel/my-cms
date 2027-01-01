"use client"

import * as React from "react"
import { toast } from "sonner"
import { cn } from "cn"

import {
  emsDialogContent,
  emsDialogOverlay,
} from "@/components/dashboard/dialog-chrome"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { reportMutationError, useCreateResetLink } from "@/lib/queries"

/**
 * Making a one-time password reset link for someone, and showing it once.
 *
 * Shared by People (an owner, for their crew) and the admin area (a super
 * admin, for any account). EMS sends no email, so the link is handed over
 * however the two of them already talk — like an invite.
 */
export function ResetLinkDialog({
  person,
  as,
  open,
  onClose,
}: {
  person: { id: string; name: string; email: string }
  as: "owner" | "admin"
  open: boolean
  onClose: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? null : onClose())}>
      <DialogContent
        overlayClassName={emsDialogOverlay}
        className={cn(emsDialogContent, "p-5 sm:max-w-[480px] sm:p-6")}
      >
        {open ? <Body person={person} as={as} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function Body({
  person,
  as,
  onClose,
}: {
  person: { id: string; name: string; email: string }
  as: "owner" | "admin"
  onClose: () => void
}) {
  const create = useCreateResetLink(person.id, as)
  const [link, setLink] = React.useState<string | null>(null)
  const [copied, setCopied] = React.useState(false)

  async function copy() {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      toast.success("Link copied")
    } catch {
      toast.error("Copy failed — select the link and copy it manually")
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="font-heading text-[19px] font-semibold">
          Password reset link
        </DialogTitle>
        <DialogDescription className="text-n-500 text-[13.5px]">
          For {person.name} · {person.email}
        </DialogDescription>
      </DialogHeader>

      {link ? (
        <>
          <p className="text-n-600 m-0 text-[13.5px] leading-relaxed">
            Send this to them yourself. It works once, for 24 hours, and is
            shown only now — only a hash of it is stored. Whoever opens it can
            set this account&rsquo;s password, so send it only to them.
          </p>
          <div className="border-n-300 rounded-md border bg-white p-3">
            <code className="text-n-800 font-mono text-[12.5px] break-all">
              {link}
            </code>
          </div>
        </>
      ) : (
        <p className="text-n-600 m-0 text-[13.5px] leading-relaxed">
          They open the link and choose a new password; every place the
          account is signed in is signed out. Making a new link withdraws any
          earlier one.
        </p>
      )}

      <DialogFooter className="gap-2 sm:gap-2.5">
        {link ? (
          <button
            type="button"
            onClick={copy}
            className="bg-p-500 rounded-md px-4 py-2.5 text-sm font-semibold text-white hover:brightness-[1.06]"
          >
            {copied ? "Copied" : "Copy link"}
          </button>
        ) : (
          <button
            type="button"
            disabled={create.isPending}
            onClick={() => {
              if (create.isPending) return
              create.mutate(undefined, {
                onSuccess: (result) => setLink(result.url),
                onError: (error) => reportMutationError(error),
              })
            }}
            className="bg-p-500 rounded-md px-4 py-2.5 text-sm font-semibold text-white hover:brightness-[1.06] disabled:opacity-60"
          >
            {create.isPending ? "Making it…" : "Make the link"}
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          className="border-n-300 text-n-700 hover:bg-n-100 rounded-md border bg-white px-4 py-2.5 text-sm font-semibold"
        >
          {link ? "Done" : "Cancel"}
        </button>
      </DialogFooter>
    </>
  )
}
