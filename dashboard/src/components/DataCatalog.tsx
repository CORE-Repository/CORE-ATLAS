"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  GraphTableColumnValuesPayload,
  GraphTablePayload,
} from "@/lib/types";
import { useDashboardData } from "./DashboardDataProvider";
import { EmptyState, SearchCombobox } from "./ui";

type SortDirection = "asc" | "desc";
const PAGE_SIZE = 200;

function compareTableValues(left: string, right: string) {
  const leftNumber = Number(left);
  const rightNumber = Number(right);
  const leftIsNumber = left.trim() !== "" && Number.isFinite(leftNumber);
  const rightIsNumber = right.trim() !== "" && Number.isFinite(rightNumber);

  if (leftIsNumber && rightIsNumber) {
    return leftNumber - rightNumber;
  }

  return left.localeCompare(right, undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

function formatFilterValue(value: string) {
  return value.trim() ? value : "(Blank)";
}

export function DataCatalog({
  dataset,
  onDatasetChange,
}: {
  dataset: string;
  onDatasetChange: (dataset: string) => void;
}) {
  const { graphTables } = useDashboardData();
  const [table, setTable] = useState<GraphTablePayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedRowIndex, setSelectedRowIndex] = useState<number | null>(null);
  const [sortColumn, setSortColumn] = useState<string | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");
  const [columnFilters, setColumnFilters] = useState<Record<string, string[]>>({});
  const [page, setPage] = useState(1);
  const [openFilterColumn, setOpenFilterColumn] = useState<string | null>(null);
  const [filterSearch, setFilterSearch] = useState("");
  const [filterValues, setFilterValues] = useState<string[]>([]);
  const [filterValuesLoading, setFilterValuesLoading] = useState(false);
  const filterMenuRef = useRef<HTMLDivElement | null>(null);
  const serializedFilters = useMemo(
    () => JSON.stringify(columnFilters),
    [columnFilters],
  );

  useEffect(() => {
    if (!dataset) {
      setTable(null);
      setSelectedRowIndex(null);
      setSortColumn(null);
      setSortDirection("asc");
      setColumnFilters({});
      setPage(1);
      setOpenFilterColumn(null);
      setFilterSearch("");
      setFilterValues([]);
      return;
    }
    setSelectedRowIndex(null);
    setSortColumn(null);
    setSortDirection("asc");
    setColumnFilters({});
    setPage(1);
    setOpenFilterColumn(null);
    setFilterSearch("");
    setFilterValues([]);
  }, [dataset]);

  useEffect(() => {
    if (!dataset) return;
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const params = new URLSearchParams({
          name: dataset,
          page: String(page),
          pageSize: String(PAGE_SIZE),
          query,
          sortDirection,
        });
        if (sortColumn) {
          params.set("sortColumn", sortColumn);
        }
        if (Object.keys(columnFilters).length) {
          params.set("filters", serializedFilters);
        }
        const response = await fetch(`/api/graph/table?${params.toString()}`);
        if (!response.ok) {
          throw new Error(`Graph table request failed (${response.status})`);
        }
        const payload = (await response.json()) as GraphTablePayload;
        if (!cancelled) {
          setTable(payload);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [columnFilters, dataset, page, query, serializedFilters, sortColumn, sortDirection]);

  useEffect(() => {
    if (!dataset || !openFilterColumn) return;
    const column = openFilterColumn;
    let cancelled = false;
    async function loadValues() {
      setFilterValuesLoading(true);
      try {
        const params = new URLSearchParams({
          name: dataset,
          column,
          query,
        });
        if (Object.keys(columnFilters).length) {
          params.set("filters", serializedFilters);
        }
        const response = await fetch(`/api/graph/table-values?${params.toString()}`);
        if (!response.ok) {
          throw new Error(`Graph table values request failed (${response.status})`);
        }
        const payload = (await response.json()) as GraphTableColumnValuesPayload;
        if (!cancelled) {
          setFilterValues(payload.values);
        }
      } finally {
        if (!cancelled) setFilterValuesLoading(false);
      }
    }
    void loadValues();
    return () => {
      cancelled = true;
    };
  }, [columnFilters, dataset, openFilterColumn, query, serializedFilters]);

  const visibleRows = useMemo(
    () =>
      table?.rows.map((row, index) => ({
        row,
        sourceIndex: (table.page - 1) * table.pageSize + index,
      })) ?? [],
    [table],
  );

  const selectedRow = useMemo(
    () => visibleRows.find((entry) => entry.sourceIndex === selectedRowIndex) ?? null,
    [selectedRowIndex, visibleRows],
  );

  const activeColumnFilterCount = useMemo(
    () => Object.keys(columnFilters).length,
    [columnFilters],
  );

  const openFilterOptions = useMemo(() => {
    if (!openFilterColumn) return [];
    const q = filterSearch.trim().toLowerCase();
    return filterValues.filter((value) =>
      formatFilterValue(value).toLowerCase().includes(q),
    );
  }, [filterSearch, filterValues, openFilterColumn]);

  const pageCount = useMemo(() => {
    if (!table) return 1;
    return Math.max(1, Math.ceil(table.filteredRows / table.pageSize));
  }, [table]);

  useEffect(() => {
    if (selectedRowIndex === null) return;
    if (!visibleRows.some((entry) => entry.sourceIndex === selectedRowIndex)) {
      setSelectedRowIndex(null);
    }
  }, [selectedRowIndex, visibleRows]);

  useEffect(() => {
    if (!openFilterColumn) return;

    function handlePointerDown(event: MouseEvent) {
      if (!filterMenuRef.current?.contains(event.target as Node)) {
        setOpenFilterColumn(null);
        setFilterSearch("");
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpenFilterColumn(null);
        setFilterSearch("");
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [openFilterColumn]);

  function toggleSort(column: string) {
    if (sortColumn !== column) {
      setSortColumn(column);
      setSortDirection("asc");
      setPage(1);
      return;
    }
    if (sortDirection === "asc") {
      setSortDirection("desc");
      setPage(1);
      return;
    }
    setSortColumn(null);
    setSortDirection("asc");
    setPage(1);
  }

  function columnFilterSummary(column: string) {
    const selectedValues = columnFilters[column];
    if (!selectedValues) return "All values";
    if (!selectedValues.length) return "No values";
    if (selectedValues.length === 1) return formatFilterValue(selectedValues[0]);
    return `${selectedValues.length} selected`;
  }

  function isColumnValueSelected(column: string, value: string) {
    const selectedValues = columnFilters[column];
    return !selectedValues || selectedValues.includes(value);
  }

  function toggleColumnValue(column: string, value: string) {
    setPage(1);
    setColumnFilters((current) => {
      const allValues = filterValues;
      const currentValues = current[column] ? [...current[column]] : [...allValues];
      const hasValue = currentValues.includes(value);
      const nextValues = hasValue
        ? currentValues.filter((entry) => entry !== value)
        : [...currentValues, value].sort(compareTableValues);

      if (nextValues.length === allValues.length) {
        const rest = { ...current };
        delete rest[column];
        return rest;
      }

      return { ...current, [column]: nextValues };
    });
  }

  function clearColumnFilter(column: string) {
    setPage(1);
    setColumnFilters((current) => ({ ...current, [column]: [] }));
  }

  function selectAllColumnValues(column: string) {
    setPage(1);
    setColumnFilters((current) => {
      const rest = { ...current };
      delete rest[column];
      return rest;
    });
  }

  function toggleFilterMenu(column: string) {
    setOpenFilterColumn((current) => {
      const next = current === column ? null : column;
      setFilterSearch("");
      setFilterValues([]);
      return next;
    });
  }

  return (
    <div className="space-y-5">
      <section className="grid gap-5 xl:grid-cols-[360px_minmax(0,1fr)]">
        <aside className="panel p-4">
          <p className="eyebrow">Canonical catalog</p>
          <h2 className="section-title mt-1">Graph mart tables</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            Preview the SQLite-backed canonical tables that feed the paper graph.
          </p>
          <div className="mt-4">
            <SearchCombobox
              label="Table"
              value={dataset}
              options={graphTables.map((item) => ({
                value: item.name,
                label: item.name,
                meta: `${item.rowCount.toLocaleString()} rows`,
              }))}
              onChange={onDatasetChange}
              placeholder="Search canonical tables"
            />
          </div>
          {dataset ? (
            <div className="mt-4 rounded-md border border-slate-200 bg-slate-50 p-3 text-sm">
              <p className="font-medium text-slate-950">{dataset}</p>
              <p className="mt-1 text-slate-600">
                {graphTables.find((item) => item.name === dataset)?.description ?? ""}
              </p>
            </div>
          ) : null}
        </aside>

        <div className="panel overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
            <div>
              <h2 className="section-title">{dataset || "Select a table"}</h2>
              <p className="mt-1 text-sm text-slate-500">
                {loading
                  ? "Loading..."
                  : table
                    ? `${table.rows.length.toLocaleString()} shown on page ${table.page.toLocaleString()} of ${pageCount.toLocaleString()} · ${table.filteredRows.toLocaleString()} matching of ${table.totalRows.toLocaleString()} rows`
                    : "Choose a canonical table to inspect"}
              </p>
            </div>
            <input
              className="input max-w-sm"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
              }}
              placeholder="Filter visible rows"
            />
            {sortColumn || activeColumnFilterCount ? (
              <button
                type="button"
                className="btn-ghost text-sm font-medium"
                onClick={() => {
                  setSortColumn(null);
                  setSortDirection("asc");
                  setColumnFilters({});
                  setPage(1);
                  setOpenFilterColumn(null);
                  setFilterSearch("");
                  setFilterValues([]);
                }}
              >
                Clear column controls
              </button>
            ) : null}
          </div>

          {!table ? (
            <div className="p-4">
              <EmptyState
                title="No table selected"
                body="Pick one canonical SQLite table to inspect the rebuilt pipeline output."
              />
            </div>
          ) : (
            <div className="grid min-h-0 gap-0 lg:grid-cols-[minmax(0,1fr)_380px]">
              <div className="max-h-[620px] overflow-auto">
                <table className="data-table min-w-[960px]">
                  <thead>
                    <tr>
                      {table.columns.map((column) => (
                        <th key={column}>
                          <button
                            type="button"
                            className="column-sort"
                            onClick={() => toggleSort(column)}
                            aria-label={`Sort by ${column}`}
                          >
                            <span className="truncate">{column}</span>
                            <span className="column-sort-indicator" aria-hidden="true">
                              {sortColumn === column
                                ? sortDirection === "asc"
                                  ? "↑"
                                  : "↓"
                                : "↕"}
                            </span>
                          </button>
                        </th>
                      ))}
                    </tr>
                    <tr>
                      {table.columns.map((column) => (
                        <th key={`${column}-filter`} className="column-filter-cell">
                          <div
                            ref={openFilterColumn === column ? filterMenuRef : null}
                            className="column-filter-anchor"
                          >
                            <button
                              type="button"
                              className={`column-filter-button ${
                                openFilterColumn === column ? "column-filter-button-open" : ""
                              }`}
                              onClick={() => toggleFilterMenu(column)}
                              aria-label={`Filter ${column}`}
                              aria-expanded={openFilterColumn === column}
                            >
                              <span className="truncate">{columnFilterSummary(column)}</span>
                              <span className="column-filter-caret" aria-hidden="true">
                                ▾
                              </span>
                            </button>

                            {openFilterColumn === column ? (
                              <div className="column-filter-menu">
                                <div className="column-filter-menu-actions">
                                  <button
                                    type="button"
                                    className="btn-ghost text-xs font-semibold"
                                    onClick={() => selectAllColumnValues(column)}
                                  >
                                    Select all
                                  </button>
                                  <button
                                    type="button"
                                    className="btn-ghost text-xs font-semibold"
                                    onClick={() => clearColumnFilter(column)}
                                  >
                                    Clear
                                  </button>
                                </div>
                                <input
                                  className="column-filter-search"
                                  value={filterSearch}
                                  onChange={(event) => setFilterSearch(event.target.value)}
                                  placeholder="Search values"
                                  aria-label={`Search ${column} values`}
                                />
                                <div className="column-filter-options">
                                  {filterValuesLoading ? (
                                    <p className="column-filter-empty">Loading values...</p>
                                  ) : openFilterOptions.length ? (
                                    openFilterOptions.map((value) => (
                                      <label
                                        key={`${column}-${value || "__blank__"}`}
                                        className="column-filter-option"
                                      >
                                        <input
                                          type="checkbox"
                                          checked={isColumnValueSelected(column, value)}
                                          onChange={() => toggleColumnValue(column, value)}
                                        />
                                        <span className="column-filter-option-label">
                                          {formatFilterValue(value)}
                                        </span>
                                      </label>
                                    ))
                                  ) : (
                                    <p className="column-filter-empty">No matching values</p>
                                  )}
                                </div>
                              </div>
                            ) : null}
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map(({ row, sourceIndex }) => {
                      const selected = sourceIndex === selectedRowIndex;
                      return (
                        <tr
                          key={`${dataset}-${sourceIndex}`}
                          className={selected ? "data-row-selected" : "data-row"}
                          role="button"
                          tabIndex={0}
                          aria-label={`Inspect row ${sourceIndex + 1}`}
                          aria-pressed={selected}
                          onClick={() => setSelectedRowIndex(sourceIndex)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              setSelectedRowIndex(sourceIndex);
                            }
                          }}
                        >
                          {table.columns.map((column) => (
                            <td key={column} title={row[column] ?? ""}>
                              <span className="block max-w-[260px] truncate">
                                {row[column] ?? ""}
                              </span>
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {table ? (
                  <div className="table-pager">
                    <p className="table-pager-summary">
                      {table.filteredRows
                        ? `Rows ${((table.page - 1) * table.pageSize + 1).toLocaleString()}-${(
                            (table.page - 1) * table.pageSize + table.rows.length
                          ).toLocaleString()} of ${table.filteredRows.toLocaleString()} matching rows`
                        : "No matching rows"}
                    </p>
                    <div className="table-pager-controls">
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={table.page <= 1 || loading}
                        onClick={() => setPage((current) => Math.max(1, current - 1))}
                      >
                        Previous
                      </button>
                      <span className="table-pager-page">
                        Page {table.page.toLocaleString()} of {pageCount.toLocaleString()}
                      </span>
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={table.page >= pageCount || loading}
                        onClick={() => setPage((current) => Math.min(pageCount, current + 1))}
                      >
                        Next
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>

              <aside className="detail-drawer">
                <div className="detail-drawer-header">
                  <div>
                    <p className="eyebrow">Row inspector</p>
                    <h3 className="section-title mt-1">
                      {selectedRow ? `Row ${selectedRow.sourceIndex + 1}` : "Select a row"}
                    </h3>
                  </div>
                  {selectedRow ? (
                    <button
                      type="button"
                      className="btn-ghost text-sm font-medium"
                      onClick={() => setSelectedRowIndex(null)}
                    >
                      Clear
                    </button>
                  ) : null}
                </div>

                {selectedRow ? (
                  <div className="detail-drawer-body">
                    <p className="text-sm leading-6 text-slate-600">
                      Full field values for the selected `{dataset}` record.
                    </p>
                    <div className="mt-4 space-y-3">
                      {table.columns.map((column) => (
                        <section key={column} className="detail-field">
                          <p className="detail-field-label">{column}</p>
                          <pre className="detail-field-value">
                            {selectedRow.row[column] || "—"}
                          </pre>
                        </section>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="detail-drawer-empty">
                    <EmptyState
                      title="No row selected"
                      body="Click any table row to open a readable field-by-field view without truncated values."
                    />
                  </div>
                )}
              </aside>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
