import {
  Pagination,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationList,
  PaginationNext,
  PaginationPrevious,
} from "@ui-sdk/react/pagination"

export const PAGE_SIZE = 50

const format = (count: number) => count.toLocaleString("en-US")

type PagerProps = { label: string; total: number; page: number; onPageChange: (page: number) => void }

/** The pager under a list page's table, for the lists here that aren't one. */
export function Pager({ label, total, page, onPageChange }: PagerProps) {
  if (total <= PAGE_SIZE) return null
  const from = (page - 1) * PAGE_SIZE
  return (
    <div className="nx-pager">
      <p className="nx-count nx-muted" aria-live="polite">
        {`${format(from + 1)}–${format(Math.min(from + PAGE_SIZE, total))} of ${format(total)}`}
      </p>
      <Pagination
        aria-label={label}
        total={total}
        pageSize={PAGE_SIZE}
        page={page}
        onPageChange={(next) => onPageChange(next)}
      >
        <PaginationList>
          {({ items }) => (
            <>
              <PaginationItem>
                <PaginationPrevious>
                  <span className="nx-sr">Previous</span>
                </PaginationPrevious>
              </PaginationItem>
              {items.map((item) => (
                <PaginationItem key={item}>
                  {typeof item === "number" ? <PaginationLink page={item} /> : <PaginationEllipsis />}
                </PaginationItem>
              ))}
              <PaginationItem>
                <PaginationNext>
                  <span className="nx-sr">Next</span>
                </PaginationNext>
              </PaginationItem>
            </>
          )}
        </PaginationList>
      </Pagination>
    </div>
  )
}
