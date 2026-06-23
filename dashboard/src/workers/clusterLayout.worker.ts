/// <reference lib="webworker" />

import {
  detectClusterCommunities,
  runClusterLayout,
} from "../lib/clusterLayoutRun";

type WorkerMsg = {
  mode?: "communities" | "layout";
  requestId: number;
  payload: import("../lib/graphExport").ClusterGraphPayload;
};

self.onmessage = (ev: MessageEvent<WorkerMsg>) => {
  const { requestId, payload, mode = "layout" } = ev.data;
  try {
    const result =
      mode === "communities"
        ? detectClusterCommunities(payload)
        : runClusterLayout(payload);
    self.postMessage({ requestId, result });
  } catch (e) {
    self.postMessage({
      requestId,
      error: e instanceof Error ? e.message : String(e),
    });
  }
};

export {};
