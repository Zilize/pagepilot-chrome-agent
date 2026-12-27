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
        badgeClass: 'bg-[#141416] text-white',
        icon: <Loader2 className="h-3.5 w-3.5 mt-0.5 shrink-0 animate-spin text-[#111113]" />,
      };
    case 'awaiting_approval':
      return {
        label: '待确认',
        badgeClass: 'bg-[#FFFBF0] text-[#C27803] border border-[#F7E3B5]',
        icon: <Shield className="h-3.5 w-3.5 mt-0.5 shrink-0 text-[#C27803]" />,
      };
    case 'human_takeover':
      return {
        label: '接管中',
        badgeClass: 'bg-[#F2FBF5] text-[#15803D] border border-[#D3F0DD]',
        icon: <Hand className="h-3.5 w-3.5 mt-0.5 shrink-0 text-[#15803D]" />,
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
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(open);
  const [searchQuery, setSearchQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const editInputRef = useRef<HTMLInputElement | null>(null);

  // Smooth drawer enter/exit transitions
  useEffect(() => {
    let raf1 = 0;
    let raf2 = 0;
    let timer = 0;

    if (open) {
      setMounted(true);
      raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => setVisible(true));
      });
    } else {
      setVisible(false);
      timer = window.setTimeout(() => setMounted(false), 240);
    }

    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      window.clearTimeout(timer);
    };
  }, [open]);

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

  if (!mounted) return null;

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
    <div
      data-visible={visible ? 'true' : 'false'}
      className="pp-backdrop fixed inset-0 z-40 flex bg-black/20 backdrop-blur-[2px]"
    >
      <div
        data-visible={visible ? 'true' : 'false'}
        className="pp-drawer-panel w-[296px] max-w-[88vw] h-full bg-white border-r border-[#ECECEE] shadow-[8px_0_32px_rgba(17,17,19,0.08)] flex flex-col"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-3.5 py-3 border-b border-[#ECECEE]">
          <span className="text-[12.5px] font-semibold text-[#111113] tracking-[-0.01em]">
            历史会话
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                onCreate();
                onClose();
              }}
              className="pp-interactive inline-flex items-center gap-1 rounded-lg bg-[#141416] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#2C2C30] cursor-pointer"
            >
              <Plus className="h-3 w-3" />
              新对话
            </button>
            <button
              type="button"
              onClick={onClose}
              title="关闭（Esc）"
              className="pp-interactive rounded-lg p-1 text-[#8E8E98] hover:bg-[#F7F7F8] hover:text-[#111113] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Search Input */}
        <div className="px-2.5 pt-2.5 pb-1.5">
          <div className="flex items-center gap-1.5 rounded-xl border border-[#DCDDE2] bg-white px-2.5 py-1.5 focus-within:border-[#141416] focus-within:ring-2 focus-within:ring-[#141416]/8 transition-all">
            <Search className="h-3.5 w-3.5 text-[#8E8E98] shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setConfirmDeleteId(null);
              }}
              placeholder="搜索标题或对话内容…"
              className="min-w-0 flex-1 bg-transparent text-[11.5px] text-[#111113] placeholder:text-[#A1A1AA] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                title="清空搜索"
                className="pp-interactive rounded p-0.5 text-[#8E8E98] hover:bg-[#F7F7F8] hover:text-[#111113] cursor-pointer"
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
              <div className="text-[12px] text-[#8E8E98]">未找到匹配的会话</div>
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="pp-interactive rounded-lg border border-[#DCDDE2] bg-white px-2.5 py-1 text-[11px] font-medium text-[#111113] hover:bg-[#F7F7F8] cursor-pointer"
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
                      ? 'bg-[#FFF5F5] border border-[#FAD5D5]'
                      : active
                        ? 'bg-[#F7F7F8] border border-[#DCDDE2] shadow-[0_1px_3px_rgba(17,17,19,0.03)]'
                        : 'hover:bg-[#F7F7F8] border border-transparent'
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
                        className="min-w-0 flex-1 rounded-lg border border-[#141416] bg-white px-2 py-1 text-[12px] font-medium text-[#111113] focus:outline-none focus:ring-2 focus:ring-[#141416]/8"
                      />
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={commitRename}
                        title="保存名称"
                        className="pp-interactive rounded-lg bg-[#141416] p-1 text-white hover:bg-[#2C2C30] cursor-pointer"
                      >
                        <Check className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={cancelRename}
                        title="取消"
                        className="pp-interactive rounded-lg p-1 text-[#8E8E98] hover:bg-[#EFEFF2] hover:text-[#111113] cursor-pointer"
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
                                active ? 'text-[#111113]' : 'text-[#A1A1AA]'
                              }`}
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className={`text-[12px] truncate ${
                                  active
                                    ? 'font-semibold text-[#111113]'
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
                            <div className="text-[10.5px] text-[#8E8E98] mt-0.5 tabular-nums">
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
                              className="pp-interactive rounded-md p-1 text-[#8E8E98] hover:bg-[#EFEFF2] hover:text-[#111113] cursor-pointer"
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
                              className="pp-interactive rounded-md p-1 text-[#8E8E98] hover:bg-[#FFF5F5] hover:text-[#DC2626] cursor-pointer"
                              title="删除会话"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>

                      {isConfirmingDelete && (
                        <div className="pp-animate-in mt-2 pt-2 border-t border-[#FAD5D5] flex items-center justify-between gap-2">
                          <span className="text-[11px] text-[#DC2626] font-medium leading-snug">
                            {isRunning ? '将停止运行中任务并删除？' : '确认删除此会话？'}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="pp-interactive rounded-md border border-[#DCDDE2] bg-white px-2 py-0.5 text-[10.5px] font-medium text-[#52525B] hover:bg-[#F7F7F8] cursor-pointer"
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              onClick={() => confirmDelete(s.id)}
                              className="pp-interactive rounded-md bg-[#DC2626] px-2 py-0.5 text-[10.5px] font-medium text-white hover:bg-[#B91C1C] cursor-pointer"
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
        <div className="px-3.5 py-2 border-t border-[#ECECEE] bg-[#F7F7F8] flex items-center justify-between text-[10.5px] text-[#8E8E98] tabular-nums">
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
