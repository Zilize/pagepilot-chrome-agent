import type { LanguageModelUsage } from 'ai';
import type {
  ProviderKind,
  TokenAuditArchiveBucket,
  TokenAuditRecord,
  TokenAuditSource,
  TokenAuditStore,
  TokenAuditTimeRange,
} from '../types/messages';
import { PROVIDER_PRESETS } from './presets';

export const MAX_AUDIT_RECORDS = 5000;

export interface ExtractedUsageMetrics {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  usageAvailable: boolean;
}

export interface TokenAuditSummary {
  calls: number;
  exactCalls: number;
  unreportedCalls: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  cacheHitRate: number | null;
  uniqueModels: number;
}

export interface ModelAuditSummary {
  key: string;
  provider: ProviderKind;
  presetId: string;
  providerLabel: string;
  model: string;
  responseModels: string[];
  calls: number;
  unreportedCalls: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  cacheHitRate: number | null;
  avgTokensPerCall: number;
  share: number;
  lastUsedAt: number;
}

export interface ProviderAuditSummary {
  key: string;
  provider: ProviderKind;
  presetId: string;
  providerLabel: string;
  modelCount: number;
  calls: number;
  unreportedCalls: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  share: number;
  lastUsedAt: number;
}

export interface DailyAuditSummary {
  dateKey: string;
  timestamp: number;
  calls: number;
  unreportedCalls: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheReadTokens: number;
  reasoningTokens: number;
  peakRatio: number;
}

export interface SessionAuditSummary {
  sessionId: string;
  sessionTitle: string;
  models: string[];
  calls: number;
  unreportedCalls: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheReadTokens: number;
  reasoningTokens: number;
  lastUsedAt: number;
}

export interface FilteredTokenAuditData {
  records: TokenAuditRecord[];
  archivedBuckets: TokenAuditArchiveBucket[];
}

export function createEmptyTokenAuditStore(now = Date.now()): TokenAuditStore {
  return {
    version: 1,
    records: [],
    archivedBuckets: [],
    updatedAt: now,
  };
}

function asNonNegativeInt(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return Math.round(value);
}

function readRawNumber(raw: Record<string, unknown> | undefined, path: string[]): number | undefined {
  if (!raw) return undefined;
  let cur: unknown = raw;
  for (const key of path) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return asNonNegativeInt(cur);
}

/**
 * Extract exact token counts from Vercel AI SDK v7 `LanguageModelUsage`.
 * Falls back to provider raw usage fields for non-standard cache/reasoning keys
 * (e.g., DeepSeek `prompt_cache_hit_tokens`, Kimi `cached_tokens`, Anthropic-style keys)
 * without ever fabricating estimated token numbers.
 */
export function extractUsageMetrics(usage: LanguageModelUsage | undefined): ExtractedUsageMetrics {
  if (!usage) {
    return {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reasoningTokens: 0,
      usageAvailable: false,
    };
  }

  const raw =
    usage.raw && typeof usage.raw === 'object' && !Array.isArray(usage.raw)
      ? (usage.raw as Record<string, unknown>)
      : undefined;

  const rawInput =
    asNonNegativeInt(usage.inputTokens) ??
    readRawNumber(raw, ['prompt_tokens']) ??
    readRawNumber(raw, ['input_tokens']) ??
    readRawNumber(raw, ['promptTokenCount']);

  const rawOutput =
    asNonNegativeInt(usage.outputTokens) ??
    readRawNumber(raw, ['completion_tokens']) ??
    readRawNumber(raw, ['output_tokens']) ??
    readRawNumber(raw, ['candidatesTokenCount']);

  const rawTotal =
    asNonNegativeInt(usage.totalTokens) ??
    readRawNumber(raw, ['total_tokens']) ??
    readRawNumber(raw, ['totalTokenCount']);

  const usageAvailable =
    rawInput !== undefined || rawOutput !== undefined || rawTotal !== undefined;

  if (!usageAvailable) {
    return {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reasoningTokens: 0,
      usageAvailable: false,
    };
  }

  const inputTokens = rawInput ?? 0;
  const outputTokens = rawOutput ?? 0;
  const totalTokens = rawTotal ?? inputTokens + outputTokens;

  const detailCacheRead = asNonNegativeInt(usage.inputTokenDetails?.cacheReadTokens);
  const rawCacheRead =
    readRawNumber(raw, ['prompt_tokens_details', 'cached_tokens']) ??
    readRawNumber(raw, ['prompt_cache_hit_tokens']) ??
    readRawNumber(raw, ['cache_read_input_tokens']) ??
    readRawNumber(raw, ['cached_tokens']) ??
    readRawNumber(raw, ['cachedContentTokenCount']);
  const cacheReadTokens =
    detailCacheRead && detailCacheRead > 0 ? detailCacheRead : (rawCacheRead ?? detailCacheRead ?? 0);

  const detailCacheWrite = asNonNegativeInt(usage.inputTokenDetails?.cacheWriteTokens);
  const rawCacheWrite =
    readRawNumber(raw, ['prompt_tokens_details', 'cache_write_tokens']) ??
    readRawNumber(raw, ['cache_creation_input_tokens']);
  const cacheWriteTokens =
    detailCacheWrite && detailCacheWrite > 0
      ? detailCacheWrite
      : (rawCacheWrite ?? detailCacheWrite ?? 0);

  const detailReasoning = asNonNegativeInt(usage.outputTokenDetails?.reasoningTokens);
  const rawReasoning =
    readRawNumber(raw, ['completion_tokens_details', 'reasoning_tokens']) ??
    readRawNumber(raw, ['reasoning_tokens']) ??
    readRawNumber(raw, ['thoughtsTokenCount']);
  const reasoningTokens =
    detailReasoning && detailReasoning > 0
      ? detailReasoning
      : (rawReasoning ?? detailReasoning ?? 0);

  return {
    inputTokens,
    outputTokens,
    totalTokens,
    cacheReadTokens,
    cacheWriteTokens,
    reasoningTokens,
    usageAvailable: true,
  };
}

export function toLocalDateKey(timestamp: number): string {
  const d = new Date(timestamp);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function getLocalStartOfDay(timestamp: number): number {
  const d = new Date(timestamp);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function getModelGroupKey(provider: ProviderKind, presetId: string, model: string): string {
  return `${presetId || provider}::${provider}::${model.trim()}`;
}

export function getProviderGroupKey(provider: ProviderKind, presetId: string): string {
  return `${presetId || provider}::${provider}`;
}

export function getProviderDisplayName(presetId: string, provider: ProviderKind): string {
  const preset = PROVIDER_PRESETS.find((p) => p.id === presetId);
  if (preset) {
    // Concise badge label
    switch (preset.id) {
      case 'openai-compat':
        return 'OpenAI 兼容';
      case 'deepseek':
        return 'DeepSeek';
      case 'kimi':
        return 'Kimi';
      case 'qwen':
        return '通义千问';
      case 'openrouter':
        return 'OpenRouter';
      case 'ollama':
        return 'Ollama';
      case 'openai':
        return 'OpenAI';
      case 'anthropic':
        return 'Anthropic';
      case 'google':
        return 'Gemini';
      default:
        return preset.name;
    }
  }
  switch (provider) {
    case 'openai':
      return 'OpenAI';
    case 'anthropic':
      return 'Anthropic';
    case 'google':
      return 'Gemini';
    default:
      return presetId || 'OpenAI 兼容';
  }
}

export interface BuildTokenAuditRecordParams {
  provider: ProviderKind;
  presetId: string;
  baseURL: string;
  model: string;
  responseModel?: string;
  source: TokenAuditSource;
  sessionId?: string | null;
  sessionTitle?: string;
  turnId?: string | null;
  stepIndex?: number;
  finishReason?: string;
  latencyMs?: number;
  usage: LanguageModelUsage | undefined;
  timestamp?: number;
}

export function buildTokenAuditRecord(params: BuildTokenAuditRecordParams): TokenAuditRecord {
  const ts = params.timestamp ?? Date.now();
  const metrics = extractUsageMetrics(params.usage);
  const cleanModel = params.model.trim() || 'unknown';
  const cleanResponseModel = params.responseModel?.trim() || undefined;

  return {
    id: `aud_${ts}_${Math.random().toString(36).slice(2, 8)}`,
    timestamp: ts,
    provider: params.provider,
    presetId: params.presetId || params.provider,
    baseURL: params.baseURL.trim(),
    model: cleanModel,
    responseModel: cleanResponseModel,
    source: params.source,
    sessionId: params.sessionId ?? null,
    sessionTitle:
      params.sessionTitle?.trim() ||
      (params.source === 'connection_test' ? '连通性测试' : '未命名对话'),
    turnId: params.turnId ?? null,
    stepIndex: params.stepIndex,
    finishReason: params.finishReason,
    latencyMs:
      typeof params.latencyMs === 'number' && Number.isFinite(params.latencyMs) && params.latencyMs >= 0
        ? Math.round(params.latencyMs)
        : undefined,
    ...metrics,
  };
}

function getArchiveBucketKey(
  dateKey: string,
  provider: ProviderKind,
  presetId: string,
  model: string,
  source: TokenAuditSource,
): string {
  return `${dateKey}|${provider}|${presetId}|${model}|${source}`;
}

/**
 * Pure append helper: prepends the newest record and rolls any records beyond `maxRecords`
 * into `archivedBuckets` so long-term per-model / per-provider / per-day totals stay exact.
 */
export function appendTokenAuditRecord(
  store: TokenAuditStore,
  record: TokenAuditRecord,
  maxRecords = MAX_AUDIT_RECORDS,
): TokenAuditStore {
  const combined = [record, ...store.records];
  const kept = combined.slice(0, maxRecords);
  const evicted = combined.slice(maxRecords);

  if (evicted.length === 0) {
    return {
      version: 1,
      records: kept,
      archivedBuckets: store.archivedBuckets,
      updatedAt: Math.max(store.updatedAt, record.timestamp),
    };
  }

  const bucketMap = new Map<string, TokenAuditArchiveBucket>();
  for (const b of store.archivedBuckets) {
    bucketMap.set(b.key, { ...b });
  }

  for (const item of evicted) {
    const dateKey = toLocalDateKey(item.timestamp);
    const key = getArchiveBucketKey(dateKey, item.provider, item.presetId, item.model, item.source);
    const existing = bucketMap.get(key);
    if (existing) {
      existing.calls += 1;
      existing.unreportedCalls += item.usageAvailable ? 0 : 1;
      existing.inputTokens += item.inputTokens;
      existing.outputTokens += item.outputTokens;
      existing.totalTokens += item.totalTokens;
      existing.cacheReadTokens += item.cacheReadTokens;
      existing.cacheWriteTokens += item.cacheWriteTokens;
      existing.reasoningTokens += item.reasoningTokens;
    } else {
      bucketMap.set(key, {
        key,
        dateKey,
        timestamp: getLocalStartOfDay(item.timestamp),
        provider: item.provider,
        presetId: item.presetId,
        model: item.model,
        source: item.source,
        calls: 1,
        unreportedCalls: item.usageAvailable ? 0 : 1,
        inputTokens: item.inputTokens,
        outputTokens: item.outputTokens,
        totalTokens: item.totalTokens,
        cacheReadTokens: item.cacheReadTokens,
        cacheWriteTokens: item.cacheWriteTokens,
        reasoningTokens: item.reasoningTokens,
      });
    }
  }

  const nextBuckets = Array.from(bucketMap.values()).sort((a, b) => b.timestamp - a.timestamp);

  return {
    version: 1,
    records: kept,
    archivedBuckets: nextBuckets,
    updatedAt: Math.max(store.updatedAt, record.timestamp),
  };
}

export function clearTokenAuditInStore(
  store: TokenAuditStore,
  modelKey?: string,
  now = Date.now(),
): TokenAuditStore {
  if (!modelKey) {
    return createEmptyTokenAuditStore(now);
  }
  return {
    version: 1,
    records: store.records.filter(
      (r) => getModelGroupKey(r.provider, r.presetId, r.model) !== modelKey,
    ),
    archivedBuckets: store.archivedBuckets.filter(
      (b) => getModelGroupKey(b.provider, b.presetId, b.model) !== modelKey,
    ),
    updatedAt: now,
  };
}

export function getRangeStartTimestamp(range: TokenAuditTimeRange, now = Date.now()): number {
  if (range === 'all') return 0;
  const startOfToday = getLocalStartOfDay(now);
  if (range === 'today') return startOfToday;
  const daysBack = range === '7d' ? 6 : 29;
  const d = new Date(startOfToday);
  d.setDate(d.getDate() - daysBack);
  return d.getTime();
}

export function filterTokenAuditStore(
  store: TokenAuditStore,
  options: {
    range: TokenAuditTimeRange;
    source?: 'all' | TokenAuditSource;
    modelKey?: string | null;
    now?: number;
  },
): FilteredTokenAuditData {
  const since = getRangeStartTimestamp(options.range, options.now);
  const sourceFilter = options.source ?? 'all';
  const modelKeyFilter = options.modelKey ?? null;

  const records = store.records.filter((r) => {
    if (r.timestamp < since) return false;
    if (sourceFilter !== 'all' && r.source !== sourceFilter) return false;
    if (modelKeyFilter && getModelGroupKey(r.provider, r.presetId, r.model) !== modelKeyFilter) {
      return false;
    }
    return true;
  });

  const archivedBuckets = store.archivedBuckets.filter((b) => {
    if (b.timestamp < since) return false;
    if (sourceFilter !== 'all' && b.source !== sourceFilter) return false;
    if (modelKeyFilter && getModelGroupKey(b.provider, b.presetId, b.model) !== modelKeyFilter) {
      return false;
    }
    return true;
  });

  return { records, archivedBuckets };
}

export function summarizeTokenAudit(data: FilteredTokenAuditData): TokenAuditSummary {
  let calls = 0;
  let unreportedCalls = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let reasoningTokens = 0;
  const modelKeys = new Set<string>();

  for (const r of data.records) {
    calls += 1;
    if (!r.usageAvailable) unreportedCalls += 1;
    inputTokens += r.inputTokens;
    outputTokens += r.outputTokens;
    totalTokens += r.totalTokens;
    cacheReadTokens += r.cacheReadTokens;
    cacheWriteTokens += r.cacheWriteTokens;
    reasoningTokens += r.reasoningTokens;
    modelKeys.add(getModelGroupKey(r.provider, r.presetId, r.model));
  }

  for (const b of data.archivedBuckets) {
    calls += b.calls;
    unreportedCalls += b.unreportedCalls;
    inputTokens += b.inputTokens;
    outputTokens += b.outputTokens;
    totalTokens += b.totalTokens;
    cacheReadTokens += b.cacheReadTokens;
    cacheWriteTokens += b.cacheWriteTokens;
    reasoningTokens += b.reasoningTokens;
    modelKeys.add(getModelGroupKey(b.provider, b.presetId, b.model));
  }

  const cacheHitRate =
    inputTokens > 0 && cacheReadTokens > 0
      ? Math.min(1, cacheReadTokens / inputTokens)
      : null;

  return {
    calls,
    exactCalls: calls - unreportedCalls,
    unreportedCalls,
    inputTokens,
    outputTokens,
    totalTokens,
    cacheReadTokens,
    cacheWriteTokens,
    reasoningTokens,
    cacheHitRate,
    uniqueModels: modelKeys.size,
  };
}

export function aggregateByModel(data: FilteredTokenAuditData): ModelAuditSummary[] {
  const map = new Map<
    string,
    Omit<ModelAuditSummary, 'responseModels' | 'cacheHitRate' | 'avgTokensPerCall' | 'share'> & {
      responseModelSet: Set<string>;
    }
  >();

  let grandTotal = 0;

  const ensureEntry = (
    provider: ProviderKind,
    presetId: string,
    model: string,
    timestamp: number,
  ) => {
    const key = getModelGroupKey(provider, presetId, model);
    let entry = map.get(key);
    if (!entry) {
      entry = {
        key,
        provider,
        presetId,
        providerLabel: getProviderDisplayName(presetId, provider),
        model,
        responseModelSet: new Set<string>(),
        calls: 0,
        unreportedCalls: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        reasoningTokens: 0,
        lastUsedAt: timestamp,
      };
      map.set(key, entry);
    }
    if (timestamp > entry.lastUsedAt) entry.lastUsedAt = timestamp;
    return entry;
  };

  for (const r of data.records) {
    const entry = ensureEntry(r.provider, r.presetId, r.model, r.timestamp);
    entry.calls += 1;
    if (!r.usageAvailable) entry.unreportedCalls += 1;
    entry.inputTokens += r.inputTokens;
    entry.outputTokens += r.outputTokens;
    entry.totalTokens += r.totalTokens;
    entry.cacheReadTokens += r.cacheReadTokens;
    entry.cacheWriteTokens += r.cacheWriteTokens;
    entry.reasoningTokens += r.reasoningTokens;
    if (r.responseModel && r.responseModel !== r.model) {
      entry.responseModelSet.add(r.responseModel);
    }
    grandTotal += r.totalTokens;
  }

  for (const b of data.archivedBuckets) {
    const entry = ensureEntry(b.provider, b.presetId, b.model, b.timestamp);
    entry.calls += b.calls;
    entry.unreportedCalls += b.unreportedCalls;
    entry.inputTokens += b.inputTokens;
    entry.outputTokens += b.outputTokens;
    entry.totalTokens += b.totalTokens;
    entry.cacheReadTokens += b.cacheReadTokens;
    entry.cacheWriteTokens += b.cacheWriteTokens;
    entry.reasoningTokens += b.reasoningTokens;
    grandTotal += b.totalTokens;
  }

  return Array.from(map.values())
    .map((entry) => {
      const exactCalls = Math.max(0, entry.calls - entry.unreportedCalls);
      const { responseModelSet, ...rest } = entry;
      return {
        ...rest,
        responseModels: Array.from(responseModelSet),
        cacheHitRate:
          entry.inputTokens > 0 && entry.cacheReadTokens > 0
            ? Math.min(1, entry.cacheReadTokens / entry.inputTokens)
            : null,
        avgTokensPerCall: exactCalls > 0 ? Math.round(entry.totalTokens / exactCalls) : 0,
        share: grandTotal > 0 ? entry.totalTokens / grandTotal : 0,
      };
    })
    .sort((a, b) => b.totalTokens - a.totalTokens || b.calls - a.calls || b.lastUsedAt - a.lastUsedAt);
}

export function aggregateByProvider(data: FilteredTokenAuditData): ProviderAuditSummary[] {
  const map = new Map<
    string,
    Omit<ProviderAuditSummary, 'modelCount' | 'share'> & { models: Set<string> }
  >();

  let grandTotal = 0;

  const ensureEntry = (provider: ProviderKind, presetId: string, timestamp: number) => {
    const key = getProviderGroupKey(provider, presetId);
    let entry = map.get(key);
    if (!entry) {
      entry = {
        key,
        provider,
        presetId,
        providerLabel: getProviderDisplayName(presetId, provider),
        models: new Set<string>(),
        calls: 0,
        unreportedCalls: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        reasoningTokens: 0,
        lastUsedAt: timestamp,
      };
      map.set(key, entry);
    }
    if (timestamp > entry.lastUsedAt) entry.lastUsedAt = timestamp;
    return entry;
  };

  for (const r of data.records) {
    const entry = ensureEntry(r.provider, r.presetId, r.timestamp);
    entry.models.add(r.model);
    entry.calls += 1;
    if (!r.usageAvailable) entry.unreportedCalls += 1;
    entry.inputTokens += r.inputTokens;
    entry.outputTokens += r.outputTokens;
    entry.totalTokens += r.totalTokens;
    entry.cacheReadTokens += r.cacheReadTokens;
    entry.cacheWriteTokens += r.cacheWriteTokens;
    entry.reasoningTokens += r.reasoningTokens;
    grandTotal += r.totalTokens;
  }

  for (const b of data.archivedBuckets) {
    const entry = ensureEntry(b.provider, b.presetId, b.timestamp);
    entry.models.add(b.model);
    entry.calls += b.calls;
    entry.unreportedCalls += b.unreportedCalls;
    entry.inputTokens += b.inputTokens;
    entry.outputTokens += b.outputTokens;
    entry.totalTokens += b.totalTokens;
    entry.cacheReadTokens += b.cacheReadTokens;
    entry.cacheWriteTokens += b.cacheWriteTokens;
    entry.reasoningTokens += b.reasoningTokens;
    grandTotal += b.totalTokens;
  }

  return Array.from(map.values())
    .map(({ models, ...rest }) => ({
      ...rest,
      modelCount: models.size,
      share: grandTotal > 0 ? rest.totalTokens / grandTotal : 0,
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens || b.calls - a.calls || b.lastUsedAt - a.lastUsedAt);
}

export function aggregateByDate(data: FilteredTokenAuditData): DailyAuditSummary[] {
  const map = new Map<string, Omit<DailyAuditSummary, 'peakRatio'>>();

  const ensureDay = (dateKey: string, dayStartTs: number) => {
    let entry = map.get(dateKey);
    if (!entry) {
      entry = {
        dateKey,
        timestamp: dayStartTs,
        calls: 0,
        unreportedCalls: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        cacheReadTokens: 0,
        reasoningTokens: 0,
      };
      map.set(dateKey, entry);
    }
    return entry;
  };

  for (const r of data.records) {
    const dateKey = toLocalDateKey(r.timestamp);
    const entry = ensureDay(dateKey, getLocalStartOfDay(r.timestamp));
    entry.calls += 1;
    if (!r.usageAvailable) entry.unreportedCalls += 1;
    entry.inputTokens += r.inputTokens;
    entry.outputTokens += r.outputTokens;
    entry.totalTokens += r.totalTokens;
    entry.cacheReadTokens += r.cacheReadTokens;
    entry.reasoningTokens += r.reasoningTokens;
  }

  for (const b of data.archivedBuckets) {
    const entry = ensureDay(b.dateKey, b.timestamp);
    entry.calls += b.calls;
    entry.unreportedCalls += b.unreportedCalls;
    entry.inputTokens += b.inputTokens;
    entry.outputTokens += b.outputTokens;
    entry.totalTokens += b.totalTokens;
    entry.cacheReadTokens += b.cacheReadTokens;
    entry.reasoningTokens += b.reasoningTokens;
  }

  const list = Array.from(map.values()).sort((a, b) => b.dateKey.localeCompare(a.dateKey));
  const peak = list.reduce((max, item) => Math.max(max, item.totalTokens), 0);

  return list.map((item) => ({
    ...item,
    peakRatio: peak > 0 ? item.totalTokens / peak : 0,
  }));
}

export function aggregateBySession(data: FilteredTokenAuditData): SessionAuditSummary[] {
  const map = new Map<
    string,
    Omit<SessionAuditSummary, 'models'> & { modelSet: Set<string> }
  >();

  for (const r of data.records) {
    const key = r.sessionId || (r.source === 'connection_test' ? '__connection_test__' : '__other__');
    let entry = map.get(key);
    if (!entry) {
      entry = {
        sessionId: key,
        sessionTitle:
          r.source === 'connection_test'
            ? '模型连通性测试'
            : r.sessionTitle || '未命名对话',
        modelSet: new Set<string>(),
        calls: 0,
        unreportedCalls: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        cacheReadTokens: 0,
        reasoningTokens: 0,
        lastUsedAt: r.timestamp,
      };
      map.set(key, entry);
    }
    // Prefer the latest non-default session title
    if (r.timestamp >= entry.lastUsedAt) {
      entry.lastUsedAt = r.timestamp;
      if (r.source !== 'connection_test' && r.sessionTitle && r.sessionTitle !== '新对话') {
        entry.sessionTitle = r.sessionTitle;
      }
    }
    entry.modelSet.add(r.model);
    entry.calls += 1;
    if (!r.usageAvailable) entry.unreportedCalls += 1;
    entry.inputTokens += r.inputTokens;
    entry.outputTokens += r.outputTokens;
    entry.totalTokens += r.totalTokens;
    entry.cacheReadTokens += r.cacheReadTokens;
    entry.reasoningTokens += r.reasoningTokens;
  }

  return Array.from(map.values())
    .map(({ modelSet, ...rest }) => ({
      ...rest,
      models: Array.from(modelSet),
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens || b.lastUsedAt - a.lastUsedAt);
}

function escapeCsvCell(value: string | number | boolean | undefined | null): string {
  if (value === undefined || value === null) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportTokenAuditToCsv(data: FilteredTokenAuditData): string {
  const headers = [
    'record_type',
    'timestamp_iso',
    'date_local',
    'provider',
    'preset_id',
    'provider_label',
    'base_url',
    'configured_model',
    'response_model',
    'source',
    'session_id',
    'session_title',
    'step_index',
    'calls',
    'usage_available',
    'input_tokens',
    'output_tokens',
    'total_tokens',
    'cache_read_tokens',
    'cache_write_tokens',
    'reasoning_tokens',
    'latency_ms',
    'finish_reason',
  ];

  const rows: string[] = [headers.join(',')];

  for (const r of data.records) {
    rows.push(
      [
        'call',
        new Date(r.timestamp).toISOString(),
        toLocalDateKey(r.timestamp),
        r.provider,
        r.presetId,
        getProviderDisplayName(r.presetId, r.provider),
        r.baseURL,
        r.model,
        r.responseModel ?? '',
        r.source,
        r.sessionId ?? '',
        r.sessionTitle,
        r.stepIndex ?? '',
        1,
        r.usageAvailable,
        r.inputTokens,
        r.outputTokens,
        r.totalTokens,
        r.cacheReadTokens,
        r.cacheWriteTokens,
        r.reasoningTokens,
        r.latencyMs ?? '',
        r.finishReason ?? '',
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }

  for (const b of data.archivedBuckets) {
    rows.push(
      [
        'archived_daily_summary',
        new Date(b.timestamp).toISOString(),
        b.dateKey,
        b.provider,
        b.presetId,
        getProviderDisplayName(b.presetId, b.provider),
        '',
        b.model,
        '',
        b.source,
        '',
        '(已归档历史汇总)',
        '',
        b.calls,
        b.unreportedCalls < b.calls,
        b.inputTokens,
        b.outputTokens,
        b.totalTokens,
        b.cacheReadTokens,
        b.cacheWriteTokens,
        b.reasoningTokens,
        '',
        '',
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }

  return `\uFEFF${rows.join('\n')}\n`;
}

export function exportTokenAuditToJson(
  data: FilteredTokenAuditData,
  meta: { range: TokenAuditTimeRange; source: 'all' | TokenAuditSource; modelKey: string | null },
): string {
  const payload = {
    exportedAt: new Date().toISOString(),
    app: 'PagePilot',
    schemaVersion: 1,
    filter: meta,
    summary: summarizeTokenAudit(data),
    byModel: aggregateByModel(data),
    byProvider: aggregateByProvider(data),
    byDate: aggregateByDate(data),
    records: data.records,
    archivedBuckets: data.archivedBuckets,
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

export function formatExactTokens(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

export function formatCompactTokens(value: number): string {
  const n = Math.round(value);
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString('en-US');
}

export function formatTimestampShort(timestamp: number): string {
  const d = new Date(timestamp);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}:${ss}`;
}
