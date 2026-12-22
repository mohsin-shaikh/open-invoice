import { EmptyState } from "../../core/EmptyState"
import type { AppModule } from "../../core/modules"

export const quotes: AppModule = {
  id: "quotes",
  name: "Quotes",
  description: "Send a price before the work, then turn an accepted quote into an invoice.",
  nav: [{ id: "quotes", label: "Quotes", path: "quotes" }],
  routes: [{ path: "quotes", element: <EmptyState heading="h1" title="No quotes yet" /> }],
}
