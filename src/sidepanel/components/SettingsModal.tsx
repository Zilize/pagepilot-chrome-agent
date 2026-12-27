import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Check,
  Download,
  Eye,
  EyeOff,
  Loader2,
  PlugZap,
  Shield,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ExtensionSettings,
  TokenAuditSource,
  TokenAuditStore,
  TokenAuditTimeRange,
} from '../../types/messages';
import { PROVIDER_PRESETS, findPreset } from '../../shared/presets';
import {
  exportTokenAuditToCsv,
  exportTokenAuditToJson,
  filterTokenAuditStore,
  formatCompactTokens,
  summarizeTokenAudit,
} from '../../shared/tokenAudit';
import { TokenAuditPanel } from './TokenAuditPanel';

export type SettingsTab = 'general' | 'audit';

interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  settings: ExtensionSettings;
  tokenAudit: TokenAuditStore;
  testResult: { ok: boolean; message: string } | null;
  testing: boolean;
  onClose: () => void;
  onSave: (settings: ExtensionSettings) => void;
  onTest: (settings: ExtensionSettings) => void;
  onRefreshAudit: () => void;
  onClearAudit: (modelKey?: string) => void;
}

function triggerDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialTab = 'general',
  settings,
  tokenAudit,
  testResult,
  testing,
  onClose,
  onSave,
  onTest,
  onRefreshAudit,
  onClearAudit,
}) => {
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(open);
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [draft, setDraft] = useState<ExtensionSettings>(settings);
  const [showKey, setShowKey] = useState(false);
  const [auditRange, setAuditRange] = useState<TokenAuditTimeRange>('all');
  const [auditSource, setAuditSource] = useState<'all' | TokenAuditSource>('all');
  const [selectedModelKey, setSelectedModelKey] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const wasOpenRef = useRef(false);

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
      timer = window.setTimeout(() => setMounted(false), 210);
    }

    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      window.clearTimeout(timer);
    };
  }, [open]);

  useEffect(() => {
    // Only sync saved settings into the draft when opening the modal (false -> true).
    // Do NOT overwrite unsaved edits if background STATE_SYNC reconnects while open.
    if (open && !wasOpenRef.current) {
      setDraft(settings);
      setActiveTab(initialTab);
      setConfirmClearAll(false);
      onRefreshAudit();
    }
    wasOpenRef.current = open;
  }, [open, settings, initialTab, onRefreshAudit]);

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

  const allTimeSummary = useMemo(
    () =>
      summarizeTokenAudit({
        records: tokenAudit.records,
        archivedBuckets: tokenAudit.archivedBuckets,
      }),
    [tokenAudit],
  );

  const exportableData = useMemo(
    () =>
      filterTokenAuditStore(tokenAudit, {
        range: auditRange,
        source: auditSource,
        modelKey: selectedModelKey,
      }),
    [tokenAudit, auditRange, auditSource, selectedModelKey],
  );

  if (!mounted) return null;

  const currentPreset = findPreset(draft.presetId);
  const hasAnyAuditRecords =
    tokenAudit.records.length > 0 || tokenAudit.archivedBuckets.length > 0;

  const handlePresetChange = (presetId: string) => {
    const preset = findPreset(presetId);
    setDraft((prev) => ({
      ...prev,
      presetId: preset.id,
      provider: preset.provider,
      baseURL: preset.defaultBaseURL,
      model: preset.defaultModel,
    }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(draft);
    onClose();
  };

  const handleExportCsv = () => {
    const stamp = new Date().toISOString().slice(0, 10);
    const csv = exportTokenAuditToCsv(exportableData);
    triggerDownload(`pagepilot-token-audit-${stamp}.csv`, csv, 'text/csv;charset=utf-8');
  };

  const handleExportJson = () => {
    const stamp = new Date().toISOString().slice(0, 10);
    const json = exportTokenAuditToJson(exportableData, {
      range: auditRange,
      source: auditSource,
      modelKey: selectedModelKey,
    });
    triggerDownload(
      `pagepilot-token-audit-${stamp}.json`,
      json,
      'application/json;charset=utf-8',
    );
  };

  return (
    <div
      data-visible={visible ? 'true' : 'false'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="pp-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/22 backdrop-blur-[2px] p-3"
    >
      <div
        data-visible={visible ? 'true' : 'false'}
        className="pp-modal-panel w-full max-w-[392px] max-h-[90vh] flex flex-col rounded-2xl bg-white border border-[#ECECEE] shadow-[0_20px_56px_rgba(17,17,19,0.12)] overflow-hidden"
      >
        <div className="px-4 pt-3.5 pb-3 border-b border-[#ECECEE] space-y-2.5 bg-white">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[13.5px] font-semibold text-[#111113] tracking-[-0.015em]">
                {activeTab === 'general' ? '模型与安全设置' : 'BYOK Token 审计'}
              </h2>
              <p className="text-[11px] text-[#8E8E98] mt-0.5">
                {activeTab === 'general'
                  ? '密钥仅保存在本地浏览器，直连你的模型接口'
                  : '按模型、服务商与会话精确统计本地直连 Token 用量'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭设置"
              className="pp-interactive rounded-lg p-1.5 text-[#8E8E98] hover:bg-[#F7F7F8] hover:text-[#111113] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Segmented Tab Bar */}
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#F7F7F8] p-1 border border-[#ECECEE]">
            <button
              type="button"
              onClick={() => {
                setActiveTab('general');
                setConfirmClearAll(false);
              }}
              className={`pp-interactive inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium cursor-pointer ${
                activeTab === 'general'
                  ? 'bg-white text-[#111113] shadow-[0_1px_3px_rgba(17,17,19,0.07)]'
                  : 'text-[#8E8E98] hover:text-[#111113]'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              模型与安全
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('audit');
                onRefreshAudit();
              }}
              className={`pp-interactive inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium cursor-pointer ${
                activeTab === 'audit'
                  ? 'bg-white text-[#111113] shadow-[0_1px_3px_rgba(17,17,19,0.07)]'
                  : 'text-[#8E8E98] hover:text-[#111113]'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              <span>Token 审计</span>
              {allTimeSummary.totalTokens > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none tabular-nums transition-colors ${
                    activeTab === 'audit'
                      ? 'bg-[#141416] text-white'
                      : 'bg-[#ECECEE] text-[#52525B]'
                  }`}
                >
                  {formatCompactTokens(allTimeSummary.totalTokens)}
                </span>
              )}
            </button>
          </div>
        </div>

        {activeTab === 'general' ? (
          <>
            <form
              onSubmit={handleSubmit}
              className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4 bg-white pp-animate-in"
            >
              {/* Provider Preset */}
              <div className="space-y-1.5">
                <label className="block text-[11.5px] font-medium text-[#52525B]">
                  模型服务商预设
                </label>
                <select
                  value={draft.presetId}
                  onChange={(e) => handlePresetChange(e.target.value)}
                  className="w-full rounded-lg border border-[#DCDDE2] bg-white px-2.5 py-2 text-[12px] text-[#111113] focus:border-[#141416] focus:ring-2 focus:ring-[#141416]/8 focus:outline-none transition-all"
                >
                  {PROVIDER_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-[#8E8E98] leading-snug">
                  {currentPreset.description}
                </p>
              </div>

              {/* Base URL */}
              <div className="space-y-1">
                <label className="block text-[11.5px] font-medium text-[#52525B]">
                  API Base URL
                </label>
                <input
                  type="url"
                  value={draft.baseURL}
                  onChange={(e) => setDraft({ ...draft, baseURL: e.target.value })}
                  placeholder="https://api.openai.com/v1"
                  className="w-full rounded-lg border border-[#DCDDE2] bg-white px-2.5 py-1.5 text-[12px] text-[#111113] placeholder:text-[#A1A1AA] focus:border-[#141416] focus:ring-2 focus:ring-[#141416]/8 focus:outline-none transition-all"
                />
              </div>

              {/* API Key */}
              <div className="space-y-1">
                <label className="block text-[11.5px] font-medium text-[#52525B]">
                  API Key{' '}
                  {!currentPreset.requiresApiKey && (
                    <span className="text-[#8E8E98] font-normal">（本地模型可留空）</span>
                  )}
                </label>
                <div className="relative">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={draft.apiKey}
                    onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                    placeholder={currentPreset.requiresApiKey ? 'sk-...' : '可选'}
                    className="w-full rounded-lg border border-[#DCDDE2] bg-white pl-2.5 pr-9 py-1.5 text-[12px] text-[#111113] placeholder:text-[#A1A1AA] focus:border-[#141416] focus:ring-2 focus:ring-[#141416]/8 focus:outline-none transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8E8E98] hover:text-[#111113] transition-colors cursor-pointer"
                    tabIndex={-1}
                  >
                    {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>

              {/* Model Name */}
              <div className="space-y-1.5">
                <label className="block text-[11.5px] font-medium text-[#52525B]">
                  模型名称 <span className="text-[#8E8E98] font-normal">（需支持 Tool Calling）</span>
                </label>
                <input
                  type="text"
                  value={draft.model}
                  onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                  placeholder="例如 gpt-6.2-sol / deepseek-flash / anthropic/claude-sonnet-5.6"
                  className="w-full rounded-lg border border-[#DCDDE2] bg-white px-2.5 py-1.5 text-[12px] text-[#111113] placeholder:text-[#A1A1AA] focus:border-[#141416] focus:ring-2 focus:ring-[#141416]/8 focus:outline-none transition-all"
                />
                <div className="flex flex-wrap gap-1.5">
                  {currentPreset.modelExamples.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setDraft({ ...draft, model: m })}
                      className={`pp-interactive rounded-md border px-2 py-0.5 text-[11px] cursor-pointer ${
                        draft.model === m
                          ? 'border-[#141416] bg-[#141416] text-white font-medium'
                          : 'border-[#ECECEE] bg-[#F7F7F8] text-[#52525B] hover:border-[#DCDDE2] hover:text-[#111113]'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              {/* Test connection */}
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={testing}
                  onClick={() => onTest(draft)}
                  className="pp-interactive w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCDDE2] bg-[#F7F7F8] px-3 py-1.5 text-[12px] font-medium text-[#111113] hover:bg-[#EFEFF2] disabled:opacity-50 cursor-pointer"
                >
                  {testing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#111113]" />
                  ) : (
                    <PlugZap className="h-3.5 w-3.5 text-[#52525B]" />
                  )}
                  {testing ? '正在测试连通性…' : '测试模型连通性'}
                </button>

                {testResult && (
                  <div
                    className={`pp-animate-in flex items-start gap-2 rounded-lg px-2.5 py-2 text-[11.5px] border ${
                      testResult.ok
                        ? 'bg-[#F2FBF5] border-[#D3F0DD] text-[#15803D]'
                        : 'bg-[#FFF5F5] border-[#FAD5D5] text-[#DC2626]'
                    }`}
                  >
                    {testResult.ok ? (
                      <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#15803D] text-white">
                        <Check className="h-2.5 w-2.5 stroke-[2.6]" />
                      </span>
                    ) : (
                      <X className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    )}
                    <span className="break-words leading-snug">{testResult.message}</span>
                  </div>
                )}
              </div>

              <hr className="border-[#ECECEE]" />

              {/* Safety Approval Mode */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[#52525B]">
                  <Shield className="h-3.5 w-3.5 text-[#52525B]" />
                  敏感操作确认策略
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setDraft({ ...draft, approvalMode: 'ask' })}
                    className={`pp-interactive rounded-xl border p-2.5 text-left cursor-pointer ${
                      draft.approvalMode === 'ask'
                        ? 'border-[#141416] bg-[#F7F7F8]'
                        : 'border-[#ECECEE] bg-white hover:border-[#DCDDE2] hover:bg-[#F9F9FA]'
                    }`}
                  >
                    <div className="text-[12px] font-semibold text-[#111113]">Ask 模式</div>
                    <div className="text-[11px] text-[#8E8E98] mt-0.5 leading-snug">
                      提交/删除/发送/登录前确认
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDraft({ ...draft, approvalMode: 'auto' })}
                    className={`pp-interactive rounded-xl border p-2.5 text-left cursor-pointer ${
                      draft.approvalMode === 'auto'
                        ? 'border-[#141416] bg-[#F7F7F8]'
                        : 'border-[#ECECEE] bg-white hover:border-[#DCDDE2] hover:bg-[#F9F9FA]'
                    }`}
                  >
                    <div className="text-[12px] font-semibold text-[#111113]">Auto 模式</div>
                    <div className="text-[11px] text-[#8E8E98] mt-0.5 leading-snug">
                      连续自动执行，不中断审批
                    </div>
                  </button>
                </div>
              </div>

              {/* Overlay & Multimodal Switches */}
              <div className="space-y-2">
                <label className="flex items-center justify-between gap-3 rounded-xl border border-[#ECECEE] bg-[#F7F7F8] px-3 py-2.5 cursor-pointer hover:border-[#DCDDE2] transition-colors">
                  <div>
                    <div className="text-[12px] font-medium text-[#111113]">
                      视口接管光晕、虚拟光标与控制浮条
                    </div>
                    <div className="text-[11px] text-[#8E8E98]">
                      执行时显示视口边缘半透明柔光渐变、平滑虚拟光标与控制浮条
                    </div>
                  </div>
                  <span className="relative inline-flex shrink-0 items-center">
                    <input
                      type="checkbox"
                      checked={draft.showPageOverlay}
                      onChange={(e) => setDraft({ ...draft, showPageOverlay: e.target.checked })}
                      className="sr-only peer"
                    />
                    <span className="h-5 w-9 rounded-full bg-[#DCDDE2] peer-checked:bg-[#141416] transition-colors" />
                    <span className="pointer-events-none absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform peer-checked:translate-x-4" />
                  </span>
                </label>

                <label className="flex items-center justify-between gap-3 rounded-xl border border-[#ECECEE] bg-[#F7F7F8] px-3 py-2.5 cursor-pointer hover:border-[#DCDDE2] transition-colors">
                  <div>
                    <div className="text-[12px] font-medium text-[#111113]">视口截图多模态兜底</div>
                    <div className="text-[11px] text-[#8E8E98]">需当前模型支持图像输入</div>
                  </div>
                  <span className="relative inline-flex shrink-0 items-center">
                    <input
                      type="checkbox"
                      checked={draft.enableVisionFallback}
                      onChange={(e) =>
                        setDraft({ ...draft, enableVisionFallback: e.target.checked })
                      }
                      className="sr-only peer"
                    />
                    <span className="h-5 w-9 rounded-full bg-[#DCDDE2] peer-checked:bg-[#141416] transition-colors" />
                    <span className="pointer-events-none absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform peer-checked:translate-x-4" />
                  </span>
                </label>
              </div>
            </form>

            <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[#ECECEE] bg-[#F7F7F8]">
              <button
                type="button"
                onClick={onClose}
                className="pp-interactive rounded-lg border border-[#DCDDE2] bg-white px-3 py-1.5 text-[12px] font-medium text-[#52525B] hover:bg-[#F9F9FA] hover:text-[#111113] cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  onSave(draft);
                  onClose();
                }}
                className="pp-interactive rounded-lg bg-[#141416] px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-[#2C2C30] cursor-pointer"
              >
                保存设置
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="flex-1 overflow-y-auto px-4 py-3.5 bg-white">
              <TokenAuditPanel
                store={tokenAudit}
                range={auditRange}
                sourceFilter={auditSource}
                selectedModelKey={selectedModelKey}
                onRangeChange={setAuditRange}
                onSourceFilterChange={setAuditSource}
                onSelectModelKey={setSelectedModelKey}
                onClearModel={(modelKey) => onClearAudit(modelKey)}
              />
            </div>

            <div className="flex items-center justify-between gap-2 px-4 py-3 border-t border-[#ECECEE] bg-[#F7F7F8]">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!hasAnyAuditRecords}
                  onClick={handleExportCsv}
                  title="导出当前筛选范围内的 CSV 账单"
                  className="pp-interactive inline-flex items-center gap-1 rounded-lg border border-[#DCDDE2] bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-[#52525B] hover:bg-[#F9F9FA] hover:text-[#111113] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  CSV
                </button>
                <button
                  type="button"
                  disabled={!hasAnyAuditRecords}
                  onClick={handleExportJson}
                  title="导出完整 JSON 审计数据"
                  className="pp-interactive inline-flex items-center gap-1 rounded-lg border border-[#DCDDE2] bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-[#52525B] hover:bg-[#F9F9FA] hover:text-[#111113] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  JSON
                </button>

                {confirmClearAll ? (
                  <div className="inline-flex items-center gap-1 ml-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        onClearAudit();
                        setSelectedModelKey(null);
                        setConfirmClearAll(false);
                      }}
                      className="pp-interactive rounded-lg bg-[#DC2626] px-2.5 py-1.5 text-[11.5px] font-medium text-white hover:bg-[#B91C1C] cursor-pointer"
                    >
                      确认清空
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(false)}
                      className="pp-interactive rounded-lg border border-[#DCDDE2] bg-white px-2 py-1.5 text-[11.5px] text-[#52525B] hover:bg-[#F9F9FA] cursor-pointer"
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={!hasAnyAuditRecords}
                    onClick={() => setConfirmClearAll(true)}
                    title="清空全部本地 Token 审计记录"
                    className="pp-interactive inline-flex items-center gap-1 rounded-lg border border-[#DCDDE2] bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-[#8E8E98] hover:border-[#FAD5D5] hover:bg-[#FFF5F5] hover:text-[#DC2626] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    清空
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={onClose}
                className="pp-interactive rounded-lg bg-[#141416] px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-[#2C2C30] cursor-pointer"
              >
                完成
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
