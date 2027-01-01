"use client"

import { useRouter } from "next/navigation"
import Link from "next/link"
import { signIn } from "next-auth/react"
import { useForm, type Resolver } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { toast } from "sonner"

import { FieldError, FieldLabel, inputClass } from "@/components/auth/field"
import { ApiRequestError, apiFetch } from "@/lib/api-client"
import type { PendingInvite } from "@/lib/auth/invites"
import {
  acceptInviteSchema,
  adoptInviteSchema,
  type AcceptInviteValues,
  type AdoptInviteValues,
} from "@/lib/validations/auth"
import type { UserDTO } from "@/models/user"

/**
 * Both kinds of joining share one shape: a new account chooses a password,
 * an address that already has an account proves the one it uses (the
 * server checks it and keeps it).
 */
type JoinValues = {
  password?: string
  currentPassword?: string
  terms: boolean
}

export function JoinForm({
  token,
  invite,
}: {
  token: string
  invite: PendingInvite
}) {
  const router = useRouter()
  const existing = invite.hasAccount
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<JoinValues>({
    // Each schema checks its own half of the shared shape.
    resolver: (existing
      ? zodResolver(adoptInviteSchema)
      : zodResolver(acceptInviteSchema)) as unknown as Resolver<JoinValues>,
    defaultValues: existing
      ? { currentPassword: "", terms: false }
      : { password: "", terms: false },
  })

  async function onSubmit(values: JoinValues) {
    const payload: AcceptInviteValues | AdoptInviteValues = existing
      ? { currentPassword: values.currentPassword ?? "", terms: values.terms }
      : { password: values.password ?? "", terms: values.terms }

    try {
      await apiFetch<{ user: UserDTO }>(`/api/invites/${token}/accept`, {
        method: "POST",
        body: JSON.stringify(payload),
      })
    } catch (error) {
      if (error instanceof ApiRequestError) {
        for (const [path, messages] of Object.entries(error.fieldErrors ?? {})) {
          setError(path as keyof JoinValues, { message: messages[0] })
        }
        toast.error(error.message)
        return
      }
      toast.error("Could not reach the server")
      return
    }

    // Signed in with the password just set — or, for an existing account,
    // the one just proven.
    const result = await signIn("credentials", {
      email: invite.email,
      password: existing ? values.currentPassword : values.password,
      redirect: false,
    })

    if (result?.error) {
      toast.error(existing ? "You're on the crew — log in to continue" : "Account created — log in to continue")
      router.push("/login")
      return
    }

    router.push("/dashboard")
    router.refresh()
  }

  return (
    <div className="flex w-full max-w-[420px] flex-col gap-[26px]">
      <div className="flex flex-col gap-2">
        <p className="text-p-600 font-mono text-xs tracking-[0.08em] uppercase">
          Invite · {invite.role}
        </p>
        <h1 className="font-heading text-[30px] font-bold tracking-[-0.015em]">
          Join {invite.businessName}
        </h1>
        <p className="text-n-600 text-[14.5px] leading-relaxed">
          {existing
            ? "This address already has an EMS account. Enter the password it uses and you’re on the crew"
            : "Set a password and you’re on the crew"}
          . Shift {invite.shift}.
        </p>
      </div>

      {invite.message ? (
        <p className="border-a-400 bg-a-50 text-a-900 rounded-md border-l-2 px-4 py-3 text-[13.5px] leading-[1.6]">
          {invite.message}
        </p>
      ) : null}

      <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
        <label className="flex flex-col gap-[7px]">
          <FieldLabel>Name</FieldLabel>
          <input
            readOnly
            value={invite.name}
            className={`${inputClass} text-n-600 bg-n-100`}
          />
        </label>

        <label className="flex flex-col gap-[7px]">
          <FieldLabel>Work email</FieldLabel>
          <input
            readOnly
            value={invite.email}
            className={`${inputClass} text-n-600 bg-n-100`}
          />
        </label>

        {existing ? (
          <label className="flex flex-col gap-[7px]">
            <FieldLabel>Your current password</FieldLabel>
            <input
              type="password"
              autoComplete="current-password"
              placeholder="The one you already sign in with"
              aria-invalid={Boolean(errors.currentPassword)}
              className={inputClass}
              {...register("currentPassword")}
            />
            <FieldError message={errors.currentPassword?.message} />
            <span className="text-n-500 text-[12px] leading-relaxed">
              Forgotten it? Ask whoever sent this invite to get you a password
              reset link from the platform&rsquo;s administrator.
            </span>
          </label>
        ) : (
          <label className="flex flex-col gap-[7px]">
            <FieldLabel>Choose a password</FieldLabel>
            <input
              type="password"
              autoComplete="new-password"
              placeholder="At least 10 characters"
              aria-invalid={Boolean(errors.password)}
              className={inputClass}
              {...register("password")}
            />
            <FieldError message={errors.password?.message} />
          </label>
        )}

        <label className="text-n-600 flex cursor-pointer items-start gap-2.5 text-[13px] leading-[1.55]">
          <input
            type="checkbox"
            className="accent-p-500 mt-0.5 size-[15px]"
            {...register("terms")}
          />
          I agree to the terms and to my location being recorded when I check in
          to a ticket.
        </label>
        <FieldError message={errors.terms?.message} />

        <button
          type="submit"
          disabled={isSubmitting}
          className="bg-p-500 mt-1 rounded-md px-5 py-3.5 text-[15px] font-semibold text-white shadow-[0_4px_14px_rgba(14,124,123,0.22)] transition-[transform,filter] hover:-translate-y-px hover:brightness-[1.06] disabled:opacity-60"
        >
          Join the crew
        </button>
      </form>

      <div className="border-n-300 flex flex-col gap-2.5 border-t border-dashed pt-1.5">
        <p className="text-n-600 text-sm">
          Wrong person?{" "}
          <Link href="/" className="font-semibold">
            Back to site
          </Link>
        </p>
      </div>
    </div>
  )
}
