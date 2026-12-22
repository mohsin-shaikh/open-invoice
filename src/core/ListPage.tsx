import { Button } from "@ui-sdk/react/button"
import { Field, FieldLabel } from "@ui-sdk/react/field"
import { Input } from "@ui-sdk/react/input"
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu"
import {
  Pagination,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationList,
  PaginationNext,
  PaginationPrevious,
} from "@ui-sdk/react/pagination"
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control"
import { useMemo, useState, type ReactNode } from "react"
import { EmptyState, type EmptyStateProps } from "./EmptyState"
import { MoreIcon, SortIcon } from "./icons"

export type Column<Row> = {
  id: string
  header: string
  cell: (row: Row) => ReactNode
  sortValue?: (row: Row) => string | number | null
  numeric?: boolean
}

export type RowAction = {
  id: string
  label: string
  run: () => void
  confirm?: string
}

export type SavedFilter<Row> = { id: string; label: string; matches?: (row: Row) => boolean }

export type Sort = { column: string; direction: "asc" | "desc" }

export type ListPageProps<Row> = {
  title: string
  primaryAction?: ReactNode
  rows: readonly Row[]
  rowId: (row: Row) => string
  rowLabel: (row: Row) => string
  columns: readonly Column<Row>[]
  rowActions?: (row: Row) => readonly RowAction[]
  filters?: readonly SavedFilter<Row>[]
  searchText?: (row: Row) => string
  defaultSort?: Sort
  pageSize?: number
  empty: EmptyStateProps
}

function compare(a: string | number, b: string | number) {
  return typeof a === "number" && typeof b === "number"
    ? a - b
    : String(a).localeCompare(String(b), undefined, { numeric: true })
}

const format = (count: number) => count.toLocaleString("en-US")

export function ListPage<Row>({
  title,
  primaryAction,
  rows,
  rowId,
  rowLabel,
  columns,
  rowActions,
  filters = [],
  searchText,
  defaultSort,
  pageSize = 50,
  empty,
}: ListPageProps<Row>) {
  const [query, setQuery] = useState("")
  const [filterId, setFilterId] = useState(filters[0]?.id ?? "")
  const [sort, setSort] = useState<Sort | null>(defaultSort ?? null)
  const [page, setPage] = useState(1)

  const filter = filters.find((option) => option.id === filterId) ?? filters[0]
  const matches = filter?.matches
  const shown = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/)
    const matched = rows.filter((row) => {
      if (matches && !matches(row)) return false
      if (!searchText) return true
      const text = searchText(row).toLowerCase()
      return words.every((word) => text.includes(word))
    })
    const sortValue = columns.find((column) => column.id === sort?.column)?.sortValue
    if (sort && sortValue) {
      const sign = sort.direction === "asc" ? 1 : -1
      matched.sort((a, b) => {
        const [left, right] = [sortValue(a), sortValue(b)]
        // Missing values stay last in both directions.
        if (left === null || right === null) return Number(left === null) - Number(right === null)
        return sign * compare(left, right)
      })
    }
    return matched
  }, [rows, matches, query, searchText, columns, sort])

  // If rows disappear, fall back to the last page that still exists.
  const pageCount = Math.max(1, Math.ceil(shown.length / pageSize))
  const current = Math.min(page, pageCount)
  if (current !== page) setPage(current)
  const from = (current - 1) * pageSize
  const pageRows = shown.slice(from, from + pageSize)

  return (
    <div className="nx-page">
      <div className="nx-head">
        <h1>{title}</h1>
        {primaryAction && <div className="nx-head-actions">{primaryAction}</div>}
      </div>
      {rows.length === 0 ? (
        <EmptyState {...empty} />
      ) : (
        <>
          <div className="nx-tools">
            {filters.length > 0 && (
              <SegmentedControl
                aria-label={`Filter ${title.toLowerCase()}`}
                value={filter?.id}
                onValueChange={(value) => {
                  if (!value) return
                  setFilterId(value)
                  setPage(1)
                }}
              >
                <SegmentedControlIndicator />
                {filters.map((option) => (
                  <SegmentedControlItem key={option.id} value={option.id}>
                    {option.label}
                  </SegmentedControlItem>
                ))}
              </SegmentedControl>
            )}
            {searchText && (
              <Field className="nx-search">
                <FieldLabel className="nx-sr">{`Search ${title.toLowerCase()}`}</FieldLabel>
                <Input
                  type="search"
                  placeholder="Search"
                  value={query}
                  onValueChange={(value) => {
                    setQuery(value)
                    setPage(1)
                  }}
                />
              </Field>
            )}
          </div>
          {shown.length === 0 ? (
            <EmptyState
              title="No matches"
              description={
                query.trim()
                  ? `Nothing matches “${query.trim()}” here.`
                  : "Nothing in this filter."
              }
              action={
                <Button
                  onClick={() => {
                    setQuery("")
                    setFilterId(filters[0]?.id ?? "")
                    setPage(1)
                  }}
                >
                  Show everything
                </Button>
              }
            />
          ) : (
            <>
              <div className="nx-table-wrap">
                {/* The roles are explicit because the phone layout changes each element's display. */}
                <table className="nx-table" role="table" aria-label={title}>
                  <thead role="rowgroup">
                    <tr role="row">
                      {columns.map((column) => {
                        const direction = sort?.column === column.id ? sort.direction : null
                        return (
                          <th
                            key={column.id}
                            role="columnheader"
                            scope="col"
                            className={column.numeric ? "nx-num" : undefined}
                            aria-sort={
                              direction
                                ? direction === "asc"
                                  ? "ascending"
                                  : "descending"
                                : undefined
                            }
                          >
                            {column.sortValue ? (
                              <Button
                                className="nx-sort"
                                onClick={() => {
                                  setSort({
                                    column: column.id,
                                    direction: direction === "asc" ? "desc" : "asc",
                                  })
                                  setPage(1)
                                }}
                              >
                                {column.header}
                                {direction && <SortIcon direction={direction} />}
                              </Button>
                            ) : (
                              column.header
                            )}
                          </th>
                        )
                      })}
                      {rowActions && (
                        <th role="columnheader" scope="col">
                          <span className="nx-sr">Actions</span>
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody role="rowgroup">
                    {pageRows.map((row) => {
                      const actions = rowActions?.(row) ?? []
                      return (
                        <tr key={rowId(row)} role="row">
                          {columns.map((column) => (
                            <td
                              key={column.id}
                              role="cell"
                              className={column.numeric ? "nx-num" : undefined}
                            >
                              {column.cell(row)}
                            </td>
                          ))}
                          {rowActions && (
                            <td role="cell" className="nx-row-actions">
                              {actions.length > 0 && (
                                <Menu
                                  onAction={(id) => actions.find((action) => action.id === id)?.run()}
                                >
                                  <MenuTrigger aria-label={`Actions for ${rowLabel(row)}`}>
                                    <MoreIcon />
                                  </MenuTrigger>
                                  <MenuContent>
                                    {actions.map((action) => (
                                      <MenuItem
                                        key={action.id}
                                        value={action.id}
                                        data-agent-confirm={action.confirm}
                                      >
                                        {action.label}
                                      </MenuItem>
                                    ))}
                                  </MenuContent>
                                </Menu>
                              )}
                            </td>
                          )}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <div className="nx-pager">
                <p className="nx-count nx-muted" aria-live="polite">
                  {pageCount > 1
                    ? `${format(from + 1)}–${format(Math.min(from + pageSize, shown.length))} of ${format(shown.length)}`
                    : ""}
                </p>
                {pageCount > 1 && (
                  <Pagination
                    aria-label={`${title} pages`}
                    total={shown.length}
                    pageSize={pageSize}
                    page={current}
                    onPageChange={(next) => setPage(next)}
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
            </>
          )}
        </>
      )}
    </div>
  )
}
