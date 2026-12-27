import React from 'react';
import { AlertTriangle, Check, X } from 'lucide-react';
import type { OutcomeVerdict } from '../../types/messages';

interface OutcomeCardProps {
  outcome: OutcomeVerdict;
}

export const OutcomeCard: React.FC<OutcomeCardProps> = ({ outcome }) => {
  const config =
    outcome.status === 'success'
      ? {
          iconWrap: 'bg-[#18181B] text-white',
          icon: <Check className="h-3 w-3 stroke-[2.6]" />,
          badge: 'bg-[#F2F2EF] text-[#18181B]',
          label: '已完成',
        }
      : outcome.status === 'partial'
        ? {
            iconWrap: 'bg-[#EFEFEC] text-[#52525B] border border-[#D4D4CE]',
            icon: <AlertTriangle className="h-3 w-3" />,
            badge: 'bg-[#F2F2EF] text-[#52525B]',
            label: '部分完成',
          }
        : {
            iconWrap: 'bg-white text-[#B42318] border border-[#B42318]/40',
            icon: <X className="h-3 w-3 stroke-[2.5]" />,
            badge: 'bg-[#FAF2F2] text-[#B42318]',
            label: '未能完成',
          };

  return (
    <div className="rounded-xl border border-[#E7E7E3] bg-white p-3.5 space-y-2.5">
      <div className="flex items-start gap-2.5">
        <span
          className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${config.iconWrap}`}
        >
          {config.icon}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${config.badge}`}>
              {config.label}
            </span>
          </div>
          <p className="text-[12.5px] font-medium text-[#18181B] mt-1.5 leading-relaxed tracking-[-0.005em]">
            {outcome.summary}
          </p>
        </div>
      </div>

      {outcome.verification && (
        <div className="rounded-lg bg-[#F7F7F5] border border-[#ECECE8] px-3 py-2 text-[11.5px] text-[#52525B] leading-relaxed">
          <span className="font-medium text-[#18181B]">状态核验：</span>
          {outcome.verification}
        </div>
      )}

      {outcome.highlights && outcome.highlights.length > 0 && (
        <ul className="space-y-1 pl-4 list-disc text-[11.5px] text-[#52525B] marker:text-[#A1A1AA]">
          {outcome.highlights.map((item, idx) => (
            <li key={idx} className="leading-snug">
              {item}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
