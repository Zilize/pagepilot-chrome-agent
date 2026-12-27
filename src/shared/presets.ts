import type { ExtensionSettings, ProviderKind } from '../types/messages';

export interface ProviderPreset {
  id: string;
  name: string;
  provider: ProviderKind;
  defaultBaseURL: string;
  defaultModel: string;
  modelExamples: string[];
  description: string;
  requiresApiKey: boolean;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'openai-compat',
    name: 'OpenAI 兼容接口（通用）',
    provider: 'openai-compatible',
    defaultBaseURL: 'https://api.openai.com/v1',
    defaultModel: 'gpt-6.2-sol',
    modelExamples: ['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna'],
    description: '适用于任何兼容 OpenAI Chat Completions + Tool Calling 的服务',
    requiresApiKey: true,
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    provider: 'openai-compatible',
    defaultBaseURL: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-flash',
    modelExamples: ['deepseek-flash', 'deepseek-v4-pro'],
    description: 'DeepSeek 官方 API（deepseek-flash 默认指向 V4.1 Flash，支持视觉与工具调用）',
    requiresApiKey: true,
  },
  {
    id: 'kimi',
    name: 'Kimi (Moonshot AI)',
    provider: 'openai-compatible',
    defaultBaseURL: 'https://api.moonshot.ai/v1',
    defaultModel: 'kimi-k3.1-pro',
    modelExamples: ['kimi-k3.1-pro', 'kimi-k3'],
    description: 'Moonshot AI 官方接口（1M 上下文，原生视觉与多步工具调用）',
    requiresApiKey: true,
  },
  {
    id: 'qwen',
    name: '通义千问 (DashScope)',
    provider: 'openai-compatible',
    defaultBaseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen4-max',
    modelExamples: ['qwen4-max', 'qwen3.7-plus', 'qwen3.8-flash', 'qwen3.8-omni-flash'],
    description: '阿里云百炼 Model Studio OpenAI 兼容模式',
    requiresApiKey: true,
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    provider: 'openai-compatible',
    defaultBaseURL: 'https://openrouter.ai/api/v1',
    defaultModel: 'anthropic/claude-sonnet-5.6',
    modelExamples: [
      'anthropic/claude-sonnet-5.6',
      'openai/gpt-6.2-sol',
      'google/gemini-4-neon',
      'deepseek/deepseek-v4.1-flash-1214',
      'moonshotai/kimi-k3.2-flash',
      'qwen/qwen4-max',
    ],
    description: '统一网关，按需切换多家云端模型',
    requiresApiKey: true,
  },
  {
    id: 'ollama',
    name: '本地 Ollama',
    provider: 'openai-compatible',
    defaultBaseURL: 'http://localhost:11434/v1',
    defaultModel: 'qwen4',
    modelExamples: ['qwen4', 'qwen3.8:27b', 'muse-glimmer-1.5:30b', 'mistral-5-nano'],
    description: '本地模型（需配置 OLLAMA_ORIGINS 允许扩展跨域）',
    requiresApiKey: false,
  },
  {
    id: 'openai',
    name: 'OpenAI 原生',
    provider: 'openai',
    defaultBaseURL: 'https://api.openai.com/v1',
    defaultModel: 'gpt-6.2-sol',
    modelExamples: ['gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-6.1-terra', 'gpt-6-luna'],
    description: 'OpenAI 官方原生 SDK 适配器',
    requiresApiKey: true,
  },
  {
    id: 'anthropic',
    name: 'Anthropic Claude 原生',
    provider: 'anthropic',
    defaultBaseURL: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-5-6',
    modelExamples: ['claude-sonnet-5-6', 'claude-opus-5-6', 'claude-fable-5-2', 'claude-haiku-5-5'],
    description: 'Anthropic 官方 API（支持浏览器直连请求头）',
    requiresApiKey: true,
  },
  {
    id: 'google',
    name: 'Google Gemini 原生',
    provider: 'google',
    defaultBaseURL: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-4-neon',
    modelExamples: ['gemini-4-neon', 'gemini-4-carbon', 'gemini-helium', 'gemini-3.8-flash'],
    description: 'Google Generative AI 官方原生适配器',
    requiresApiKey: true,
  },
];

export const DEFAULT_SETTINGS: ExtensionSettings = {
  provider: 'openai-compatible',
  presetId: 'openai-compat',
  apiKey: '',
  baseURL: 'https://api.openai.com/v1',
  model: 'gpt-6.2-sol',
  approvalMode: 'ask',
  enableVisionFallback: false,
  showPageOverlay: true,
};

export function findPreset(presetId: string): ProviderPreset {
  return PROVIDER_PRESETS.find((p) => p.id === presetId) ?? PROVIDER_PRESETS[0]!;
}
