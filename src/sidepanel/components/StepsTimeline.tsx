import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Loader2,
  Shield,
  Terminal,
} from 'lucide-react';
import type { ToolStepRecord, ToolStepStatus } from '../../types/messages';

interface StepsTimelineProps {
  steps: ToolStepRecord[];
  isStreaming?: boolean;
}

function StepIcon({ status }: { status: ToolStepStatus }) {
  switch (status) {
    case 'running':
      return <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#18181B]" />;
    case 'awaiting_approval':
      return <Shield className="h-3 w-3 shrink-0 text-[#D97706]" />;
    case 'completed':
    case 'approved':
      return <Check className="h-3 w-3 shrink-0 text-[#10B981]" />;
    case 'denied':
      return <Shield className="h-3 w-3 shrink-0 text-[#A1A1AA]" />;
    case 'error':
      return <AlertCircle className="h-3 w-3 shrink-0 text-[#B42318]" />;
  }
}

function formatDuration(startedAt: number, finishedAt?: number): string {
  if (!finishedAt) return '';
  const ms = Math.max(0, finishedAt - startedAt);
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export const StepsTimeline: React.FC<StepsTimelineProps> = ({ steps, isStreaming = false }) => {
  const visibleSteps = steps.filter(
    (s) => s.toolName !== 'update_plan' && s.toolName !== 'report_outcome',
  );
  const [collapsed, setCollapsed] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const wasStreamingRef = useRef(isStreaming);

  useEffect(() => {
    if (wasStreamingRef.current && !isStreaming && visibleSteps.length >= 6) {
      setCollapsed(true);
    }
    wasStreamingRef.current = isStreaming;
  }, [isStreaming, visibleSteps.length]);

  if (visibleSteps.length === 0) return null;

  const runningStep = visibleSteps.find(
    (s) => s.status === 'running' || s.status === 'awaiting_approval',
  );
  const errorCount = visibleSteps.filter((s) => s.status === 'error').length;

  const toggleItem = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="pp-animate-in rounded-xl border border-[#E5E5E0] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.025)] overflow-hidden">
      <button
        type="button"
        onClick={() => setCollapsed((v) => !v)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[#FAFAF9] transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {runningStep ? (
            <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#18181B]" />
          ) : (
            <Terminal className="h-3 w-3 shrink-0 text-[#8E8E93]" />
          )}
          <span className="text-[11.5px] font-medium text-[#52525B] truncate">
            {runningStep
              ? `${runningStep.label}…`
              : `执行步骤 · ${visibleSteps.length}${errorCount > 0 ? `（${errorCount} 异常）` : ''}`}
          </span>
        </div>
        {collapsed ? (
          <ChevronRight className="h-3 w-3 shrink-0 text-[#A1A1AA]" />
        ) : (
          <ChevronDown className="h-3 w-3 shrink-0 text-[#A1A1AA]" />
        )}
      </button>

      {!collapsed && (
        <div className="border-t border-[#F0F0EC] divide-y divide-[#F5F5F2]">
          {visibleSteps.map((step) => {
            const isOpen = Boolean(expandedIds[step.id]);
            const duration = formatDuration(step.startedAt, step.finishedAt);
            const hasInput = step.input && Object.keys(step.input).length > 0;

            return (
              <div key={step.id}>
                <button
                  type="button"
                  onClick={() => toggleItem(step.id)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left transition-colors group cursor-pointer ${
                    step.status === 'awaiting_approval'
                      ? 'bg-[#FFFBEB]/70 hover:bg-[#FFFBEB]'
                      : step.status === 'running'
                        ? 'bg-[#F8F8F6]'
                        : 'hover:bg-[#FAFAF9]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <StepIcon status={step.status} />
                    <span
                      className={`text-[12px] shrink-0 ${
                        step.status === 'running' || step.status === 'awaiting_approval'
                          ? 'font-medium text-[#18181B]'
                          : step.status === 'error'
                            ? 'text-[#B42318]'
                            : 'text-[#27272A]'
                      }`}
                    >
                      {step.label}
                    </span>
                    {step.summary && step.summary !== step.label && (
                      <span className="text-[11px] text-[#8E8E93] truncate">
                        {step.summary}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {duration && (
                      <span className="text-[10.5px] font-mono text-[#A1A1AA] tabular-nums">
                        {duration}
                      </span>
                    )}
                    {isOpen ? (
                      <ChevronDown className="h-3 w-3 text-[#71717A]" />
                    ) : (
                      <ChevronRight className="h-3 w-3 text-[#D4D4CE] group-hover:text-[#71717A] transition-colors" />
                    )}
                  </div>
                </button>

                {isOpen && (
                  <div className="mx-3 mb-2 rounded-lg bg-[#F8F8F7] border border-[#EAEAE6] p-2.5 space-y-2 text-[11px]">
                    {step.summary && (
                      <div>
                        <div className="text-[10px] font-medium text-[#8E8E93] mb-0.5">操作说明</div>
                        <div className="text-[#3F3F46] leading-snug break-words">{step.summary}</div>
                      </div>
                    )}

                    {step.outputSummary && step.status !== 'running' && (
                      <div>
                        <div className="text-[10px] font-medium text-[#8E8E93] mb-0.5">执行结果</div>
                        <div
                          className={`leading-snug break-words ${
                            step.status === 'error' ? 'text-[#B42318]' : 'text-[#52525B]'
                          }`}
                        >
                          {step.outputSummary}
                        </div>
                      </div>
                    )}

                    <div>
                      <div className="text-[10px] font-mono text-[#8E8E93] mb-0.5">
                        {step.toolName}
                      </div>
                      {hasInput && (
                        <pre className="font-mono text-[10.5px] text-[#52525B] whitespace-pre-wrap break-all overflow-x-auto">
                          {JSON.stringify(step.input, null, 2)}
                        </pre>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
