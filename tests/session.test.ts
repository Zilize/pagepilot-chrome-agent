import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelMessage } from 'ai';
import type { ChatSession } from '../src/types/messages';
import { compactModelMessagesForStorage } from '../src/agent/contextManager';
import {
  createEmptySession,
  createOrReuseEmptySession,
  filterSessions,
  MAX_SESSION_TITLE_LENGTH,
  MAX_STORED_SESSIONS,
  renameSessionInList,
  trimSessionsForStorage,
  upsertSessionSorted,
} from '../src/shared/sessionUtils';
import { loadSessions, saveSessions } from '../src/shared/storage';

function makeSession(overrides: Partial<ChatSession> = {}): ChatSession {
  const base = createEmptySession();
  return {
    ...base,
    ...overrides,
  };
}

function makeDomSnapshotMessage(title: string, url: string, callId: string): ModelMessage {
  return {
    role: 'tool',
    content: [
      {
        type: 'tool-result',
        toolCallId: callId,
        toolName: 'get_page_state',
        output: {
          type: 'json',
          value: {
            title,
            url,
            textSummary: 'A'.repeat(2000),
            interactiveElements: [{ id: 1, tag: 'button', text: '提交' }],
          },
        },
      },
    ],
  } as unknown as ModelMessage;
}

function makeScreenshotMessage(callId: string, base64Size = 50000): ModelMessage {
  return {
    role: 'tool',
    content: [
      {
        type: 'tool-result',
        toolCallId: callId,
        toolName: 'capture_screenshot',
        output: {
          type: 'content',
          value: [
            { type: 'text', text: '以下为当前浏览器活动标签页的可见区域截图：' },
            {
              type: 'file',
              data: { type: 'data', data: 'B'.repeat(base64Size) },
              mediaType: 'image/jpeg',
            },
          ],
        },
      },
    ],
  } as unknown as ModelMessage;
}

describe('sessionUtils: empty session reuse & sorting', () => {
  it('reuses currently active empty session instead of creating duplicates', () => {
    const emptyActive = makeSession({ id: 's_empty', updatedAt: 100 });
    const older = makeSession({
      id: 's_old',
      title: '旧会话',
      updatedAt: 50,
      messages: [{ id: 'm1', role: 'user', content: 'hi', createdAt: 50 }],
    });

    const res = createOrReuseEmptySession([emptyActive, older], 's_empty', null);
    expect(res.reused).toBe(true);
    expect(res.activeSessionId).toBe('s_empty');
    expect(res.sessions).toHaveLength(2);
  });

  it('reuses an existing blank default session and moves it to the top when active session has messages', () => {
    const busy = makeSession({
      id: 's_busy',
      title: '进行中的任务',
      updatedAt: 300,
      messages: [{ id: 'm1', role: 'user', content: '帮我查价格', createdAt: 300 }],
    });
    const blank = makeSession({
      id: 's_blank',
      title: '新对话',
      updatedAt: 100,
    });

    const res = createOrReuseEmptySession([busy, blank], 's_busy', 's_busy');
    expect(res.reused).toBe(true);
    expect(res.activeSessionId).toBe('s_blank');
    expect(res.sessions).toHaveLength(2);
    expect(res.sessions[0]!.id).toBe('s_blank');
  });

  it('creates a new empty session when all existing sessions have messages or custom titles', () => {
    const busy = makeSession({
      id: 's_busy',
      title: '任务 A',
      updatedAt: 300,
      messages: [{ id: 'm1', role: 'user', content: 'hello', createdAt: 300 }],
    });
    const namedEmpty = makeSession({
      id: 's_named',
      title: '预留调研会话',
      customTitle: true,
      updatedAt: 200,
    });

    const res = createOrReuseEmptySession([busy, namedEmpty], 's_busy', null);
    expect(res.reused).toBe(false);
    expect(res.sessions).toHaveLength(3);
    expect(res.sessions[0]!.id).toBe(res.activeSessionId);
    expect(res.sessions[0]!.messages).toHaveLength(0);
  });

  it('moves an older session immediately to the top when updated', () => {
    const s1 = makeSession({ id: 's1', updatedAt: 300 });
    const s2 = makeSession({ id: 's2', updatedAt: 200 });
    const s3 = makeSession({ id: 's3', updatedAt: 100 });

    const next = upsertSessionSorted([s1, s2, s3], { ...s3, updatedAt: 500 });
    expect(next.map((s) => s.id)).toEqual(['s3', 's1', 's2']);
  });
});

describe('sessionUtils: rename & search & protected trimming', () => {
  it('renames a session, sets customTitle, clamps length, and preserves updatedAt order', () => {
    const s1 = makeSession({ id: 's1', title: '最新会话', updatedAt: 300 });
    const s2 = makeSession({ id: 's2', title: '旧会话', updatedAt: 100 });

    const longRaw = `   ${'项目规划'.repeat(20)}   `;
    const res = renameSessionInList([s1, s2], 's2', longRaw);

    expect(res.updated).not.toBeNull();
    expect(res.updated!.customTitle).toBe(true);
    expect(res.updated!.title.length).toBeLessThanOrEqual(MAX_SESSION_TITLE_LENGTH);
    expect(res.updated!.updatedAt).toBe(100);
    // Order stays untouched
    expect(res.sessions.map((s) => s.id)).toEqual(['s1', 's2']);

    // Blank rename is ignored
    const blankRes = renameSessionInList(res.sessions, 's2', '   ');
    expect(blankRes.updated).toBeNull();
  });

  it('filters sessions by title, message content, plan goal, and outcome summary', () => {
    const s1 = makeSession({
      id: 's1',
      title: '机票比价',
      messages: [{ id: 'm1', role: 'user', content: '查一下上海到东京航班', createdAt: 1 }],
    });
    const s2 = makeSession({
      id: 's2',
      title: '采购表单',
      messages: [
        {
          id: 'm2',
          role: 'assistant',
          content: '',
          createdAt: 2,
          outcome: {
            status: 'success',
            summary: '已提交回执 #ORD-8899',
            verification: '页面显示成功',
            highlights: [],
            reportedAt: 2,
          },
        },
      ],
    });

    expect(filterSessions([s1, s2], '东京').map((s) => s.id)).toEqual(['s1']);
    expect(filterSessions([s1, s2], 'ord-8899').map((s) => s.id)).toEqual(['s2']);
    expect(filterSessions([s1, s2], '比价').map((s) => s.id)).toEqual(['s1']);
    expect(filterSessions([s1, s2], '不存在的词')).toEqual([]);
  });

  it('protects active and running sessions when trimming past MAX_STORED_SESSIONS', () => {
    const list: ChatSession[] = [];
    for (let i = 0; i < MAX_STORED_SESSIONS + 5; i++) {
      list.push(makeSession({ id: `s_${i}`, updatedAt: i * 10, createdAt: i * 10 }));
    }
    // s_0 is oldest, mark it as protected (e.g., active/running)
    const trimmed = trimSessionsForStorage(list, ['s_0'], MAX_STORED_SESSIONS);
    expect(trimmed).toHaveLength(MAX_STORED_SESSIONS);
    expect(trimmed.some((s) => s.id === 's_0')).toBe(true);
  });
});

describe('contextManager: compactModelMessagesForStorage', () => {
  it('strips all screenshot base64 payloads and keeps only the latest DOM snapshot', () => {
    const messages: ModelMessage[] = [
      { role: 'user', content: '开始任务' },
      makeDomSnapshotMessage('页面一', 'https://a.example.com', 'c1'),
      makeScreenshotMessage('c2', 40000),
      makeDomSnapshotMessage('页面二', 'https://b.example.com', 'c3'),
      makeScreenshotMessage('c4', 40000),
    ];

    const compacted = compactModelMessagesForStorage(messages, 1);
    const serialized = JSON.stringify(compacted);

    // Neither screenshot's 40KB base64 payload should survive
    expect(serialized).not.toContain('B'.repeat(100));
    // Older DOM snapshot textSummary should be folded, while latest DOM snapshot stays intact
    const firstDomStr = JSON.stringify(compacted[1]);
    const latestDomStr = JSON.stringify(compacted[3]);
    expect(firstDomStr).toContain('历史页面快照已折叠');
    expect(firstDomStr).toContain('页面一');
    expect(latestDomStr).toContain('A'.repeat(2000));
  });
});

describe('storage: compacted persistence and quota fallback', () => {
  let store: Record<string, unknown>;
  let maxBytes: number | null;

  beforeEach(() => {
    store = {};
    maxBytes = null;
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn(async (keys: string | string[]) => {
            const list = Array.isArray(keys) ? keys : [keys];
            const out: Record<string, unknown> = {};
            for (const k of list) {
              if (k in store) out[k] = structuredClone(store[k]);
            }
            return out;
          }),
          set: vi.fn(async (payload: Record<string, unknown>) => {
            const bytes = JSON.stringify(payload).length;
            if (maxBytes !== null && bytes > maxBytes) {
              throw new Error('QUOTA_BYTES quota exceeded');
            }
            Object.assign(store, structuredClone(payload));
          }),
        },
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('compacts persisted modelMessages without mutating in-memory session objects', async () => {
    const session = makeSession({
      id: 's_mem',
      updatedAt: 1000,
      modelMessages: [
        makeDomSnapshotMessage('首页', 'https://example.com', 'c1'),
        makeScreenshotMessage('c2', 20000),
      ],
    });

    await saveSessions([session], session.id);

    // In-memory screenshot remains intact for live inference
    expect(JSON.stringify(session.modelMessages)).toContain('B'.repeat(1000));

    // Stored version has stripped base64
    const loaded = await loadSessions();
    expect(loaded.sessions).toHaveLength(1);
    expect(JSON.stringify(loaded.sessions[0]!.modelMessages)).not.toContain('B'.repeat(100));
  });

  it('falls back gracefully on QUOTA_BYTES error while preserving active session and UI history', async () => {
    const active = makeSession({
      id: 's_active',
      title: '当前活跃会话',
      updatedAt: 2000,
      messages: [{ id: 'u1', role: 'user', content: '当前问题', createdAt: 2000 }],
      modelMessages: [makeDomSnapshotMessage('活跃页', 'https://active.example', 'ca')],
    });
    const older = makeSession({
      id: 's_older',
      title: '较旧会话',
      updatedAt: 1000,
      messages: [{ id: 'u2', role: 'user', content: '历史问题', createdAt: 1000 }],
      modelMessages: [
        { role: 'user', content: 'X'.repeat(4000) },
        makeDomSnapshotMessage('旧页', 'https://old.example', 'co'),
      ],
    });

    // Tight quota forces fallback level 1/2 to strip older modelMessages
    maxBytes = 3000;

    await saveSessions([active, older], active.id);
    const loaded = await loadSessions();

    expect(loaded.activeSessionId).toBe('s_active');
    expect(loaded.sessions.map((s) => s.id)).toEqual(['s_active', 's_older']);
    // UI messages on older session are still preserved even after modelMessages fallback
    expect(loaded.sessions[1]!.messages[0]!.content).toBe('历史问题');
    expect(loaded.sessions[1]!.modelMessages).toEqual([]);
  });
});
