import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ListChecks,
  Loader2,
  Shield,
} from 'lucide-react';
import type { ToolStepRecord, ToolStepStatus } from '../../types/messages';
import { Collapsible } from './Collapsible';

interface StepsTimelineProps {
  steps: ToolStepRecord[];
  isStreaming?: boolean;
}

function StepIcon({ status }: { status: ToolStepStatus }) {
  switch (status) {
    case 'running':
      return <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#111113]" />;
    case 'awaiting_approval':
      return <Shield className="h-3 w-3 shrink-0 text-[#C27803]" />;
    case 'completed':
    case 'approved':
      return <Check className="h-3 w-3 shrink-0 text-[#15803D]" />;
    case 'denied':
      return <Shield className="h-3 w-3 shrink-0 text-[#8E8E98]" />;
    case 'error':
      return <AlertCircle className="h-3 w-3 shrink-0 text-[#DC2626]" />;
  }
}

function getFriendlyStatus(status: ToolStepStatus): {
  text: string;
  className: string;
} {
  switch (status) {
    case 'running':
      return {
        text: '正在执行',
        className: 'bg-[#F4F4F6] text-[#111113]',
      };
    case 'awaiting_approval':
      return {
        text: '等待你的确认',
        className: 'bg-[#FFFBF0] text-[#C27803] border border-[#F7E3B5]',
      };
    case 'completed':
    case 'approved':
      return {
        text: '已完成',
        className: 'bg-[#F2FBF5] text-[#15803D] border border-[#D3F0DD]',
      };
    case 'denied':
      return {
        text: '已取消',
        className: 'bg-[#F4F4F6] text-[#52525B]',
      };
    case 'error':
      return {
        text: '遇到问题',
        className: 'bg-[#FFF5F5] text-[#DC2626] border border-[#FAD5D5]',
      };
  }
}

function formatDuration(startedAt: number, finishedAt?: number): string {
  if (!finishedAt) return '';
  const ms = Math.max(0, finishedAt - startedAt);
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function getFriendlyActionNote(step: ToolStepRecord): string {
  if (step.summary && step.summary.trim().length > 0) {
    return step.summary.trim();
  }
  const input = step.input as Record<string, unknown> | undefined;
  if (input) {
    if (typeof input.reason === 'string' && input.reason.trim()) {
      return input.reason.trim();
    }
    if (typeof input.text === 'string' && input.text.trim()) {
      return `在页面中输入「${input.text.trim()}」`;
    }
    if (typeof input.url === 'string' && input.url.trim()) {
      return `打开网页 ${input.url.trim()}`;
    }
    if (typeof input.query === 'string' && input.query.trim()) {
      return `在页面中查找「${input.query.trim()}」`;
    }
    if (typeof input.valueOrLabel === 'string' && input.valueOrLabel.trim()) {
      return `选择选项「${input.valueOrLabel.trim()}」`;
    }
  }
  return step.label || '在当前页面执行操作';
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
    <div className="pp-animate-in pp-card-hover rounded-xl border border-[#ECECEE] bg-white shadow-[0_1px_2px_rgba(17,17,19,0.025)] overflow-hidden">
      <button
        type="button"
        onClick={() => setCollapsed((v) => !v)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[#F9F9FA] transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {runningStep ? (
            <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#111113]" />
          ) : (
            <ListChecks className="h-3.5 w-3.5 shrink-0 text-[#8E8E98]" />
          )}
          <span className="text-[11.5px] font-medium text-[#52525B] truncate">
            {runningStep
              ? `${runningStep.label}…`
              : `执行步骤 · ${visibleSteps.length}${errorCount > 0 ? `（${errorCount} 异常）` : ''}`}
          </span>
        </div>
        <ChevronDown
          className={`pp-chevron h-3.5 w-3.5 shrink-0 text-[#8E8E98] ${
            collapsed ? '-rotate-90' : 'rotate-0'
          }`}
        />
      </button>

      <Collapsible open={!collapsed}>
        <div className="border-t border-[#ECECEE] divide-y divide-[#F4F4F6]">
          {visibleSteps.map((step) => {
            const isOpen = Boolean(expandedIds[step.id]);
            const duration = formatDuration(step.startedAt, step.finishedAt);
            const friendlyStatus = getFriendlyStatus(step.status);
            const actionNote = getFriendlyActionNote(step);

            return (
              <div key={step.id}>
                <button
                  type="button"
                  onClick={() => toggleItem(step.id)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left transition-colors group cursor-pointer ${
                    step.status === 'awaiting_approval'
                      ? 'bg-[#FFFBF0]/80 hover:bg-[#FFFBF0]'
                      : step.status === 'running'
                        ? 'bg-[#F7F7F8]'
                        : 'hover:bg-[#F9F9FA]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <StepIcon status={step.status} />
                    <span
                      className={`text-[12px] shrink-0 ${
                        step.status === 'running' || step.status === 'awaiting_approval'
                          ? 'font-medium text-[#111113]'
                          : step.status === 'error'
                            ? 'text-[#DC2626]'
                            : 'text-[#18181B]'
                      }`}
                    >
                      {step.label}
                    </span>
                    {step.summary && step.summary !== step.label && (
                      <span className="text-[11px] text-[#8E8E98] truncate">
                        {step.summary}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {duration && (
                      <span className="text-[10.5px] font-mono text-[#8E8E98] tabular-nums">
                        {duration}
                      </span>
                    )}
                    <ChevronDown
                      className={`pp-chevron h-3 w-3 ${
                        isOpen
                          ? 'rotate-0 text-[#52525B]'
                          : '-rotate-90 text-[#DCDDE2] group-hover:text-[#8E8E98]'
                      }`}
                    />
                  </div>
                </button>

                <Collapsible open={isOpen}>
                  <div className="mx-3 mb-2 mt-0.5 rounded-lg bg-[#F7F7F8] border border-[#ECECEE] px-2.5 py-2 space-y-2 text-[11.5px]">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${friendlyStatus.className}`}
                      >
                        {friendlyStatus.text}
                      </span>
                      {duration && (
                        <span className="text-[10.5px] text-[#8E8E98] tabular-nums">
                          耗时 {duration}
                        </span>
                      )}
                    </div>

                    <div>
                      <div className="text-[10px] font-medium text-[#8E8E98] mb-0.5">操作说明</div>
                      <div className="text-[#18181B] leading-relaxed break-words">{actionNote}</div>
                    </div>

                    {step.outputSummary && step.status !== 'running' && (
                      <div className="pt-1 border-t border-[#ECECEE]">
                        <div className="text-[10px] font-medium text-[#8E8E98] mb-0.5">页面反馈</div>
                        <div
                          className={`leading-relaxed break-words ${
                            step.status === 'error' ? 'text-[#DC2626]' : 'text-[#52525B]'
                          }`}
                        >
                          {step.outputSummary}
                        </div>
                      </div>
                    )}
                  </div>
                </Collapsible>
              </div>
            );
          })}
        </div>
      </Collapsible>
    </div>
  );
};
