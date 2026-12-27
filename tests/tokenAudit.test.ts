import type { LanguageModelUsage } from 'ai';
import { describe, expect, it } from 'vitest';
import {
  aggregateByDate,
  aggregateByModel,
  aggregateByProvider,
  aggregateBySession,
  appendTokenAuditRecord,
  buildTokenAuditRecord,
  clearTokenAuditInStore,
  createEmptyTokenAuditStore,
  exportTokenAuditToCsv,
  exportTokenAuditToJson,
  extractUsageMetrics,
  filterTokenAuditStore,
  getModelGroupKey,
  summarizeTokenAudit,
} from '../src/shared/tokenAudit';

function makeUsage(
  partial: Omit<Partial<LanguageModelUsage>, 'inputTokenDetails' | 'outputTokenDetails'> & {
    inputTokenDetails?: Partial<LanguageModelUsage['inputTokenDetails']>;
    outputTokenDetails?: Partial<LanguageModelUsage['outputTokenDetails']>;
  },
): LanguageModelUsage {
  return {
    inputTokens: partial.inputTokens,
    outputTokens: partial.outputTokens,
    totalTokens: partial.totalTokens,
    inputTokenDetails: {
      noCacheTokens: partial.inputTokenDetails?.noCacheTokens,
      cacheReadTokens: partial.inputTokenDetails?.cacheReadTokens,
      cacheWriteTokens: partial.inputTokenDetails?.cacheWriteTokens,
    },
    outputTokenDetails: {
      textTokens: partial.outputTokenDetails?.textTokens,
      reasoningTokens: partial.outputTokenDetails?.reasoningTokens,
    },
    raw: partial.raw,
  };
}

describe('tokenAudit', () => {
  it('extracts exact usage fields including cache read/write and reasoning tokens', () => {
    const metrics = extractUsageMetrics(
      makeUsage({
        inputTokens: 1200,
        outputTokens: 350,
        totalTokens: 1550,
        inputTokenDetails: {
          noCacheTokens: 700,
          cacheReadTokens: 400,
          cacheWriteTokens: 100,
        },
        outputTokenDetails: {
          textTokens: 200,
          reasoningTokens: 150,
        },
      }),
    );

    expect(metrics).toEqual({
      inputTokens: 1200,
      outputTokens: 350,
      totalTokens: 1550,
      cacheReadTokens: 400,
      cacheWriteTokens: 100,
      reasoningTokens: 150,
      usageAvailable: true,
    });
  });

  it('falls back to provider raw fields for DeepSeek cache hit and Anthropic cache creation', () => {
    const deepseekMetrics = extractUsageMetrics(
      makeUsage({
        inputTokens: 2000,
        outputTokens: 400,
        raw: {
          prompt_tokens: 2000,
          completion_tokens: 400,
          prompt_cache_hit_tokens: 1500,
          prompt_cache_miss_tokens: 500,
        },
      }),
    );
    expect(deepseekMetrics.totalTokens).toBe(2400);
    expect(deepseekMetrics.cacheReadTokens).toBe(1500);
    expect(deepseekMetrics.usageAvailable).toBe(true);

    const anthropicMetrics = extractUsageMetrics(
      makeUsage({
        inputTokens: 1000,
        outputTokens: 250,
        raw: {
          cache_read_input_tokens: 600,
          cache_creation_input_tokens: 120,
        },
      }),
    );
    expect(anthropicMetrics.cacheReadTokens).toBe(600);
    expect(anthropicMetrics.cacheWriteTokens).toBe(120);
    expect(anthropicMetrics.totalTokens).toBe(1250);
  });

  it('marks omitted upstream usage as usageAvailable=false without fabricating numbers', () => {
    const empty = extractUsageMetrics(makeUsage({}));
    expect(empty).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reasoningTokens: 0,
      usageAvailable: false,
    });

    expect(extractUsageMetrics(undefined).usageAvailable).toBe(false);
  });

  it('rolls evicted records beyond maxRecords into archivedBuckets with zero precision loss', () => {
    const baseTs = new Date(2026, 11, 20, 10, 0, 0).getTime();
    let store = createEmptyTokenAuditStore(baseTs);

    for (let i = 0; i < 6; i++) {
      const rec = buildTokenAuditRecord({
        provider: 'openai-compatible',
        presetId: 'deepseek',
        baseURL: 'https://api.deepseek.com/v1',
        model: 'deepseek-flash',
        source: 'agent_step',
        sessionId: 'sess_1',
        sessionTitle: '采购对比',
        stepIndex: i + 1,
        usage: makeUsage({
          inputTokens: 100 * (i + 1),
          outputTokens: 50 * (i + 1),
          totalTokens: 150 * (i + 1),
          inputTokenDetails: { cacheReadTokens: 20 * (i + 1) },
        }),
        timestamp: baseTs + i * 60_000,
      });
      store = appendTokenAuditRecord(store, rec, 3);
    }

    expect(store.records).toHaveLength(3);
    expect(store.archivedBuckets).toHaveLength(1);

    const summary = summarizeTokenAudit({
      records: store.records,
      archivedBuckets: store.archivedBuckets,
    });
    // Sum of 1..6 = 21
    expect(summary.calls).toBe(6);
    expect(summary.exactCalls).toBe(6);
    expect(summary.inputTokens).toBe(2100);
    expect(summary.outputTokens).toBe(1050);
    expect(summary.totalTokens).toBe(3150);
    expect(summary.cacheReadTokens).toBe(420);

    const models = aggregateByModel({
      records: store.records,
      archivedBuckets: store.archivedBuckets,
    });
    expect(models).toHaveLength(1);
    expect(models[0]!.totalTokens).toBe(3150);
    expect(models[0]!.calls).toBe(6);
  });

  it('aggregates accurately by model, provider, date, and session and filters by time range and source', () => {
    const now = new Date(2026, 11, 27, 16, 0, 0).getTime();
    const todayTs = new Date(2026, 11, 27, 11, 30, 0).getTime();
    const threeDaysAgoTs = new Date(2026, 11, 24, 9, 15, 0).getTime();
    const twentyDaysAgoTs = new Date(2026, 11, 7, 14, 0, 0).getTime();

    let store = createEmptyTokenAuditStore(now);
    const entries = [
      buildTokenAuditRecord({
        provider: 'openai-compatible',
        presetId: 'deepseek',
        baseURL: 'https://api.deepseek.com/v1',
        model: 'deepseek-flash',
        responseModel: 'deepseek-v4.1-flash-1214',
        source: 'agent_step',
        sessionId: 'sess_a',
        sessionTitle: '表单自动提交',
        stepIndex: 1,
        usage: makeUsage({ inputTokens: 1000, outputTokens: 200, totalTokens: 1200 }),
        timestamp: todayTs,
      }),
      buildTokenAuditRecord({
        provider: 'openai-compatible',
        presetId: 'deepseek',
        baseURL: 'https://api.deepseek.com/v1',
        model: 'deepseek-flash',
        source: 'connection_test',
        usage: makeUsage({ inputTokens: 10, outputTokens: 5, totalTokens: 15 }),
        timestamp: todayTs + 1000,
      }),
      buildTokenAuditRecord({
        provider: 'anthropic',
        presetId: 'anthropic',
        baseURL: 'https://api.anthropic.com/v1',
        model: 'claude-sonnet-5-6',
        source: 'agent_step',
        sessionId: 'sess_b',
        sessionTitle: '多页研究整理',
        stepIndex: 1,
        usage: makeUsage({ inputTokens: 3000, outputTokens: 800, totalTokens: 3800 }),
        timestamp: threeDaysAgoTs,
      }),
      buildTokenAuditRecord({
        provider: 'google',
        presetId: 'google',
        baseURL: 'https://generativelanguage.googleapis.com/v1beta',
        model: 'gemini-4-neon',
        source: 'agent_step',
        sessionId: 'sess_c',
        sessionTitle: '历史任务',
        usage: undefined, // unreported
        timestamp: twentyDaysAgoTs,
      }),
    ];

    for (const e of entries) {
      store = appendTokenAuditRecord(store, e);
    }

    // Today filter
    const todayData = filterTokenAuditStore(store, { range: 'today', now });
    expect(summarizeTokenAudit(todayData).totalTokens).toBe(1215);
    expect(summarizeTokenAudit(todayData).calls).toBe(2);

    // 7d + agent_step only
    const weekAgentData = filterTokenAuditStore(store, {
      range: '7d',
      source: 'agent_step',
      now,
    });
    expect(summarizeTokenAudit(weekAgentData).totalTokens).toBe(5000);
    expect(summarizeTokenAudit(weekAgentData).calls).toBe(2);

    // All-time aggregations
    const allData = filterTokenAuditStore(store, { range: 'all', now });
    const summary = summarizeTokenAudit(allData);
    expect(summary.totalTokens).toBe(5015);
    expect(summary.calls).toBe(4);
    expect(summary.unreportedCalls).toBe(1);
    expect(summary.uniqueModels).toBe(3);

    const byModel = aggregateByModel(allData);
    expect(byModel.map((m) => m.model)).toEqual([
      'claude-sonnet-5-6',
      'deepseek-flash',
      'gemini-4-neon',
    ]);
    expect(byModel[1]!.responseModels).toEqual(['deepseek-v4.1-flash-1214']);

    const byProvider = aggregateByProvider(allData);
    expect(byProvider.map((p) => p.providerLabel)).toEqual(['Anthropic', 'DeepSeek', 'Gemini']);

    const byDate = aggregateByDate(allData);
    expect(byDate).toHaveLength(3);
    expect(byDate[0]!.dateKey).toBe('2026-12-27');

    const bySession = aggregateBySession(allData);
    expect(bySession[0]!.sessionTitle).toBe('多页研究整理');
    expect(bySession[0]!.totalTokens).toBe(3800);

    // Per-model clear removes only that model
    const deepseekKey = getModelGroupKey('openai-compatible', 'deepseek', 'deepseek-flash');
    const afterModelClear = clearTokenAuditInStore(store, deepseekKey, now);
    expect(afterModelClear.records).toHaveLength(2);
    expect(
      summarizeTokenAudit({
        records: afterModelClear.records,
        archivedBuckets: afterModelClear.archivedBuckets,
      }).totalTokens,
    ).toBe(3800);
  });

  it('exports valid UTF-8 BOM CSV and structured JSON', () => {
    const rec = buildTokenAuditRecord({
      provider: 'openai-compatible',
      presetId: 'openrouter',
      baseURL: 'https://openrouter.ai/api/v1',
      model: 'openai/gpt-6.2-sol',
      source: 'agent_step',
      sessionId: 'sess_csv',
      sessionTitle: '包含,逗号和"引号"的标题',
      stepIndex: 2,
      latencyMs: 512,
      finishReason: 'stop',
      usage: makeUsage({ inputTokens: 500, outputTokens: 120, totalTokens: 620 }),
    });
    const store = appendTokenAuditRecord(createEmptyTokenAuditStore(), rec);
    const data = { records: store.records, archivedBuckets: store.archivedBuckets };

    const csv = exportTokenAuditToCsv(data);
    expect(csv.startsWith('\uFEFFrecord_type,timestamp_iso,')).toBe(true);
    expect(csv).toContain('"包含,逗号和""引号""的标题"');
    expect(csv).toContain('openai/gpt-6.2-sol');
    expect(csv).toContain(',500,120,620,');

    const json = JSON.parse(
      exportTokenAuditToJson(data, { range: 'all', source: 'all', modelKey: null }),
    );
    expect(json.summary.totalTokens).toBe(620);
    expect(json.byModel[0].model).toBe('openai/gpt-6.2-sol');
    expect(json.records).toHaveLength(1);
  });
});
