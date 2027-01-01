"use client"

import * as React from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"

import { FieldError, FieldLabel, inputClass } from "@/components/auth/field"
import { ApiRequestError, apiFetch } from "@/lib/api-client"

const forgotSchema = z.object({ email: z.email("Enter a valid email") })
type ForgotValues = z.infer<typeof forgotSchema>

/** "Email me a reset link" (/forgot → POST /api/password-resets/request). */
export function ForgotPasswordForm() {
  const [sent, setSent] = React.useState<string | null>(null)
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ForgotValues>({
    resolver: zodResolver(forgotSchema),
    defaultValues: { email: "" },
  })

  async function onSubmit(values: ForgotValues) {
    try {
      const { message } = await apiFetch<{ message: string }>(
        "/api/password-resets/request",
        { method: "POST", body: JSON.stringify(values) }
      )
      setSent(message)
    } catch (error) {
      setError("email", {
        message:
          error instanceof ApiRequestError
            ? error.message
            : "Could not reach the server. Try again.",
      })
    }
  }

  if (sent) {
    return (
      <div
        role="status"
        className="border-p-200 bg-p-50 text-n-800 rounded-[10px] border px-4 py-3 text-[14px] leading-relaxed"
      >
        {sent} Check your inbox, and your spam folder if it doesn&rsquo;t turn
        up in a few minutes.
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-4">
      <label className="flex flex-col gap-2">
        <FieldLabel>Your email</FieldLabel>
        <input
          type="email"
          autoComplete="email"
          autoFocus
          aria-invalid={Boolean(errors.email)}
          className={inputClass}
          {...register("email")}
        />
        <FieldError message={errors.email?.message} />
      </label>
      <button
        type="submit"
        disabled={isSubmitting}
        className="bg-p-500 self-start rounded-md px-4 py-2.5 text-sm font-semibold text-white hover:brightness-[1.06] disabled:opacity-60"
      >
        {isSubmitting ? "Sending…" : "Email me a reset link"}
      </button>
    </form>
  )
}
