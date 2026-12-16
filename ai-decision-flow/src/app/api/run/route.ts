import { NextResponse } from 'next/server';
import { inngest } from '@/inngest/client';
import { runStore } from '@/lib/store';

export async function POST(req: Request) {
  const { nodes, edges, userInput } = await req.json();
  const runId = `run_${Date.now()}`;

  // Pre-seed store immediately so UI polling finds it right away
  runStore.set(runId, {
    runId,
    status: 'running',
    activeNodeId: null,
    visitedNodes: {},
    traversedEdges: [],
    logs: [],
  });

  await inngest.send({
    name: 'workflow/execute',
    data: { runId, nodes, edges, userInput },
  });

  return NextResponse.json({ runId });
}