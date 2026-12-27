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
    <div className="pp-animate-in rounded-xl border border-[#F59E0B]/40 bg-white shadow-[0_4px_18px_rgba(217,119,6,0.08)] overflow-hidden">
      <div className="h-[2.5px] w-full bg-gradient-to-r from-[#F59E0B] via-[#D97706] to-[#F59E0B]" />
      <div className="p-3.5 space-y-3">
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#FEF3C7] border border-[#F59E0B]/30 text-[#B45309]">
            <Shield className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[#18181B] tracking-[-0.015em]">
              <span>需要你的确认</span>
              <span className="rounded-full bg-[#FEF3C7] px-1.5 py-0.5 text-[10px] font-medium text-[#B45309]">
                敏感操作
              </span>
            </div>
            <p className="text-[12px] text-[#52525B] mt-0.5 leading-relaxed">{approval.reason}</p>
          </div>
        </div>

        <div className="rounded-lg bg-[#FAFAF8] border border-[#EAEAE6] border-l-2 border-l-[#D97706] px-3 py-2 text-[12px]">
          <div className="font-medium text-[#18181B]">{approval.label}</div>
          <div className="text-[11.5px] text-[#52525B] mt-0.5 break-words">{approval.summary}</div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <button
            type="button"
            onClick={() => onDecision('approve')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#18181B] px-3 py-1.5 text-[12px] font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.12)] hover:bg-[#2E2E32] active:bg-black transition-colors cursor-pointer"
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
    </div>
  );
};
