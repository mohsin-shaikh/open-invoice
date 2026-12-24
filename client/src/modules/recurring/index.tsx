import type { AppModule } from "../../core/modules"
import { RecurringPage } from "./RecurringPage"
import { EditSchedulePage, NewSchedulePage } from "./ScheduleFormPage"
import { SchedulePage } from "./SchedulePage"
import "./recurring.css"

export const recurring: AppModule = {
  id: "recurring",
  name: "Recurring",
  description: "Make draft invoices on a schedule, for you to check and issue.",
  nav: [{ id: "recurring", label: "Recurring", path: "recurring" }],
  routes: [
    { path: "recurring", element: <RecurringPage /> },
    { path: "recurring/new", element: <NewSchedulePage /> },
    { path: "recurring/:id", element: <SchedulePage /> },
    { path: "recurring/:id/edit", element: <EditSchedulePage /> },
  ],
}
