import type {
  ChatSession,
  ExtensionSettings,
  TokenAuditRecord,
  TokenAuditStore,
} from '../types/messages';
import { compactModelMessagesForStorage } from '../agent/contextManager';
import { DEFAULT_SETTINGS } from './presets';
import {
  createEmptySession,
  MAX_STORED_SESSIONS,
  sortSessionsByUpdatedAt,
  trimSessionsForStorage,
} from './sessionUtils';
import {
  appendTokenAuditRecord,
  clearTokenAuditInStore,
  createEmptyTokenAuditStore,
} from './tokenAudit';

export { createEmptySession, MAX_STORED_SESSIONS };

const SETTINGS_KEY = 'pagepilot_settings_v1';
const SESSIONS_KEY = 'pagepilot_sessions_v1';
const ACTIVE_SESSION_KEY = 'pagepilot_active_session_v1';
const TOKEN_AUDIT_KEY = 'pagepilot_token_audit_v1';

let auditWriteChain: Promise<unknown> = Promise.resolve();

function enqueueAuditOp<T>(op: () => Promise<T>): Promise<T> {
  const run = auditWriteChain.then(op, op);
  auditWriteChain = run.catch(() => {});
  return run;
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /quota|QUOTA_BYTES|storage.*full/i.test(msg);
}

function compactSessionForStorage(
  session: ChatSession,
  keepRecentDomSnapshots = 1,
): ChatSession {
  return {
    ...session,
    modelMessages: compactModelMessagesForStorage(session.modelMessages, keepRecentDomSnapshots),
  };
}

export async function loadSettings(): Promise<ExtensionSettings> {
  const result = await chrome.storage.local.get(SETTINGS_KEY);
  const raw = (result[SETTINGS_KEY] as Partial<ExtensionSettings> | undefined) ?? {};
  return {
    ...DEFAULT_SETTINGS,
    provider: raw.provider ?? DEFAULT_SETTINGS.provider,
    presetId: raw.presetId ?? DEFAULT_SETTINGS.presetId,
    apiKey: raw.apiKey ?? DEFAULT_SETTINGS.apiKey,
    baseURL: raw.baseURL ?? DEFAULT_SETTINGS.baseURL,
    model: raw.model ?? DEFAULT_SETTINGS.model,
    approvalMode: raw.approvalMode ?? DEFAULT_SETTINGS.approvalMode,
    enableVisionFallback: raw.enableVisionFallback ?? DEFAULT_SETTINGS.enableVisionFallback,
    showPageOverlay: raw.showPageOverlay ?? DEFAULT_SETTINGS.showPageOverlay,
  };
}

export async function saveSettings(settings: ExtensionSettings): Promise<ExtensionSettings> {
  const normalized: ExtensionSettings = {
    ...DEFAULT_SETTINGS,
    provider: settings.provider,
    presetId: settings.presetId,
    baseURL: settings.baseURL.trim(),
    model: settings.model.trim(),
    apiKey: settings.apiKey.trim(),
    approvalMode: settings.approvalMode,
    enableVisionFallback: Boolean(settings.enableVisionFallback),
    showPageOverlay: Boolean(settings.showPageOverlay),
  };
  await chrome.storage.local.set({ [SETTINGS_KEY]: normalized });
  return normalized;
}

export async function loadSessions(): Promise<{
  sessions: ChatSession[];
  activeSessionId: string;
}> {
  const result = await chrome.storage.local.get([SESSIONS_KEY, ACTIVE_SESSION_KEY]);
  let sessions = sortSessionsByUpdatedAt(
    (result[SESSIONS_KEY] as ChatSession[] | undefined) ?? [],
  );
  let activeSessionId = (result[ACTIVE_SESSION_KEY] as string | undefined) ?? '';

  // Sanitize any stale streaming/running state left over if Chrome or Service Worker restarted mid-run
  let sanitized = false;
  sessions = sessions.map((session) => {
    let changed = false;
    const messages = session.messages.map((msg) => {
      if (
        !msg.isStreaming &&
        !msg.steps?.some((s) => s.status === 'running' || s.status === 'awaiting_approval')
      ) {
        return msg;
      }
      changed = true;
      const steps = msg.steps?.map((s) =>
        s.status === 'running' || s.status === 'awaiting_approval'
          ? {
              ...s,
              status: 'denied' as const,
              outputSummary: s.outputSummary || '会话因浏览器重启已中断',
              finishedAt: s.finishedAt ?? Date.now(),
            }
          : s,
      );
      return {
        ...msg,
        isStreaming: false,
        stoppedManually: msg.stoppedManually || !msg.outcome,
        steps,
      };
    });
    if (changed) sanitized = true;
    return changed ? { ...session, messages } : session;
  });

  if (sessions.length === 0) {
    const initial = createEmptySession();
    sessions = [initial];
    activeSessionId = initial.id;
    await saveSessions(sessions, activeSessionId);
  } else if (!sessions.some((s) => s.id === activeSessionId)) {
    activeSessionId = sessions[0]!.id;
    await saveSessions(sessions, activeSessionId);
  } else if (sanitized) {
    await saveSessions(sessions, activeSessionId);
  }

  return { sessions, activeSessionId };
}

export async function saveSessions(
  sessions: ChatSession[],
  activeSessionId?: string,
  protectedSessionIds?: Iterable<string | null | undefined>,
): Promise<void> {
  const protectedSet = new Set<string>();
  if (activeSessionId) protectedSet.add(activeSessionId);
  if (protectedSessionIds) {
    for (const id of protectedSessionIds) {
      if (id) protectedSet.add(id);
    }
  }

  const trimmed = trimSessionsForStorage(sessions, protectedSet, MAX_STORED_SESSIONS);
  const compacted = trimmed.map((s) => compactSessionForStorage(s, 1));

  const buildPayload = (list: ChatSession[]): Record<string, unknown> => {
    const payload: Record<string, unknown> = { [SESSIONS_KEY]: list };
    if (activeSessionId) {
      payload[ACTIVE_SESSION_KEY] = activeSessionId;
    }
    return payload;
  };

  try {
    await chrome.storage.local.set(buildPayload(compacted));
    return;
  } catch (err) {
    if (!isQuotaError(err)) throw err;
  }

  // Fallback level 1: fold all DOM snapshots across every session
  const ultraCompacted = trimmed.map((s) => compactSessionForStorage(s, 0));
  try {
    await chrome.storage.local.set(buildPayload(ultraCompacted));
    return;
  } catch (err) {
    if (!isQuotaError(err)) throw err;
  }

  // Fallback level 2: drop modelMessages on older non-protected sessions while keeping UI messages
  const strippedOlder = ultraCompacted.map((s, idx) =>
    idx === 0 || protectedSet.has(s.id) ? s : { ...s, modelMessages: [] },
  );
  try {
    await chrome.storage.local.set(buildPayload(strippedOlder));
    return;
  } catch (err) {
    if (!isQuotaError(err)) throw err;
  }

  // Fallback level 3: retain protected + most recent sessions up to a minimal cap
  const minimal = trimSessionsForStorage(strippedOlder, protectedSet, Math.min(10, strippedOlder.length));
  await chrome.storage.local.set(buildPayload(minimal));
}

export async function saveActiveSessionId(sessionId: string): Promise<void> {
  await chrome.storage.local.set({ [ACTIVE_SESSION_KEY]: sessionId });
}

async function readTokenAuditRaw(): Promise<TokenAuditStore> {
  const result = await chrome.storage.local.get(TOKEN_AUDIT_KEY);
  const raw = result[TOKEN_AUDIT_KEY] as Partial<TokenAuditStore> | undefined;
  if (!raw || typeof raw !== 'object') {
    return createEmptyTokenAuditStore();
  }
  return {
    version: 1,
    records: Array.isArray(raw.records) ? raw.records : [],
    archivedBuckets: Array.isArray(raw.archivedBuckets) ? raw.archivedBuckets : [],
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
  };
}

export function loadTokenAuditStore(): Promise<TokenAuditStore> {
  return enqueueAuditOp(() => readTokenAuditRaw());
}

export async function saveTokenAuditStore(store: TokenAuditStore): Promise<TokenAuditStore> {
  await chrome.storage.local.set({ [TOKEN_AUDIT_KEY]: store });
  return store;
}

export function appendAndPersistTokenAudit(record: TokenAuditRecord): Promise<TokenAuditStore> {
  return enqueueAuditOp(async () => {
    const current = await readTokenAuditRaw();
    const next = appendTokenAuditRecord(current, record);
    return saveTokenAuditStore(next);
  });
}

export function clearAndPersistTokenAudit(modelKey?: string): Promise<TokenAuditStore> {
  return enqueueAuditOp(async () => {
    const current = await readTokenAuditRaw();
    const next = clearTokenAuditInStore(current, modelKey);
    return saveTokenAuditStore(next);
  });
}
