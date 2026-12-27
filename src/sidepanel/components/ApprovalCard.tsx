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
    <div className="pp-animate-in rounded-xl border border-[#ECECEE] bg-white shadow-[0_4px_16px_rgba(17,17,19,0.045)] overflow-hidden">
      <div className="p-3.5 space-y-3">
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#FFFBF0] border border-[#F7E3B5] text-[#C27803]">
            <Shield className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[#111113] tracking-[-0.015em]">
              <span>需要你的确认</span>
              <span className="rounded-full bg-[#FFFBF0] border border-[#F7E3B5] px-1.5 py-0.5 text-[10px] font-medium text-[#C27803]">
                敏感操作
              </span>
            </div>
            <p className="text-[12px] text-[#52525B] mt-0.5 leading-relaxed">{approval.reason}</p>
          </div>
        </div>

        <div className="rounded-lg bg-[#F7F7F8] border border-[#ECECEE] border-l-2 border-l-[#C27803] px-3 py-2 text-[12px]">
          <div className="font-medium text-[#111113]">{approval.label}</div>
          <div className="text-[11.5px] text-[#52525B] mt-0.5 break-words">{approval.summary}</div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <button
            type="button"
            onClick={() => onDecision('approve')}
            className="pp-interactive inline-flex items-center gap-1.5 rounded-lg bg-[#141416] px-3 py-1.5 text-[12px] font-medium text-white shadow-[0_1px_2px_rgba(17,17,19,0.12)] hover:bg-[#2C2C30] cursor-pointer"
          >
            <Check className="h-3.5 w-3.5" />
            允许执行
          </button>
          <button
            type="button"
            onClick={() => (onTakeoverPage ? onTakeoverPage() : onDecision('takeover'))}
            className="pp-interactive inline-flex items-center gap-1.5 rounded-lg border border-[#DCDDE2] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#18181B] hover:bg-[#F7F7F8] cursor-pointer"
            title="临时解锁页面由你亲自完成此步，完成后再交还控制权让 Agent 重新读取页面并继续"
          >
            <Hand className="h-3.5 w-3.5 text-[#52525B]" />
            手动接管页面
          </button>
          <button
            type="button"
            onClick={() => onDecision('deny')}
            className="pp-interactive inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-[#8E8E98] hover:bg-[#F7F7F8] hover:text-[#111113] cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
            拒绝
          </button>
        </div>
      </div>
    </div>
  );
};
