'use client';

import React from 'react';
import { Handle, Position, NodeProps, useReactFlow } from '@xyflow/react';
import { Trash2, CheckCircle2, XCircle, Loader2, AlertCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';

export type DecisionNodeData = {
  label: string;
  prompt: string;
  execStatus?: 'YES' | 'NO' | 'running' | 'error';
};

export function DecisionNode({ id, data }: NodeProps) {
  const { updateNodeData, deleteElements } = useReactFlow();
  const nodeData = data as DecisionNodeData;

const statusRingMap: Record<string, string> = {
    running: 'ring-2 ring-blue-500 border-blue-500 shadow-lg shadow-blue-500/20',
    YES: 'ring-2 ring-emerald-500 border-emerald-500',
    NO: 'ring-2 ring-rose-500 border-rose-500',
    error: 'ring-2 ring-amber-500 border-amber-500',
  };

  const statusRing =
    (nodeData.execStatus && statusRingMap[nodeData.execStatus]) ||
    'border-slate-200 dark:border-slate-800';
  return (
    <div
      className={`w-72 rounded-xl bg-white dark:bg-slate-950 border-2 p-3.5 shadow-sm transition-all ${statusRing}`}
    >
      {/* Incoming Handle */}
      <Handle
        type="target"
        position={Position.Top}
        className="!w-3 !h-3 !bg-slate-400 !border-2 !border-white"
      />

      {/* Header */}
      <div className="flex items-center justify-between gap-2 mb-2">
        <Input
          value={nodeData.label}
          onChange={(e) => updateNodeData(id, { label: e.target.value })}
          className="h-7 text-xs font-semibold border-transparent hover:border-slate-200 focus:border-slate-300 px-1.5"
          placeholder="Node Name"
        />
        <div className="flex items-center gap-1 shrink-0">
          {nodeData.execStatus === 'running' && (
            <Loader2 className="w-4 h-4 text-blue-500 animate-spin" />
          )}
          {nodeData.execStatus === 'YES' && (
            <Badge className="bg-emerald-600 text-[10px] px-1.5 py-0">
              <CheckCircle2 className="w-3 h-3 mr-1" /> YES
            </Badge>
          )}
          {nodeData.execStatus === 'NO' && (
            <Badge className="bg-rose-600 text-[10px] px-1.5 py-0">
              <XCircle className="w-3 h-3 mr-1" /> NO
            </Badge>
          )}
          {nodeData.execStatus === 'error' && (
            <AlertCircle className="w-4 h-4 text-amber-500" />
          )}
          <button
            onClick={() => deleteElements({ nodes: [{ id }] })}
            className="text-slate-400 hover:text-rose-500 p-1 rounded"
            title="Delete Node"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Editable AI Prompt */}
      <div className="space-y-1">
        <label className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
          AI Decision Prompt
        </label>
        <Textarea
          value={nodeData.prompt}
          onChange={(e) => updateNodeData(id, { prompt: e.target.value })}
          placeholder="e.g., Is this a customer support request?"
          className="text-xs min-h-[64px] resize-none bg-slate-50 dark:bg-slate-900"
        />
      </div>

      {/* Outgoing YES / NO Handles */}
      <div className="flex justify-between items-center mt-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] font-semibold">
        <div className="relative flex items-center text-emerald-600">
          <span>YES</span>
          <Handle
            type="source"
            position={Position.Bottom}
            id="YES"
            style={{ left: '14px', bottom: '-18px' }}
            className="!w-3.5 !h-3.5 !bg-emerald-500 !border-2 !border-white"
          />
        </div>
        <div className="relative flex items-center text-rose-600">
          <span>NO</span>
          <Handle
            type="source"
            position={Position.Bottom}
            id="NO"
            style={{ left: 'auto', right: '10px', bottom: '-18px' }}
            className="!w-3.5 !h-3.5 !bg-rose-500 !border-2 !border-white"
          />
        </div>
      </div>
    </div>
  );
}