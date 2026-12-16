import { GoogleGenAI } from '@google/genai';
import { inngest } from './client';
import { runStore } from '@/lib/store';

// Automatically picks up GEMINI_API_KEY from .env.local
const ai = new GoogleGenAI({});

interface FlowNode {
  id: string;
  data: { label: string; prompt: string; isStart?: boolean };
}

interface FlowEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: 'YES' | 'NO' | string | null;
}

export const executeDecisionWorkflow = inngest.createFunction(
  {
    id: 'execute-decision-workflow',
    retries: 1,
    triggers: [{ event: 'workflow/execute' }],
  },
  async ({ event, step }) => {
    const { runId, nodes, edges, userInput } = event.data as {
      runId: string;
      nodes: FlowNode[];
      edges: FlowEdge[];
      userInput: string;
    };

    // Initialize run state
    await step.run('init-run-state', async () => {
      runStore.set(runId, {
        runId,
        status: 'running',
        activeNodeId: null,
        visitedNodes: {},
        traversedEdges: [],
        logs: [
          {
            timestamp: new Date().toLocaleTimeString(),
            nodeId: 'system',
            nodeLabel: 'System',
            message: `Workflow started with input: "${userInput}"`,
            status: 'completed',
          },
        ],
      });
    });

    // Find start node (node with no incoming edges, or fallback to first node)
    const targetIds = new Set(edges.map((e) => e.target));
    let currentNode: FlowNode | undefined =
      nodes.find((n) => !targetIds.has(n.id)) || nodes[0];

    const visitedSet = new Set<string>();
    let stepCount = 0;

    while (currentNode) {
      if (visitedSet.has(currentNode.id)) {
        await step.run(`cycle-guard-${stepCount}`, async () => {
          const state = runStore.get(runId);
          if (state) {
            state.logs.push({
              timestamp: new Date().toLocaleTimeString(),
              nodeId: currentNode!.id,
              nodeLabel: currentNode!.data.label,
              message: 'Cycle detected. Stopping execution.',
              status: 'error',
            });
            state.status = 'failed';
          }
        });
        break;
      }

      visitedSet.add(currentNode.id);
      const nodeToExecute: FlowNode = currentNode;
      stepCount++;

      // Execute each node as a discrete Inngest step
      const decision = await step.run(
        `node-${nodeToExecute.id}-step-${stepCount}`,
        async (): Promise<'YES' | 'NO'> => {
          const state = runStore.get(runId);
          if (state) {
            state.activeNodeId = nodeToExecute.id;
            state.visitedNodes[nodeToExecute.id] = 'running';
            state.logs.push({
              timestamp: new Date().toLocaleTimeString(),
              nodeId: nodeToExecute.id,
              nodeLabel: nodeToExecute.data.label,
              message: `Evaluating prompt: "${nodeToExecute.data.prompt}"`,
              status: 'running',
            });
          }

          try {
            const response = await ai.models.generateContent({
              model: 'gemini-3.5-flash-lite',
              contents: `Condition: ${nodeToExecute.data.prompt}\n\nInput Data: ${userInput}`,
              config: {
                systemInstruction:
                  'You are a strict binary decision engine. Evaluate the input data against the condition. Respond with ONLY the word "YES" or "NO". Do not include punctuation, markdown, or explanation.',
                temperature: 0,
                maxOutputTokens: 5,
              },
            });

            const raw = response.text?.trim().toUpperCase();
            const normalizedDecision: 'YES' | 'NO' =
              raw?.includes('YES') ? 'YES' : 'NO';

            if (state) {
              state.visitedNodes[nodeToExecute.id] = normalizedDecision;
              state.logs.push({
                timestamp: new Date().toLocaleTimeString(),
                nodeId: nodeToExecute.id,
                nodeLabel: nodeToExecute.data.label,
                decision: normalizedDecision,
                message: `Gemini decided: ${normalizedDecision}`,
                status: 'completed',
              });
            }

            return normalizedDecision;
          } catch (err: unknown) {
            const errorMsg =
              err instanceof Error ? err.message : 'Gemini API call failed';
            if (state) {
              state.visitedNodes[nodeToExecute.id] = 'error';
              state.status = 'failed';
              state.logs.push({
                timestamp: new Date().toLocaleTimeString(),
                nodeId: nodeToExecute.id,
                nodeLabel: nodeToExecute.data.label,
                message: `Error: ${errorMsg}`,
                status: 'error',
              });
            }
            throw err;
          }
        }
      );

      // Find outgoing edge matching the YES or NO handle
      const nextEdge: FlowEdge | undefined = edges.find(
        (e) =>
          e.source === nodeToExecute.id &&
          e.sourceHandle?.toUpperCase() === decision
      );

      if (!nextEdge) {
        await step.run(`complete-${stepCount}`, async () => {
          const state = runStore.get(runId);
          if (state) {
            state.activeNodeId = null;
            state.status = 'completed';
            state.logs.push({
              timestamp: new Date().toLocaleTimeString(),
              nodeId: nodeToExecute.id,
              nodeLabel: nodeToExecute.data.label,
              message: `No outgoing ${decision} path. Workflow finished.`,
              status: 'completed',
            });
          }
        });
        break;
      }

      // Record traversed edge for UI animation
      await step.run(`edge-${nextEdge.id}`, async () => {
        const state = runStore.get(runId);
        if (state) {
          state.traversedEdges.push(nextEdge.id);
        }
      });

      currentNode = nodes.find((n) => n.id === nextEdge.target);
    }

    return { runId, stepsExecuted: stepCount };
  }
);