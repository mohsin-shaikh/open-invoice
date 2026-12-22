import {
  Pagination,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationList,
  PaginationNext,
  PaginationPrevious,
} from "@ui-sdk/react/pagination"

const format = (count: number) => count.toLocaleString("en-US")

export type PagerProps = {
  label: string
  total: number
  pageSize: number
  page: number
  onPageChange: (page: number) => void
}

/** Which rows of a long list are shown, and the way to the others. Nothing when they all fit. */
export function Pager({ label, total, pageSize, page, onPageChange }: PagerProps) {
  const paged = total > pageSize
  const from = (page - 1) * pageSize
  return (
    <div className="nx-pager">
      <p className="nx-count nx-muted" aria-live="polite">
        {paged
          ? `${format(from + 1)}–${format(Math.min(from + pageSize, total))} of ${format(total)}`
          : ""}
      </p>
      {paged && (
        <Pagination
          aria-label={label}
          total={total}
          pageSize={pageSize}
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
                    {typeof item === "number" ? (
                      <PaginationLink page={item} />
                    ) : (
                      <PaginationEllipsis />
                    )}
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
      )}
    </div>
  )
}
