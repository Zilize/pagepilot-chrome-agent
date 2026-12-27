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
    defaultModel: 'gpt-4o-mini',
    modelExamples: ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1-mini'],
    description: '适用于任何兼容 OpenAI Chat Completions + Tool Calling 的服务',
    requiresApiKey: true,
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    provider: 'openai-compatible',
    defaultBaseURL: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    modelExamples: ['deepseek-chat', 'deepseek-reasoner'],
    description: '高性价比中文理解与工具调用模型',
    requiresApiKey: true,
  },
  {
    id: 'qwen',
    name: '通义千问 (DashScope)',
    provider: 'openai-compatible',
    defaultBaseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    modelExamples: ['qwen-plus', 'qwen-max', 'qwen-vl-max'],
    description: '阿里云百炼 OpenAI 兼容模式',
    requiresApiKey: true,
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    provider: 'openai-compatible',
    defaultBaseURL: 'https://openrouter.ai/api/v1',
    defaultModel: 'anthropic/claude-sonnet-4',
    modelExamples: ['anthropic/claude-sonnet-4', 'openai/gpt-4o', 'google/gemini-2.5-flash'],
    description: '统一网关，按需切换多家云端模型',
    requiresApiKey: true,
  },
  {
    id: 'ollama',
    name: '本地 Ollama',
    provider: 'openai-compatible',
    defaultBaseURL: 'http://localhost:11434/v1',
    defaultModel: 'qwen2.5:14b',
    modelExamples: ['qwen2.5:14b', 'qwen3:14b', 'llama3.3'],
    description: '本地模型（需配置 OLLAMA_ORIGINS 允许扩展跨域）',
    requiresApiKey: false,
  },
  {
    id: 'openai',
    name: 'OpenAI 原生',
    provider: 'openai',
    defaultBaseURL: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o',
    modelExamples: ['gpt-4o', 'gpt-4.1', 'gpt-4o-mini'],
    description: 'OpenAI 官方原生 SDK 适配器',
    requiresApiKey: true,
  },
  {
    id: 'anthropic',
    name: 'Anthropic Claude 原生',
    provider: 'anthropic',
    defaultBaseURL: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-20250514',
    modelExamples: ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-latest'],
    description: 'Anthropic 官方 API（支持浏览器直连请求头）',
    requiresApiKey: true,
  },
  {
    id: 'google',
    name: 'Google Gemini 原生',
    provider: 'google',
    defaultBaseURL: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    modelExamples: ['gemini-2.5-flash', 'gemini-2.5-pro'],
    description: 'Google Generative AI 官方原生适配器',
    requiresApiKey: true,
  },
];

export const DEFAULT_SETTINGS: ExtensionSettings = {
  provider: 'openai-compatible',
  presetId: 'openai-compat',
  apiKey: '',
  baseURL: 'https://api.openai.com/v1',
  model: 'gpt-4o-mini',
  approvalMode: 'ask',
  enableVisionFallback: false,
  maxSteps: 18,
  showPageOverlay: true,
};

export function findPreset(presetId: string): ProviderPreset {
  return PROVIDER_PRESETS.find((p) => p.id === presetId) ?? PROVIDER_PRESETS[0]!;
}
