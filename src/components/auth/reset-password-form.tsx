"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { signIn } from "next-auth/react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { toast } from "sonner"

import { FieldError, FieldLabel, inputClass } from "@/components/auth/field"
import { ApiRequestError, apiFetch } from "@/lib/api-client"
import type { PendingReset } from "@/lib/auth/password-resets"
import {
  newPasswordSchema,
  type NewPasswordValues,
} from "@/lib/validations/auth"

/** Setting a new password through a one-time link (/reset/[token]). */
export function ResetPasswordForm({
  token,
  reset,
}: {
  token: string
  reset: PendingReset
}) {
  const router = useRouter()
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<NewPasswordValues>({
    resolver: zodResolver(newPasswordSchema),
    defaultValues: { password: "", confirm: "" },
  })

  async function onSubmit(values: NewPasswordValues) {
    let active = true
    try {
      ;({ active } = await apiFetch<{ email: string; active: boolean }>(
        `/api/password-resets/${encodeURIComponent(token)}`,
        { method: "POST", body: JSON.stringify(values) }
      ))
    } catch (error) {
      if (error instanceof ApiRequestError) {
        for (const [path, messages] of Object.entries(error.fieldErrors ?? {})) {
          setError(path as keyof NewPasswordValues, { message: messages[0] })
        }
        toast.error(error.message)
        return
      }
      toast.error("Could not reach the server")
      return
    }

    // Let go by a workspace: the password is set, but only a new invite
    // lets them in — where they will now be able to prove it.
    if (!active) {
      toast.success("Password set. Open your new invite link to join.")
      router.push("/login")
      return
    }

    const result = await signIn("credentials", {
      email: reset.email,
      password: values.password,
      redirect: false,
    })
    if (!result || result.error) {
      toast.success("Password set — log in with it")
      router.push("/login")
      return
    }
    toast.success("Password set")
    router.push("/dashboard")
    router.refresh()
  }

  return (
    <div className="flex w-full max-w-[420px] flex-col gap-[26px]">
      <div className="flex flex-col gap-2">
        <p className="text-p-600 font-mono text-xs tracking-[0.08em] uppercase">
          Password reset
        </p>
        <h1 className="font-heading m-0 text-[30px] font-bold tracking-[-0.015em]">
          Set a new password
        </h1>
        <p className="text-n-600 m-0 text-[14.5px] leading-relaxed">
          For {reset.name}. Every other place this account is signed in is
          signed out when you save.
        </p>
      </div>

      <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
        <label className="flex flex-col gap-[7px]">
          <FieldLabel>Work email</FieldLabel>
          <input
            readOnly
            value={reset.email}
            autoComplete="username"
            className={`${inputClass} text-n-600 bg-n-100`}
          />
        </label>

        <label className="flex flex-col gap-[7px]">
          <FieldLabel>New password</FieldLabel>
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

        <label className="flex flex-col gap-[7px]">
          <FieldLabel>Type it again</FieldLabel>
          <input
            type="password"
            autoComplete="new-password"
            aria-invalid={Boolean(errors.confirm)}
            className={inputClass}
            {...register("confirm")}
          />
          <FieldError message={errors.confirm?.message} />
        </label>

        <button
          type="submit"
          disabled={isSubmitting}
          className="bg-p-500 mt-1 rounded-md px-5 py-3.5 text-[15px] font-semibold text-white shadow-[0_4px_14px_rgba(14,124,123,0.22)] transition-[transform,filter] hover:-translate-y-px hover:brightness-[1.06] disabled:opacity-60"
        >
          Save the new password
        </button>
      </form>

      <Link href="/login" className="text-n-500 text-[13.5px]">
        ← Back to log in
      </Link>
    </div>
  )
}
