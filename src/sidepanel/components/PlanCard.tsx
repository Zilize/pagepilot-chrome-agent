import React, { useState } from 'react';
import {
  Check,
  ChevronDown,
  Circle,
  ListChecks,
  Loader2,
  Minus,
  X,
} from 'lucide-react';
import type { AgentPlan, PlanStepStatus } from '../../types/messages';
import { Collapsible } from './Collapsible';

interface PlanCardProps {
  plan: AgentPlan;
  isActive?: boolean;
}

function StepStatusIcon({ status }: { status: PlanStepStatus }) {
  switch (status) {
    case 'done':
      return (
        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#141416] text-white">
          <Check className="h-2.5 w-2.5 stroke-[2.6]" />
        </span>
      );
    case 'in_progress':
      return (
        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#111113]" />
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-[#FAD5D5] bg-[#FFF5F5] text-[#DC2626]">
          <X className="h-2.5 w-2.5 stroke-[2.5]" />
        </span>
      );
    case 'skipped':
      return (
        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-[#DCDDE2] text-[#8E8E98]">
          <Minus className="h-2.5 w-2.5" />
        </span>
      );
    default:
      return (
        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
          <Circle className="h-3.5 w-3.5 text-[#DCDDE2]" />
        </span>
      );
  }
}

export const PlanCard: React.FC<PlanCardProps> = ({ plan, isActive = false }) => {
  const [expanded, setExpanded] = useState(true);
  const doneCount = plan.steps.filter((s) => s.status === 'done').length;
  const totalCount = plan.steps.length;
  const progressPct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
  const allDone = totalCount > 0 && doneCount === totalCount;

  return (
    <div className="pp-animate-in pp-card-hover rounded-xl border border-[#ECECEE] bg-white shadow-[0_1px_2px_rgba(17,17,19,0.025)] overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 text-left hover:bg-[#F9F9FA] transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border transition-colors ${
              allDone
                ? 'bg-[#F2FBF5] border-[#D3F0DD] text-[#15803D]'
                : 'bg-[#F7F7F8] border-[#ECECEE] text-[#52525B]'
            }`}
          >
            <ListChecks className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[10.5px] font-medium tracking-wide text-[#8E8E98]">
                执行计划
              </span>
              {isActive && (
                <span className="inline-flex h-1.5 w-1.5 rounded-full bg-[#141416] animate-pulse" />
              )}
            </div>
            <p className="text-[12.5px] font-semibold text-[#111113] truncate mt-0.5 tracking-[-0.015em]">
              {plan.goal}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span
            className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium tabular-nums transition-colors ${
              allDone
                ? 'bg-[#F2FBF5] text-[#15803D]'
                : 'bg-[#F7F7F8] text-[#52525B]'
            }`}
          >
            {doneCount} / {totalCount}
          </span>
          <ChevronDown
            className={`pp-chevron h-3.5 w-3.5 text-[#8E8E98] ${
              expanded ? 'rotate-0' : '-rotate-90'
            }`}
          />
        </div>
      </button>

      {/* Razor-thin animated progress bar */}
      <div className="h-[1.5px] w-full bg-[#F4F4F6]">
        <div
          className={`h-full transition-all duration-300 ease-out ${
            allDone ? 'bg-[#15803D]' : 'bg-[#141416]'
          }`}
          style={{ width: `${progressPct}%` }}
        />
      </div>

      <Collapsible open={expanded}>
        <div className="px-3.5 py-2.5 space-y-1.5">
          {plan.steps.map((step, idx) => (
            <div
              key={step.id || idx}
              className={`flex items-start gap-2.5 text-[12px] rounded-lg px-2 py-1 -mx-2 transition-colors ${
                step.status === 'in_progress' ? 'bg-[#F7F7F8]' : ''
              }`}
            >
              <div className="mt-0.5">
                <StepStatusIcon status={step.status} />
              </div>
              <div className="min-w-0 flex-1">
                <div
                  className={
                    step.status === 'done'
                      ? 'text-[#8E8E98]'
                      : step.status === 'in_progress'
                        ? 'font-medium text-[#111113]'
                        : step.status === 'failed'
                          ? 'font-medium text-[#DC2626]'
                          : 'text-[#52525B]'
                  }
                >
                  {step.title}
                </div>
                {step.note && (
                  <p className="text-[11px] text-[#8E8E98] mt-0.5 leading-snug">{step.note}</p>
                )}
              </div>
            </div>
          ))}
        </div>
      </Collapsible>
    </div>
  );
};
