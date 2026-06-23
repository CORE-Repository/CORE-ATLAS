type GraphLegendEntry = {
  label: string;
  color: string;
};

export function GraphLegend({
  entries,
  title = "Legend",
  className = "",
}: {
  entries: GraphLegendEntry[];
  title?: string;
  className?: string;
}) {
  if (!entries.length) return null;

  return (
    <div
      className={`pointer-events-none absolute bottom-2 right-2 max-w-[220px] rounded border px-3 py-2 text-[11px] shadow-sm backdrop-blur ${className}`.trim()}
    >
      <p className="text-[10px] font-semibold uppercase tracking-[0.16em] opacity-70">
        {title}
      </p>
      <div className="mt-2 space-y-1.5">
        {entries.map((entry) => (
          <div key={entry.label} className="flex items-center gap-2">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: entry.color }}
            />
            <span>{entry.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
