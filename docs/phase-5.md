# Phase 5 contract

Stock, a module: products counted, purchase orders received, and sales receipts for goods paid for on the spot. The
plan: [app-plan.md](app-plan.md). What it builds on: [phase-0.md](phase-0.md) to [phase-4.md](phase-4.md); their rules
still hold.

A "tracked" item is a product with `tracks_stock`.

## Stock: rules

1. **On hand is the sum of an item's movements**, never a stored number. Movements are only ever added.
2. **Every movement names its cause:**

   | Reason | Quantity | Its cause |
   | --- | --- | --- |
   | `sale` | minus | a line of an issued invoice or sales receipt, once per line |
   | `return` | plus | a line of an issued credit note, once per line |
   | `receipt` | plus | a line of an issued purchase order |
   | `count` | any, zero too | a count: what was counted less what was expected |
   | `adjustment` | not zero | a note, which is required |
   | `void` | the exact opposite | the movement it takes back (`reverses_movement_id`), once, with the same line and cost |

3. Triggers enforce that table, and that a movement's item is its line's item, so raw SQL can't get round it.
4. **Issuing** an invoice or sales receipt takes its tracked lines out in the same write. Drafts and quotes take
   nothing. **Voiding** takes back whatever movements the document has, no more: an invoice issued before its item was
   tracked puts nothing back.
5. This follows the item, not the module: with Stock off, tracked items keep moving, silently, so turning it back on finds
   the right numbers. Warnings and screens show only while it's on.
6. **Selling more than is on hand is allowed**, with a warning when issuing, since a shop can sell before it has
   recorded a delivery. On hand can go below zero and says so.
7. A tracked line's quantity has at most 9 whole digits and 6 decimals, checked when issuing. A zero quantity moves nothing.
8. **Counting** sends what was expected with what was counted. If on hand has changed since the page showed it, that
   item's count is refused and says what it is now: otherwise a sale made while counting would be undone.
9. Counts, adjustments and received deliveries can be undone, which adds a `void` movement. Sales and returns are
   undone only by voiding their document.
10. An invoice for part of a quote has no items on its lines, so it moves no stock. Where the quote has tracked items, the
    dialog says so.

## Cost: rules

1. Costs are decimal text in the business's currency. `average_cost` is a **moving average**, worked out from an item's
   movements in order, never stored: goods coming in at a cost are averaged with what's on hand; what goes out leaves the
   average alone. With nothing or less on hand, the average becomes the incoming cost. Rounded to 6 decimals, half up.
2. It starts at the item's own cost, if any. Goods coming in without a cost come in at the average. With neither, the
   average is unknown (null), never zero.
3. A movement stores its `unit_cost` then: a sale the average, for profit by item later; a `void` that of the movement it
   takes back; a return the cost it was sold at, else the average.
4. Taking a delivery back takes its value out too, and never leaves the average below zero.
5. Value is on hand × average, rounded once. Below zero on hand, it's zero.
6. The app doesn't say which method suits a tax return. That's for the accountant, and the screen says so once.

## Purchase orders: rules

1. A purchase order is a document whose party is a supplier. Its prices are costs, and start from the item's cost when the
   order is in the business's currency. It starts with no tax, and without the invoice's notes and terms. `due_date` is "Deliver by".
2. Issuing orders it. It takes no stock and records no expense.
3. **Receiving** takes any part of any tracked line, more than ordered too. The cost of one is the line's net amount
   over its quantity (after discounts, before tax and shipping), which the person can change. In another currency it
   starts empty, and the person enters what it cost in the business's.
4. Partly received and received come from the movements (`received_lines`). Lines that aren't tracked can't be
   received; an order with only those is closed when it's done.
5. **Close** says the rest isn't coming. **Void** is refused while anything received hasn't been undone.

## Sales receipts: rules

1. A sales receipt is **issued and paid in one write**, for its whole total: number, stock and payment, or none of them.
   A zero total has no payment. It never has a balance, a due date or a reminder.
2. **The customer is optional.** Without one there's no party snapshot, and it can't be exempt. Its tax starts as the one on the last issued
   receipt, else the only tax there is, with or without a customer, unless they're exempt: a sale on the spot is taxed where the
   shop is, not at the customer's address.
3. Its payment belongs to it: it can't be reversed, unapplied or refunded by itself. **Voiding the receipt** reverses it,
   puts the stock back, and is refused while the receipt has an issued credit note.
4. It counts as a sale wherever invoices do (home's months and top clients), and as money received. It's left
   out of what's owed, aging and statements, with its payment and its credit notes.

## Returns: rules

1. **Goods come back on a credit note**, for an invoice or a sales receipt, so sales tax is given back by the same state,
   county and city it was charged for. There's no refund of a receipt for a bare amount.
2. Issuing a credit note with tracked items asks whether to **put the goods back in stock**, ticked at first. Damaged goods
   aren't. It's all of the note's tracked lines or none.
3. A sales receipt's credit note is refunded in full in the write that issues it, as nobody is there to hold credit for.
   It has the receipt's customer, or none. Its lines can come to at most what's left of the receipt.
4. A receipt shows **Partly refunded** or **Refunded** from its issued credit notes.
5. Voiding a credit note takes the goods back out. Its refund is reversed first, as before.

## Data

`SCHEMA_VERSION` becomes 6. `stock_movements` gains `reverses_movement_id` (unique) and `sort_order`, the item's own
count of movements, since several can share a millisecond.

```ts
// repos/stock.ts; imports neither documents nor payments
type StockItem = { id, name, sku, barcode, unit_label, archived_at, on_hand, on_order, reorder_level, is_low,
  average_cost: string | null, value: number | null }
stockQuery({ includeArchived? }); stockItemQuery(id)          // tracked items; low is at or below the reorder level
movementsQuery({ item_id } | { document_id })                 // newest first: reason, quantity, on hand after, unit_cost, note,
                                                              // document { id, type, number }, reversed, can_undo, created_at
countStock(db, counts: { item_id, counted, expected, unit_cost?, note? }[], actor?): string[]   // all or none
adjustStock(db, { item_id, quantity, note, unit_cost? }, actor?): string
undoMovement(db, id, actor?): string
findByCode(db, code): ItemWithPrices | null                   // items.ts: exact barcode, else SKU ignoring case; not archived
// repos/purchases.ts
newPurchaseOrder(db, { party_id?, item_ids?, today }): DocumentDraft   // items with an empty quantity
receiveOrder(db, { order_id, lines: { line_id, quantity, unit_cost: string | null }[], note? }, actor?): string[]
orderLinesQuery(order_id)                                     // ordered, received, left, unit cost to start from
// repos/sales.ts
newReceipt(db, { party_id?, today }): DocumentDraft
issueReceipt(db, id, { method, reference? }, actor?): string  // paid on its issue date
voidReceipt(db, id, actor?)
issueReturn(db, id, { restock, refund: { method, paid_on, reference? } }, actor?): string   // a receipt's credit note
```

- `issueDocument(db, id, actor?, { restock? })`; `restock` is only for credit notes, and off unless asked. It refuses sales
  receipts and their credit notes, and `voidDocument` refuses sales receipts: those go through `sales.ts`.
- `newCreditNote` takes `{ document_id, today }`, an invoice or a sales receipt.
- `checkIssue` warns on `lines[i].quantity` when the document wants more of an item than is on hand.
- `party_id` can be null on payments and documents read back, and `party_name` with it.

## Layout

| Folder | Routes under `/next` |
| --- | --- |
| `src/modules/stock` | `stock`, `stock/count`, `stock/:id`; `purchase-orders`, `…/new?supplier=&items=`, `…/:id`, `…/edit`, `…/print`; `sales-receipts`, `…/new?client=`, `…/:id`, `…/edit`, `…/print` |
| `src/core/clients` | `suppliers`, `suppliers/new`, `suppliers/:id`, `suppliers/:id/edit`, always routed |

The sidebar gets Sales receipts and Stock. Stock, Purchase orders and Suppliers switch within the page, as Time's do.

## Screens

- **Stock:** on hand, on order, reorder level, average cost and value, with filters for low and below zero. Order
  what's low: a purchase order with those items.
- **Item in stock:** its figures, its movements with links to what caused them, count, adjust, undo.
- **Count:** all tracked items with what's expected; type what's there, or scan to find the item. Blank is not counted.
- **Item form:** while Stock is on, a product can be tracked, with a reorder level and, when tracking starts, what's on hand
  now, saved as a count in the same write.
- **Scan or add**, in the editors while Stock is on: a barcode or SKU and Enter adds a line, or adds one to the item's line,
  and stays ready for the next. A code nobody has is said, and stays selected.
- **Purchase order:** as other documents, with what's received by line, Receive, Close, Void and Copy.
- **Sales receipt:** the same editor with an optional customer; **Take payment** asks for the method and says the total.
  Its page has Print, Return, Copy and Void.
- **Suppliers:** as clients, with their orders and expenses.
- Home says how many items to reorder, while Stock is on.

## Done when

Stock on hand always equals its movements, and every movement names its cause. Random issuing, voiding, returning, receiving,
undoing, counting and adjusting, with raw SQL among it, always agrees with a separate sum of what the documents say,
and an issued receipt is always paid.
