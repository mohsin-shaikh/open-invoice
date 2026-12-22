import { EmptyState } from "../../core/EmptyState"
import type { AppModule } from "../../core/modules"

export const time: AppModule = {
  id: "time",
  name: "Time",
  description: "Track hours on projects and bill them.",
  nav: [{ id: "time", label: "Time", path: "time" }],
  routes: [{ path: "time", element: <EmptyState heading="h1" title="No time entries yet" /> }],
}
