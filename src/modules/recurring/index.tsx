import { EmptyState } from "../../core/EmptyState"
import type { AppModule } from "../../core/modules"

export const recurring: AppModule = {
  id: "recurring",
  name: "Recurring",
  description: "Make the same invoice on a schedule.",
  nav: [{ id: "recurring", label: "Recurring", path: "recurring" }],
  routes: [{ path: "recurring", element: <EmptyState heading="h1" title="No recurring invoices yet" /> }],
}
