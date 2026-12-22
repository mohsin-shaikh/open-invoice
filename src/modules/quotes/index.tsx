import { EditQuotePage, NewQuotePage } from "../../core/invoices/EditorPage"
import { PrintPage } from "../../core/invoices/PrintPage"
import type { AppModule } from "../../core/modules"
import { QuotePage } from "./QuotePage"
import { QuoteSettings } from "./QuoteSettings"
import { QuotesPage } from "./QuotesPage"
import "../../core/invoices/invoices.css"
import "../../core/payments/payments.css"
import "./quotes.css"

export const quotes: AppModule = {
  id: "quotes",
  name: "Quotes",
  description: "Send a price before the work, then turn an accepted quote into an invoice.",
  nav: [{ id: "quotes", label: "Quotes", path: "quotes" }],
  routes: [
    {
      path: "quotes",
      children: [
        { index: true, element: <QuotesPage /> },
        { path: "new", element: <NewQuotePage /> },
        { path: ":id", element: <QuotePage /> },
        { path: ":id/edit", element: <EditQuotePage /> },
        { path: ":id/print", element: <PrintPage type="quote" /> },
      ],
    },
  ],
  settings: QuoteSettings,
}
