import type { AppModule } from "../../core/modules"
import { CountPage } from "./CountPage"
import { routes as orderRoutes } from "./orders"
import { routes as receiptRoutes } from "./receipts"
import { StockItemPage } from "./StockItemPage"
import { StockPage } from "./StockPage"
import "./stock.css"

export const stock: AppModule = {
  id: "stock",
  name: "Stock",
  description: "Count what you have on hand and see when to reorder.",
  nav: [
    { id: "sales-receipts", label: "Sales receipts", path: "sales-receipts" },
    { id: "stock", label: "Stock", path: "stock", also: ["purchase-orders", "suppliers"] },
  ],
  routes: [
    { path: "stock", element: <StockPage /> },
    { path: "stock/count", element: <CountPage /> },
    { path: "stock/:id", element: <StockItemPage /> },
    ...orderRoutes,
    ...receiptRoutes,
  ],
}
