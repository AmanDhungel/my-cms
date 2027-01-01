"use client"

import { signOut } from "next-auth/react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { toast } from "sonner"

import { FieldError, FieldLabel, inputClass } from "@/components/auth/field"
import { ApiRequestError, apiFetch } from "@/lib/api-client"
import {
  changePasswordSchema,
  type ChangePasswordValues,
} from "@/lib/validations/auth"

/**
 * Changing your own password (/api/me/password).
 *
 * The change ends every session the account has — this one included — so
 * success signs out here and lands on the login page with a note saying why,
 * rather than leaving a page whose next request would fail.
 */
export function ChangePasswordForm() {
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ChangePasswordValues>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: "", newPassword: "", confirm: "" },
  })

  async function onSubmit(values: ChangePasswordValues) {
    try {
      await apiFetch<{ ok: true }>("/api/me/password", {
        method: "POST",
        body: JSON.stringify({
          currentPassword: values.currentPassword,
          newPassword: values.newPassword,
        }),
      })
    } catch (error) {
      if (error instanceof ApiRequestError) {
        for (const [path, messages] of Object.entries(error.fieldErrors ?? {})) {
          setError(path as keyof ChangePasswordValues, { message: messages[0] })
        }
        toast.error(error.message)
        return
      }
      toast.error("Could not reach the server")
      return
    }

    toast.success("Password changed — sign in with the new one")
    await signOut({ callbackUrl: "/login?notice=password-changed" })
  }

  return (
    <form
      onSubmit={handleSubmit(onSubmit)}
      className="border-n-200 flex flex-col gap-3.5 rounded-[14px] border bg-white p-[15px] lg:p-6"
    >
      <div className="flex flex-col gap-1">
        <h2 className="font-heading m-0 text-[15.5px] font-semibold">
          Change password
        </h2>
        <p className="text-n-500 m-0 text-[12.5px] leading-relaxed">
          Saving signs this account out everywhere, here included.
        </p>
      </div>

      <label className="flex flex-col gap-[7px]">
        <FieldLabel>Current password</FieldLabel>
        <input
          type="password"
          autoComplete="current-password"
          aria-invalid={Boolean(errors.currentPassword)}
          className={inputClass}
          {...register("currentPassword")}
        />
        <FieldError message={errors.currentPassword?.message} />
      </label>

      <div className="grid gap-3.5 lg:grid-cols-2">
        <label className="flex flex-col gap-[7px]">
          <FieldLabel>New password</FieldLabel>
          <input
            type="password"
            autoComplete="new-password"
            placeholder="At least 10 characters"
            aria-invalid={Boolean(errors.newPassword)}
            className={inputClass}
            {...register("newPassword")}
          />
          <FieldError message={errors.newPassword?.message} />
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
      </div>

      <button
        type="submit"
        disabled={isSubmitting}
        className="bg-p-500 self-start rounded-md px-4 py-2.5 text-[13.5px] font-semibold text-white hover:brightness-[1.06] disabled:opacity-60"
      >
        {isSubmitting ? "Saving…" : "Change password"}
      </button>
    </form>
  )
}
