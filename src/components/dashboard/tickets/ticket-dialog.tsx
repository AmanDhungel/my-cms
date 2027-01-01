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
import { FieldError, FieldLabel, inputClass } from "@/components/auth/field"
import { MapPicker, type Pin } from "@/components/dashboard/map-picker"
import { ProjectDialog } from "@/components/dashboard/projects/project-dialog"
import { Skeleton } from "@/components/ui/skeleton"
import {
  reportMutationError,
  useCreateTicket,
  usePeople,
  useProjects,
  useUpdateTicket,
} from "@/lib/queries"
import { loadWorkSchemas } from "@/lib/lazy-schemas"
import { useUnsavedGuard } from "@/lib/use-unsaved-guard"
import { DEFAULT_RADIUS_M, TICKET_PRIORITIES } from "@/lib/work-constants"
import type { TicketDTO } from "@/models/ticket"

type Errors = Partial<Record<string, string>>

const DISCARD = "Discard your changes to this ticket?"

/** Pass `ticket` to edit it; leave it out to assign a new one. */
export function TicketDialog({
  open,
  onClose,
  onSaved,
  ticket,
  projectId,
}: {
  open: boolean
  onClose: () => void
  /**
   * Fires only on a successful save, so a caller rendering server data can
   * refresh it. Cancelling doesn't call this.
   */
  onSaved?: () => void
  ticket?: TicketDTO
  /** Preselects the project when opened from inside one. */
  projectId?: string
}) {
  const editing = Boolean(ticket)
  /*
   * Escape and a click outside close the dialog without going through the
   * body's own Cancel button, so the body lends the dialog its check: with
   * unsaved changes, closing asks first.
   */
  const mayCloseRef = React.useRef<() => boolean>(() => true)

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && mayCloseRef.current()) onClose()
      }}
    >
      <DialogContent
        overlayClassName={emsDialogOverlay}
        className={cn(emsDialogContent, "sm:max-w-[640px] p-5 sm:p-6")}
      >
        <DialogHeader>
          <DialogTitle className="font-heading text-[19px] font-semibold">
            {editing ? "Edit ticket" : "New ticket"}
          </DialogTitle>
          <DialogDescription className="text-n-500 text-[13.5px]">
            Pin where the work is; the assignee checks in from inside that area.
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so each visit starts from the ticket as it
            stands rather than from whatever was typed last time. */}
        {open ? (
          <Body
            onClose={onClose}
            onSaved={onSaved}
            ticket={ticket}
            projectId={projectId}
            mayCloseRef={mayCloseRef}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function Body({
  onClose,
  onSaved,
  ticket,
  projectId,
  mayCloseRef,
}: {
  onClose: () => void
  onSaved?: () => void
  ticket?: TicketDTO
  projectId?: string
  mayCloseRef: React.RefObject<() => boolean>
}) {
  // What the form opened with, kept so "changed" means changed from that.
  const [initial] = React.useState(() => blank(ticket, projectId))
  const [form, setForm] = React.useState(initial)
  const [pin, setPin] = React.useState<Pin | null>(
    ticket ? { lat: ticket.lat, lng: ticket.lng } : null
  )

  const dirty =
    JSON.stringify(form) !== JSON.stringify(initial) ||
    (pin?.lat ?? null) !== (ticket?.lat ?? null) ||
    (pin?.lng ?? null) !== (ticket?.lng ?? null)

  useUnsavedGuard(dirty, DISCARD)

  function requestClose() {
    return !dirty || window.confirm(DISCARD)
  }

  React.useEffect(() => {
    mayCloseRef.current = requestClose
  })
  const [errors, setErrors] = React.useState<Errors>({})
  const [projectDialogOpen, setProjectDialogOpen] = React.useState(false)

  const people = usePeople()
  const projects = useProjects("active")
  const create = useCreateTicket()
  const update = useUpdateTicket(ticket?.id ?? "")
  const mutation = ticket ? update : create
  // Zod comes with the form, not the page (lib/lazy-schemas.ts).
  React.useEffect(() => {
    void loadWorkSchemas().catch(() => {})
  }, [])
  const checking = React.useRef(false)

  const assignable = (people.data?.members ?? []).filter(
    (member) => member.role !== "owner"
  )
  const projectList = projects.data?.projects ?? []
  const noProjects = !projects.isPending && projectList.length === 0

  function set<K extends keyof ReturnType<typeof blank>>(
    key: K,
    value: ReturnType<typeof blank>[K]
  ) {
    setForm((prev) => ({ ...prev, [key]: value }))
    setErrors((prev) => ({ ...prev, [key]: undefined }))
  }

  function toggleAssignee(id: string) {
    setForm((prev) => ({
      ...prev,
      assigneeIds: prev.assigneeIds.includes(id)
        ? prev.assigneeIds.filter((entry) => entry !== id)
        : [...prev.assigneeIds, id],
    }))
    setErrors((prev) => ({ ...prev, assigneeIds: undefined }))
  }

  /** Picking a project fills the site in, unless one has been typed already. */
  function chooseProject(id: string) {
    set("projectId", id)
    const project = projectList.find((entry) => entry.id === id)
    if (project?.site && !form.site) set("site", project.site)
  }

  const handlePin = React.useCallback((next: Pin) => {
    setPin(next)
    setErrors((prev) => ({ ...prev, lat: undefined, lng: undefined }))
  }, [])

  const radiusM = Number(form.radiusM) || DEFAULT_RADIUS_M

  async function submit() {
    if (mutation.isPending) return

    if (!pin) {
      setErrors((prev) => ({ ...prev, lat: "Drop a marker on the map" }))
      return
    }

    if (checking.current) return
    checking.current = true
    let schemas: Awaited<ReturnType<typeof loadWorkSchemas>>
    try {
      schemas = await loadWorkSchemas()
    } catch {
      toast.error("That form didn't finish loading. Check your connection and try again.")
      return
    } finally {
      checking.current = false
    }
    const { ticketSchema } = schemas
    const parsed = ticketSchema.safeParse({
      ...form,
      lat: pin.lat,
      lng: pin.lng,
      startAt: toIso(form.startAt),
      endAt: toIso(form.endAt),
    })

    if (!parsed.success) {
      const next: Errors = {}
      for (const issue of parsed.error.issues) {
        next[issue.path.join(".") || "root"] ??= issue.message
      }
      setErrors(next)
      return
    }

    mutation.mutate(parsed.data, {
      onSuccess: () => {
        toast.success(ticket ? "Ticket updated" : "Ticket assigned")
        onSaved?.()
        onClose()
      },
      onError: (error) =>
        reportMutationError(error, (path, message) =>
          setErrors((prev) => ({ ...prev, [path]: message }))
        ),
    })
  }

  return (
    <>
      <div className="flex max-h-[62vh] flex-col gap-3.5 overflow-auto pr-0.5">
        <label className="flex flex-col gap-[7px]">
          <FieldLabel>Ticket title</FieldLabel>
          <input
            value={form.title}
            onChange={(event) => set("title", event.target.value)}
            placeholder="Warehouse restock — Bay 3"
            aria-invalid={Boolean(errors.title)}
            className={inputClass}
          />
          <FieldError message={errors.title} />
        </label>

        <div className="flex flex-col gap-[7px]">
          <div className="flex items-center justify-between gap-3">
            <FieldLabel>Project</FieldLabel>
            <button
              type="button"
              onClick={() => setProjectDialogOpen(true)}
              className="text-p-600 text-[12.5px] font-semibold"
            >
              + New project
            </button>
          </div>

          {projects.isPending ? (
            <Skeleton className="h-11 w-full rounded-md" />
          ) : noProjects ? (
            <div className="border-a-400 bg-a-50 flex flex-col items-start gap-2.5 rounded-md border p-3.5">
              <p className="text-a-900 m-0 text-[13px] leading-relaxed">
                There are no projects yet, and every ticket belongs to one. Create
                the first one and it will be selected here.
              </p>
              <button
                type="button"
                onClick={() => setProjectDialogOpen(true)}
                className="bg-a-400 text-a-900 rounded-md px-3 py-2 text-[13px] font-semibold hover:brightness-[1.06]"
              >
                Add a project
              </button>
            </div>
          ) : (
            <select
              value={form.projectId}
              onChange={(event) => chooseProject(event.target.value)}
              aria-invalid={Boolean(errors.projectId)}
              className={cn(inputClass, "cursor-pointer")}
            >
              <option value="">Pick a project</option>
              {projectList.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          )}
          <FieldError message={errors.projectId} />
        </div>

        <label className="flex flex-col gap-[7px]">
          <FieldLabel>Description</FieldLabel>
          <textarea
            value={form.description}
            onChange={(event) => set("description", event.target.value)}
            placeholder="Anything they need before arriving"
            className={cn(inputClass, "min-h-[72px] resize-y")}
          />
          <FieldError message={errors.description} />
        </label>

        <div className="grid gap-3.5 sm:grid-cols-2">
          <div className="flex flex-col gap-[7px]">
            <div className="flex items-center justify-between gap-3">
              <FieldLabel>Assign to</FieldLabel>
              <span className="text-n-400 font-mono text-[11px]">
                {form.assigneeIds.length} selected
              </span>
            </div>

            {people.isPending ? (
              <Skeleton className="h-24 w-full rounded-md" />
            ) : assignable.length === 0 ? (
              <span className="text-a-700 text-[12px]">
                Nobody to assign yet — invite someone from People first.
              </span>
            ) : (
              <div className="border-n-300 max-h-[132px] overflow-auto rounded-md border bg-white">
                {assignable.map((member) => {
                  const picked = form.assigneeIds.includes(member.id)
                  return (
                    <label
                      key={member.id}
                      className={cn(
                        "border-n-200/70 flex cursor-pointer items-center gap-2.5 border-b px-3 py-2 text-[13.5px] last:border-b-0",
                        picked ? "bg-p-50" : "hover:bg-n-100"
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={picked}
                        onChange={() => toggleAssignee(member.id)}
                        className="accent-p-500 size-[15px]"
                      />
                      <span className="truncate">{member.name}</span>
                      <span className="text-n-400 ml-auto text-[11.5px]">
                        {member.role}
                      </span>
                    </label>
                  )
                })}
              </div>
            )}
            <FieldError message={errors.assigneeIds} />
          </div>

          <label className="flex flex-col gap-[7px]">
            <FieldLabel>Priority</FieldLabel>
            <select
              value={form.priority}
              onChange={(event) =>
                set("priority", event.target.value as typeof form.priority)
              }
              className={cn(inputClass, "cursor-pointer capitalize")}
            >
              {TICKET_PRIORITIES.map((priority) => (
                <option key={priority} value={priority}>
                  {priority}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid gap-3.5 sm:grid-cols-2">
          <label className="flex flex-col gap-[7px]">
            <FieldLabel>Starts</FieldLabel>
            <input
              type="datetime-local"
              value={form.startAt}
              onChange={(event) => set("startAt", event.target.value)}
              aria-invalid={Boolean(errors.startAt)}
              className={inputClass}
            />
            <FieldError message={errors.startAt} />
          </label>
          <label className="flex flex-col gap-[7px]">
            <FieldLabel>Ends</FieldLabel>
            <input
              type="datetime-local"
              value={form.endAt}
              onChange={(event) => set("endAt", event.target.value)}
              aria-invalid={Boolean(errors.endAt)}
              className={inputClass}
            />
            <FieldError message={errors.endAt} />
          </label>
        </div>

        <div className="grid gap-3.5 sm:grid-cols-[1fr_140px]">
          <label className="flex flex-col gap-[7px]">
            <FieldLabel>Site</FieldLabel>
            <input
              value={form.site}
              onChange={(event) => set("site", event.target.value)}
              placeholder="Balaju Industrial Area"
              aria-invalid={Boolean(errors.site)}
              className={inputClass}
            />
            <FieldError message={errors.site} />
          </label>
          <label className="flex flex-col gap-[7px]">
            <FieldLabel>Radius (m)</FieldLabel>
            <input
              inputMode="numeric"
              value={form.radiusM}
              onChange={(event) => set("radiusM", event.target.value)}
              aria-invalid={Boolean(errors.radiusM)}
              className={cn(inputClass, "font-mono")}
            />
            <FieldError message={errors.radiusM} />
          </label>
        </div>

        <div className="flex flex-col gap-[7px]">
          <FieldLabel>Where is it?</FieldLabel>
          <MapPicker value={pin} radiusM={radiusM} onChange={handlePin} />
          <FieldError message={errors.lat ?? errors.lng} />
        </div>
      </div>

      <DialogFooter className="gap-2 sm:gap-2.5">
        <button
          type="button"
          onClick={() => {
            if (requestClose()) onClose()
          }}
          className="border-n-300 text-n-700 hover:bg-n-100 rounded-md border bg-white px-4 py-2.5 text-sm font-semibold"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void submit()}
          disabled={mutation.isPending}
          className="bg-p-500 rounded-md px-[18px] py-2.5 text-sm font-semibold text-white hover:brightness-[1.06] disabled:opacity-60"
        >
          {mutation.isPending
            ? ticket
              ? "Saving…"
              : "Assigning…"
            : ticket
              ? "Save changes"
              : "Assign ticket"}
        </button>
      </DialogFooter>

      {/* Nested, so making a project mid-form doesn't lose what's typed. */}
      <ProjectDialog
        open={projectDialogOpen}
        onClose={() => setProjectDialogOpen(false)}
        onCreated={(project) => {
          // Functional, so it reads whatever is in the form right now rather
          // than what it held when this callback was created.
          setForm((prev) => ({
            ...prev,
            projectId: project.id,
            site: prev.site || project.site || "",
          }))
          setErrors((prev) => ({
            ...prev,
            projectId: undefined,
            site: undefined,
          }))
        }}
      />
    </>
  )
}

function blank(ticket?: TicketDTO, fallbackProjectId?: string) {
  return {
    title: ticket?.title ?? "",
    description: ticket?.description ?? "",
    projectId: ticket?.project?.id ?? fallbackProjectId ?? "",
    site: ticket?.site ?? "",
    radiusM: String(ticket?.radiusM ?? DEFAULT_RADIUS_M),
    startAt: toLocal(ticket?.startAt),
    endAt: toLocal(ticket?.endAt),
    assigneeIds: (ticket?.assignees ?? []).map((member) => member.id),
    priority: (ticket?.priority ?? "normal") as (typeof TICKET_PRIORITIES)[number],
  }
}

/** The inverse of `toIso`: an instant back into the input's wall clock. */
function toLocal(iso?: string) {
  if (!iso) return ""
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ""
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`
}

/** `datetime-local` gives a wall-clock string; the API takes an instant. */
function toIso(local: string) {
  if (!local) return ""
  const parsed = new Date(local)
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString()
}
