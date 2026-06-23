import type { ClusterGraphPayload } from "./graphExport";
import {
  detectClusterCommunities,
  runClusterLayout,
  type ClusterLayoutResult,
} from "./clusterLayoutRun";

export type { ClusterLayoutResult };

let workerRef: Worker | null = null;
let workerSeq = 0;

function getWorker(): Worker | null {
  if (typeof window === "undefined") return null;
  try {
    workerRef ??= new Worker(
      new URL("../workers/clusterLayout.worker.ts", import.meta.url),
      { type: "module" },
    );
    return workerRef;
  } catch {
    return null;
  }
}

export function runClusterLayoutAsync(
  payload: ClusterGraphPayload,
): Promise<ClusterLayoutResult> {
  const w = getWorker();
  if (!w) return Promise.resolve(runClusterLayout(payload));

  return new Promise<ClusterLayoutResult>((resolve) => {
    const id = ++workerSeq;
    const onMessage = (ev: MessageEvent) => {
      if (ev.data?.requestId !== id) return;
      w.removeEventListener("message", onMessage);
      w.removeEventListener("error", onErr);
      if (ev.data.error) {
        resolve(runClusterLayout(payload));
      } else {
        resolve(ev.data.result as ClusterLayoutResult);
      }
    };
    const onErr = () => {
      w.removeEventListener("message", onMessage);
      w.removeEventListener("error", onErr);
      resolve(runClusterLayout(payload));
    };
    w.addEventListener("message", onMessage);
    w.addEventListener("error", onErr);
    w.postMessage({ requestId: id, payload, mode: "layout" });
  }).catch((): ClusterLayoutResult => runClusterLayout(payload));
}

export function runClusterCommunitiesAsync(
  payload: ClusterGraphPayload,
): Promise<Record<string, number>> {
  const w = getWorker();
  if (!w) return Promise.resolve(detectClusterCommunities(payload));

  return new Promise<Record<string, number>>((resolve) => {
    const id = ++workerSeq;
    const onMessage = (ev: MessageEvent) => {
      if (ev.data?.requestId !== id) return;
      w.removeEventListener("message", onMessage);
      w.removeEventListener("error", onErr);
      if (ev.data.error) {
        resolve(detectClusterCommunities(payload));
      } else {
        resolve(ev.data.result as Record<string, number>);
      }
    };
    const onErr = () => {
      w.removeEventListener("message", onMessage);
      w.removeEventListener("error", onErr);
      resolve(detectClusterCommunities(payload));
    };
    w.addEventListener("message", onMessage);
    w.addEventListener("error", onErr);
    w.postMessage({ requestId: id, payload, mode: "communities" });
  }).catch((): Record<string, number> => detectClusterCommunities(payload));
}
