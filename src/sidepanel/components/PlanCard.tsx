import React, { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  ListChecks,
  Loader2,
  Minus,
  X,
} from 'lucide-react';
import type { AgentPlan, PlanStepStatus } from '../../types/messages';

interface PlanCardProps {
  plan: AgentPlan;
  isActive?: boolean;
}

function StepStatusIcon({ status }: { status: PlanStepStatus }) {
  switch (status) {
    case 'done':
      return (
        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#18181B] text-white">
          <Check className="h-2.5 w-2.5 stroke-[2.6]" />
        </span>
      );
    case 'in_progress':
      return (
        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#18181B]" />
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-[#B42318]/40 text-[#B42318]">
          <X className="h-2.5 w-2.5 stroke-[2.5]" />
        </span>
      );
    case 'skipped':
      return (
        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-[#D4D4CE] text-[#8E8E93]">
          <Minus className="h-2.5 w-2.5" />
        </span>
      );
    default:
      return (
        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
          <Circle className="h-3.5 w-3.5 text-[#D4D4CE]" />
        </span>
      );
  }
}

export const PlanCard: React.FC<PlanCardProps> = ({ plan, isActive = false }) => {
  const [expanded, setExpanded] = useState(true);
  const doneCount = plan.steps.filter((s) => s.status === 'done').length;
  const totalCount = plan.steps.length;

  return (
    <div className="rounded-xl border border-[#E7E7E3] bg-white overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 text-left hover:bg-[#FAFAF9] transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <ListChecks className="h-3.5 w-3.5 shrink-0 text-[#52525B]" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium tracking-wide text-[#71717A]">
                执行计划
              </span>
              {isActive && (
                <span className="inline-flex h-1.5 w-1.5 rounded-full bg-[#18181B] animate-pulse" />
              )}
            </div>
            <p className="text-[12.5px] font-medium text-[#18181B] truncate mt-0.5 tracking-[-0.01em]">
              {plan.goal}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="rounded-full bg-[#F2F2EF] px-2 py-0.5 text-[11px] font-medium text-[#52525B] tabular-nums">
            {doneCount} / {totalCount}
          </span>
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 text-[#8E8E93]" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-[#8E8E93]" />
          )}
        </div>
      </button>

      {expanded && (
        <div className="border-t border-[#EFEFEC] px-3.5 py-2.5 space-y-2">
          {plan.steps.map((step, idx) => (
            <div key={step.id || idx} className="flex items-start gap-2.5 text-[12px]">
              <div className="mt-0.5">
                <StepStatusIcon status={step.status} />
              </div>
              <div className="min-w-0 flex-1">
                <div
                  className={
                    step.status === 'done'
                      ? 'text-[#8E8E93]'
                      : step.status === 'in_progress'
                        ? 'font-medium text-[#18181B]'
                        : step.status === 'failed'
                          ? 'font-medium text-[#B42318]'
                          : 'text-[#52525B]'
                  }
                >
                  {step.title}
                </div>
                {step.note && (
                  <p className="text-[11px] text-[#8E8E93] mt-0.5 leading-snug">{step.note}</p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
