"use client";

import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import type { GraphNodeData } from "@/lib/types";

const ring = (d: GraphNodeData) =>
  d.emphasized ? "ring-2 ring-amber-500 ring-offset-1" : "";
const dim = (d: GraphNodeData) => (d.dimmed ? "opacity-40" : "");

/** Match cluster map colors: one style for all ESCO-mapped skills. */
const escoSkillShared =
  "bg-[#d1fae5] border-[#059669] text-[#065f46] rounded-[999px]";

const palette: Record<GraphNodeData["kind"], string> = {
  profile: "bg-[#ccfbf1] border-[#0f766e] text-[#134e4a] font-semibold",
  occupation: "bg-[#dbeafe] border-[#2563eb] text-[#1e3a8a] font-semibold",
  skill_covered: escoSkillShared,
  skill_gap: escoSkillShared,
  skill_hot_demand: escoSkillShared,
  skill_uncovered_demand: escoSkillShared,
  microcredential:
    "bg-[#fce7f3] border-[#be185d] text-[#831843] -rotate-45 text-[10px]",
  posting: "bg-[#ffedd5] border-[#ea580c] text-[#7c2d12]",
  future_skill_need:
    "bg-[#f3e8ff] border-[#a855f7] text-[#581c87] italic rounded-[999px]",
};

export function EscoNode(props: NodeProps<Node<GraphNodeData>>) {
  const { data } = props;
  const isDiamond = data.kind === "microcredential";
  const shape = isDiamond
    ? "w-24 h-24 flex items-center justify-center p-1"
    : "rounded-lg px-2 py-1.5 max-w-[220px]";

  const inner = isDiamond ? (
    <div className="rotate-45 px-1 text-center leading-tight">{data.label}</div>
  ) : (
    <>
      <div className="text-[11px] leading-snug font-medium">{data.label}</div>
      {data.subtitle ? (
        <div className="text-[9px] opacity-75 mt-0.5">{data.subtitle}</div>
      ) : null}
    </>
  );

  return (
    <div
      className={`border-2 text-left shadow-sm ${palette[data.kind]} ${shape} ${ring(data)} ${dim(data)}`}
    >
      <Handle type="target" position={Position.Top} className="!bg-slate-600" />
      {inner}
      <Handle
        type="source"
        position={Position.Bottom}
        className="!bg-slate-600"
      />
    </div>
  );
}
