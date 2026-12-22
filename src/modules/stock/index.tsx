import { EmptyState } from "../../core/EmptyState"
import type { AppModule } from "../../core/modules"

export const stock: AppModule = {
  id: "stock",
  name: "Stock",
  description: "Count what you have on hand and see when to reorder.",
  nav: [{ id: "stock", label: "Stock", path: "stock" }],
  routes: [{ path: "stock", element: <EmptyState heading="h1" title="No stock movements yet" /> }],
}
