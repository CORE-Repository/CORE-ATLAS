"use client";

import { useMemo, useState } from "react";

export type ComboboxOption = {
  value: string;
  label: string;
  meta?: string;
};

export function SearchCombobox({
  label,
  value,
  options,
  onChange,
  placeholder = "Search...",
  emptyLabel = "No matches",
}: {
  label: string;
  value: string;
  options: ComboboxOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  emptyLabel?: string;
}) {
  const [query, setQuery] = useState("");
  const selected = options.find((o) => o.value === value);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options.slice(0, 40);
    return options
      .filter((o) =>
        `${o.label} ${o.meta ?? ""} ${o.value}`.toLowerCase().includes(q),
      )
      .slice(0, 40);
  }, [options, query]);

  return (
    <div className="space-y-2">
      <label className="field-label">{label}</label>
      <input
        className="input"
        value={query || selected?.label || ""}
        placeholder={placeholder}
        onChange={(e) => {
          setQuery(e.target.value);
          if (!e.target.value) onChange("");
        }}
        onFocus={() => setQuery("")}
      />
      <div className="combo-list max-h-56 overflow-auto">
        {filtered.length ? (
          filtered.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`combo-option ${
                option.value === value ? "combo-option-active" : ""
              }`}
              onClick={() => {
                onChange(option.value);
                setQuery("");
              }}
            >
              <span className="block truncate font-medium">{option.label}</span>
              {option.meta ? (
                <span className="block truncate text-xs text-slate-500">
                  {option.meta}
                </span>
              ) : null}
            </button>
          ))
        ) : (
          <div className="px-3 py-3 text-sm text-slate-500">{emptyLabel}</div>
        )}
      </div>
    </div>
  );
}

export function ToggleSwitch({
  label,
  checked,
  disabled = false,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      className={`inline-flex items-center gap-2 rounded-full border border-white/55 bg-white/55 px-3 py-2 text-sm shadow-[0_12px_30px_rgba(148,163,184,0.18)] backdrop-blur transition ${
        disabled
          ? "cursor-not-allowed text-slate-400 opacity-70"
          : "text-slate-700"
      }`}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
    >
      <span
        className={`relative h-5 w-9 rounded-full transition ${
          checked ? "bg-blue-700" : "bg-slate-300"
        }`}
      >
        <span
          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition ${
            checked ? "left-4" : "left-0.5"
          }`}
        />
      </span>
      <span>{label}</span>
    </button>
  );
}

export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
        {label}
      </span>
      <div className="inline-flex rounded-full border border-white/55 bg-white/60 p-1 shadow-[0_12px_30px_rgba(148,163,184,0.16)] backdrop-blur">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
              value === option.value
                ? "bg-white text-slate-950 shadow-sm"
                : "text-slate-600 hover:text-slate-950"
            }`}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function StatCard({
  label,
  value,
  detail,
}: {
  label: string;
  value: string | number;
  detail?: string;
}) {
  return (
    <div className="panel stat-card p-4">
      <p className="eyebrow">{label}</p>
      <p className="mt-2 text-2xl font-semibold text-slate-950">{value}</p>
      {detail ? <p className="mt-1 text-sm text-slate-500">{detail}</p> : null}
    </div>
  );
}

export function EmptyState({
  title,
  body,
}: {
  title: string;
  body: string;
}) {
  return (
    <div className="panel border-dashed p-6 text-center">
      <p className="font-medium text-slate-800">{title}</p>
      <p className="mt-1 text-sm text-slate-500">{body}</p>
    </div>
  );
}
