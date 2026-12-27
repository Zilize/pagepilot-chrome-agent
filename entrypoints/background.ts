import type {
  ActiveTabSummary,
  ChatSession,
  ClientPortMessage,
  ExtensionSettings,
  ServerPortMessage,
  TokenAuditRecord,
  TokenAuditStore,
} from '../src/types/messages';
import type { ContentPortIncomingMessage, ContentPortOutgoingMessage } from '../src/types/page';
import {
  appendAndPersistTokenAudit,
  clearAndPersistTokenAudit,
  createEmptySession,
  loadSessions,
  loadSettings,
  loadTokenAuditStore,
  saveActiveSessionId,
  saveSessions,
  saveSettings,
} from '../src/shared/storage';
import {
  appendTokenAuditRecord,
  buildTokenAuditRecord,
  createEmptyTokenAuditStore,
} from '../src/shared/tokenAudit';
import {
  createOrReuseEmptySession,
  renameSessionInList,
  upsertSessionSorted,
} from '../src/shared/sessionUtils';
import { BrowserBridge } from '../src/agent/browserBridge';
import { testModelConnection } from '../src/agent/llm';
import { AgentRunner } from '../src/agent/runner';

export default defineBackground(() => {
  chrome.sidePanel
    ?.setPanelBehavior?.({ openPanelOnActionClick: true })
    .catch(() => {});

  const bridge = new BrowserBridge();
  const ports = new Set<chrome.runtime.Port>();
  const contentPorts = new Map<number, Set<chrome.runtime.Port>>();
  const pendingClipboardWrites = new Map<
    string,
    { resolve: (ok: boolean) => void; timer: ReturnType<typeof setTimeout> }
  >();

  let settingsCache: ExtensionSettings | null = null;
  let sessionsCache: ChatSession[] = [];
  let tokenAuditCache: TokenAuditStore = createEmptyTokenAuditStore();
  let activeSessionId = '';
  let initializedPromise: Promise<void> | null = null;
  let persistTimer: ReturnType<typeof setTimeout> | null = null;

  function recordAndBroadcastAudit(record: TokenAuditRecord): void {
    tokenAuditCache = appendTokenAuditRecord(tokenAuditCache, record);
    broadcast({
      type: 'TOKEN_AUDIT_RECORD_ADDED',
      record,
      archivedBuckets: tokenAuditCache.archivedBuckets,
    });
    appendAndPersistTokenAudit(record)
      .then((persisted) => {
        tokenAuditCache = persisted;
      })
      .catch(() => {});
  }

  function broadcast(msg: ServerPortMessage): void {
    for (const port of ports) {
      try {
        port.postMessage(msg);
      } catch {
        ports.delete(port);
      }
    }
  }

  function writeClipboardViaSidePanel(text: string): Promise<boolean> {
    const targetPort = Array.from(ports)[0];
    if (!targetPort) {
      return Promise.resolve(false);
    }
    const requestId = `clip_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        pendingClipboardWrites.delete(requestId);
        resolve(false);
      }, 1200);
      pendingClipboardWrites.set(requestId, { resolve, timer });
      try {
        targetPort.postMessage({
          type: 'WRITE_CLIPBOARD',
          requestId,
          text,
        } satisfies ServerPortMessage);
      } catch {
        clearTimeout(timer);
        pendingClipboardWrites.delete(requestId);
        ports.delete(targetPort);
        resolve(false);
      }
    });
  }

  function schedulePersist(): void {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      persistTimer = null;
      saveSessions(sessionsCache, activeSessionId, [runner.getRunState().sessionId]).catch(() => {});
    }, 250);
  }

  function pushOverlayToContentPort(tabId: number, port: chrome.runtime.Port): void {
    const controlledId = bridge.getControlledTabId();
    const overlayState = bridge.getCurrentOverlayState();
    try {
      if (controlledId === tabId && overlayState && overlayState.mode !== 'idle') {
        port.postMessage({
          type: 'CONTROL_OVERLAY_SYNC',
          ...overlayState,
        } satisfies ContentPortIncomingMessage);
      } else {
        port.postMessage({ type: 'CLEAR_OVERLAY' } satisfies ContentPortIncomingMessage);
      }
    } catch {
      // Ignore disconnected port
    }
  }

  const runner = new AgentRunner(bridge, {
    onSessionChange: (updated) => {
      sessionsCache = upsertSessionSorted(sessionsCache, updated);
      broadcast({ type: 'SESSION_UPDATED', session: updated });
      schedulePersist();
    },
    onRunStateChange: (runState) => {
      broadcast({ type: 'RUN_STATE_UPDATED', runState });
      if (runState.phase === 'idle') {
        saveSessions(sessionsCache, activeSessionId, [runState.sessionId]).catch(() => {});
      }
    },
    onErrorToast: (message) => {
      broadcast({ type: 'ERROR_TOAST', message });
    },
    onTokenUsage: (record) => {
      recordAndBroadcastAudit(record);
    },
  });

  async function ensureInitialized(): Promise<void> {
    if (!initializedPromise) {
      initializedPromise = (async () => {
        settingsCache = await loadSettings();
        const loaded = await loadSessions();
        sessionsCache = loaded.sessions;
        activeSessionId = loaded.activeSessionId;
        tokenAuditCache = await loadTokenAuditStore();
      })();
    }
    await initializedPromise;
  }

  async function broadcastActiveTab(): Promise<ActiveTabSummary> {
    const activeTab = await bridge.getActiveTabSummary();
    broadcast({ type: 'ACTIVE_TAB_UPDATED', activeTab });
    return activeTab;
  }

  async function handleContentControlAction(
    msg: ContentPortOutgoingMessage,
    tabId?: number,
  ): Promise<void> {
    await ensureInitialized();
    const controlledId = bridge.getControlledTabId();
    if (tabId !== undefined && controlledId !== null && tabId !== controlledId) {
      return;
    }
    switch (msg.type) {
      case 'CONTENT_REQUEST_TAKEOVER':
        await runner.pauseForTakeover(undefined, msg.reason);
        break;
      case 'CONTENT_RESUME_TAKEOVER':
        await runner.resumeFromTakeover();
        break;
      case 'CONTENT_STOP_RUN':
        await runner.stopActiveRun();
        break;
      default:
        break;
    }
  }

  // Fallback listener in case a content script action arrives via one-shot runtime.sendMessage
  chrome.runtime.onMessage.addListener((msg: unknown, sender, sendResponse) => {
    if (
      msg &&
      typeof msg === 'object' &&
      (msg as { type?: unknown }).type === 'CONTENT_WRITE_CLIPBOARD' &&
      typeof (msg as { text?: unknown }).text === 'string'
    ) {
      writeClipboardViaSidePanel((msg as { text: string }).text)
        .then((ok) => sendResponse({ ok }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }
    if (
      msg &&
      typeof msg === 'object' &&
      ((msg as ContentPortOutgoingMessage).type === 'CONTENT_REQUEST_TAKEOVER' ||
        (msg as ContentPortOutgoingMessage).type === 'CONTENT_RESUME_TAKEOVER' ||
        (msg as ContentPortOutgoingMessage).type === 'CONTENT_STOP_RUN')
    ) {
      handleContentControlAction(msg as ContentPortOutgoingMessage, sender.tab?.id)
        .then(() => sendResponse({ ok: true }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }
    return false;
  });

  // Keep Side Panel informed when the user switches or navigates tabs,
  // and re-sync Strategy A overlay on controlled tab navigation completes.
  chrome.tabs.onActivated.addListener(() => {
    broadcastActiveTab().catch(() => {});
  });
  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (tab.active && (changeInfo.url || changeInfo.title || changeInfo.status === 'complete')) {
      broadcastActiveTab().catch(() => {});
    }
    if (changeInfo.status === 'complete' && tabId === bridge.getControlledTabId()) {
      const overlayState = bridge.getCurrentOverlayState();
      if (overlayState && overlayState.mode !== 'idle') {
        bridge.syncControlOverlay(overlayState, tabId).catch(() => {});
      }
    }
  });
  chrome.tabs.onRemoved.addListener((tabId) => {
    contentPorts.delete(tabId);
    const wasControlled = bridge.getControlledTabId() === tabId;
    bridge.handleTabRemoved(tabId);
    if (wasControlled && runner.getRunState().phase !== 'idle') {
      runner.stopActiveRun().catch(() => {});
      broadcast({
        type: 'ERROR_TOAST',
        message: '受控任务标签页已关闭，任务已自动停止。',
      });
    }
    broadcastActiveTab().catch(() => {});
  });
  chrome.windows.onFocusChanged.addListener((windowId) => {
    if (windowId !== chrome.windows.WINDOW_ID_NONE) {
      broadcastActiveTab().catch(() => {});
    }
  });

  chrome.runtime.onConnect.addListener((port) => {
    // 1. Content Script control & fail-safe heartbeat port
    if (port.name === 'pagepilot-content') {
      const tabId = port.sender?.tab?.id;
      if (typeof tabId === 'number') {
        let tabPortSet = contentPorts.get(tabId);
        if (!tabPortSet) {
          tabPortSet = new Set();
          contentPorts.set(tabId, tabPortSet);
        }
        tabPortSet.add(port);

        port.onDisconnect.addListener(() => {
          const set = contentPorts.get(tabId);
          set?.delete(port);
          if (set && set.size === 0) {
            contentPorts.delete(tabId);
          }
        });

        port.onMessage.addListener((msg: ContentPortOutgoingMessage) => {
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'CONTENT_READY') {
            pushOverlayToContentPort(tabId, port);
            return;
          }
          handleContentControlAction(msg, tabId).catch(() => {});
        });
      }
      return;
    }

    // 2. Side Panel UI streaming port
    if (port.name !== 'pagepilot-sidepanel') return;
    ports.add(port);

    port.onDisconnect.addListener(() => {
      ports.delete(port);
    });

    port.onMessage.addListener(async (msg: ClientPortMessage) => {
      await ensureInitialized();
      if (!settingsCache) return;

      switch (msg.type) {
        case 'INIT_STATE': {
          const activeTab = await bridge.getActiveTabSummary();
          port.postMessage({
            type: 'STATE_SYNC',
            settings: settingsCache,
            sessions: sessionsCache,
            activeSessionId,
            runState: runner.getRunState(),
            activeTab,
          } satisfies ServerPortMessage);
          break;
        }

        case 'REFRESH_ACTIVE_TAB': {
          await broadcastActiveTab();
          break;
        }

        case 'SEND_PROMPT': {
          let session = sessionsCache.find((s) => s.id === msg.sessionId);
          if (!session) {
            session = createEmptySession();
            sessionsCache.unshift(session);
            activeSessionId = session.id;
          }
          await runner.startPrompt(session, msg.prompt, settingsCache);
          break;
        }

        case 'STEER_RUN': {
          const ok = await runner.steerActiveRun(msg.sessionId, msg.message);
          if (!ok) {
            port.postMessage({
              type: 'ERROR_TOAST',
              message: '当前没有运行中的任务可追加纠偏指令。',
            } satisfies ServerPortMessage);
          }
          break;
        }

        case 'PAUSE_FOR_TAKEOVER': {
          await runner.pauseForTakeover(msg.sessionId, msg.reason);
          break;
        }

        case 'RESUME_FROM_TAKEOVER': {
          await runner.resumeFromTakeover(msg.sessionId, msg.note);
          break;
        }

        case 'FOCUS_CONTROLLED_TAB': {
          await bridge.focusControlledTab();
          await broadcastActiveTab();
          break;
        }

        case 'STOP_RUN': {
          await runner.stopActiveRun(msg.sessionId);
          break;
        }

        case 'RESOLVE_APPROVAL': {
          await runner.resolveApproval(msg.sessionId, msg.approvalId, msg.decision, msg.note);
          break;
        }

        case 'CREATE_SESSION': {
          const runningId =
            runner.getRunState().phase !== 'idle' ? runner.getRunState().sessionId : null;
          const next = createOrReuseEmptySession(sessionsCache, activeSessionId, runningId);
          sessionsCache = next.sessions;
          activeSessionId = next.activeSessionId;
          await saveSessions(sessionsCache, activeSessionId, [runningId]);
          const activeTab = await bridge.getActiveTabSummary();
          broadcast({
            type: 'STATE_SYNC',
            settings: settingsCache,
            sessions: sessionsCache,
            activeSessionId,
            runState: runner.getRunState(),
            activeTab,
          });
          break;
        }

        case 'SELECT_SESSION': {
          if (sessionsCache.some((s) => s.id === msg.sessionId)) {
            activeSessionId = msg.sessionId;
            await saveActiveSessionId(activeSessionId);
            const activeTab = await bridge.getActiveTabSummary();
            broadcast({
              type: 'STATE_SYNC',
              settings: settingsCache,
              sessions: sessionsCache,
              activeSessionId,
              runState: runner.getRunState(),
              activeTab,
            });
          }
          break;
        }

        case 'RENAME_SESSION': {
          const res = renameSessionInList(sessionsCache, msg.sessionId, msg.title);
          if (res.updated) {
            sessionsCache = res.sessions;
            await saveSessions(sessionsCache, activeSessionId, [runner.getRunState().sessionId]);
            broadcast({ type: 'SESSION_UPDATED', session: res.updated });
          }
          break;
        }

        case 'DELETE_SESSION': {
          if (runner.getRunState().sessionId === msg.sessionId) {
            await runner.stopActiveRun(msg.sessionId);
          }
          sessionsCache = sessionsCache.filter((s) => s.id !== msg.sessionId);
          if (sessionsCache.length === 0) {
            const fresh = createEmptySession();
            sessionsCache = [fresh];
            activeSessionId = fresh.id;
          } else if (activeSessionId === msg.sessionId) {
            activeSessionId = sessionsCache[0]!.id;
          }
          await saveSessions(sessionsCache, activeSessionId, [runner.getRunState().sessionId]);
          const activeTab = await bridge.getActiveTabSummary();
          broadcast({
            type: 'STATE_SYNC',
            settings: settingsCache,
            sessions: sessionsCache,
            activeSessionId,
            runState: runner.getRunState(),
            activeTab,
          });
          break;
        }

        case 'SAVE_SETTINGS': {
          settingsCache = await saveSettings(msg.settings);
          broadcast({ type: 'SETTINGS_UPDATED', settings: settingsCache });
          break;
        }

        case 'TEST_CONNECTION': {
          const res = await testModelConnection(msg.settings);
          if (res.ok || res.usage) {
            const auditRecord = buildTokenAuditRecord({
              provider: msg.settings.provider,
              presetId: msg.settings.presetId,
              baseURL: msg.settings.baseURL,
              model: msg.settings.model,
              responseModel: res.responseModel,
              source: 'connection_test',
              sessionId: null,
              sessionTitle: '模型连通性测试',
              turnId: null,
              finishReason: res.finishReason,
              latencyMs: res.latencyMs,
              usage: res.usage,
            });
            recordAndBroadcastAudit(auditRecord);
          }
          port.postMessage({
            type: 'TEST_CONNECTION_RESULT',
            ok: res.ok,
            message: res.message,
            latencyMs: res.latencyMs,
          } satisfies ServerPortMessage);
          break;
        }

        case 'GET_TOKEN_AUDIT': {
          tokenAuditCache = await loadTokenAuditStore();
          port.postMessage({
            type: 'TOKEN_AUDIT_SYNC',
            store: tokenAuditCache,
          } satisfies ServerPortMessage);
          break;
        }

        case 'CLEAR_TOKEN_AUDIT': {
          tokenAuditCache = await clearAndPersistTokenAudit(msg.modelKey);
          broadcast({
            type: 'TOKEN_AUDIT_SYNC',
            store: tokenAuditCache,
          });
          break;
        }

        case 'WRITE_CLIPBOARD_RESULT': {
          const pending = pendingClipboardWrites.get(msg.requestId);
          if (pending) {
            clearTimeout(pending.timer);
            pendingClipboardWrites.delete(msg.requestId);
            pending.resolve(Boolean(msg.ok));
          }
          break;
        }
      }
    });
  });
});
