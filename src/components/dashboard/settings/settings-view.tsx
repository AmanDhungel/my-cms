"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { cn } from "cn";

import { FieldError, FieldLabel, inputClass } from "@/components/auth/field";
import {
  OfficePicker,
  type OfficeValue,
} from "@/components/dashboard/office-picker";
import { ImagePicker } from "@/components/dashboard/image-picker";
import { initialsOf } from "@/components/dashboard/viewer";
import { WeekEditor } from "@/components/dashboard/week-editor";
import {
  DashboardMain,
  PageHeading,
  Panel,
  primaryButtonClass,
  secondaryButtonClass,
} from "@/components/dashboard/ui";
import { ApiRequestError, apiFetch } from "@/lib/api-client";
import { TIME_ZONES } from "@/lib/time";
import {
  clearImage,
  commitImage,
  emptyImage,
  imageSrc,
  type ImageDraft,
} from "@/lib/upload-client";
import { useRevokeOnUnmount, useUnsavedGuard } from "@/lib/use-unsaved-guard";
import {
  CREW_SIZES,
  businessSettingsSchema,
  type BusinessSettingsValues,
} from "@/lib/validations/auth";
import type { BusinessDTO } from "@/models/business";
import type { UserDTO } from "@/models/user";

export function SettingsView({
  business,
  me,
  canEdit,
  stats,
  uploads = true,
  sections,
}: {
  business: BusinessDTO;
  me: UserDTO;
  canEdit: boolean;
  stats: { members: number; pendingInvites: number };
  /** Whether file storage is configured; the logo picker says so when not. */
  uploads?: boolean;
  /** The Sections panel, for the owner or a super admin (dashboard/modules). */
  sections?: React.ReactNode;
}) {
  const router = useRouter();
  const {
    register,
    handleSubmit,
    reset,
    setError,
    setValue,
    control,
    formState: { errors, isDirty },
  } = useForm<BusinessSettingsValues>({
    resolver: zodResolver(businessSettingsSchema),
    defaultValues: {
      name: business.name,
      crewSize: business.crewSize as BusinessSettingsValues["crewSize"],
      timeZone: business.timeZone,
      pan: business.pan ?? "",
      vatRate: business.vatRate,
      week: business.week,
      office: business.office
        ? {
            lat: business.office.lat,
            lng: business.office.lng,
            label: business.office.label ?? undefined,
            radiusM: business.office.radiusM,
            awayRadiusM: business.office.awayRadiusM,
          }
        : null,
    },
  });

  /*
   * The logo is held apart from the form, as a draft: picking one previews it
   * from memory and uploads nothing. It only goes to storage when the form is
   * saved, and the old one is only deleted once the save has landed — so a
   * Discard, a reload or a refused save never costs the logo already there.
   */
  const [savedLogo, setSavedLogo] = React.useState(business.logo?.url ?? null);
  const [logo, setLogo] = React.useState<ImageDraft>(() =>
    emptyImage(business.logo?.url ?? null),
  );
  const [uploading, setUploading] = React.useState(false);
  const savingRef = React.useRef(false);
  const logoChanged = Boolean(logo.file) || logo.url !== savedLogo;
  const dirty = isDirty || logoChanged;

  // Only someone with Save and Discard can have work to lose.
  useUnsavedGuard(canEdit && dirty);
  useRevokeOnUnmount(() => [logo.preview]);

  function discard() {
    clearImage(logo);
    setLogo(emptyImage(savedLogo));
    reset();
  }

  const office = useWatch({ control, name: "office" });
  const week = useWatch({ control, name: "week" });

  const mutation = useMutation({
    mutationFn: (values: BusinessSettingsValues) =>
      apiFetch<{ business: BusinessDTO }>("/api/business", {
        method: "PATCH",
        body: JSON.stringify(values),
      }),
    onSuccess: ({ business: saved }) => {
      reset({
        name: saved.name,
        crewSize: saved.crewSize as BusinessSettingsValues["crewSize"],
        timeZone: saved.timeZone,
        pan: saved.pan ?? "",
        vatRate: saved.vatRate,
        week: saved.week,
        office: saved.office
          ? {
              lat: saved.office.lat,
              lng: saved.office.lng,
              label: saved.office.label ?? undefined,
              radiusM: saved.office.radiusM,
              awayRadiusM: saved.office.awayRadiusM,
            }
          : null,
      });
      setSavedLogo(saved.logo?.url ?? null);
      setLogo((draft) => {
        clearImage(draft);
        return emptyImage(saved.logo?.url ?? null);
      });
      toast.success("Workspace updated");
      router.refresh();
    },
    onError: (error) => {
      if (error instanceof ApiRequestError) {
        for (const [path, messages] of Object.entries(
          error.fieldErrors ?? {},
        )) {
          setError(path as keyof BusinessSettingsValues, {
            message: messages[0],
          });
        }
        toast.error(error.message);
        return;
      }
      toast.error("Could not reach the server");
    },
  });

  /**
   * Save, in the only order that can't lose a picture: upload the new logo,
   * write the record, and let the server delete the old object once the
   * record points elsewhere. If the write is refused after the upload
   * succeeded, the new object is removed again and the old logo stays.
   */
  async function submit(values: BusinessSettingsValues) {
    // The ref, not just the disabled button: two clicks inside one render
    // both see the old `isPending`, and two saves in flight would race each
    // other over which logo to keep.
    if (savingRef.current || mutation.isPending || uploading) return;
    savingRef.current = true;

    let uploaded: string | null = null;
    let url: string | null = logo.url;
    if (logoChanged && logo.file) {
      setUploading(true);
      try {
        url = await commitImage(logo, "logo");
        uploaded = url;
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : "The logo didn't upload",
        );
        savingRef.current = false;
        return;
      } finally {
        setUploading(false);
      }
    }

    const body: BusinessSettingsValues = logoChanged
      ? { ...values, logo: url ? { url } : null }
      : values;

    mutation.mutate(body, {
      onSettled: () => {
        savingRef.current = false;
      },
      onError: () => {
        if (!uploaded) return;
        // Only the object this save created; the saved logo is untouched.
        void fetch("/api/uploads", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ urls: [uploaded] }),
        });
      },
    });
  }

  return (
    <DashboardMain className="max-w-[980px] gap-[22px] pb-16">
      <form onSubmit={(event) => void handleSubmit(submit)(event)}>
        <PageHeading
          eyebrow="Account"
          title="Organization settings"
          subtitle="Applies to every project unless a ticket overrides it."
          actions={
            canEdit ? (
              <>
                {/* Its own page, so it sits outside the save/discard pair. */}
                {/* <Link href="/dashboard/site" className={secondaryButtonClass}>
                  Build your site
                </Link> */}
                <button
                  type="button"
                  onClick={discard}
                  disabled={!dirty || mutation.isPending || uploading}
                  className={secondaryButtonClass}>
                  Discard
                </button>
                <button
                  type="submit"
                  disabled={!dirty || mutation.isPending || uploading}
                  className={primaryButtonClass}>
                  {uploading
                    ? "Uploading logo…"
                    : mutation.isPending
                      ? "Saving…"
                      : "Save changes"}
                </button>
              </>
            ) : null
          }
        />

        <Panel className="mt-[22px] grid gap-6 p-[22px] lg:grid-cols-[210px_1fr]">
          <div className="flex flex-col gap-1.5">
            <h2 className="font-heading m-0 text-base font-semibold">
              Business profile
            </h2>
            <p className="text-n-500 m-0 text-[13px] leading-[1.55]">
              Shown to employees in the app and on exported reports.
            </p>
          </div>

          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3.5">
              {imageSrc(logo) ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={imageSrc(logo) ?? ""}
                  alt=""
                  data-settings-logo
                  className="size-[52px] shrink-0 rounded-xl object-cover"
                />
              ) : (
                <span
                  aria-hidden
                  className="font-heading bg-p-100 text-p-700 flex size-[52px] items-center justify-center rounded-xl text-[17px] font-semibold">
                  {initialsOf(business.name)}
                </span>
              )}
              <span
                data-settings-business-name
                className="text-n-400 font-mono text-[11px] tracking-[0.05em] uppercase">
                {business.name}
              </span>
            </div>

            {canEdit ? (
              <ImagePicker
                label="Logo"
                hint="Shown in the sidebar instead of your initials. Uploaded when you save."
                value={logo}
                onChange={setLogo}
                enabled={uploads}
                ratio="1/1"
                className="max-w-[420px]"
              />
            ) : null}

            <div className="grid gap-3.5 sm:grid-cols-2">
              <label className="flex flex-col gap-[7px]">
                <FieldLabel>Business name</FieldLabel>
                <input
                  disabled={!canEdit}
                  aria-invalid={Boolean(errors.name)}
                  className={cn(inputClass, !canEdit && "bg-n-100 text-n-600")}
                  {...register("name")}
                />
                <FieldError message={errors.name?.message} />
              </label>

              <label className="flex flex-col gap-[7px]">
                <FieldLabel>Crew size</FieldLabel>
                <select
                  disabled={!canEdit}
                  className={cn(
                    inputClass,
                    "cursor-pointer",
                    !canEdit && "bg-n-100 text-n-600",
                  )}
                  {...register("crewSize")}>
                  {CREW_SIZES.map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </select>
                <FieldError message={errors.crewSize?.message} />
              </label>
            </div>

            <label className="flex max-w-[320px] flex-col gap-[7px]">
              <FieldLabel>Time zone</FieldLabel>
              <select
                disabled={!canEdit}
                className={cn(
                  inputClass,
                  "cursor-pointer",
                  !canEdit && "bg-n-100 text-n-600",
                )}
                {...register("timeZone")}>
                {zoneOptions(business.timeZone).map((zone) => (
                  <option key={zone} value={zone}>
                    {zone.replace(/_/g, " ")}
                  </option>
                ))}
              </select>
              <span className="text-n-400 text-[12px]">
                Attendance days and lateness are judged here, not on the server.
              </span>
              <FieldError message={errors.timeZone?.message} />
            </label>
          </div>
        </Panel>

        <Panel className="mt-[22px] grid gap-6 p-[22px] lg:grid-cols-[210px_1fr]">
          <div className="flex flex-col gap-1.5">
            <h2 className="font-heading m-0 text-base font-semibold">
              The standard week
            </h2>
            <p className="text-n-500 m-0 text-[13px] leading-[1.55]">
              What a normal week looks like here. Everyone follows it unless you
              give someone their own on People.
            </p>
          </div>

          <div className="flex flex-col gap-2.5">
            <WeekEditor
              value={week ?? null}
              onChange={(next) => setValue("week", next, { shouldDirty: true })}
              disabled={!canEdit}
            />
            <span className="text-n-400 text-[12px] leading-relaxed">
              A rest day is never counted as an absence, and lateness on a
              working day is judged against that day&rsquo;s hours.
            </span>
          </div>
        </Panel>

        <Panel className="mt-[22px] grid gap-6 p-[22px] lg:grid-cols-[210px_1fr]">
          <div className="flex flex-col gap-1.5">
            <h2 className="font-heading m-0 text-base font-semibold">
              The office
            </h2>
            <p className="text-n-500 m-0 text-[13px] leading-[1.55]">
              Where the day is expected to start. Shifts opened away from it
              have to say why.
            </p>
          </div>

          <div className="flex flex-col gap-2.5">
            <OfficePicker
              value={(office as OfficeValue | null) ?? null}
              onChange={(next) =>
                setValue("office", next, { shouldDirty: true })
              }
              disabled={!canEdit}
            />
            <FieldError message={errors.office?.awayRadiusM?.message} />
          </div>
        </Panel>

        <Panel className="mt-[22px] grid gap-6 p-[22px] lg:grid-cols-[210px_1fr]">
          <div className="flex flex-col gap-1.5">
            <h2 className="font-heading m-0 text-base font-semibold">
              Billing
            </h2>
            <p className="text-n-500 m-0 text-[13px] leading-[1.55]">
              Used on the bills you raise from Sales. A tax invoice has to carry
              your PAN.
            </p>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2">
            <label className="flex flex-col gap-[7px]">
              <FieldLabel>PAN / VAT number</FieldLabel>
              <input
                disabled={!canEdit}
                placeholder="e.g. 601234567"
                aria-invalid={Boolean(errors.pan)}
                className={cn(inputClass, !canEdit && "bg-n-100 text-n-600")}
                {...register("pan")}
              />
              <span className="text-n-400 text-[12px]">
                Leave it empty and bills print without a tax-invoice header.
              </span>
              <FieldError message={errors.pan?.message} />
            </label>

            <label className="flex flex-col gap-[7px]">
              <FieldLabel>VAT rate</FieldLabel>
              <input
                type="number"
                min={0}
                max={100}
                step="0.01"
                inputMode="decimal"
                disabled={!canEdit}
                aria-invalid={Boolean(errors.vatRate)}
                className={cn(inputClass, !canEdit && "bg-n-100 text-n-600")}
                {...register("vatRate")}
              />
              <span className="text-n-400 text-[12px]">
                Percent. Each bill stores the rate it was raised at, so this
                never rewrites an old one.
              </span>
              <FieldError message={errors.vatRate?.message} />
            </label>
          </div>
        </Panel>
      </form>

      <Panel className="grid gap-6 p-[22px] lg:grid-cols-[210px_1fr]">
        <div className="flex flex-col gap-1.5">
          <h2 className="font-heading m-0 text-base font-semibold">
            Joining this workspace
          </h2>
          <p className="text-n-500 m-0 text-[13px] leading-[1.55]">
            There is no open sign-up. This is enforced server side, not just in
            the UI.
          </p>
        </div>

        <div className="flex flex-col gap-3">
          <Row
            label="Members"
            value={`${stats.members}`}
            hint="Every one of them accepted an invite, except the owner who created the workspace."
          />
          <Row
            label="Invites pending"
            value={`${stats.pendingInvites}`}
            hint="Links that have been created but not used yet."
          />
          <Row
            label="Link lifetime"
            value="7 days"
            hint="One use per link. Only a SHA-256 hash of it is stored."
          />
        </div>
      </Panel>

      <Panel className="grid gap-6 p-[22px] lg:grid-cols-[210px_1fr]">
        <div className="flex flex-col gap-1.5">
          <h2 className="font-heading m-0 text-base font-semibold">
            Your account
          </h2>
          <p className="text-n-500 m-0 text-[13px] leading-[1.55]">
            The identity behind everything you approve.
          </p>
        </div>

        <div className="flex flex-col gap-3">
          <Row label="Name" value={me.name} />
          <Row label="Email" value={me.email} hint="This is your sign-in." />
          <Row label="Phone" value={me.phone} />
          <Row label="Role" value={me.role} />
        </div>
      </Panel>

      {sections}
    </DashboardMain>
  );
}

function Row({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="border-n-200 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border bg-white px-[15px] py-3">
      <span className="flex flex-col gap-0.5">
        <span className="text-sm font-semibold">{label}</span>
        {hint ? <span className="text-n-500 text-[12.5px]">{hint}</span> : null}
      </span>
      <span className="text-n-700 font-mono text-[13px] capitalize">
        {value}
      </span>
    </div>
  );
}

/** Keeps a workspace's saved zone selectable even if it isn't in the list. */
function zoneOptions(current: string) {
  return TIME_ZONES.includes(current as (typeof TIME_ZONES)[number])
    ? [...TIME_ZONES]
    : [current, ...TIME_ZONES];
}
