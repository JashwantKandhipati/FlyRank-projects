export interface ExecutionLog {
  timestamp: string;
  nodeId: string;
  nodeLabel: string;
  decision?: 'YES' | 'NO';
  message: string;
  status: 'running' | 'completed' | 'error';
}

export interface RunState {
  runId: string;
  status: 'running' | 'completed' | 'failed';
  activeNodeId: string | null;
  visitedNodes: Record<string, 'YES' | 'NO' | 'running' | 'error'>;
  traversedEdges: string[];
  logs: ExecutionLog[];
}

// Persist across Next.js hot-reloads in development
const globalForStore = globalThis as unknown as {
  runStore: Map<string, RunState>;
};

export const runStore = globalForStore.runStore || new Map<string, RunState>();
if (process.env.NODE_ENV !== 'production') globalForStore.runStore = runStore;