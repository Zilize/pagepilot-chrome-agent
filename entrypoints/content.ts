import type {
  ContentPortIncomingMessage,
  ContentPortOutgoingMessage,
  ContentScriptRequest,
} from '../src/types/page';
import { elementRegistry, extractPageSnapshot } from '../src/content/domExtractor';
import {
  clickElementById,
  findTextInPage,
  highlightElementById,
  pressKeyAction,
  scrollPageAction,
  selectOptionById,
  typeTextById,
  waitForPageCondition,
} from '../src/content/domExecutor';
import { pageOverlay } from '../src/content/overlay';

declare global {
  interface Window {
    __PAGEPILOT_CONTENT_READY__?: boolean;
  }
}

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*', 'file://*/*'],
  runAt: 'document_idle',
  main() {
    if (window.__PAGEPILOT_CONTENT_READY__) {
      return;
    }
    window.__PAGEPILOT_CONTENT_READY__ = true;

    let controlPort: chrome.runtime.Port | null = null;
    let reconnectTimer: number | null = null;

    const sendControlMessage = (msg: ContentPortOutgoingMessage) => {
      if (controlPort) {
        try {
          controlPort.postMessage(msg);
          return;
        } catch {
          controlPort = null;
        }
      }
      // Fallback to one-shot runtime message if port is temporarily reconnecting
      chrome.runtime.sendMessage(msg).catch(() => {});
    };

    const connectControlPort = () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      try {
        const port = chrome.runtime.connect({ name: 'pagepilot-content' });
        controlPort = port;

        port.onMessage.addListener((msg: ContentPortIncomingMessage) => {
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'CONTROL_OVERLAY_SYNC') {
            pageOverlay.syncControlMode({
              mode: msg.mode,
              locked: msg.locked,
              status: msg.status,
              showOverlay: msg.showOverlay,
            });
          } else if (msg.type === 'CLEAR_OVERLAY') {
            pageOverlay.clear();
          }
        });

        port.onDisconnect.addListener(() => {
          if (controlPort === port) {
            controlPort = null;
          }
          // Fail-safe: never leave the user's webpage locked if the background worker restarts or disconnects
          pageOverlay.emergencyUnlock();
          // Passively reconnect after a brief delay so future runs or navigation recovery stay synced
          reconnectTimer = window.setTimeout(() => {
            reconnectTimer = null;
            if (chrome.runtime?.id) {
              connectControlPort();
            }
          }, 1200);
        });

        port.postMessage({
          type: 'CONTENT_READY',
          url: window.location.href,
          title: document.title,
        } satisfies ContentPortOutgoingMessage);
      } catch {
        pageOverlay.emergencyUnlock();
      }
    };

    pageOverlay.setActionCallbacks({
      onRequestTakeover: (reason) => {
        // Optimistically unlock locally so the user feels zero latency
        pageOverlay.syncControlMode({
          mode: 'human_takeover',
          locked: false,
          status: '手动接管中',
          showOverlay: true,
        });
        sendControlMessage({ type: 'CONTENT_REQUEST_TAKEOVER', reason });
      },
      onResumeTakeover: () => {
        sendControlMessage({ type: 'CONTENT_RESUME_TAKEOVER' });
      },
      onStopRun: () => {
        pageOverlay.emergencyUnlock();
        sendControlMessage({ type: 'CONTENT_STOP_RUN' });
      },
    });

    connectControlPort();

    chrome.runtime.onMessage.addListener((message: ContentScriptRequest, _sender, sendResponse) => {
      if (!message || typeof message !== 'object' || !('type' in message)) {
        return false;
      }

      const handle = async () => {
        switch (message.type) {
          case 'PING':
            return { ok: true, ready: true, url: window.location.href, title: document.title };
          case 'GET_PAGE_STATE':
            return {
              ok: true,
              snapshot: extractPageSnapshot({
                maxElements: message.maxElements,
                maxTextChars: message.maxTextChars,
              }),
            };
          case 'CLICK_ELEMENT':
            return clickElementById(message.elementId, message.reason, {
              showOverlay: message.showOverlay,
              clipboardNonce: message.clipboardNonce,
            });
          case 'TYPE_TEXT':
            return typeTextById(
              message.elementId,
              message.text,
              {
                clearFirst: message.clearFirst,
                pressEnter: message.pressEnter,
                reason: message.reason,
              },
              { showOverlay: message.showOverlay },
            );
          case 'SELECT_OPTION':
            return selectOptionById(message.elementId, message.valueOrLabel, message.reason, {
              showOverlay: message.showOverlay,
            });
          case 'SCROLL_PAGE':
            return scrollPageAction(message.direction, message.amount, message.elementId);
          case 'FIND_TEXT':
            return {
              ok: true,
              result: findTextInPage(message.query, message.scrollToIndex, {
                showOverlay: message.showOverlay,
              }),
            };
          case 'HIGHLIGHT_ELEMENT':
            return highlightElementById(
              message.elementId,
              message.label,
              message.persistent ?? true,
              { showOverlay: message.showOverlay },
            );
          case 'PRESS_KEY':
            return pressKeyAction(message.key, message.elementId);
          case 'WAIT_FOR_PAGE':
            return waitForPageCondition(message.selector, message.text, message.timeoutMs);
          case 'SET_OVERLAY_STATUS':
            pageOverlay.setStatus(message.status, message.active);
            return { ok: true };
          case 'SYNC_CONTROL_OVERLAY':
            pageOverlay.syncControlMode({
              mode: message.mode,
              locked: message.locked,
              status: message.status,
              showOverlay: message.showOverlay,
            });
            return { ok: true };
          case 'SET_OVERLAY_SCREENSHOT_HIDDEN':
            pageOverlay.setScreenshotHidden(message.hidden);
            return { ok: true };
          case 'INVALIDATE_SNAPSHOT':
            elementRegistry.invalidate();
            return { ok: true };
          case 'CLEAR_OVERLAY':
            pageOverlay.clear();
            return { ok: true };
          default:
            return { ok: false, message: '未知的内容脚本指令。' };
        }
      };

      handle()
        .then((res) => sendResponse(res))
        .catch((err) => {
          sendResponse({
            ok: false,
            message: err instanceof Error ? err.message : String(err),
          });
        });

      return true;
    });
  },
});
