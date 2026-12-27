import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Calendar,
  ChevronDown,
  Cpu,
  Database,
  Filter,
  MessageSquare,
  Server,
  Trash2,
  X,
} from 'lucide-react';
import type {
  TokenAuditSource,
  TokenAuditStore,
  TokenAuditTimeRange,
} from '../../types/messages';
import {
  aggregateByDate,
  aggregateByModel,
  aggregateByProvider,
  aggregateBySession,
  filterTokenAuditStore,
  formatExactTokens,
  formatTimestampShort,
  getProviderDisplayName,
  summarizeTokenAudit,
  toLocalDateKey,
} from '../../shared/tokenAudit';
import { Collapsible } from './Collapsible';

export type AuditBreakdownDimension = 'model' | 'provider' | 'date' | 'session';

interface TokenAuditPanelProps {
  store: TokenAuditStore;
  range: TokenAuditTimeRange;
  sourceFilter: 'all' | TokenAuditSource;
  selectedModelKey: string | null;
  onRangeChange: (range: TokenAuditTimeRange) => void;
  onSourceFilterChange: (source: 'all' | TokenAuditSource) => void;
  onSelectModelKey: (modelKey: string | null) => void;
  onClearModel: (modelKey: string) => void;
}

const RANGE_OPTIONS: { id: TokenAuditTimeRange; label: string }[] = [
  { id: 'today', label: '今日' },
  { id: '7d', label: '近 7 天' },
  { id: '30d', label: '近 30 天' },
  { id: 'all', label: '全部' },
];

const SOURCE_OPTIONS: { id: 'all' | TokenAuditSource; label: string }[] = [
  { id: 'all', label: '全部来源' },
  { id: 'agent_step', label: '对话任务' },
  { id: 'connection_test', label: '连通测试' },
];

const DIMENSION_OPTIONS: {
  id: AuditBreakdownDimension;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'model', label: '按模型', icon: Cpu },
  { id: 'provider', label: '按服务商', icon: Server },
  { id: 'date', label: '按日期', icon: Calendar },
  { id: 'session', label: '按会话', icon: MessageSquare },
];

const PAGE_SIZE = 20;

export const TokenAuditPanel: React.FC<TokenAuditPanelProps> = ({
  store,
  range,
  sourceFilter,
  selectedModelKey,
  onRangeChange,
  onSourceFilterChange,
  onSelectModelKey,
  onClearModel,
}) => {
  const [dimension, setDimension] = useState<AuditBreakdownDimension>('model');
  const [ledgerExpanded, setLedgerExpanded] = useState(true);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [confirmClearModelKey, setConfirmClearModelKey] = useState<string | null>(null);

  const todayKey = useMemo(() => toLocalDateKey(Date.now()), []);

  // Range + source filtered dataset (used for breakdown cards)
  const rangeData = useMemo(
    () =>
      filterTokenAuditStore(store, {
        range,
        source: sourceFilter,
      }),
    [store, range, sourceFilter],
  );

  // Additionally scoped by selectedModelKey (for KPI + Ledger drill-down)
  const activeData = useMemo(
    () =>
      selectedModelKey
        ? filterTokenAuditStore(store, {
            range,
            source: sourceFilter,
            modelKey: selectedModelKey,
          })
        : rangeData,
    [store, range, sourceFilter, selectedModelKey, rangeData],
  );

  const summary = useMemo(() => summarizeTokenAudit(activeData), [activeData]);
  const byModel = useMemo(() => aggregateByModel(rangeData), [rangeData]);
  const byProvider = useMemo(() => aggregateByProvider(rangeData), [rangeData]);
  const byDate = useMemo(() => aggregateByDate(activeData), [activeData]);
  const bySession = useMemo(() => aggregateBySession(activeData), [activeData]);

  const selectedModelInfo = useMemo(
    () => (selectedModelKey ? byModel.find((m) => m.key === selectedModelKey) ?? null : null),
    [byModel, selectedModelKey],
  );

  const hasAdvancedTokens =
    summary.cacheReadTokens > 0 || summary.cacheWriteTokens > 0 || summary.reasoningTokens > 0;

  const totalStoreEntries = store.records.length + store.archivedBuckets.length;
  const ioTotal = summary.inputTokens + summary.outputTokens;
  const inputSharePct = ioTotal > 0 ? Math.round((summary.inputTokens / ioTotal) * 100) : 0;
  const outputSharePct = ioTotal > 0 ? Math.max(0, 100 - inputSharePct) : 0;

  return (
    <div className="space-y-3.5 pp-animate-in">
      {/* Filter Controls: Time Range + Source */}
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center rounded-lg bg-[#F7F7F8] p-0.5 border border-[#ECECEE]">
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                onRangeChange(opt.id);
                setVisibleCount(PAGE_SIZE);
              }}
              className={`pp-interactive rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer ${
                range === opt.id
                  ? 'bg-white text-[#111113] shadow-[0_1px_2px_rgba(17,17,19,0.06)]'
                  : 'text-[#8E8E98] hover:text-[#111113]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <select
          aria-label="调用来源筛选"
          value={sourceFilter}
          onChange={(e) => {
            onSourceFilterChange(e.target.value as 'all' | TokenAuditSource);
            setVisibleCount(PAGE_SIZE);
          }}
          className="rounded-lg border border-[#DCDDE2] bg-white px-2 py-1 text-[11px] text-[#52525B] focus:border-[#141416] focus:outline-none transition-colors cursor-pointer"
        >
          {SOURCE_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      {/* Active Model Filter Chip */}
      {selectedModelKey && (
        <div className="pp-animate-in flex items-center justify-between gap-2 rounded-xl border border-[#DCDDE2] bg-[#F7F7F8] px-3 py-1.5 text-[11px]">
          <div className="flex items-center gap-1.5 min-w-0">
            <Filter className="h-3 w-3 text-[#52525B] shrink-0" />
            <span className="text-[#8E8E98] shrink-0">模型筛选</span>
            <span className="font-mono font-medium text-[#111113] truncate">
              {selectedModelInfo?.model || selectedModelKey.split('::').pop()}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {confirmClearModelKey === selectedModelKey ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onClearModel(selectedModelKey);
                    onSelectModelKey(null);
                    setConfirmClearModelKey(null);
                  }}
                  className="pp-interactive rounded-md px-1.5 py-0.5 text-[10.5px] font-medium bg-[#DC2626] text-white hover:bg-[#B91C1C] cursor-pointer"
                >
                  确认清空
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearModelKey(null)}
                  className="pp-interactive rounded-md px-1.5 py-0.5 text-[10.5px] text-[#52525B] hover:bg-[#ECECEE] cursor-pointer"
                >
                  取消
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearModelKey(selectedModelKey)}
                title="清空该模型的全部审计记录"
                className="pp-interactive inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10.5px] text-[#8E8E98] hover:bg-[#FFF5F5] hover:text-[#DC2626] cursor-pointer"
              >
                <Trash2 className="h-3 w-3" />
                清除
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onSelectModelKey(null);
                setConfirmClearModelKey(null);
              }}
              title="取消模型筛选"
              className="pp-interactive rounded-md p-0.5 text-[#8E8E98] hover:bg-[#ECECEE] hover:text-[#111113] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Exact Summary KPI Card */}
      <div className="rounded-xl border border-[#ECECEE] bg-white p-3.5 shadow-[0_1px_4px_rgba(17,17,19,0.03)] space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] font-medium text-[#8E8E98] truncate">
              {selectedModelInfo ? `${selectedModelInfo.model} 精确用量` : '累计精确 Tokens'}
            </div>
            <div
              data-testid="audit-total-tokens"
              className="mt-0.5 text-[24px] font-semibold tracking-[-0.03em] text-[#111113] tabular-nums leading-tight"
            >
              {formatExactTokens(summary.totalTokens)}
            </div>
          </div>

          <div className="text-right space-y-1 shrink-0">
            <div className="inline-flex items-center gap-1 rounded-full border border-[#ECECEE] bg-[#F7F7F8] px-2 py-0.5 text-[10.5px] font-medium text-[#18181B] tabular-nums">
              <Activity className="h-3 w-3 text-[#52525B]" />
              {formatExactTokens(summary.calls)} 次调用
            </div>
            <div className="text-[10.5px] text-[#8E8E98] tabular-nums">
              {summary.uniqueModels} 个模型
            </div>
          </div>
        </div>

        {/* Clean monochrome Input/Output balance bar */}
        {ioTotal > 0 && (
          <div className="space-y-1">
            <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[#F4F4F6] gap-[2px]">
              <div
                className="h-full bg-[#141416] transition-all duration-300 ease-out rounded-l-full"
                style={{ width: `${Math.max(2, inputSharePct)}%` }}
              />
              {outputSharePct > 0 && (
                <div
                  className="h-full bg-[#C8C8D0] transition-all duration-300 ease-out rounded-r-full"
                  style={{ width: `${Math.max(2, outputSharePct)}%` }}
                />
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-lg border border-[#ECECEE] bg-[#F7F7F8] px-2.5 py-2">
            <div className="flex items-center justify-between gap-1 text-[10.5px] text-[#8E8E98]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-[#141416]" />
                输入 Tokens
              </span>
              {ioTotal > 0 && <span className="tabular-nums">{inputSharePct}%</span>}
            </div>
            <div
              data-testid="audit-input-tokens"
              className="mt-0.5 text-[14.5px] font-semibold tabular-nums text-[#111113]"
            >
              {formatExactTokens(summary.inputTokens)}
            </div>
          </div>
          <div className="rounded-lg border border-[#ECECEE] bg-[#F7F7F8] px-2.5 py-2">
            <div className="flex items-center justify-between gap-1 text-[10.5px] text-[#8E8E98]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-[#C8C8D0]" />
                输出 Tokens
              </span>
              {ioTotal > 0 && <span className="tabular-nums">{outputSharePct}%</span>}
            </div>
            <div
              data-testid="audit-output-tokens"
              className="mt-0.5 text-[14.5px] font-semibold tabular-nums text-[#111113]"
            >
              {formatExactTokens(summary.outputTokens)}
            </div>
          </div>
        </div>

        {hasAdvancedTokens && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-2 border-t border-[#ECECEE] text-[10.5px] text-[#52525B] tabular-nums">
            {summary.cacheReadTokens > 0 && (
              <span className="inline-flex items-center gap-1">
                <span>缓存读取</span>
                <strong className="font-semibold text-[#111113] tabular-nums">
                  {formatExactTokens(summary.cacheReadTokens)}
                </strong>
                {summary.cacheHitRate !== null && (
                  <span className="rounded-full bg-[#F2FBF5] border border-[#D3F0DD] px-1.5 py-0.5 text-[9.5px] font-medium text-[#15803D] leading-none">
                    {(summary.cacheHitRate * 100).toFixed(1)}%
                  </span>
                )}
              </span>
            )}
            {summary.cacheWriteTokens > 0 && (
              <span>
                缓存写入{' '}
                <strong className="font-semibold text-[#111113] tabular-nums">
                  {formatExactTokens(summary.cacheWriteTokens)}
                </strong>
              </span>
            )}
            {summary.reasoningTokens > 0 && (
              <span>
                推理思考{' '}
                <strong className="font-semibold text-[#111113] tabular-nums">
                  {formatExactTokens(summary.reasoningTokens)}
                </strong>
              </span>
            )}
          </div>
        )}

        {summary.unreportedCalls > 0 && (
          <div className="flex items-start gap-1.5 rounded-lg bg-[#FFFBF0] border border-[#F7E3B5] px-2.5 py-1.5 text-[10.5px] text-[#C27803] leading-snug">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[#C27803]" />
            <span>
              有 {summary.unreportedCalls} 次调用的上游接口未返回 usage 字段，已按 0 记账并标注，未做估算填充。
            </span>
          </div>
        )}
      </div>

      {totalStoreEntries === 0 ? (
        <div className="rounded-xl border border-dashed border-[#DCDDE2] bg-[#F7F7F8] px-4 py-6 text-center space-y-1.5">
          <Database className="h-5 w-5 text-[#8E8E98] mx-auto" />
          <div className="text-[12.5px] font-medium text-[#111113]">暂无 Token 审计记录</div>
          <p className="text-[11px] text-[#8E8E98] leading-relaxed">
            每次模型连通性测试与多步 Agent 推理都会自动按模型、服务商和会话精确记账，所有审计数据仅保存在本地浏览器。
          </p>
        </div>
      ) : summary.calls === 0 ? (
        <div className="rounded-xl border border-dashed border-[#DCDDE2] bg-[#F7F7F8] px-4 py-5 text-center space-y-1">
          <div className="text-[12px] font-medium text-[#52525B]">当前筛选条件下无记录</div>
          <p className="text-[11px] text-[#8E8E98]">可切换时间范围或调用来源查看历史记录。</p>
        </div>
      ) : (
        <>
          {/* Dimension Switcher */}
          <div className="grid grid-cols-4 gap-1 rounded-xl bg-[#F7F7F8] p-1 border border-[#ECECEE]">
            {DIMENSION_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const active = dimension === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDimension(opt.id)}
                  className={`pp-interactive inline-flex items-center justify-center gap-1 rounded-lg px-1.5 py-1.5 text-[11px] font-medium cursor-pointer ${
                    active
                      ? 'bg-white text-[#111113] shadow-[0_1px_2px_rgba(17,17,19,0.06)]'
                      : 'text-[#8E8E98] hover:text-[#111113]'
                  }`}
                >
                  <Icon className="h-3 w-3 shrink-0" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          {/* Breakdown List */}
          <div className="space-y-1.5">
            {dimension === 'model' &&
              byModel.map((item) => {
                const isSelected = selectedModelKey === item.key;
                const pct = Math.max(0, Math.min(100, item.share * 100));
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      onSelectModelKey(isSelected ? null : item.key);
                      setVisibleCount(PAGE_SIZE);
                      setConfirmClearModelKey(null);
                    }}
                    className={`pp-card-hover w-full rounded-xl border p-2.5 text-left cursor-pointer ${
                      isSelected
                        ? 'border-[#141416] bg-[#F7F7F8]'
                        : 'border-[#ECECEE] bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono text-[12px] font-semibold text-[#111113] break-all">
                          {item.model}
                        </span>
                        <span className="rounded-md bg-[#F7F7F8] border border-[#ECECEE] px-1.5 py-0.5 text-[10px] text-[#52525B] leading-none">
                          {item.providerLabel}
                        </span>
                      </div>
                      <div className="shrink-0 text-right tabular-nums">
                        <div className="text-[12px] font-semibold text-[#111113]">
                          {formatExactTokens(item.totalTokens)}
                        </div>
                        <div className="text-[10px] text-[#8E8E98]">{pct.toFixed(1)}%</div>
                      </div>
                    </div>

                    <div className="mt-2 h-1 w-full rounded-full bg-[#F4F4F6] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#141416] transition-all duration-300 ease-out"
                        style={{ width: `${item.totalTokens > 0 ? Math.max(2, pct) : 0}%` }}
                      />
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10.5px] text-[#8E8E98] tabular-nums">
                      <span>
                        入 {formatExactTokens(item.inputTokens)} · 出{' '}
                        {formatExactTokens(item.outputTokens)}
                        {item.cacheReadTokens > 0 && (
                          <> · 缓读 {formatExactTokens(item.cacheReadTokens)}</>
                        )}
                        {item.reasoningTokens > 0 && (
                          <> · 推理 {formatExactTokens(item.reasoningTokens)}</>
                        )}
                      </span>
                      <span>
                        {item.calls} 次
                        {item.avgTokensPerCall > 0 && (
                          <> · 均 {formatExactTokens(item.avgTokensPerCall)}</>
                        )}
                      </span>
                    </div>

                    {item.responseModels.length > 0 && (
                      <div className="mt-1 text-[10px] text-[#8E8E98] font-mono truncate">
                        上游响应：{item.responseModels.join(', ')}
                      </div>
                    )}
                  </button>
                );
              })}

            {dimension === 'provider' &&
              byProvider.map((item) => {
                const pct = Math.max(0, Math.min(100, item.share * 100));
                return (
                  <div
                    key={item.key}
                    className="pp-card-hover rounded-xl border border-[#ECECEE] bg-white p-2.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[12px] font-semibold text-[#111113] truncate">
                          {item.providerLabel}
                        </span>
                        <span className="rounded-md bg-[#F7F7F8] border border-[#ECECEE] px-1.5 py-0.5 text-[10px] text-[#52525B] tabular-nums leading-none">
                          {item.modelCount} 个模型
                        </span>
                      </div>
                      <div className="shrink-0 tabular-nums text-[12px] font-semibold text-[#111113]">
                        {formatExactTokens(item.totalTokens)}{' '}
                        <span className="text-[10px] font-normal text-[#8E8E98]">
                          ({pct.toFixed(1)}%)
                        </span>
                      </div>
                    </div>
                    <div className="h-1 w-full rounded-full bg-[#F4F4F6] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#141416] transition-all duration-300 ease-out"
                        style={{ width: `${item.totalTokens > 0 ? Math.max(2, pct) : 0}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10.5px] text-[#8E8E98] tabular-nums">
                      <span>
                        入 {formatExactTokens(item.inputTokens)} · 出{' '}
                        {formatExactTokens(item.outputTokens)}
                        {item.cacheReadTokens > 0 && (
                          <> · 缓读 {formatExactTokens(item.cacheReadTokens)}</>
                        )}
                      </span>
                      <span>{item.calls} 次调用</span>
                    </div>
                  </div>
                );
              })}

            {dimension === 'date' &&
              byDate.map((day) => {
                const barWidth = day.totalTokens > 0 ? Math.max(3, day.peakRatio * 100) : 0;
                return (
                  <div
                    key={day.dateKey}
                    className="pp-card-hover rounded-xl border border-[#ECECEE] bg-white p-2.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[12px] font-semibold text-[#111113] tabular-nums">
                          {day.dateKey}
                        </span>
                        {day.dateKey === todayKey && (
                          <span className="rounded-full bg-[#141416] px-1.5 py-0.5 text-[9.5px] font-medium text-white leading-none">
                            今天
                          </span>
                        )}
                      </div>
                      <span className="text-[12px] font-semibold text-[#111113] tabular-nums">
                        {formatExactTokens(day.totalTokens)}
                      </span>
                    </div>
                    <div className="h-1 w-full rounded-full bg-[#F4F4F6] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#141416] transition-all duration-300 ease-out"
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10.5px] text-[#8E8E98] tabular-nums">
                      <span>
                        入 {formatExactTokens(day.inputTokens)} · 出{' '}
                        {formatExactTokens(day.outputTokens)}
                      </span>
                      <span>{day.calls} 次调用</span>
                    </div>
                  </div>
                );
              })}

            {dimension === 'session' &&
              (bySession.length === 0 ? (
                <div className="rounded-xl border border-[#ECECEE] bg-[#F7F7F8] px-3 py-3 text-[11px] text-[#8E8E98] text-center">
                  当前范围内的记录均为已归档日汇总，无逐会话明细。
                </div>
              ) : (
                bySession.map((sess) => (
                  <div
                    key={sess.sessionId}
                    className="pp-card-hover rounded-xl border border-[#ECECEE] bg-white p-2.5 space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[12px] font-medium text-[#111113] truncate">
                        {sess.sessionTitle}
                      </span>
                      <span className="shrink-0 text-[12px] font-semibold text-[#111113] tabular-nums">
                        {formatExactTokens(sess.totalTokens)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-1 text-[10.5px] text-[#8E8E98] tabular-nums">
                      <span>
                        入 {formatExactTokens(sess.inputTokens)} · 出{' '}
                        {formatExactTokens(sess.outputTokens)}
                      </span>
                      <span>{sess.calls} 步调用</span>
                    </div>
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {sess.models.map((m) => (
                        <span
                          key={m}
                          className="rounded-md bg-[#F7F7F8] border border-[#ECECEE] px-1.5 py-0.5 font-mono text-[10px] text-[#52525B]"
                        >
                          {m}
                        </span>
                      ))}
                    </div>
                  </div>
                ))
              ))}
          </div>

          {/* Per-Call Audit Ledger */}
          <div className="rounded-xl border border-[#ECECEE] bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => setLedgerExpanded((v) => !v)}
              className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-[#F7F7F8] text-left cursor-pointer hover:bg-[#F2F2F5] transition-colors"
            >
              <div className="flex items-center gap-1.5">
                <span className="text-[11.5px] font-semibold text-[#111113]">调用明细日志</span>
                <span className="rounded-full bg-white border border-[#ECECEE] px-1.5 py-0.5 text-[10px] font-mono text-[#52525B] tabular-nums">
                  {formatExactTokens(activeData.records.length)} 条
                </span>
              </div>
              <ChevronDown
                className={`pp-chevron h-3.5 w-3.5 text-[#8E8E98] ${
                  ledgerExpanded ? 'rotate-0' : '-rotate-90'
                }`}
              />
            </button>

            <Collapsible open={ledgerExpanded}>
              <div className="border-t border-[#ECECEE] divide-y divide-[#F4F4F6]">
                {activeData.records.length === 0 ? (
                  <div className="px-3 py-4 text-center text-[11px] text-[#8E8E98]">
                    当前时间范围内的历史记录已归档为按日汇总（仍计入上方精确总计与导出文件）。
                  </div>
                ) : (
                  <>
                    {activeData.records.slice(0, visibleCount).map((rec) => {
                      const providerLabel = getProviderDisplayName(rec.presetId, rec.provider);
                      return (
                        <div
                          key={rec.id}
                          className="px-3 py-2 space-y-1 hover:bg-[#F9F9FA] transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="font-mono text-[11px] font-semibold text-[#111113] truncate">
                                {rec.model}
                              </span>
                              <span className="shrink-0 rounded bg-[#F7F7F8] border border-[#ECECEE] px-1 py-0.5 text-[9.5px] text-[#52525B] leading-none">
                                {providerLabel}
                              </span>
                              <span className="shrink-0 rounded bg-[#F7F7F8] px-1 py-0.5 text-[9.5px] text-[#8E8E98] leading-none">
                                {rec.source === 'connection_test'
                                  ? '测试'
                                  : rec.stepIndex
                                    ? `第 ${rec.stepIndex} 步`
                                    : '对话'}
                              </span>
                            </div>
                            <span className="shrink-0 font-mono text-[10px] text-[#8E8E98] tabular-nums">
                              {formatTimestampShort(rec.timestamp)}
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-2 text-[10.5px]">
                            <span className="text-[#52525B] truncate min-w-0">
                              {rec.sessionTitle}
                              {rec.latencyMs !== undefined && (
                                <span className="ml-1.5 font-mono text-[10px] text-[#8E8E98] tabular-nums">
                                  {rec.latencyMs}ms
                                </span>
                              )}
                            </span>

                            {rec.usageAvailable ? (
                              <span className="shrink-0 tabular-nums text-[#111113]">
                                <strong>{formatExactTokens(rec.totalTokens)}</strong>
                                <span className="text-[#8E8E98] ml-1">
                                  ({formatExactTokens(rec.inputTokens)}/
                                  {formatExactTokens(rec.outputTokens)})
                                </span>
                              </span>
                            ) : (
                              <span className="shrink-0 rounded-full bg-[#FFFBF0] border border-[#F7E3B5] px-1.5 py-0.5 text-[10px] text-[#C27803]">
                                未上报 usage
                              </span>
                            )}
                          </div>

                          {(rec.cacheReadTokens > 0 ||
                            rec.cacheWriteTokens > 0 ||
                            rec.reasoningTokens > 0 ||
                            (rec.responseModel && rec.responseModel !== rec.model)) && (
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[10px] text-[#8E8E98] tabular-nums">
                              {rec.cacheReadTokens > 0 && (
                                <span>缓读 {formatExactTokens(rec.cacheReadTokens)}</span>
                              )}
                              {rec.cacheWriteTokens > 0 && (
                                <span>缓写 {formatExactTokens(rec.cacheWriteTokens)}</span>
                              )}
                              {rec.reasoningTokens > 0 && (
                                <span>推理 {formatExactTokens(rec.reasoningTokens)}</span>
                              )}
                              {rec.responseModel && rec.responseModel !== rec.model && (
                                <span className="truncate">响应模型: {rec.responseModel}</span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {activeData.records.length > visibleCount && (
                      <div className="p-2 text-center bg-[#F7F7F8]">
                        <button
                          type="button"
                          onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
                          className="pp-interactive rounded-lg border border-[#DCDDE2] bg-white px-3 py-1 text-[11px] font-medium text-[#52525B] hover:bg-[#F7F7F8] hover:text-[#111113] cursor-pointer"
                        >
                          加载更多（剩余 {formatExactTokens(activeData.records.length - visibleCount)} 条）
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </Collapsible>
          </div>
        </>
      )}
    </div>
  );
};
