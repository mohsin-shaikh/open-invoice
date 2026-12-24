import type { Database } from "sql.js"

// A decimal quantity as an integer count of millionths, so sums never go through a float.
export const micro = (column: string) => {
  const digits = `ltrim(${column}, '-')`
  return `(CASE WHEN ${column} GLOB '-*' THEN -1 ELSE 1 END) * (CAST(${digits} AS INTEGER) * 1000000
    + CASE instr(${digits}, '.') WHEN 0 THEN 0
      ELSE CAST(substr(substr(${digits}, instr(${digits}, '.') + 1) || '000000', 1, 6) AS INTEGER) END)`
}

const decimal = (value: string) =>
  `rtrim(rtrim(printf('%s%d.%06d', CASE WHEN ${value} < 0 THEN '-' ELSE '' END,
    abs(${value}) / 1000000, abs(${value}) % 1000000), '0'), '.')`

const today = "date('now', 'localtime')"

export function createViews(db: Database) {
  db.exec(`
    -- A credit note's paid is what was refunded, credited what was applied, balance what is left.
    -- Allocations from a credit note count only while it's issued.
    CREATE VIEW document_balances AS
    SELECT document_id, total, paid, credited,
      CASE WHEN status = 'void' THEN 0 ELSE total - paid - credited END AS balance
    FROM (
      SELECT d.id AS document_id, d.status, d.total,
        (SELECT CASE WHEN d.type = 'credit_note' THEN abs(coalesce(sum(a.amount), 0))
                ELSE coalesce(sum(a.amount), 0) END
         FROM payment_allocations a WHERE a.document_id = d.id AND a.payment_id IS NOT NULL) AS paid,
        CASE WHEN d.type = 'credit_note' THEN
          (SELECT coalesce(sum(a.amount), 0) FROM payment_allocations a WHERE a.credit_note_id = d.id)
        ELSE
          (SELECT coalesce(sum(a.amount), 0) FROM payment_allocations a
           JOIN documents n ON n.id = a.credit_note_id
           WHERE a.document_id = d.id AND n.status = 'issued')
        END AS credited
      FROM documents d
    );

    -- What is left of each payment to apply or refund. A reversed one has nothing.
    CREATE VIEW payment_balances AS
    SELECT payment_id, amount, applied, refunded,
      CASE WHEN reversed THEN 0 ELSE amount - applied - refunded END AS remaining
    FROM (
      SELECT p.id AS payment_id, p.amount, r.id IS NOT NULL AS reversed,
        CASE WHEN r.id IS NOT NULL THEN 0 ELSE
          (SELECT coalesce(sum(a.amount), 0) FROM payment_allocations a WHERE a.payment_id = p.id)
        END AS applied,
        (SELECT coalesce(sum(f.amount), 0) FROM payments f
         WHERE f.refunds_payment_id = p.id
           AND NOT EXISTS (SELECT 1 FROM payments x WHERE x.reverses_payment_id = f.id)) AS refunded
      FROM payments p LEFT JOIN payments r ON r.reverses_payment_id = p.id
      WHERE p.kind = 'payment'
    );

    CREATE VIEW received_lines AS
    SELECT l.document_id, l.id AS document_line_id,
      coalesce(${micro("l.quantity")}, 0) AS ordered_micro,
      coalesce((SELECT sum(${micro("m.quantity")}) FROM stock_movements m
                WHERE m.document_line_id = l.id), 0) AS received_micro
    FROM document_lines l LEFT JOIN items i ON i.id = l.item_id
    WHERE l.kind = 'item' AND ((i.type = 'product' AND i.tracks_stock = 1)
      OR EXISTS (SELECT 1 FROM stock_movements m WHERE m.document_line_id = l.id));

    CREATE VIEW document_states AS
    SELECT d.id AS document_id,
      CASE
        WHEN d.status IN ('draft', 'void', 'declined') THEN d.status
        WHEN d.type = 'invoice' THEN
          CASE WHEN b.balance <= 0 AND b.paid = 0 AND b.credited > 0 THEN 'credited'
               WHEN b.balance <= 0 THEN 'paid'
               WHEN d.due_date < ${today} THEN 'overdue'
               WHEN b.paid + b.credited > 0 THEN 'partly_paid'
               ELSE 'sent' END
        WHEN d.type = 'quote' THEN
          CASE WHEN d.total > d.tax_total
                 AND (SELECT sum(i.total - i.tax_total) FROM documents i
                      WHERE i.source_document_id = d.id AND i.type = 'invoice' AND i.status = 'issued')
                     >= d.total - d.tax_total THEN 'invoiced'
               WHEN d.status = 'accepted' THEN 'accepted'
               WHEN d.expires_on < ${today} THEN 'expired'
               ELSE 'sent' END
        WHEN d.type = 'credit_note' THEN CASE WHEN b.balance <= 0 THEN 'applied' ELSE 'open' END
        WHEN d.type = 'sales_receipt' THEN
          (SELECT CASE WHEN coalesce(sum(n.total), 0) <= 0 THEN 'paid'
                    WHEN sum(n.total) < d.total THEN 'partly_refunded'
                    ELSE 'refunded' END
           FROM documents n
           WHERE n.source_document_id = d.id AND n.type = 'credit_note' AND n.status = 'issued')
        ELSE
          CASE WHEN EXISTS (SELECT 1 FROM received_lines r WHERE r.document_id = d.id)
                 AND NOT EXISTS (SELECT 1 FROM received_lines r
                   WHERE r.document_id = d.id AND r.received_micro < r.ordered_micro) THEN 'received'
               WHEN d.status = 'closed' THEN 'closed'
               WHEN EXISTS (SELECT 1 FROM received_lines r
                   WHERE r.document_id = d.id AND r.received_micro > 0) THEN 'partly_received'
               ELSE 'ordered' END
      END AS state
    FROM documents d JOIN document_balances b ON b.document_id = d.id;

    CREATE VIEW stock_on_hand AS
    SELECT item_id, organization_id, ${decimal("total_micro")} AS quantity
    FROM (
      SELECT i.id AS item_id, i.organization_id,
        coalesce(sum(${micro("m.quantity")}), 0) AS total_micro
      FROM items i LEFT JOIN stock_movements m ON m.item_id = i.id
      WHERE i.tracks_stock = 1 OR m.id IS NOT NULL
      GROUP BY i.id
    );
  `)
}
