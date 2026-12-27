import React from 'react';
import { Check, Hand, Shield, X } from 'lucide-react';
import type { PendingApproval } from '../../types/messages';

interface ApprovalCardProps {
  approval: PendingApproval;
  onDecision: (decision: 'approve' | 'deny' | 'takeover') => void;
  onTakeoverPage?: () => void;
}

export const ApprovalCard: React.FC<ApprovalCardProps> = ({
  approval,
  onDecision,
  onTakeoverPage,
}) => {
  return (
    <div className="rounded-xl border border-[#18181B]/25 bg-white p-3.5 shadow-[0_2px_12px_rgba(0,0,0,0.04)] space-y-3">
      <div className="flex items-start gap-2.5">
        <div className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#18181B] text-white">
          <Shield className="h-3.5 w-3.5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[12px] font-semibold text-[#18181B] tracking-[-0.01em]">
            需要你的确认
          </div>
          <p className="text-[12px] text-[#52525B] mt-0.5 leading-relaxed">{approval.reason}</p>
        </div>
      </div>

      <div className="rounded-lg bg-[#F7F7F5] border border-[#E7E7E3] px-3 py-2 text-[12px]">
        <div className="font-medium text-[#18181B]">{approval.label}</div>
        <div className="text-[11.5px] text-[#52525B] mt-0.5 break-words">{approval.summary}</div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
        <button
          type="button"
          onClick={() => onDecision('approve')}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#18181B] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-[#2E2E32] active:bg-black transition-colors cursor-pointer"
        >
          <Check className="h-3.5 w-3.5" />
          允许执行
        </button>
        <button
          type="button"
          onClick={() => (onTakeoverPage ? onTakeoverPage() : onDecision('takeover'))}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4D4CE] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#27272A] hover:bg-[#F5F5F2] transition-colors cursor-pointer"
          title="临时解锁页面由你亲自完成此步，完成后再交还控制权让 Agent 重新读取页面并继续"
        >
          <Hand className="h-3.5 w-3.5 text-[#52525B]" />
          手动接管页面
        </button>
        <button
          type="button"
          onClick={() => onDecision('deny')}
          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-[#71717A] hover:bg-[#F2F2EF] hover:text-[#18181B] transition-colors cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
          拒绝
        </button>
      </div>
    </div>
  );
};
