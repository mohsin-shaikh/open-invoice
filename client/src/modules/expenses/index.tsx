import type { AppModule } from "../../core/modules"
import { EditExpensePage, NewExpensePage } from "./ExpenseFormPage"
import { ExpenseSettings } from "./ExpenseSettings"
import { ExpensesPage } from "./ExpensesPage"
import "./expenses.css"

export const expenses: AppModule = {
  id: "expenses",
  name: "Expenses",
  description: "Record what you spend and bill it back to clients.",
  nav: [{ id: "expenses", label: "Expenses", path: "expenses" }],
  routes: [
    { path: "expenses", element: <ExpensesPage /> },
    { path: "expenses/new", element: <NewExpensePage /> },
    { path: "expenses/:id", element: <EditExpensePage /> },
  ],
  settings: ExpenseSettings,
}
