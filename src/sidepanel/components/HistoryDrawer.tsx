import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Hand,
  Loader2,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Shield,
  Trash2,
  X,
} from 'lucide-react';
import type { ActiveRunState, ChatSession, RunPhase } from '../../types/messages';
import {
  DEFAULT_SESSION_TITLE,
  filterSessions,
  MAX_SESSION_TITLE_LENGTH,
  MAX_STORED_SESSIONS,
} from '../../shared/sessionUtils';

interface HistoryDrawerProps {
  open: boolean;
  sessions: ChatSession[];
  activeSessionId: string;
  runState: ActiveRunState;
  onClose: () => void;
  onSelect: (id: string) => void;
  onCreate: () => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getRunBadge(phase: RunPhase): {
  label: string;
  badgeClass: string;
  icon: React.ReactNode;
} | null {
  switch (phase) {
    case 'running':
    case 'stopping':
      return {
        label: phase === 'stopping' ? '停止中' : '运行中',
        badgeClass: 'bg-[#18181B] text-[#FAFAFA]',
        icon: <Loader2 className="h-3.5 w-3.5 mt-0.5 shrink-0 animate-spin text-[#18181B]" />,
      };
    case 'awaiting_approval':
      return {
        label: '待确认',
        badgeClass: 'bg-[#FEF3C7] text-[#B45309] border border-[#F59E0B]/30',
        icon: <Shield className="h-3.5 w-3.5 mt-0.5 shrink-0 text-[#D97706]" />,
      };
    case 'human_takeover':
      return {
        label: '接管中',
        badgeClass: 'bg-[#ECFDF5] text-[#047857] border border-[#10B981]/30',
        icon: <Hand className="h-3.5 w-3.5 mt-0.5 shrink-0 text-[#059669]" />,
      };
    default:
      return null;
  }
}

export const HistoryDrawer: React.FC<HistoryDrawerProps> = ({
  open,
  sessions,
  activeSessionId,
  runState,
  onClose,
  onSelect,
  onCreate,
  onRename,
  onDelete,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const editInputRef = useRef<HTMLInputElement | null>(null);

  // Reset transient drawer states whenever the drawer closes
  useEffect(() => {
    if (!open) {
      setSearchQuery('');
      setEditingId(null);
      setEditingTitle('');
      setConfirmDeleteId(null);
    }
  }, [open]);

  // Auto-focus and select text when entering inline rename mode
  useEffect(() => {
    if (editingId && editInputRef.current) {
      editInputRef.current.focus();
      editInputRef.current.select();
    }
  }, [editingId]);

  // Layered Escape key handling: rename -> delete confirm -> search query -> close drawer
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (editingId) {
        setEditingId(null);
        setEditingTitle('');
      } else if (confirmDeleteId) {
        setConfirmDeleteId(null);
      } else if (searchQuery) {
        setSearchQuery('');
      } else {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, editingId, confirmDeleteId, searchQuery, onClose]);

  const filteredSessions = useMemo(
    () => filterSessions(sessions, searchQuery),
    [sessions, searchQuery],
  );

  if (!open) return null;

  const startRename = (session: ChatSession) => {
    setConfirmDeleteId(null);
    setEditingId(session.id);
    setEditingTitle(session.title || DEFAULT_SESSION_TITLE);
  };

  const commitRename = () => {
    if (!editingId) return;
    const trimmed = editingTitle.trim();
    const target = sessions.find((s) => s.id === editingId);
    if (trimmed && target && trimmed !== target.title) {
      onRename(editingId, trimmed);
    }
    setEditingId(null);
    setEditingTitle('');
  };

  const cancelRename = () => {
    setEditingId(null);
    setEditingTitle('');
  };

  const requestDelete = (sessionId: string) => {
    setEditingId(null);
    setConfirmDeleteId(sessionId);
  };

  const confirmDelete = (sessionId: string) => {
    setConfirmDeleteId(null);
    onDelete(sessionId);
  };

  return (
    <div className="fixed inset-0 z-40 flex bg-black/25 backdrop-blur-[1px]">
      <div className="pp-drawer-in w-[296px] max-w-[88vw] h-full bg-[#F8F8F7] border-r border-[#E5E5E0] shadow-2xl flex flex-col">
        {/* Header */}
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
              title="关闭（Esc）"
              className="rounded-lg p-1 text-[#8E8E93] hover:bg-[#ECECE8] hover:text-[#18181B] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Search Input */}
        <div className="px-2.5 pt-2.5 pb-1.5">
          <div className="flex items-center gap-1.5 rounded-lg border border-[#E5E5E0] bg-white px-2.5 py-1.5 focus-within:border-[#18181B] transition-colors">
            <Search className="h-3.5 w-3.5 text-[#8E8E93] shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setConfirmDeleteId(null);
              }}
              placeholder="搜索标题或对话内容…"
              className="min-w-0 flex-1 bg-transparent text-[11.5px] text-[#18181B] placeholder:text-[#A1A1AA] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                title="清空搜索"
                className="rounded p-0.5 text-[#8E8E93] hover:bg-[#EFEFEC] hover:text-[#18181B] cursor-pointer"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>

        {/* Session List */}
        <div className="flex-1 overflow-y-auto px-2 py-1 space-y-1">
          {filteredSessions.length === 0 ? (
            <div className="px-3 py-8 text-center space-y-2">
              <div className="text-[12px] text-[#71717A]">未找到匹配的会话</div>
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="rounded-md border border-[#DCDCD7] bg-white px-2.5 py-1 text-[11px] font-medium text-[#18181B] hover:bg-[#EFEFEC] transition-colors cursor-pointer"
                >
                  清除搜索
                </button>
              )}
            </div>
          ) : (
            filteredSessions.map((s) => {
              const active = s.id === activeSessionId;
              const isRunning = runState.sessionId === s.id && runState.phase !== 'idle';
              const runBadge = isRunning ? getRunBadge(runState.phase) : null;
              const isEditing = editingId === s.id;
              const isConfirmingDelete = confirmDeleteId === s.id;

              return (
                <div
                  key={s.id}
                  className={`group rounded-xl px-2.5 py-2 transition-all ${
                    isConfirmingDelete
                      ? 'bg-[#FAF2F2] border border-[#B42318]/30'
                      : active
                        ? 'bg-white border border-[#DCDCD7] shadow-[0_1px_4px_rgba(0,0,0,0.04)]'
                        : 'hover:bg-[#EFEFEC] border border-transparent'
                  }`}
                >
                  {isEditing ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        ref={editInputRef}
                        type="text"
                        value={editingTitle}
                        maxLength={MAX_SESSION_TITLE_LENGTH}
                        onChange={(e) => setEditingTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitRename();
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            e.stopPropagation();
                            cancelRename();
                          }
                        }}
                        onBlur={commitRename}
                        className="min-w-0 flex-1 rounded-md border border-[#18181B] bg-white px-2 py-1 text-[12px] font-medium text-[#18181B] focus:outline-none"
                      />
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={commitRename}
                        title="保存名称"
                        className="rounded-md bg-[#18181B] p-1 text-white hover:bg-[#2E2E32] cursor-pointer"
                      >
                        <Check className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={cancelRename}
                        title="取消"
                        className="rounded-md p-1 text-[#71717A] hover:bg-[#E7E7E3] hover:text-[#18181B] cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            if (isConfirmingDelete) {
                              setConfirmDeleteId(null);
                              return;
                            }
                            onSelect(s.id);
                            onClose();
                          }}
                          className="min-w-0 flex-1 text-left flex items-start gap-2 cursor-pointer"
                        >
                          {runBadge ? (
                            runBadge.icon
                          ) : (
                            <MessageSquare
                              className={`h-3.5 w-3.5 mt-0.5 shrink-0 ${
                                active ? 'text-[#18181B]' : 'text-[#A1A1AA]'
                              }`}
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className={`text-[12px] truncate ${
                                  active
                                    ? 'font-semibold text-[#18181B]'
                                    : 'font-medium text-[#52525B]'
                                }`}
                              >
                                {s.title || DEFAULT_SESSION_TITLE}
                              </span>
                              {runBadge && (
                                <span
                                  className={`shrink-0 rounded-full px-1.5 py-[1px] text-[9.5px] font-medium leading-tight ${runBadge.badgeClass}`}
                                >
                                  {runBadge.label}
                                </span>
                              )}
                            </div>
                            <div className="text-[10.5px] text-[#8E8E93] mt-0.5 tabular-nums">
                              {s.messages.length} 条消息 · {formatTime(s.updatedAt)}
                            </div>
                          </div>
                        </button>

                        {!isConfirmingDelete && (
                          <div className="flex items-center gap-0.5 shrink-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                startRename(s);
                              }}
                              className="rounded-md p-1 text-[#8E8E93] hover:bg-[#E7E7E3] hover:text-[#18181B] cursor-pointer"
                              title="重命名会话"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                requestDelete(s.id);
                              }}
                              className="rounded-md p-1 text-[#8E8E93] hover:bg-[#F3E2E2] hover:text-[#B42318] cursor-pointer"
                              title="删除会话"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>

                      {isConfirmingDelete && (
                        <div className="mt-2 pt-2 border-t border-[#B42318]/15 flex items-center justify-between gap-2">
                          <span className="text-[11px] text-[#B42318] font-medium leading-snug">
                            {isRunning ? '将停止运行中任务并删除？' : '确认删除此会话？'}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="rounded-md border border-[#DCDCD7] bg-white px-2 py-0.5 text-[10.5px] font-medium text-[#52525B] hover:bg-[#F2F2EF] cursor-pointer"
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              onClick={() => confirmDelete(s.id)}
                              className="rounded-md bg-[#B42318] px-2 py-0.5 text-[10.5px] font-medium text-white hover:bg-[#991B1B] cursor-pointer"
                            >
                              删除
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer Meta */}
        <div className="px-3.5 py-2 border-t border-[#EAEAE6] flex items-center justify-between text-[10.5px] text-[#8E8E93] tabular-nums">
          <span>
            {searchQuery.trim()
              ? `匹配 ${filteredSessions.length} / 共 ${sessions.length} 条`
              : `共 ${sessions.length} / ${MAX_STORED_SESSIONS} 条会话`}
          </span>
          <span>最近活跃置顶</span>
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
