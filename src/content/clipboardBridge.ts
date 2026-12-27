/**
 * Content Script side of PagePilot's click-scoped clipboard fallback bridge.
 *
 * Why this exists:
 * When the user interacts with Chrome's Side Panel, focus stays inside the Side Panel
 * (`document.hasFocus() === false` on the webpage), and synthetic `el.click()` events do not
 * grant transient user activation (`isTrusted === false`). As a result, a webpage's
 * "Copy code" button calling `navigator.clipboard.writeText(...)` rejects with
 * `NotAllowedError: Document is not focused.` or permission errors.
 *
 * During an explicit Agent click, BrowserBridge installs a short-lived MAIN-world fallback
 * keyed by a one-time `nonce`. Only if the webpage's native clipboard write fails does it
 * delegate here, where the extension uses its `clipboardWrite` privilege (preferring the
 * focused Side Panel document, falling back to Content Script `execCommand('copy')`).
 */

const SYNC_EVENT_NAME = '__pagepilot_clipboard_sync__';
const SYNC_REQ_ATTR = 'data-pp-clip-req';
const SYNC_RES_ATTR = 'data-pp-clip-res';

/**
 * Synchronous clipboard copy inside the current document (relies on manifest `clipboardWrite`
 * permission in extension/content-script worlds). Restores prior selection and focus.
 */
export function writeClipboardInDocument(text: string, doc: Document = document): boolean {
  const host = doc.body || doc.documentElement;
  if (!host) return false;

  const prevActive = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
  const selection = doc.getSelection?.();
  const savedRanges: Range[] = [];
  if (selection && selection.rangeCount > 0) {
    for (let i = 0; i < selection.rangeCount; i += 1) {
      try {
        savedRanges.push(selection.getRangeAt(i).cloneRange());
      } catch {
        // ignore detached range
      }
    }
  }

  const textarea = doc.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.setAttribute('aria-hidden', 'true');
  textarea.style.cssText =
    'position:fixed;top:-9999px;left:-9999px;width:1px;height:1px;opacity:0;pointer-events:none;z-index:-1;';

  let copied = false;
  try {
    host.appendChild(textarea);
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    if (typeof doc.execCommand === 'function') {
      copied = doc.execCommand('copy');
    }
  } catch {
    copied = false;
  } finally {
    textarea.remove();
    if (selection) {
      try {
        selection.removeAllRanges();
        for (const range of savedRanges) {
          selection.addRange(range);
        }
      } catch {
        // ignore selection restoration errors
      }
    }
    if (prevActive && prevActive.isConnected) {
      try {
        prevActive.focus({ preventScroll: true });
      } catch {
        // ignore focus restoration errors
      }
    }
  }

  return copied;
}

/**
 * Writes text to the real system clipboard via the extension's privileged context:
 * 1. First asks Background -> Side Panel (which is an extension document and usually focused),
 * 2. Falls back to Content Script `execCommand('copy')` with `clipboardWrite` permission.
 */
export async function writeClipboardViaExtension(text: string): Promise<boolean> {
  if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
    try {
      const resp = (await chrome.runtime.sendMessage({
        type: 'CONTENT_WRITE_CLIPBOARD',
        text,
      })) as { ok?: boolean } | undefined;
      if (resp?.ok) {
        return true;
      }
    } catch {
      // Fall through to local Content Script execCommand('copy')
    }
  }

  return writeClipboardInDocument(text);
}

export interface ClickClipboardBridgeHandle {
  getCopiedChars: () => number;
  hasPendingWork: () => boolean;
  waitForPending: (maxWaitMs?: number) => Promise<void>;
  cleanup: () => void;
}

/**
 * Arms a temporary, nonce-scoped bridge between the MAIN-world click hook and the
 * Content Script / Side Panel clipboard writer.
 */
export function armClickClipboardBridge(nonce: string): ClickClipboardBridgeHandle {
  let copiedChars = 0;
  let pendingCount = 0;
  let disposed = false;
  const pendingPromises = new Set<Promise<void>>();

  const onWindowMessage = (event: MessageEvent) => {
    if (
      disposed ||
      (event.source && event.source !== window && event.origin !== window.location.origin)
    ) {
      return;
    }
    const data = event.data as
      | {
          __pagepilotClipboardReq?: boolean;
          nonce?: unknown;
          reqId?: unknown;
          text?: unknown;
        }
      | null
      | undefined;
    if (
      !data ||
      data.__pagepilotClipboardReq !== true ||
      data.nonce !== nonce ||
      typeof data.reqId !== 'string' ||
      typeof data.text !== 'string'
    ) {
      return;
    }

    const reqId = data.reqId;
    const text = data.text;
    pendingCount += 1;

    const task = writeClipboardViaExtension(text)
      .then((ok) => {
        if (ok) {
          copiedChars = text.length;
        }
        window.postMessage(
          {
            __pagepilotClipboardRes: true,
            nonce,
            reqId,
            ok,
          },
          '*',
        );
      })
      .catch(() => {
        window.postMessage(
          {
            __pagepilotClipboardRes: true,
            nonce,
            reqId,
            ok: false,
          },
          '*',
        );
      })
      .finally(() => {
        pendingCount = Math.max(0, pendingCount - 1);
        pendingPromises.delete(task);
      });

    pendingPromises.add(task);
  };

  const onSyncCopyEvent = () => {
    if (disposed) return;
    const root = document.documentElement;
    if (!root) return;
    const raw = root.getAttribute(SYNC_REQ_ATTR);
    if (!raw) return;

    let parsed: { nonce?: unknown; text?: unknown } | null = null;
    try {
      parsed = JSON.parse(raw) as { nonce?: unknown; text?: unknown };
    } catch {
      return;
    }
    if (!parsed || parsed.nonce !== nonce || typeof parsed.text !== 'string') {
      return;
    }

    root.removeAttribute(SYNC_REQ_ATTR);
    const text = parsed.text;
    const localOk = writeClipboardInDocument(text);
    const hasExtensionRelay = typeof chrome !== 'undefined' && Boolean(chrome.runtime?.sendMessage);

    if (hasExtensionRelay) {
      pendingCount += 1;
      const relayTask = chrome.runtime
        .sendMessage({ type: 'CONTENT_WRITE_CLIPBOARD', text })
        .then((resp: { ok?: boolean } | undefined) => {
          if (resp?.ok) {
            copiedChars = text.length;
          }
        })
        .catch(() => {})
        .finally(() => {
          pendingCount = Math.max(0, pendingCount - 1);
          pendingPromises.delete(relayTask);
        });
      pendingPromises.add(relayTask);
    }

    if (localOk) {
      copiedChars = text.length;
    }
    root.setAttribute(SYNC_RES_ATTR, localOk || hasExtensionRelay ? '1' : '0');
  };

  window.addEventListener('message', onWindowMessage);
  window.addEventListener(SYNC_EVENT_NAME, onSyncCopyEvent);

  return {
    getCopiedChars: () => copiedChars,
    hasPendingWork: () => pendingCount > 0,
    waitForPending: async (maxWaitMs = 600) => {
      if (pendingPromises.size === 0) return;
      await Promise.race([
        Promise.allSettled(Array.from(pendingPromises)),
        new Promise<void>((resolve) => window.setTimeout(resolve, maxWaitMs)),
      ]);
    },
    cleanup: () => {
      if (disposed) return;
      disposed = true;
      window.removeEventListener('message', onWindowMessage);
      window.removeEventListener(SYNC_EVENT_NAME, onSyncCopyEvent);
    },
  };
}
