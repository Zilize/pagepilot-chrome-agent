import type {
  ActiveTabSummary,
  ChatSession,
  ClientPortMessage,
  ExtensionSettings,
  ServerPortMessage,
} from '../src/types/messages';
import {
  createEmptySession,
  loadSessions,
  loadSettings,
  saveActiveSessionId,
  saveSessions,
  saveSettings,
} from '../src/shared/storage';
import { BrowserBridge } from '../src/agent/browserBridge';
import { testModelConnection } from '../src/agent/llm';
import { AgentRunner } from '../src/agent/runner';

export default defineBackground(() => {
  // Click extension toolbar icon to open Chrome Side Panel directly
  chrome.sidePanel
    ?.setPanelBehavior?.({ openPanelOnActionClick: true })
    .catch(() => {});

  const bridge = new BrowserBridge();
  const ports = new Set<chrome.runtime.Port>();

  let settingsCache: ExtensionSettings | null = null;
  let sessionsCache: ChatSession[] = [];
  let activeSessionId = '';
  let initializedPromise: Promise<void> | null = null;
  let persistTimer: ReturnType<typeof setTimeout> | null = null;

  function broadcast(msg: ServerPortMessage): void {
    for (const port of ports) {
      try {
        port.postMessage(msg);
      } catch {
        ports.delete(port);
      }
    }
  }

  function schedulePersist(): void {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      persistTimer = null;
      saveSessions(sessionsCache, activeSessionId).catch(() => {});
    }, 250);
  }

  const runner = new AgentRunner(bridge, {
    onSessionChange: (updated) => {
      const idx = sessionsCache.findIndex((s) => s.id === updated.id);
      if (idx !== -1) {
        sessionsCache[idx] = updated;
      } else {
        sessionsCache.unshift(updated);
      }
      broadcast({ type: 'SESSION_UPDATED', session: updated });
      schedulePersist();
    },
    onRunStateChange: (runState) => {
      broadcast({ type: 'RUN_STATE_UPDATED', runState });
      if (runState.phase === 'idle') {
        saveSessions(sessionsCache, activeSessionId).catch(() => {});
      }
    },
    onErrorToast: (message) => {
      broadcast({ type: 'ERROR_TOAST', message });
    },
  });

  async function ensureInitialized(): Promise<void> {
    if (!initializedPromise) {
      initializedPromise = (async () => {
        settingsCache = await loadSettings();
        const loaded = await loadSessions();
        sessionsCache = loaded.sessions;
        activeSessionId = loaded.activeSessionId;
      })();
    }
    await initializedPromise;
  }

  async function broadcastActiveTab(): Promise<ActiveTabSummary> {
    const activeTab = await bridge.getActiveTabSummary();
    broadcast({ type: 'ACTIVE_TAB_UPDATED', activeTab });
    return activeTab;
  }

  // Keep Side Panel informed when the user switches or navigates tabs
  chrome.tabs.onActivated.addListener(() => {
    broadcastActiveTab().catch(() => {});
  });
  chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
    if (tab.active && (changeInfo.url || changeInfo.title || changeInfo.status === 'complete')) {
      broadcastActiveTab().catch(() => {});
    }
  });
  chrome.tabs.onRemoved.addListener((tabId) => {
    bridge.handleTabRemoved(tabId);
    broadcastActiveTab().catch(() => {});
  });
  chrome.windows.onFocusChanged.addListener((windowId) => {
    if (windowId !== chrome.windows.WINDOW_ID_NONE) {
      broadcastActiveTab().catch(() => {});
    }
  });

  chrome.runtime.onConnect.addListener((port) => {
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

        case 'STOP_RUN': {
          await runner.stopActiveRun(msg.sessionId);
          break;
        }

        case 'RESOLVE_APPROVAL': {
          await runner.resolveApproval(msg.sessionId, msg.approvalId, msg.decision, msg.note);
          break;
        }

        case 'CREATE_SESSION': {
          const created = createEmptySession();
          sessionsCache.unshift(created);
          activeSessionId = created.id;
          await saveSessions(sessionsCache, activeSessionId);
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
          await saveSessions(sessionsCache, activeSessionId);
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
          port.postMessage({
            type: 'TEST_CONNECTION_RESULT',
            ok: res.ok,
            message: res.message,
            latencyMs: res.latencyMs,
          } satisfies ServerPortMessage);
          break;
        }
      }
    });
  });
});
