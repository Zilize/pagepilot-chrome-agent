import React, { useEffect } from 'react';
import { MessageSquare, Plus, Trash2, X } from 'lucide-react';
import type { ChatSession } from '../../types/messages';

interface HistoryDrawerProps {
  open: boolean;
  sessions: ChatSession[];
  activeSessionId: string;
  onClose: () => void;
  onSelect: (id: string) => void;
  onCreate: () => void;
  onDelete: (id: string) => void;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const HistoryDrawer: React.FC<HistoryDrawerProps> = ({
  open,
  sessions,
  activeSessionId,
  onClose,
  onSelect,
  onCreate,
  onDelete,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 flex bg-black/25 backdrop-blur-[1px]">
      <div className="pp-drawer-in w-[288px] max-w-[85vw] h-full bg-[#F8F8F7] border-r border-[#E5E5E0] shadow-2xl flex flex-col">
        <div className="flex items-center justify-between px-3.5 py-3 border-b border-[#EAEAE6]">
          <span className="text-[12.5px] font-semibold text-[#18181B] tracking-[-0.01em]">
            历史会话
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                onCreate();
                onClose();
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-[#18181B] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#2E2E32] transition-colors cursor-pointer"
            >
              <Plus className="h-3 w-3" />
              新对话
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1 text-[#8E8E93] hover:bg-[#ECECE8] hover:text-[#18181B] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {sessions.map((s) => {
            const active = s.id === activeSessionId;
            return (
              <div
                key={s.id}
                className={`group flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 transition-all ${
                  active
                    ? 'bg-white border border-[#DCDCD7] shadow-[0_1px_4px_rgba(0,0,0,0.04)]'
                    : 'hover:bg-[#EFEFEC] border border-transparent'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelect(s.id);
                    onClose();
                  }}
                  className="min-w-0 flex-1 text-left flex items-start gap-2 cursor-pointer"
                >
                  <MessageSquare
                    className={`h-3.5 w-3.5 mt-0.5 shrink-0 ${
                      active ? 'text-[#18181B]' : 'text-[#A1A1AA]'
                    }`}
                  />
                  <div className="min-w-0">
                    <div
                      className={`text-[12px] truncate ${
                        active ? 'font-semibold text-[#18181B]' : 'font-medium text-[#52525B]'
                      }`}
                    >
                      {s.title || '新对话'}
                    </div>
                    <div className="text-[10.5px] text-[#8E8E93] mt-0.5 tabular-nums">
                      {s.messages.length} 条消息 · {formatTime(s.updatedAt)}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(s.id)}
                  className="opacity-0 group-hover:opacity-100 rounded-md p-1 text-[#8E8E93] hover:bg-[#E7E7E3] hover:text-[#18181B] transition-opacity cursor-pointer"
                  title="删除会话"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <button
        type="button"
        aria-label="关闭历史记录"
        onClick={onClose}
        className="flex-1 cursor-default"
      />
    </div>
  );
};
