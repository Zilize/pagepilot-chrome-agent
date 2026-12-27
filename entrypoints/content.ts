import type { ContentScriptRequest } from '../src/types/page';
import { extractPageSnapshot } from '../src/content/domExtractor';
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

      return true; // Keep message channel open for async response
    });
  },
});
