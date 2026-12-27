import type { ChatSession } from '../types/messages';

export const MAX_STORED_SESSIONS = 25;
export const DEFAULT_SESSION_TITLE = '新对话';
export const MAX_SESSION_TITLE_LENGTH = 60;

export function createEmptySession(): ChatSession {
  const now = Date.now();
  return {
    id: `sess_${now}_${Math.random().toString(36).slice(2, 8)}`,
    title: DEFAULT_SESSION_TITLE,
    createdAt: now,
    updatedAt: now,
    messages: [],
    modelMessages: [],
  };
}

export function isEmptySession(session: ChatSession): boolean {
  return session.messages.length === 0 && session.modelMessages.length === 0;
}

export function sortSessionsByUpdatedAt(sessions: ChatSession[]): ChatSession[] {
  return [...sessions].sort((a, b) => {
    if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
    return b.createdAt - a.createdAt;
  });
}

/**
 * Inserts or updates a session and keeps the list sorted by `updatedAt` descending
 * so newly active older sessions immediately move to the top.
 */
export function upsertSessionSorted(
  sessions: ChatSession[],
  updated: ChatSession,
): ChatSession[] {
  const next = sessions.filter((s) => s.id !== updated.id);
  next.push(updated);
  return sortSessionsByUpdatedAt(next);
}

/**
 * Reuses an existing empty session instead of stacking duplicate blank "新对话" entries.
 * Priority:
 * 1. If the currently active session is already empty (and not running), reuse it in place.
 * 2. Otherwise, if another empty non-running session exists (without a custom title), refresh
 *    its timestamp, move it to the top, and switch to it.
 * 3. Otherwise, create a brand-new empty session at the top.
 */
export function createOrReuseEmptySession(
  sessions: ChatSession[],
  activeSessionId: string,
  runningSessionId: string | null = null,
): {
  sessions: ChatSession[];
  activeSessionId: string;
  reused: boolean;
} {
  const active = sessions.find((s) => s.id === activeSessionId);
  if (active && isEmptySession(active) && active.id !== runningSessionId) {
    return {
      sessions: sortSessionsByUpdatedAt(sessions),
      activeSessionId: active.id,
      reused: true,
    };
  }

  const reusable = sortSessionsByUpdatedAt(sessions).find(
    (s) => isEmptySession(s) && !s.customTitle && s.id !== runningSessionId,
  );
  if (reusable) {
    const refreshed: ChatSession = {
      ...reusable,
      updatedAt: Date.now(),
    };
    return {
      sessions: upsertSessionSorted(sessions, refreshed),
      activeSessionId: refreshed.id,
      reused: true,
    };
  }

  const created = createEmptySession();
  return {
    sessions: upsertSessionSorted(sessions, created),
    activeSessionId: created.id,
    reused: false,
  };
}

export function normalizeSessionTitle(raw: string): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > MAX_SESSION_TITLE_LENGTH
    ? clean.slice(0, MAX_SESSION_TITLE_LENGTH).trim()
    : clean;
}

/**
 * Renames a session without mutating `updatedAt` so the user's list order stays stable
 * while organizing history.
 */
export function renameSessionInList(
  sessions: ChatSession[],
  sessionId: string,
  rawTitle: string,
): {
  sessions: ChatSession[];
  updated: ChatSession | null;
} {
  const normalized = normalizeSessionTitle(rawTitle);
  if (!normalized) {
    return { sessions, updated: null };
  }

  let updated: ChatSession | null = null;
  const next = sessions.map((s) => {
    if (s.id !== sessionId) return s;
    updated = {
      ...s,
      title: normalized,
      customTitle: true,
    };
    return updated;
  });

  return { sessions: next, updated };
}

/**
 * Filters sessions by matching the search query against session titles and message content
 * (plus plan goal / outcome summary for richer discoverability).
 */
export function filterSessions(sessions: ChatSession[], query: string): ChatSession[] {
  const q = query.trim().toLowerCase();
  if (!q) return sessions;

  return sessions.filter((s) => {
    if ((s.title || DEFAULT_SESSION_TITLE).toLowerCase().includes(q)) {
      return true;
    }
    return s.messages.some((m) => {
      if (m.content && m.content.toLowerCase().includes(q)) return true;
      if (m.plan?.goal && m.plan.goal.toLowerCase().includes(q)) return true;
      if (m.outcome?.summary && m.outcome.summary.toLowerCase().includes(q)) return true;
      return false;
    });
  });
}

/**
 * Sorts sessions by `updatedAt` descending and caps at `maxCount` while guaranteeing
 * protected session IDs (such as the active or currently running session) are never evicted.
 */
export function trimSessionsForStorage(
  sessions: ChatSession[],
  protectedIds?: Iterable<string | null | undefined>,
  maxCount = MAX_STORED_SESSIONS,
): ChatSession[] {
  const sorted = sortSessionsByUpdatedAt(sessions);
  if (sorted.length <= maxCount) return sorted;

  const protectedSet = new Set<string>();
  if (protectedIds) {
    for (const id of protectedIds) {
      if (id) protectedSet.add(id);
    }
  }

  const kept = sorted.slice(0, maxCount);
  const keptIds = new Set(kept.map((s) => s.id));
  const missingProtected = sorted
    .slice(maxCount)
    .filter((s) => protectedSet.has(s.id) && !keptIds.has(s.id));

  if (missingProtected.length === 0) return kept;

  const result = [...kept];
  for (const item of missingProtected) {
    // Evict the oldest non-protected item from the tail
    let evictIdx = -1;
    for (let i = result.length - 1; i >= 0; i--) {
      if (!protectedSet.has(result[i]!.id)) {
        evictIdx = i;
        break;
      }
    }
    if (evictIdx !== -1) {
      result.splice(evictIdx, 1);
      result.push(item);
    }
  }

  return sortSessionsByUpdatedAt(result);
}
