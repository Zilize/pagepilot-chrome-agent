import {
  generateText,
  wrapLanguageModel,
  type LanguageModel,
  type LanguageModelMiddleware,
  type LanguageModelUsage,
} from 'ai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { createOpenAI } from '@ai-sdk/openai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import type { ExtensionSettings } from '../types/messages';
import { createToolImagePromotionMiddleware } from './multimodalToolBridge';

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
        includeUsage: true,
      });
      return wrapLanguageModel({
        model: provider.chatModel(modelId),
        middleware: createToolImagePromotionMiddleware(),
      });
    }

    case 'openai': {
      if (!apiKey) throw new Error('使用 OpenAI 原生 Provider 时请填写 API Key。');
      const provider = createOpenAI({
        apiKey,
        baseURL,
      });
      return wrapLanguageModel({
        model: provider.chat(modelId),
        middleware: createToolImagePromotionMiddleware(),
      });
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

export interface ModelCallUsageEvent {
  usage: LanguageModelUsage;
  responseModel?: string;
  finishReason?: string;
  latencyMs: number;
  timestamp: number;
}

function convertV4UsageToUsage(v4Usage: {
  inputTokens?: {
    total?: number;
    noCache?: number;
    cacheRead?: number;
    cacheWrite?: number;
  };
  outputTokens?: {
    total?: number;
    text?: number;
    reasoning?: number;
  };
  raw?: unknown;
}): LanguageModelUsage {
  const inputTokens = v4Usage.inputTokens?.total;
  const outputTokens = v4Usage.outputTokens?.total;
  const totalTokens =
    inputTokens !== undefined || outputTokens !== undefined
      ? (inputTokens ?? 0) + (outputTokens ?? 0)
      : undefined;
  return {
    inputTokens,
    inputTokenDetails: {
      noCacheTokens: v4Usage.inputTokens?.noCache,
      cacheReadTokens: v4Usage.inputTokens?.cacheRead,
      cacheWriteTokens: v4Usage.inputTokens?.cacheWrite,
    },
    outputTokens,
    outputTokenDetails: {
      textTokens: v4Usage.outputTokens?.text,
      reasoningTokens: v4Usage.outputTokens?.reasoning,
    },
    totalTokens,
    raw: v4Usage.raw as LanguageModelUsage['raw'],
  };
}

/**
 * Wrap a language model with a lightweight v4 middleware that captures token usage
 * at the exact moment the provider finishes streaming its HTTP response—BEFORE
 * any subsequent tool calls execute—so mid-tool aborts or human takeovers never
 * lose already-billed BYOK token usage.
 */
export function wrapModelWithTokenAudit(
  model: LanguageModel,
  onCallUsage: (event: ModelCallUsageEvent) => void,
): LanguageModel {
  if (typeof model === 'string' || model.specificationVersion !== 'v4') {
    return model;
  }

  const middleware: LanguageModelMiddleware = {
    specificationVersion: 'v4',
    wrapStream: async ({ doStream }) => {
      const startedAt = Date.now();
      const result = await doStream();
      let responseModel: string | undefined;
      let reported = false;

      const transform = new TransformStream({
        transform(chunk, controller) {
          if (chunk.type === 'response-metadata' && chunk.modelId) {
            responseModel = chunk.modelId;
          } else if (chunk.type === 'finish' && !reported) {
            reported = true;
            const now = Date.now();
            onCallUsage({
              usage: convertV4UsageToUsage(chunk.usage),
              responseModel,
              finishReason:
                typeof chunk.finishReason === 'string'
                  ? chunk.finishReason
                  : chunk.finishReason?.unified,
              latencyMs: Math.max(0, now - startedAt),
              timestamp: now,
            });
          }
          controller.enqueue(chunk);
        },
      });

      return {
        ...result,
        stream: result.stream.pipeThrough(transform),
      };
    },
  };

  return wrapLanguageModel({
    model,
    middleware,
  });
}

export async function testModelConnection(
  settings: ExtensionSettings,
): Promise<{
  ok: boolean;
  message: string;
  latencyMs: number;
  usage?: LanguageModelUsage;
  responseModel?: string;
  finishReason?: string;
}> {
  const start = Date.now();
  try {
    const model = createLanguageModel(settings);
    const { text, usage, response, finishReason } = await generateText({
      model,
      prompt: 'Reply with exactly: OK',
      maxOutputTokens: 256,
    });
    const latencyMs = Date.now() - start;
    return {
      ok: true,
      message: `连接成功（响应：${text.trim().slice(0, 40) || 'OK'}，耗时 ${latencyMs}ms）`,
      latencyMs,
      usage,
      responseModel: response?.modelId,
      finishReason,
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
