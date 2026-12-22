import { EmptyState } from "../../core/EmptyState"
import type { AppModule } from "../../core/modules"

export const expenses: AppModule = {
  id: "expenses",
  name: "Expenses",
  description: "Record what you spend and bill it back to clients.",
  nav: [{ id: "expenses", label: "Expenses", path: "expenses" }],
  routes: [{ path: "expenses", element: <EmptyState heading="h1" title="No expenses yet" /> }],
}
