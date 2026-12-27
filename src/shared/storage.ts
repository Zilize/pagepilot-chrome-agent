import type { ChatSession, ExtensionSettings } from '../types/messages';
import { DEFAULT_SETTINGS } from './presets';

const SETTINGS_KEY = 'pagepilot_settings_v1';
const SESSIONS_KEY = 'pagepilot_sessions_v1';
const ACTIVE_SESSION_KEY = 'pagepilot_active_session_v1';
const MAX_STORED_SESSIONS = 25;

export function createEmptySession(): ChatSession {
  const now = Date.now();
  return {
    id: `sess_${now}_${Math.random().toString(36).slice(2, 8)}`,
    title: '新对话',
    createdAt: now,
    updatedAt: now,
    messages: [],
    modelMessages: [],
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
  let sessions = (result[SESSIONS_KEY] as ChatSession[] | undefined) ?? [];
  let activeSessionId = (result[ACTIVE_SESSION_KEY] as string | undefined) ?? '';

  // Sanitize any stale streaming/running state left over if Chrome or Service Worker restarted mid-run
  let sanitized = false;
  sessions = sessions.map((session) => {
    let changed = false;
    const messages = session.messages.map((msg) => {
      if (!msg.isStreaming && !msg.steps?.some((s) => s.status === 'running' || s.status === 'awaiting_approval')) {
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
): Promise<void> {
  const trimmed = [...sessions]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_STORED_SESSIONS);

  const payload: Record<string, unknown> = {
    [SESSIONS_KEY]: trimmed,
  };
  if (activeSessionId) {
    payload[ACTIVE_SESSION_KEY] = activeSessionId;
  }
  await chrome.storage.local.set(payload);
}

export async function saveActiveSessionId(sessionId: string): Promise<void> {
  await chrome.storage.local.set({ [ACTIVE_SESSION_KEY]: sessionId });
}
