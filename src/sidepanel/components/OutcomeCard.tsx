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
          topBar: 'bg-[#10B981]',
          border: 'border-[#10B981]/25',
          iconWrap: 'bg-[#ECFDF5] text-[#047857] border border-[#10B981]/30',
          icon: <Check className="h-3 w-3 stroke-[2.6]" />,
          badge: 'bg-[#ECFDF5] text-[#047857]',
          label: '已完成',
        }
      : outcome.status === 'partial'
        ? {
            topBar: 'bg-[#F59E0B]',
            border: 'border-[#F59E0B]/30',
            iconWrap: 'bg-[#FEF3C7] text-[#B45309] border border-[#F59E0B]/30',
            icon: <AlertTriangle className="h-3 w-3" />,
            badge: 'bg-[#FEF3C7] text-[#B45309]',
            label: '部分完成',
          }
        : {
            topBar: 'bg-[#B42318]',
            border: 'border-[#B42318]/30',
            iconWrap: 'bg-[#FAF2F2] text-[#B42318] border border-[#B42318]/30',
            icon: <X className="h-3 w-3 stroke-[2.5]" />,
            badge: 'bg-[#FAF2F2] text-[#B42318]',
            label: '未能完成',
          };

  return (
    <div className={`pp-animate-in rounded-xl border ${config.border} bg-white shadow-[0_2px_10px_rgba(0,0,0,0.03)] overflow-hidden`}>
      <div className={`h-[2px] w-full ${config.topBar}`} />
      <div className="p-3.5 space-y-2.5">
        <div className="flex items-start gap-2.5">
          <span
            className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${config.iconWrap}`}
          >
            {config.icon}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${config.badge}`}>
                {config.label}
              </span>
            </div>
            <p className="text-[12.5px] font-medium text-[#18181B] mt-1.5 leading-relaxed tracking-[-0.005em]">
              {outcome.summary}
            </p>
          </div>
        </div>

        {outcome.verification && (
          <div className="rounded-lg bg-[#F7F7F5] border border-[#EAEAE6] px-3 py-2 text-[11.5px] text-[#52525B] leading-relaxed flex items-start gap-2">
            <ShieldCheck className="h-3.5 w-3.5 text-[#52525B] shrink-0 mt-0.5" />
            <div className="min-w-0">
              <span className="font-medium text-[#18181B]">状态核验：</span>
              {outcome.verification}
            </div>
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
    </div>
  );
};
