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
      return <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#18181B]" />;
    case 'awaiting_approval':
      return <Shield className="h-3.5 w-3.5 shrink-0 text-[#18181B]" />;
    case 'completed':
    case 'approved':
      return <Check className="h-3.5 w-3.5 shrink-0 text-[#52525B]" />;
    case 'denied':
      return <Shield className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />;
    case 'error':
      return <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[#B42318]" />;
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
    if (wasStreamingRef.current && !isStreaming && visibleSteps.length >= 5) {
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
    <div className="rounded-xl border border-[#E7E7E3] bg-white overflow-hidden">
      <button
        type="button"
        onClick={() => setCollapsed((v) => !v)}
        className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-left hover:bg-[#FAFAF9] transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          {runningStep ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#18181B]" />
          ) : (
            <Terminal className="h-3.5 w-3.5 shrink-0 text-[#71717A]" />
          )}
          <span className="text-[12px] font-medium text-[#3F3F46] truncate">
            {runningStep
              ? `${runningStep.label}…`
              : isStreaming
                ? `已执行 ${visibleSteps.length} 步操作`
                : `已执行 ${visibleSteps.length} 步浏览器操作${errorCount > 0 ? ` · ${errorCount} 项异常` : ''}`}
          </span>
        </div>
        {collapsed ? (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#8E8E93]" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#8E8E93]" />
        )}
      </button>

      {!collapsed && (
        <div className="border-t border-[#EFEFEC] divide-y divide-[#F4F4F1]">
          {visibleSteps.map((step) => {
            const isOpen = Boolean(expandedIds[step.id]);
            const duration = formatDuration(step.startedAt, step.finishedAt);

            return (
              <div key={step.id} className="px-3.5 py-2">
                <button
                  type="button"
                  onClick={() => toggleItem(step.id)}
                  className="w-full flex items-start gap-2.5 text-left group cursor-pointer"
                >
                  <div className="mt-0.5">
                    <StepIcon status={step.status} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-medium text-[#18181B]">{step.label}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        {duration && (
                          <span className="text-[10.5px] text-[#A1A1AA] tabular-nums">
                            {duration}
                          </span>
                        )}
                        {isOpen ? (
                          <ChevronDown className="h-3 w-3 text-[#8E8E93]" />
                        ) : (
                          <ChevronRight className="h-3 w-3 text-[#D4D4CE] group-hover:text-[#71717A]" />
                        )}
                      </div>
                    </div>
                    <p className="text-[11.5px] text-[#52525B] leading-snug mt-0.5 break-words">
                      {step.summary}
                    </p>
                    {step.outputSummary && step.status !== 'running' && (
                      <p
                        className={`text-[11px] mt-0.5 leading-snug ${
                          step.status === 'error' ? 'text-[#B42318]' : 'text-[#8E8E93]'
                        }`}
                      >
                        {step.outputSummary}
                      </p>
                    )}
                  </div>
                </button>

                {isOpen && (
                  <div className="mt-2 ml-6 rounded-lg bg-[#F8F8F7] border border-[#E7E7E3] p-2.5 text-[11px] font-mono text-[#52525B] overflow-x-auto">
                    <div className="text-[10px] uppercase tracking-wider text-[#8E8E93] mb-1">
                      {step.toolName}
                    </div>
                    <pre className="whitespace-pre-wrap break-all">
                      {JSON.stringify(step.input, null, 2)}
                    </pre>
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
