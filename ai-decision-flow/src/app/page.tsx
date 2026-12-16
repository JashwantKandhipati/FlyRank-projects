'use client';

import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  addEdge,
  useNodesState,
  useEdgesState,
  Connection,
  Edge,
  Node,
  MarkerType,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  Play,
  Plus,
  Download,
  Upload,
  RotateCcw,
  Terminal,
  CheckCircle2,
  XCircle,
  Loader2,
} from 'lucide-react';
import { DecisionNode } from '@/components/DecisionNode';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ExecutionLog, RunState } from '@/lib/store';

const nodeTypes = { decision: DecisionNode };

const INITIAL_NODES: Node[] = [
  {
    id: 'node-1',
    type: 'decision',
    position: { x: 250, y: 40 },
    data: {
      label: 'Triage Request',
      prompt: 'Is this a technical support or bug report request?',
    },
  },
  {
    id: 'node-2',
    type: 'decision',
    position: { x: 60, y: 280 },
    data: {
      label: 'Urgency Check (Support)',
      prompt: 'Is the system completely down or blocking production?',
    },
  },
  {
    id: 'node-3',
    type: 'decision',
    position: { x: 440, y: 280 },
    data: {
      label: 'Sales Lead Check',
      prompt: 'Is the user asking about pricing, enterprise plans, or buying?',
    },
  },
];

const INITIAL_EDGES: Edge[] = [
  {
    id: 'e1-2',
    source: 'node-1',
    sourceHandle: 'YES',
    target: 'node-2',
    label: 'YES',
    style: { stroke: '#10b981', strokeWidth: 2 },
    labelStyle: { fill: '#10b981', fontWeight: 700, fontSize: 11 },
    markerEnd: { type: MarkerType.ArrowClosed, color: '#10b981' },
  },
  {
    id: 'e1-3',
    source: 'node-1',
    sourceHandle: 'NO',
    target: 'node-3',
    label: 'NO',
    style: { stroke: '#f43f5e', strokeWidth: 2 },
    labelStyle: { fill: '#f43f5e', fontWeight: 700, fontSize: 11 },
    markerEnd: { type: MarkerType.ArrowClosed, color: '#f43f5e' },
  },
];

const STORAGE_KEY = 'ai-decision-flow-graph-v1';

export default function WorkflowEditorPage() {
  const [nodes, setNodes, onNodesChange] = useNodesState(INITIAL_NODES);
  const [edges, setEdges, onEdgesChange] = useEdgesState(INITIAL_EDGES);
  const [userInput, setUserInput] = useState(
    'Our production API is returning 500 errors for all customers!'
  );
  const [isRunning, setIsRunning] = useState(false);
  const [logs, setLogs] = useState<ExecutionLog[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Load saved graph from localStorage on mount
  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed.nodes && parsed.edges) {
          setNodes(parsed.nodes);
          setEdges(parsed.edges);
        }
      } catch {
        // Fallback to default graph
      }
    }
  }, [setNodes, setEdges]);

  // Save graph locally whenever nodes or edges change
  useEffect(() => {
    const cleanNodes = nodes.map(({ data, ...rest }) => ({
      ...rest,
      data: { label: data.label, prompt: data.prompt },
    }));
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ nodes: cleanNodes, edges })
    );
  }, [nodes, edges]);

  // Connect nodes with styled YES / NO edges
  const onConnect = useCallback(
    (params: Connection) => {
      const isYes = params.sourceHandle === 'YES';
      const color = isYes ? '#10b981' : '#f43f5e';
      const newEdge: Edge = {
        ...params,
        id: `e-${params.source}-${params.sourceHandle}-${params.target}-${Date.now()}`,
        label: isYes ? 'YES' : 'NO',
        style: { stroke: color, strokeWidth: 2 },
        labelStyle: { fill: color, fontWeight: 700, fontSize: 11 },
        markerEnd: { type: MarkerType.ArrowClosed, color },
      };
      setEdges((eds) => addEdge(newEdge, eds));
    },
    [setEdges]
  );

  // Add a new decision node
  const addNode = () => {
    const id = `node-${Date.now()}`;
    const newNode: Node = {
      id,
      type: 'decision',
      position: {
        x: 180 + Math.random() * 140,
        y: 150 + Math.random() * 140,
      },
      data: {
        label: `Decision ${nodes.length + 1}`,
        prompt: 'Does the input satisfy this condition?',
      },
    };
    setNodes((nds) => [...nds, newNode]);
  };

  // Export JSON
  const handleExportJSON = () => {
    const payload = JSON.stringify({ nodes, edges }, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ai-decision-workflow.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  // Import JSON
  const handleImportJSON = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const parsed = JSON.parse(event.target?.result as string);
        if (parsed.nodes && parsed.edges) {
          setNodes(parsed.nodes);
          setEdges(parsed.edges);
        }
      } catch {
        alert('Invalid workflow JSON file.');
      }
    };
    reader.readAsText(file);
  };

  // Trigger Inngest execution and poll live state
  const runWorkflow = async () => {
    if (!userInput.trim() || isRunning) return;
    setIsRunning(true);
    setLogs([]);

    // Reset visual execution states
    setNodes((nds) =>
      nds.map((n) => ({ ...n, data: { ...n.data, execStatus: undefined } }))
    );
    setEdges((eds) =>
      eds.map((e) => ({
        ...e,
        animated: false,
        style: { ...e.style, strokeWidth: 2 },
      }))
    );

    try {
      const res = await fetch('/api/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nodes, edges, userInput }),
      });
      const { runId } = await res.json();

      // Poll status every 600ms until completed or failed
      const interval = setInterval(async () => {
        const statusRes = await fetch(`/api/status?runId=${runId}`);
        if (!statusRes.ok) return;
        const state: RunState = await statusRes.json();

        setLogs(state.logs);

        // Update node status badges & borders
        setNodes((nds) =>
          nds.map((n) => ({
            ...n,
            data: {
              ...n.data,
              execStatus: state.visitedNodes[n.id],
            },
          }))
        );

        // Animate traversed edges
        setEdges((eds) =>
          eds.map((e) => {
            const traversed = state.traversedEdges.includes(e.id);
            return {
              ...e,
              animated: traversed,
              style: {
                ...e.style,
                strokeWidth: traversed ? 3.5 : 2,
              },
            };
          })
        );

        if (state.status === 'completed' || state.status === 'failed') {
          clearInterval(interval);
          setIsRunning(false);
        }
      }, 600);
    } catch {
      setIsRunning(false);
    }
  };

  return (
    <div className="flex flex-col h-screen bg-slate-50 dark:bg-slate-950">
      {/* Top Toolbar */}
      <header className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <h1 className="font-bold text-base tracking-tight">
            AI Decision Flow
          </h1>
          <span className="text-xs text-slate-400 hidden sm:inline">
            React Flow + Inngest + Gemini
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={addNode}>
            <Plus className="w-4 h-4 mr-1" /> Add Node
          </Button>
          <Button variant="outline" size="sm" onClick={handleExportJSON}>
            <Download className="w-4 h-4 mr-1" /> Export
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload className="w-4 h-4 mr-1" /> Import
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            onChange={handleImportJSON}
            className="hidden"
          />
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setNodes(INITIAL_NODES);
              setEdges(INITIAL_EDGES);
              setLogs([]);
            }}
            title="Reset Sample Flow"
          >
            <RotateCcw className="w-4 h-4" />
          </Button>
        </div>
      </header>

      {/* Main Split View: Canvas + Execution Panel */}
      <div className="flex flex-1 overflow-hidden">
        {/* React Flow Canvas */}
        <div className="flex-1 h-full">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            nodeTypes={nodeTypes}
            fitView
          >
            <Background gap={16} size={1} />
            <Controls />
            <MiniMap zoomable pannable />
          </ReactFlow>
        </div>

        {/* Execution & Logs Sidebar */}
        <aside className="w-96 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
            <label className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Test Input Payload
            </label>
            <Input
              value={userInput}
              onChange={(e) => setUserInput(e.target.value)}
              placeholder="Enter text to evaluate..."
              className="text-sm"
            />
            <Button
              onClick={runWorkflow}
              disabled={isRunning}
              className="w-full"
            >
              {isRunning ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" /> Running via
                  Inngest...
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 mr-2" /> Run Workflow
                </>
              )}
            </Button>
          </div>

          <div className="flex items-center gap-2 px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300">
            <Terminal className="w-3.5 h-3.5" /> Execution Logs
          </div>

          <ScrollArea className="flex-1 p-4">
            {logs.length === 0 ? (
              <p className="text-xs text-slate-400 text-center mt-8">
                Click &ldquo;Run Workflow&rdquo; to execute nodes step-by-step
                through Inngest.
              </p>
            ) : (
              <div className="space-y-3">
                {logs.map((log, i) => (
                  <div
                    key={i}
                    className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                        {log.nodeLabel}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {log.timestamp}
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-400">
                      {log.message}
                    </p>
                    {log.decision && (
                      <div className="pt-1 flex items-center gap-1 font-bold">
                        {log.decision === 'YES' ? (
                          <span className="text-emerald-600 flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Branch: YES
                          </span>
                        ) : (
                          <span className="text-rose-600 flex items-center gap-1">
                            <XCircle className="w-3.5 h-3.5" /> Branch: NO
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </ScrollArea>
        </aside>
      </div>
    </div>
  );
}