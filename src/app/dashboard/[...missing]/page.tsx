import { notFound } from "next/navigation"

/**
 * Any /dashboard address no page answers. Without this the root not-found
 * would draw it outside the shell; calling notFound() here keeps the
 * sidebar, and the dashboard's own not-found page, around it.
 */
export default function MissingDashboardPage() {
  notFound()
}
