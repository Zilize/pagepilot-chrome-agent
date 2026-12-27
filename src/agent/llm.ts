import { generateText, type LanguageModel } from 'ai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { createOpenAI } from '@ai-sdk/openai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import type { ExtensionSettings } from '../types/messages';

export function createLanguageModel(settings: ExtensionSettings): LanguageModel {
  const modelId = settings.model.trim();
  if (!modelId) {
    throw new Error('请先在设置中填写模型名称（Model Name）。');
  }

  const baseURL = settings.baseURL.trim() || undefined;
  const apiKey = settings.apiKey.trim();

  switch (settings.provider) {
    case 'openai-compatible': {
      const provider = createOpenAICompatible({
        name: settings.presetId || 'openai-compatible',
        baseURL: baseURL || 'https://api.openai.com/v1',
        apiKey: apiKey || 'ollama',
      });
      return provider.chatModel(modelId);
    }

    case 'openai': {
      if (!apiKey) throw new Error('使用 OpenAI 原生 Provider 时请填写 API Key。');
      const provider = createOpenAI({
        apiKey,
        baseURL,
      });
      return provider.chat(modelId);
    }

    case 'anthropic': {
      if (!apiKey) throw new Error('使用 Anthropic 原生 Provider 时请填写 API Key。');
      const provider = createAnthropic({
        apiKey,
        baseURL,
        headers: {
          'anthropic-dangerous-direct-browser-access': 'true',
        },
      });
      return provider(modelId);
    }

    case 'google': {
      if (!apiKey) throw new Error('使用 Google Gemini 原生 Provider 时请填写 API Key。');
      const provider = createGoogleGenerativeAI({
        apiKey,
        baseURL,
      });
      return provider(modelId);
    }

    default:
      throw new Error(`不支持的模型提供方：${String(settings.provider)}`);
  }
}

export async function testModelConnection(
  settings: ExtensionSettings,
): Promise<{ ok: boolean; message: string; latencyMs: number }> {
  const start = Date.now();
  try {
    const model = createLanguageModel(settings);
    const { text } = await generateText({
      model,
      prompt: 'Reply with exactly: OK',
      maxOutputTokens: 16,
      temperature: 0,
    });
    const latencyMs = Date.now() - start;
    return {
      ok: true,
      message: `连接成功（响应：${text.trim().slice(0, 40) || 'OK'}，耗时 ${latencyMs}ms）`,
      latencyMs,
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      message: `连接失败：${msg}`,
      latencyMs,
    };
  }
}
