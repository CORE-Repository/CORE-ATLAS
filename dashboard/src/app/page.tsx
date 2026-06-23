import { Suspense } from "react";
import DashboardApp from "@/components/DashboardApp";

export default function Home() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-slate-50">
          <p className="text-slate-600">Loading…</p>
        </div>
      }
    >
      <DashboardApp />
    </Suspense>
  );
}
