"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { getSession, signIn } from "next-auth/react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { toast } from "sonner"

import { FieldError, FieldLabel, inputClass } from "@/components/auth/field"
import { loginSchema, type LoginValues } from "@/lib/validations/auth"

export function LoginForm({
  callbackUrl,
  notice,
}: {
  /** A same-site path to go back to, already checked by the page. */
  callbackUrl?: string | null
  /** Why they are here, e.g. after a password change. */
  notice?: string
}) {
  const router = useRouter()
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "", remember: false },
  })

  async function onSubmit(values: LoginValues) {
    const result = await signIn("credentials", {
      email: values.email,
      password: values.password,
      redirect: false,
    })

    if (!result || result.error) {
      // Deliberately vague: never confirm whether the address is registered.
      // Too many attempts is the one other answer, with the wait it carries.
      const message =
        result?.error === "RateLimited" && result.code
          ? result.code
          : "Email or password is incorrect"
      setError("password", { message })
      toast.error(message)
      return
    }

    // Back to where they were going, when the sign-in gate sent them here.
    // Otherwise an account that is both an owner and a super admin gets to
    // choose; everyone else goes straight to the shell their role picks.
    if (callbackUrl) {
      router.push(callbackUrl)
    } else {
      const session = await getSession()
      router.push(session?.user?.superAdmin ? "/choose" : "/dashboard")
    }
    router.refresh()
  }

  return (
    <div className="flex w-full max-w-[400px] flex-col gap-[26px]">
      <div className="flex flex-col gap-2">
        <p className="text-p-600 font-mono text-xs tracking-[0.08em] uppercase">
          Sign in
        </p>
        <h1 className="font-heading text-[30px] font-bold tracking-[-0.015em]">
          Log in to your workspace
        </h1>
      </div>

      {notice ? (
        <p
          role="status"
          className="border-p-200 bg-p-100 text-p-700 m-0 rounded-md border px-3.5 py-2.5 text-[13.5px] leading-relaxed"
        >
          {notice}
        </p>
      ) : null}

      <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
        <label className="flex flex-col gap-[7px]">
          <FieldLabel>Work email</FieldLabel>
          <input
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            aria-invalid={Boolean(errors.email)}
            className={inputClass}
            {...register("email")}
          />
          <FieldError message={errors.email?.message} />
        </label>

        <label className="flex flex-col gap-[7px]">
          <FieldLabel>Password</FieldLabel>
          <input
            type="password"
            autoComplete="current-password"
            placeholder="••••••••"
            aria-invalid={Boolean(errors.password)}
            className={inputClass}
            {...register("password")}
          />
          <FieldError message={errors.password?.message} />
        </label>

        <div className="flex items-center justify-between gap-3">
          <label className="text-n-600 flex cursor-pointer items-center gap-2 text-[13.5px]">
            <input
              type="checkbox"
              className="accent-p-500 size-[15px]"
              {...register("remember")}
            />
            Keep me signed in
          </label>
          <Link href="/forgot" className="text-[13.5px] font-medium">
            Forgot password?
          </Link>
        </div>

        <button
          type="submit"
          disabled={isSubmitting}
          className="bg-p-500 mt-1 rounded-md px-5 py-3.5 text-[15px] font-semibold text-white shadow-[0_4px_14px_rgba(14,124,123,0.22)] transition-[transform,filter] hover:-translate-y-px hover:brightness-[1.06] disabled:opacity-60"
        >
          Log in
        </button>
      </form>

      <div className="flex items-center gap-3">
        <span className="bg-n-200 h-px flex-1" />
        <span className="text-n-400 font-mono text-[11px] tracking-[0.06em]">
          OR
        </span>
        <span className="bg-n-200 h-px flex-1" />
      </div>

      <button
        type="button"
        onClick={() =>
          toast.info("Open the join link your workspace owner sent you.")
        }
        className="border-n-300 text-p-700 hover:bg-n-100 rounded-md border bg-white px-5 py-3 text-[14.5px] font-semibold transition-colors"
      >
        Continue with an invite link
      </button>

      <div className="border-n-300 flex flex-col gap-2.5 border-t border-dashed pt-1.5">
        <p className="text-n-600 text-sm">
          New here?{" "}
          <Link href="/signup" className="font-semibold">
            Create a workspace
          </Link>
        </p>
        <Link href="/" className="text-n-500 text-[13.5px]">
          ← Back to site
        </Link>
      </div>
    </div>
  )
}
