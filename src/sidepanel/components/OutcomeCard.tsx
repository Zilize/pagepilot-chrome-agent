import React from 'react';
import { AlertTriangle, Check, ShieldCheck, X } from 'lucide-react';
import type { OutcomeVerdict } from '../../types/messages';

interface OutcomeCardProps {
  outcome: OutcomeVerdict;
}

export const OutcomeCard: React.FC<OutcomeCardProps> = ({ outcome }) => {
  const config =
    outcome.status === 'success'
      ? {
          iconWrap: 'bg-[#F2FBF5] text-[#15803D] border border-[#D3F0DD]',
          icon: <Check className="h-3 w-3 stroke-[2.6]" />,
          badge: 'bg-[#F2FBF5] border border-[#D3F0DD] text-[#15803D]',
          label: '已完成',
        }
      : outcome.status === 'partial'
        ? {
            iconWrap: 'bg-[#FFFBF0] text-[#C27803] border border-[#F7E3B5]',
            icon: <AlertTriangle className="h-3 w-3" />,
            badge: 'bg-[#FFFBF0] border border-[#F7E3B5] text-[#C27803]',
            label: '部分完成',
          }
        : {
            iconWrap: 'bg-[#FFF5F5] text-[#DC2626] border border-[#FAD5D5]',
            icon: <X className="h-3 w-3 stroke-[2.5]" />,
            badge: 'bg-[#FFF5F5] border border-[#FAD5D5] text-[#DC2626]',
            label: '未能完成',
          };

  return (
    <div className="pp-animate-in pp-card-hover rounded-xl border border-[#ECECEE] bg-white shadow-[0_2px_8px_rgba(17,17,19,0.03)] overflow-hidden">
      <div className="p-3.5 space-y-2.5">
        <div className="flex items-start gap-2.5">
          <span
            className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${config.iconWrap}`}
          >
            {config.icon}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span
                className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${config.badge}`}
              >
                {config.label}
              </span>
            </div>
            <p className="text-[12.5px] font-medium text-[#111113] mt-1.5 leading-relaxed tracking-[-0.005em]">
              {outcome.summary}
            </p>
          </div>
        </div>

        {outcome.verification && (
          <div className="rounded-lg bg-[#F7F7F8] border border-[#ECECEE] px-3 py-2 text-[11.5px] text-[#52525B] leading-relaxed flex items-start gap-2">
            <ShieldCheck className="h-3.5 w-3.5 text-[#52525B] shrink-0 mt-0.5" />
            <div className="min-w-0">
              <span className="font-medium text-[#111113]">状态核验：</span>
              {outcome.verification}
            </div>
          </div>
        )}

        {outcome.highlights && outcome.highlights.length > 0 && (
          <ul className="space-y-1 pl-4 list-disc text-[11.5px] text-[#52525B] marker:text-[#B8B8C2]">
            {outcome.highlights.map((item, idx) => (
              <li key={idx} className="leading-snug">
                {item}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};
