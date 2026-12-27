import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  Copy,
  FileText,
  GitCompare,
  Globe,
  Hand,
  History,
  Layers,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Shield,
  Square,
  StopCircle,
} from 'lucide-react';
import type {
  ActiveRunState,
  ActiveTabSummary,
  ChatSession,
  ClientPortMessage,
  ExtensionSettings,
  ServerPortMessage,
  TokenAuditStore,
} from '../../src/types/messages';
import { DEFAULT_SETTINGS, findPreset } from '../../src/shared/presets';
import {
  appendTokenAuditRecord,
  createEmptyTokenAuditStore,
} from '../../src/shared/tokenAudit';
import { upsertSessionSorted } from '../../src/shared/sessionUtils';
import { writeClipboardInDocument } from '../../src/content/clipboardBridge';
import { ApprovalCard } from '../../src/sidepanel/components/ApprovalCard';
import { HistoryDrawer } from '../../src/sidepanel/components/HistoryDrawer';
import { OutcomeCard } from '../../src/sidepanel/components/OutcomeCard';
import { PlanCard } from '../../src/sidepanel/components/PlanCard';
import { SettingsModal } from '../../src/sidepanel/components/SettingsModal';
import { StepsTimeline } from '../../src/sidepanel/components/StepsTimeline';

const QUICK_PROMPTS = [
  {
    icon: FileText,
    title: '总结当前页面要点',
    prompt: '请读取当前网页，提炼核心内容与 3~5 条关键要点。',
  },
  {
    icon: Search,
    title: '页内查找并定位内容',
    prompt: '帮我在当前页面查找和价格或主要功能相关的内容并滚动定位。',
  },
  {
    icon: Layers,
    title: '整理当前打开的标签页',
    prompt: '列出我当前打开的所有标签页，按主题分组，并告诉我哪些重复或可以关闭。',
  },
  {
    icon: GitCompare,
    title: '多步搜索并整理对比',
    prompt: '在当前网站搜索一个关键词，浏览前两个结果，然后帮我整理成对比清单。',
  },
];

const MARKDOWN_COMPONENTS = {
  a: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      {...props}
    >
      {children}
    </a>
  ),
};

export default function App() {
  const portRef = useRef<chrome.runtime.Port | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isNearBottomRef = useRef<boolean>(true);
  const testingConnRef = useRef<boolean>(false);

  const [settings, setSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>('');
  const [tokenAudit, setTokenAudit] = useState<TokenAuditStore>(() =>
    createEmptyTokenAuditStore(),
  );
  const [runState, setRunState] = useState<ActiveRunState>({
    sessionId: null,
    phase: 'idle',
    currentActionLabel: null,
    stepCount: 0,
    pendingApproval: null,
    controlledTabId: null,
    takeoverReason: null,
  });
  const [activeTab, setActiveTab] = useState<ActiveTabSummary>({
    id: null,
    title: '正在识别当前标签页…',
    url: '',
    injectable: true,
  });

  const [input, setInput] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 4000);
  }, []);

  const sendPortMessage = useCallback(
    (msg: ClientPortMessage) => {
      if (!portRef.current) {
        showToast('后台连接尚未就绪，正在尝试重新连接…');
        return;
      }
      try {
        portRef.current.postMessage(msg);
      } catch {
        showToast('与后台通信中断，请重新打开侧边栏或重试。');
      }
    },
    [showToast],
  );

  useEffect(() => {
    let disposed = false;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (disposed) return;
      const port = chrome.runtime.connect({ name: 'pagepilot-sidepanel' });
      portRef.current = port;

      port.onMessage.addListener((msg: ServerPortMessage) => {
        switch (msg.type) {
          case 'STATE_SYNC':
            setSettings(msg.settings);
            setSessions(msg.sessions);
            setActiveSessionId(msg.activeSessionId);
            setRunState(msg.runState);
            setActiveTab(msg.activeTab);
            break;

          case 'SESSION_UPDATED':
            setSessions((prev) => {
              const existing = prev.find((s) => s.id === msg.session.id);
              if (!existing) return upsertSessionSorted(prev, msg.session);
              if (existing.updatedAt === msg.session.updatedAt) {
                return prev.map((s) => (s.id === msg.session.id ? msg.session : s));
              }
              return upsertSessionSorted(prev, msg.session);
            });
            break;

          case 'RUN_STATE_UPDATED':
            setRunState(msg.runState);
            break;

          case 'ACTIVE_TAB_UPDATED':
            setActiveTab(msg.activeTab);
            break;

          case 'SETTINGS_UPDATED':
            setSettings(msg.settings);
            break;

          case 'TEST_CONNECTION_RESULT':
            testingConnRef.current = false;
            setTestingConn(false);
            setTestResult({ ok: msg.ok, message: msg.message });
            break;

          case 'TOKEN_AUDIT_SYNC':
            setTokenAudit(msg.store);
            break;

          case 'TOKEN_AUDIT_RECORD_ADDED':
            setTokenAudit((prev) => {
              if (prev.records.some((r) => r.id === msg.record.id)) {
                return prev;
              }
              const next = appendTokenAuditRecord(prev, msg.record);
              return {
                ...next,
                archivedBuckets: msg.archivedBuckets,
              };
            });
            break;

          case 'ERROR_TOAST':
            showToast(msg.message);
            break;

          case 'WRITE_CLIPBOARD': {
            const writeText = async (): Promise<boolean> => {
              if (navigator.clipboard?.writeText) {
                try {
                  await navigator.clipboard.writeText(msg.text);
                  return true;
                } catch {
                  // Fall through to execCommand('copy') using extension clipboardWrite permission
                }
              }
              return writeClipboardInDocument(msg.text);
            };
            writeText()
              .then((ok) => {
                port.postMessage({
                  type: 'WRITE_CLIPBOARD_RESULT',
                  requestId: msg.requestId,
                  ok,
                } satisfies ClientPortMessage);
              })
              .catch(() => {
                port.postMessage({
                  type: 'WRITE_CLIPBOARD_RESULT',
                  requestId: msg.requestId,
                  ok: false,
                } satisfies ClientPortMessage);
              });
            break;
          }
        }
      });

      port.onDisconnect.addListener(() => {
        if (portRef.current === port) {
          portRef.current = null;
        }
        if (testingConnRef.current) {
          testingConnRef.current = false;
          setTestingConn(false);
          setTestResult({
            ok: false,
            message: '后台连接意外断开，请点击重试（已保留当前填写内容）。',
          });
        }
        if (!disposed) {
          reconnectTimer = window.setTimeout(connect, 500);
        }
      });

      port.postMessage({ type: 'INIT_STATE' } satisfies ClientPortMessage);
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      portRef.current?.disconnect();
      portRef.current = null;
    };
  }, [showToast]);

  // Auto-grow textarea height smoothly (22px ~ 112px)
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(112, Math.max(22, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
  }, [input]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? sessions[0] ?? null,
    [sessions, activeSessionId],
  );

  const isCurrentSessionRunning =
    runState.sessionId !== null &&
    runState.sessionId === activeSession?.id &&
    runState.phase !== 'idle';

  const otherRunningSession = useMemo(() => {
    if (!runState.sessionId || runState.phase === 'idle' || runState.sessionId === activeSession?.id) {
      return null;
    }
    return sessions.find((s) => s.id === runState.sessionId) ?? null;
  }, [runState.sessionId, runState.phase, activeSession?.id, sessions]);

  const showControlledTabBanner =
    runState.phase !== 'idle' &&
    runState.controlledTabId !== null &&
    activeTab.id !== null &&
    activeTab.id !== runState.controlledTabId;

  const showRestrictedBanner = !activeTab.injectable && Boolean(activeTab.restrictedReason);
  const hasTopNotice =
    showRestrictedBanner || showControlledTabBanner || Boolean(otherRunningSession) || Boolean(toast);

  const currentPreset = findPreset(settings.presetId);
  const needsConfig = currentPreset.requiresApiKey && !settings.apiKey.trim();

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distance < 120;
    isNearBottomRef.current = near;
    setShowScrollBottom(!near && el.scrollHeight > el.clientHeight + 160);
  }, []);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    isNearBottomRef.current = true;
    setShowScrollBottom(false);
    bottomRef.current?.scrollIntoView({ behavior });
  }, []);

  useEffect(() => {
    const lastMsg = activeSession?.messages[activeSession.messages.length - 1];
    if (
      isNearBottomRef.current ||
      Boolean(runState.pendingApproval) ||
      runState.phase === 'human_takeover' ||
      Boolean(lastMsg?.outcome)
    ) {
      bottomRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [activeSession?.messages, runState.pendingApproval, runState.phase]);

  // Reset scroll lock when switching sessions
  useEffect(() => {
    isNearBottomRef.current = true;
    setShowScrollBottom(false);
    bottomRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [activeSessionId]);

  const handleCopyMessage = useCallback(
    async (msgId: string, text: string) => {
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        setCopiedMsgId(msgId);
        window.setTimeout(() => {
          setCopiedMsgId((cur) => (cur === msgId ? null : cur));
        }, 1800);
      } catch {
        showToast('复制失败，请手动选中文本复制。');
      }
    },
    [showToast],
  );

  const handleSubmit = (overridePrompt?: string) => {
    const text = (overridePrompt ?? input).trim();
    if (!text || !activeSession) return;

    if (needsConfig) {
      setSettingsOpen(true);
      showToast('请先在设置中填写 API Key 后再开始对话。');
      return;
    }

    if (isCurrentSessionRunning && runState.phase === 'running') {
      sendPortMessage({
        type: 'STEER_RUN',
        sessionId: activeSession.id,
        message: text,
      });
      setInput('');
      return;
    }

    if (isCurrentSessionRunning && runState.phase === 'human_takeover') {
      sendPortMessage({
        type: 'RESUME_FROM_TAKEOVER',
        sessionId: activeSession.id,
        note: text,
      });
      setInput('');
      return;
    }

    if (runState.phase !== 'idle') {
      showToast('当前有任务正在执行或等待确认，请先完成当前步骤或点击停止。');
      return;
    }

    isNearBottomRef.current = true;
    sendPortMessage({
      type: 'SEND_PROMPT',
      sessionId: activeSession.id,
      prompt: text,
    });
    if (!overridePrompt) setInput('');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const toggleApprovalModeQuick = () => {
    const next: ExtensionSettings = {
      ...settings,
      approvalMode: settings.approvalMode === 'ask' ? 'auto' : 'ask',
    };
    sendPortMessage({ type: 'SAVE_SETTINGS', settings: next });
  };

  return (
    <div className="h-screen w-full flex flex-col bg-white text-[#111113] overflow-hidden">
      {/* Conditional Lightweight Top Notices (No duplicate inner title bar) */}
      {hasTopNotice && (
        <div className="shrink-0 px-3.5 pt-2.5 space-y-1.5">
          {showRestrictedBanner && (
            <div className="pp-animate-in rounded-xl bg-[#F7F7F8] border border-[#ECECEE] px-3 py-1.5 text-[11px] text-[#52525B] leading-snug">
              {activeTab.restrictedReason}（仍可进行普通对话）
            </div>
          )}

          {showControlledTabBanner && (
            <button
              type="button"
              onClick={() => sendPortMessage({ type: 'FOCUS_CONTROLLED_TAB' })}
              className="pp-animate-in pp-interactive w-full flex items-center justify-between gap-2 rounded-xl border border-[#ECECEE] bg-[#F7F7F8] px-3 py-1.5 text-[11px] text-[#111113] hover:bg-[#EFEFF2] cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                <span className="h-1.5 w-1.5 rounded-full bg-[#141416] shrink-0" />
                <span className="truncate">
                  {runState.phase === 'human_takeover'
                    ? '接管中的任务在另一标签页'
                    : 'Agent 正在另一标签页后台执行'}
                </span>
              </span>
              <span className="shrink-0 font-medium text-[#52525B]">切回任务页 →</span>
            </button>
          )}

          {otherRunningSession && (
            <button
              type="button"
              onClick={() =>
                sendPortMessage({ type: 'SELECT_SESSION', sessionId: otherRunningSession.id })
              }
              className="pp-animate-in pp-interactive w-full flex items-center justify-between gap-2 rounded-xl bg-[#141416] px-3 py-1.5 text-[11px] text-white hover:bg-[#2C2C30] cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                <Loader2 className="h-3 w-3 animate-spin shrink-0" />
                <span className="truncate">
                  会话「{otherRunningSession.title}」正在运行
                </span>
              </span>
              <span className="shrink-0 text-[#D4D4D8]">查看 →</span>
            </button>
          )}

          {toast && (
            <div className="pp-animate-in rounded-xl bg-[#141416] px-3 py-2 text-[12px] text-white flex items-center justify-between gap-2 shadow-[0_6px_20px_rgba(17,17,19,0.12)]">
              <span>{toast}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="text-[#A1A1AA] hover:text-white text-[11px] cursor-pointer shrink-0"
              >
                关闭
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Editorial Conversation & Agent Stream */}
      <main
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="relative flex-1 overflow-y-auto px-3.5 py-4 space-y-5"
      >
        {!activeSession || activeSession.messages.length === 0 ? (
          <div className="pt-4 space-y-5 pp-animate-in">
            {needsConfig && (
              <div className="pp-card-hover rounded-xl border border-[#ECECEE] bg-[#F7F7F8] p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[12.5px] font-semibold text-[#111113]">
                    配置模型以开始使用
                  </div>
                  <p className="text-[11.5px] text-[#52525B] mt-0.5 leading-snug">
                    支持 OpenAI 兼容接口、Anthropic、Gemini 与本地 Ollama
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setTestResult(null);
                    setSettingsOpen(true);
                  }}
                  className="pp-interactive shrink-0 rounded-lg bg-[#141416] px-3 py-1.5 text-[11.5px] font-medium text-white hover:bg-[#2C2C30] cursor-pointer"
                >
                  前往设置
                </button>
              </div>
            )}

            <div className="px-0.5 space-y-1.5">
              <h1 className="text-[19px] font-semibold tracking-[-0.03em] text-[#111113] leading-snug">
                你想在浏览器里完成什么？
              </h1>
              <p className="text-[12.5px] text-[#52525B] leading-relaxed">
                直接对话问答，或交给我一个多步网页任务。我会先列出计划、实时呈现每一步操作，并在结束后核验真实结果。
              </p>
            </div>

            <div className="space-y-2">
              {QUICK_PROMPTS.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.title}
                    type="button"
                    onClick={() => handleSubmit(item.prompt)}
                    className="pp-card-hover pp-interactive group w-full flex items-center justify-between gap-3 rounded-xl border border-[#ECECEE] bg-white px-3 py-2.5 text-left shadow-[0_1px_2px_rgba(17,17,19,0.02)] cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#F7F7F8] border border-[#ECECEE] text-[#52525B] group-hover:bg-[#141416] group-hover:border-[#141416] group-hover:text-white transition-colors">
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-medium text-[#111113] tracking-[-0.01em]">
                          {item.title}
                        </div>
                        <div className="text-[11px] text-[#8E8E98] mt-0.5 truncate">
                          {item.prompt}
                        </div>
                      </div>
                    </div>
                    <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[#B8B8C2] group-hover:text-[#111113] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#F7F7F8] border border-[#ECECEE] px-2.5 py-1 text-[10.5px] text-[#52525B]">
                <Globe className="h-3 w-3 text-[#8E8E98]" />
                实时页面感知
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#F7F7F8] border border-[#ECECEE] px-2.5 py-1 text-[10.5px] text-[#52525B]">
                <Hand className="h-3 w-3 text-[#8E8E98]" />
                Esc 一键接管
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#F7F7F8] border border-[#ECECEE] px-2.5 py-1 text-[10.5px] text-[#52525B]">
                <Shield className="h-3 w-3 text-[#8E8E98]" />
                敏感操作审批
              </span>
            </div>
          </div>
        ) : (
          activeSession.messages.map((msg, idx) => {
            const isLastAssistant =
              msg.role === 'assistant' && idx === activeSession.messages.length - 1;
            const prevUserMsg =
              msg.role === 'assistant' && idx > 0 && activeSession.messages[idx - 1]?.role === 'user'
                ? activeSession.messages[idx - 1]
                : null;

            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="flex justify-end pp-animate-in">
                  <div className="max-w-[88%] rounded-2xl rounded-br-sm bg-[#F4F4F6] border border-[#EFEFF2] px-3.5 py-2.5 text-[13px] leading-relaxed text-[#111113] whitespace-pre-wrap break-words">
                    {msg.content}
                  </div>
                </div>
              );
            }

            const canContinue =
              isLastAssistant &&
              !msg.isStreaming &&
              runState.phase === 'idle' &&
              (msg.stoppedManually || msg.outcome?.status === 'partial');
            const canRetry =
              isLastAssistant &&
              !msg.isStreaming &&
              runState.phase === 'idle' &&
              Boolean(msg.error) &&
              Boolean(prevUserMsg?.content);

            return (
              <div key={msg.id} className="group space-y-3">
                {/* 1. Plan Card ("准备做什么") */}
                {msg.plan && (
                  <PlanCard
                    plan={msg.plan}
                    isActive={Boolean(msg.isStreaming && isCurrentSessionRunning)}
                  />
                )}

                {/* 2. Live Browser Tool Steps ("正在做什么") */}
                {msg.steps && msg.steps.length > 0 && (
                  <StepsTimeline steps={msg.steps} isStreaming={msg.isStreaming} />
                )}

                {/* Mid-run steering notes */}
                {msg.steeringNotes && msg.steeringNotes.length > 0 && (
                  <div className="space-y-1">
                    {msg.steeringNotes.map((note, nIdx) => (
                      <div
                        key={nIdx}
                        className="pp-animate-in rounded-lg bg-[#F7F7F8] border border-[#ECECEE] px-3 py-1.5 text-[11.5px] text-[#52525B]"
                      >
                        <span className="font-medium text-[#111113]">已追加指令：</span>
                        {note}
                      </div>
                    ))}
                  </div>
                )}

                {/* 3. Pending Sensitive Action Approval */}
                {isLastAssistant &&
                  runState.sessionId === activeSession.id &&
                  runState.phase === 'awaiting_approval' &&
                  runState.pendingApproval && (
                    <ApprovalCard
                      approval={runState.pendingApproval}
                      onDecision={(decision) =>
                        sendPortMessage({
                          type: 'RESOLVE_APPROVAL',
                          sessionId: activeSession.id,
                          approvalId: runState.pendingApproval!.approvalId,
                          decision,
                        })
                      }
                      onTakeoverPage={() =>
                        sendPortMessage({
                          type: 'PAUSE_FOR_TAKEOVER',
                          sessionId: activeSession.id,
                          reason: '页面已解锁，请亲自完成敏感操作后点击「交还并继续」',
                        })
                      }
                    />
                  )}

                {/* 3b. Active Human Takeover Handoff Card */}
                {isLastAssistant &&
                  runState.sessionId === activeSession.id &&
                  runState.phase === 'human_takeover' && (
                    <div className="pp-animate-in rounded-xl border border-[#ECECEE] bg-white shadow-[0_4px_16px_rgba(17,17,19,0.045)] overflow-hidden">
                      <div className="p-3.5 space-y-3">
                        <div className="flex items-start gap-2.5">
                          <div className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#F2FBF5] border border-[#D3F0DD] text-[#15803D]">
                            <Hand className="h-3.5 w-3.5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="h-1.5 w-1.5 rounded-full bg-[#15803D]" />
                              <span className="text-[12.5px] font-semibold text-[#111113] tracking-[-0.015em]">
                                你正在手动接管页面
                              </span>
                            </div>
                            <p className="text-[12px] text-[#52525B] mt-0.5 leading-relaxed">
                              {runState.takeoverReason ||
                                '页面交互已解锁。完成手动操作后，点击下方按钮交还控制权，PagePilot 将重新读取最新页面并继续。'}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <button
                            type="button"
                            onClick={() =>
                              sendPortMessage({
                                type: 'RESUME_FROM_TAKEOVER',
                                sessionId: activeSession.id,
                              })
                            }
                            className="pp-interactive inline-flex items-center gap-1.5 rounded-lg bg-[#141416] px-3 py-1.5 text-[12px] font-medium text-white shadow-[0_1px_2px_rgba(17,17,19,0.12)] hover:bg-[#2C2C30] cursor-pointer"
                          >
                            <Play className="h-3 w-3 fill-current" />
                            交还并继续
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              sendPortMessage({
                                type: 'STOP_RUN',
                                sessionId: activeSession.id,
                              })
                            }
                            className="pp-interactive inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-[#8E8E98] hover:bg-[#F7F7F8] hover:text-[#111113] cursor-pointer"
                          >
                            <Square className="h-3 w-3" />
                            停止任务
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                {/* 4. Final Verified Outcome Verdict ("最终是否成功") */}
                {msg.outcome && <OutcomeCard outcome={msg.outcome} />}

                {/* 5. Borderless Editorial Markdown Content */}
                {(msg.content || (msg.isStreaming && !msg.steps?.length)) && (
                  <div className="px-0.5">
                    {msg.content ? (
                      <div className="pp-markdown">
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm]}
                          components={MARKDOWN_COMPONENTS}
                        >
                          {msg.content}
                        </ReactMarkdown>
                      </div>
                    ) : (
                      <div className="inline-flex items-center gap-2 text-[12px] text-[#8E8E98]">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#111113]" />
                        正在思考…
                      </div>
                    )}
                  </div>
                )}

                {/* Manual Stop Notice */}
                {msg.stoppedManually && (
                  <div className="inline-flex items-center gap-1.5 rounded-lg bg-[#F7F7F8] border border-[#ECECEE] px-2.5 py-1.5 text-[11.5px] text-[#52525B]">
                    <StopCircle className="h-3.5 w-3.5 text-[#8E8E98]" />
                    任务已手动停止，你可以继续补充说明或接管页面。
                  </div>
                )}

                {/* Error Banner */}
                {msg.error && (
                  <div className="pp-animate-in rounded-xl border border-[#FAD5D5] bg-[#FFF5F5] px-3 py-2.5 text-[12px] text-[#DC2626] flex items-start gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    <div className="min-w-0 break-words">
                      <div className="font-semibold">执行中断</div>
                      <p className="mt-0.5 text-[11.5px] leading-relaxed">{msg.error}</p>
                    </div>
                  </div>
                )}

                {/* Subtle Footer Actions: Copy / Continue / Retry */}
                {!msg.isStreaming && (msg.content || canContinue || canRetry) && (
                  <div
                    className={`flex items-center gap-1.5 pt-0.5 transition-opacity ${
                      canContinue || canRetry || copiedMsgId === msg.id
                        ? 'opacity-100'
                        : 'opacity-0 group-hover:opacity-100'
                    }`}
                  >
                    {msg.content && (
                      <button
                        type="button"
                        onClick={() => handleCopyMessage(msg.id, msg.content)}
                        className="pp-interactive inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[#8E8E98] hover:bg-[#F7F7F8] hover:text-[#111113] cursor-pointer"
                      >
                        {copiedMsgId === msg.id ? (
                          <>
                            <Check className="h-3 w-3 text-[#111113]" />
                            <span className="text-[#111113]">已复制</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            <span>复制</span>
                          </>
                        )}
                      </button>
                    )}

                    {canContinue && (
                      <button
                        type="button"
                        onClick={() => handleSubmit('请基于当前页面最新状态继续完成剩余步骤。')}
                        className="pp-interactive inline-flex items-center gap-1 rounded-md border border-[#DCDDE2] bg-white px-2 py-0.5 text-[11px] font-medium text-[#111113] hover:bg-[#F7F7F8] cursor-pointer"
                      >
                        <Play className="h-2.5 w-2.5 fill-current" />
                        继续执行
                      </button>
                    )}

                    {canRetry && prevUserMsg && (
                      <button
                        type="button"
                        onClick={() => handleSubmit(prevUserMsg.content)}
                        className="pp-interactive inline-flex items-center gap-1 rounded-md border border-[#DCDDE2] bg-white px-2 py-0.5 text-[11px] font-medium text-[#111113] hover:bg-[#F7F7F8] cursor-pointer"
                      >
                        <RotateCcw className="h-3 w-3" />
                        重试
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </main>

      {/* Consolidated Floating Composer Footer */}
      <footer className="relative shrink-0 bg-white px-3.5 pt-1.5 pb-3 space-y-2">
        {showScrollBottom && (
          <button
            type="button"
            onClick={() => scrollToBottom('smooth')}
            title="回到底部"
            className="pp-interactive pp-animate-in absolute -top-9 right-4 h-7 w-7 rounded-full border border-[#DCDDE2] bg-white/95 text-[#111113] shadow-[0_2px_10px_rgba(17,17,19,0.08)] flex items-center justify-center hover:bg-[#141416] hover:text-white hover:border-[#141416] cursor-pointer"
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </button>
        )}

        {isCurrentSessionRunning && (
          <div className="pp-animate-in flex items-center justify-between gap-2 rounded-xl bg-white border border-[#ECECEE] px-3 py-1.5 shadow-[0_1px_4px_rgba(17,17,19,0.03)]">
            <div className="flex items-center gap-2 min-w-0">
              {runState.phase === 'awaiting_approval' ? (
                <Shield className="h-3.5 w-3.5 text-[#C27803] shrink-0" />
              ) : runState.phase === 'human_takeover' ? (
                <Hand className="h-3.5 w-3.5 text-[#15803D] shrink-0" />
              ) : (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#111113] shrink-0" />
              )}
              <span className="text-[11.5px] font-medium text-[#52525B] truncate">
                {runState.stepCount > 0 ? `第 ${runState.stepCount} 步 · ` : ''}
                {runState.currentActionLabel || '执行中…'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {runState.phase === 'running' && (
                <button
                  type="button"
                  onClick={() =>
                    activeSession &&
                    sendPortMessage({
                      type: 'PAUSE_FOR_TAKEOVER',
                      sessionId: activeSession.id,
                      reason: '你已从侧边栏手动接管页面，完成后点击「交还并继续」',
                    })
                  }
                  className="pp-interactive inline-flex items-center gap-1 rounded-md border border-[#DCDDE2] bg-white px-2 py-0.5 text-[11px] font-medium text-[#111113] hover:bg-[#F7F7F8] cursor-pointer"
                >
                  <Hand className="h-2.5 w-2.5" />
                  接管
                </button>
              )}
              {runState.phase === 'human_takeover' && (
                <button
                  type="button"
                  onClick={() =>
                    activeSession &&
                    sendPortMessage({
                      type: 'RESUME_FROM_TAKEOVER',
                      sessionId: activeSession.id,
                    })
                  }
                  className="pp-interactive inline-flex items-center gap-1 rounded-md bg-[#141416] px-2 py-0.5 text-[11px] font-medium text-white hover:bg-[#2C2C30] cursor-pointer"
                >
                  <Play className="h-2.5 w-2.5 fill-current" />
                  交还继续
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  activeSession &&
                  sendPortMessage({ type: 'STOP_RUN', sessionId: activeSession.id })
                }
                className="pp-interactive inline-flex items-center gap-1 rounded-md border border-[#DCDDE2] bg-[#F7F7F8] px-2 py-0.5 text-[11px] font-medium text-[#111113] hover:bg-[#141416] hover:text-white hover:border-[#141416] cursor-pointer"
              >
                <Square className="h-2.5 w-2.5 fill-current" />
                停止
              </button>
            </div>
          </div>
        )}

        {/* Composer Card with Integrated Bottom Control Bar */}
        <div className="rounded-2xl border border-[#ECECEE] bg-white px-3.5 pt-2.5 pb-2 shadow-[0_2px_12px_rgba(17,17,19,0.03)] focus-within:border-[#DCDDE2] focus-within:ring-2 focus-within:ring-[#141416]/6 focus-within:shadow-[0_4px_18px_rgba(17,17,19,0.055)] transition-all">
          <textarea
            ref={textareaRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              isCurrentSessionRunning && runState.phase === 'running'
                ? '运行中，输入内容可随时追加纠偏…'
                : isCurrentSessionRunning && runState.phase === 'human_takeover'
                  ? '接管完成？可附带说明并回车继续…'
                  : '给 PagePilot 发送消息或任务…'
            }
            className="w-full resize-none bg-transparent text-[13px] text-[#111113] placeholder:text-[#A1A1AA] focus:outline-none max-h-28 leading-relaxed"
            style={{ minHeight: '22px' }}
          />

          <div className="mt-2 flex items-center justify-between gap-2">
            {/* Left: Ask / Auto Approval Mode Toggle */}
            <button
              type="button"
              onClick={toggleApprovalModeQuick}
              title="点击切换敏感操作确认模式（Ask / Auto）"
              className={`pp-interactive inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium shrink-0 cursor-pointer ${
                settings.approvalMode === 'ask'
                  ? 'border-[#ECECEE] bg-[#F7F7F8] text-[#52525B] hover:border-[#DCDDE2] hover:text-[#111113]'
                  : 'border-[#141416] bg-[#141416] text-white hover:bg-[#2C2C30]'
              }`}
            >
              <Shield
                className={`h-3 w-3 ${
                  settings.approvalMode === 'ask' ? 'text-[#52525B]' : 'text-white'
                }`}
              />
              {settings.approvalMode === 'ask' ? 'Ask' : 'Auto'}
            </button>

            {/* Right: Consolidated Actions (+ / History / Settings) + Send */}
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  sendPortMessage({ type: 'CREATE_SESSION' });
                  window.setTimeout(() => textareaRef.current?.focus(), 0);
                }}
                title="新建对话"
                className="pp-interactive rounded-lg p-1.5 text-[#8E8E98] hover:bg-[#F7F7F8] hover:text-[#111113] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setHistoryOpen(true)}
                title="历史会话"
                className="pp-interactive rounded-lg p-1.5 text-[#8E8E98] hover:bg-[#F7F7F8] hover:text-[#111113] cursor-pointer"
              >
                <History className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setTestResult(null);
                  setSettingsOpen(true);
                }}
                title="模型与安全设置"
                className={`pp-interactive relative rounded-lg p-1.5 cursor-pointer ${
                  needsConfig
                    ? 'bg-[#141416] text-white hover:bg-[#2C2C30]'
                    : 'text-[#8E8E98] hover:bg-[#F7F7F8] hover:text-[#111113]'
                }`}
              >
                <Settings className="h-3.5 w-3.5" />
              </button>

              <span className="mx-1 h-3.5 w-[1px] bg-[#ECECEE]" aria-hidden="true" />

              <button
                type="button"
                disabled={!input.trim() || runState.phase === 'awaiting_approval'}
                onClick={() => handleSubmit()}
                title={
                  isCurrentSessionRunning && runState.phase === 'running'
                    ? '发送纠偏指令'
                    : isCurrentSessionRunning && runState.phase === 'human_takeover'
                      ? '附带说明并交还控制权'
                      : '发送（Enter）'
                }
                className="pp-interactive h-7 w-7 rounded-full bg-[#141416] text-white flex items-center justify-center hover:bg-[#2C2C30] disabled:bg-[#F4F4F6] disabled:text-[#B8B8C2] shrink-0 cursor-pointer disabled:cursor-not-allowed"
              >
                <ArrowUp className="h-3.5 w-3.5 stroke-[2.4]" />
              </button>
            </div>
          </div>
        </div>
      </footer>

      {/* Modals & Drawers */}
      <SettingsModal
        open={settingsOpen}
        settings={settings}
        tokenAudit={tokenAudit}
        testResult={testResult}
        testing={testingConn}
        onClose={() => setSettingsOpen(false)}
        onSave={(next) => sendPortMessage({ type: 'SAVE_SETTINGS', settings: next })}
        onRefreshAudit={() => sendPortMessage({ type: 'GET_TOKEN_AUDIT' })}
        onClearAudit={(modelKey) => {
          sendPortMessage({ type: 'CLEAR_TOKEN_AUDIT', modelKey });
          showToast(modelKey ? '已清空该模型的 Token 审计记录。' : '已清空全部 Token 审计记录。');
        }}
        onTest={(draft) => {
          if (!portRef.current) {
            setTestResult({
              ok: false,
              message: '后台连接正在恢复，请稍后再点击测试（已保留当前填写内容）。',
            });
            return;
          }
          testingConnRef.current = true;
          setTestingConn(true);
          setTestResult(null);
          sendPortMessage({ type: 'TEST_CONNECTION', settings: draft });
        }}
      />

      <HistoryDrawer
        open={historyOpen}
        sessions={sessions}
        activeSessionId={activeSession?.id ?? ''}
        runState={runState}
        onClose={() => setHistoryOpen(false)}
        onSelect={(id) => sendPortMessage({ type: 'SELECT_SESSION', sessionId: id })}
        onCreate={() => {
          sendPortMessage({ type: 'CREATE_SESSION' });
          window.setTimeout(() => textareaRef.current?.focus(), 0);
        }}
        onRename={(id, title) => sendPortMessage({ type: 'RENAME_SESSION', sessionId: id, title })}
        onDelete={(id) => sendPortMessage({ type: 'DELETE_SESSION', sessionId: id })}
      />
    </div>
  );
}
