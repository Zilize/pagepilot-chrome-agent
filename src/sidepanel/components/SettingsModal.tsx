import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Eye,
  EyeOff,
  Loader2,
  PlugZap,
  Shield,
  X,
} from 'lucide-react';
import type { ExtensionSettings } from '../../types/messages';
import { PROVIDER_PRESETS, findPreset } from '../../shared/presets';

interface SettingsModalProps {
  open: boolean;
  settings: ExtensionSettings;
  testResult: { ok: boolean; message: string } | null;
  testing: boolean;
  onClose: () => void;
  onSave: (settings: ExtensionSettings) => void;
  onTest: (settings: ExtensionSettings) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  testResult,
  testing,
  onClose,
  onSave,
  onTest,
}) => {
  const [draft, setDraft] = useState<ExtensionSettings>(settings);
  const [showKey, setShowKey] = useState(false);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    // Only sync saved settings into the draft when opening the modal (false -> true).
    // Do NOT overwrite unsaved edits if background STATE_SYNC reconnects while open.
    if (open && !wasOpenRef.current) {
      setDraft(settings);
    }
    wasOpenRef.current = open;
  }, [open, settings]);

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

  const currentPreset = findPreset(draft.presetId);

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

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-[2px] p-3"
    >
      <div className="pp-modal-in w-full max-w-[390px] max-h-[90vh] flex flex-col rounded-2xl bg-white border border-[#E5E5E0] shadow-[0_20px_54px_rgba(0,0,0,0.16)] overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-[#EFEFEC]">
          <div>
            <h2 className="text-[13.5px] font-semibold text-[#18181B] tracking-[-0.015em]">
              模型与安全设置
            </h2>
            <p className="text-[11px] text-[#8E8E93] mt-0.5">
              密钥仅保存在本地浏览器，直连你的模型接口
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#8E8E93] hover:bg-[#F2F2EF] hover:text-[#18181B] transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4">
          {/* Provider Preset */}
          <div className="space-y-1.5">
            <label className="block text-[11.5px] font-medium text-[#3F3F46]">模型服务商预设</label>
            <select
              value={draft.presetId}
              onChange={(e) => handlePresetChange(e.target.value)}
              className="w-full rounded-lg border border-[#DCDCD7] bg-white px-2.5 py-2 text-[12px] text-[#18181B] focus:border-[#18181B] focus:outline-none"
            >
              {PROVIDER_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-[#8E8E93] leading-snug">{currentPreset.description}</p>
          </div>

          {/* Base URL */}
          <div className="space-y-1">
            <label className="block text-[11.5px] font-medium text-[#3F3F46]">API Base URL</label>
            <input
              type="url"
              value={draft.baseURL}
              onChange={(e) => setDraft({ ...draft, baseURL: e.target.value })}
              placeholder="https://api.openai.com/v1"
              className="w-full rounded-lg border border-[#DCDCD7] bg-white px-2.5 py-1.5 text-[12px] text-[#18181B] placeholder:text-[#A1A1AA] focus:border-[#18181B] focus:outline-none"
            />
          </div>

          {/* API Key */}
          <div className="space-y-1">
            <label className="block text-[11.5px] font-medium text-[#3F3F46]">
              API Key{' '}
              {!currentPreset.requiresApiKey && (
                <span className="text-[#8E8E93] font-normal">（本地模型可留空）</span>
              )}
            </label>
            <div className="relative">
              <input
                type={showKey ? 'text' : 'password'}
                value={draft.apiKey}
                onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                placeholder={currentPreset.requiresApiKey ? 'sk-...' : '可选'}
                className="w-full rounded-lg border border-[#DCDCD7] bg-white pl-2.5 pr-9 py-1.5 text-[12px] text-[#18181B] placeholder:text-[#A1A1AA] focus:border-[#18181B] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8E8E93] hover:text-[#18181B] cursor-pointer"
                tabIndex={-1}
              >
                {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>

          {/* Model Name */}
          <div className="space-y-1.5">
            <label className="block text-[11.5px] font-medium text-[#3F3F46]">
              模型名称 <span className="text-[#8E8E93] font-normal">（需支持 Tool Calling）</span>
            </label>
            <input
              type="text"
              value={draft.model}
              onChange={(e) => setDraft({ ...draft, model: e.target.value })}
              placeholder="例如 gpt-6.2-sol / deepseek-flash / anthropic/claude-sonnet-5.6"
              className="w-full rounded-lg border border-[#DCDCD7] bg-white px-2.5 py-1.5 text-[12px] text-[#18181B] placeholder:text-[#A1A1AA] focus:border-[#18181B] focus:outline-none"
            />
            <div className="flex flex-wrap gap-1.5">
              {currentPreset.modelExamples.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setDraft({ ...draft, model: m })}
                  className={`rounded-md border px-2 py-0.5 text-[11px] transition-colors cursor-pointer ${
                    draft.model === m
                      ? 'border-[#18181B] bg-[#18181B] text-white font-medium'
                      : 'border-[#E7E7E3] bg-[#F7F7F5] text-[#52525B] hover:border-[#D4D4CE] hover:text-[#18181B]'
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
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#D4D4CE] bg-[#F8F8F7] px-3 py-1.5 text-[12px] font-medium text-[#18181B] hover:bg-[#EFEFEC] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {testing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#18181B]" />
              ) : (
                <PlugZap className="h-3.5 w-3.5 text-[#52525B]" />
              )}
              {testing ? '正在测试连通性…' : '测试模型连通性'}
            </button>

            {testResult && (
              <div
                className={`flex items-start gap-2 rounded-lg px-2.5 py-2 text-[11.5px] border ${
                  testResult.ok
                    ? 'bg-[#ECFDF5] border-[#10B981]/30 text-[#065F46]'
                    : 'bg-[#FAF2F2] border-[#B42318]/25 text-[#B42318]'
                }`}
              >
                {testResult.ok ? (
                  <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#10B981] text-white">
                    <Check className="h-2.5 w-2.5 stroke-[2.6]" />
                  </span>
                ) : (
                  <X className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                )}
                <span className="break-words leading-snug">{testResult.message}</span>
              </div>
            )}
          </div>

          <hr className="border-[#EFEFEC]" />

          {/* Safety Approval Mode */}
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[#3F3F46]">
              <Shield className="h-3.5 w-3.5 text-[#52525B]" />
              敏感操作确认策略
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDraft({ ...draft, approvalMode: 'ask' })}
                className={`rounded-xl border p-2.5 text-left transition-colors cursor-pointer ${
                  draft.approvalMode === 'ask'
                    ? 'border-[#18181B] bg-[#F7F7F5]'
                    : 'border-[#E7E7E3] hover:bg-[#FAFAF9]'
                }`}
              >
                <div className="text-[12px] font-semibold text-[#18181B]">Ask 模式</div>
                <div className="text-[11px] text-[#71717A] mt-0.5 leading-snug">
                  提交/删除/发送/登录前确认
                </div>
              </button>
              <button
                type="button"
                onClick={() => setDraft({ ...draft, approvalMode: 'auto' })}
                className={`rounded-xl border p-2.5 text-left transition-colors cursor-pointer ${
                  draft.approvalMode === 'auto'
                    ? 'border-[#18181B] bg-[#F7F7F5]'
                    : 'border-[#E7E7E3] hover:bg-[#FAFAF9]'
                }`}
              >
                <div className="text-[12px] font-semibold text-[#18181B]">Auto 模式</div>
                <div className="text-[11px] text-[#71717A] mt-0.5 leading-snug">
                  连续自动执行，不中断审批
                </div>
              </button>
            </div>
          </div>

          {/* Overlay & Multimodal Switches */}
          <div className="space-y-2.5">
            <label className="flex items-center justify-between gap-3 rounded-xl border border-[#ECECE8] bg-[#FAFAF9] px-3 py-2.5 cursor-pointer hover:border-[#DCDCD7] transition-colors">
              <div>
                <div className="text-[12px] font-medium text-[#18181B]">
                  视口接管光晕、虚拟光标与控制浮条
                </div>
                <div className="text-[11px] text-[#8E8E93]">
                  执行时显示视口边缘半透明渐变、平滑虚拟光标与控制浮条
                </div>
              </div>
              <span className="relative inline-flex shrink-0 items-center">
                <input
                  type="checkbox"
                  checked={draft.showPageOverlay}
                  onChange={(e) => setDraft({ ...draft, showPageOverlay: e.target.checked })}
                  className="sr-only peer"
                />
                <span className="h-5 w-9 rounded-full bg-[#DCDCD7] peer-checked:bg-[#18181B] transition-colors" />
                <span className="pointer-events-none absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform peer-checked:translate-x-4" />
              </span>
            </label>

            <label className="flex items-center justify-between gap-3 rounded-xl border border-[#ECECE8] bg-[#FAFAF9] px-3 py-2.5 cursor-pointer hover:border-[#DCDCD7] transition-colors">
              <div>
                <div className="text-[12px] font-medium text-[#18181B]">视口截图多模态兜底</div>
                <div className="text-[11px] text-[#8E8E93]">需当前模型支持图像输入</div>
              </div>
              <span className="relative inline-flex shrink-0 items-center">
                <input
                  type="checkbox"
                  checked={draft.enableVisionFallback}
                  onChange={(e) => setDraft({ ...draft, enableVisionFallback: e.target.checked })}
                  className="sr-only peer"
                />
                <span className="h-5 w-9 rounded-full bg-[#DCDCD7] peer-checked:bg-[#18181B] transition-colors" />
                <span className="pointer-events-none absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform peer-checked:translate-x-4" />
              </span>
            </label>
          </div>
        </form>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[#EFEFEC] bg-[#FAFAF9]">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#DCDCD7] bg-white px-3 py-1.5 text-[12px] font-medium text-[#52525B] hover:bg-[#F2F2EF] hover:text-[#18181B] transition-colors cursor-pointer"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => {
              onSave(draft);
              onClose();
            }}
            className="rounded-lg bg-[#18181B] px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-[#2E2E32] transition-colors cursor-pointer"
          >
            保存设置
          </button>
        </div>
      </div>
    </div>
  );
};
