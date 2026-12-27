/**
 * Self-contained MAIN-world functions injected via `chrome.scripting.executeScript({ world: 'MAIN' })`
 * strictly during an Agent `click_element` operation.
 *
 * IMPORTANT: Because Chrome serializes these functions with `.toString()` when executing in
 * the page's MAIN world, they MUST NOT reference any module-level imports or outer closures!
 */

export function installClickClipboardFallbackMain(nonce: string, ttlMs = 3000): void {
  const STATE_KEY = '__PAGEPILOT_CLIPBOARD_HOOK__';
  const SYNC_EVENT = '__pagepilot_clipboard_sync__';
  const SYNC_REQ_ATTR = 'data-pp-clip-req';
  const SYNC_RES_ATTR = 'data-pp-clip-res';

  type HookState = {
    nonce: string;
    timer: number | null;
    hadClipboard: boolean;
    origClipboard: Clipboard | undefined;
    origWriteText: ((text: string) => Promise<void>) | null;
    origWrite: ((items: ClipboardItems) => Promise<void>) | null;
    origExecCommand: Document['execCommand'] | null;
    restore: () => void;
  };

  const win = window as unknown as Record<string, HookState | undefined>;
  const existing = win[STATE_KEY];
  if (existing) {
    existing.nonce = nonce;
    if (existing.timer !== null) {
      window.clearTimeout(existing.timer);
    }
    existing.timer = window.setTimeout(() => {
      existing.restore();
    }, ttlMs);
    return;
  }

  const getActiveNonce = () => win[STATE_KEY]?.nonce || '';

  const bridgeAsync = (text: string): Promise<boolean> => {
    const activeNonce = getActiveNonce();
    if (!activeNonce) return Promise.resolve(false);
    const reqId = `pp_clip_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    return new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        window.removeEventListener('message', onReply);
        window.clearTimeout(timeoutId);
        resolve(ok);
      };

      const onReply = (event: MessageEvent) => {
        if (event.source && event.source !== window && event.origin !== window.location.origin) {
          return;
        }
        const data = event.data as
          | { __pagepilotClipboardRes?: boolean; nonce?: unknown; reqId?: unknown; ok?: unknown }
          | null
          | undefined;
        if (
          data &&
          data.__pagepilotClipboardRes === true &&
          data.nonce === activeNonce &&
          data.reqId === reqId
        ) {
          done(Boolean(data.ok));
        }
      };

      const timeoutId = window.setTimeout(() => done(false), 1500);
      window.addEventListener('message', onReply);
      window.postMessage(
        {
          __pagepilotClipboardReq: true,
          nonce: activeNonce,
          reqId,
          text,
        },
        '*',
      );
    });
  };

  const bridgeSync = (text: string): boolean => {
    const activeNonce = getActiveNonce();
    const root = document.documentElement;
    if (!activeNonce || !root) return false;
    try {
      root.removeAttribute(SYNC_RES_ATTR);
      root.setAttribute(SYNC_REQ_ATTR, JSON.stringify({ nonce: activeNonce, text }));
      window.dispatchEvent(new Event(SYNC_EVENT));
      const res = root.getAttribute(SYNC_RES_ATTR);
      root.removeAttribute(SYNC_REQ_ATTR);
      root.removeAttribute(SYNC_RES_ATTR);
      return res === '1';
    } catch {
      try {
        root.removeAttribute(SYNC_REQ_ATTR);
        root.removeAttribute(SYNC_RES_ATTR);
      } catch {
        // ignore
      }
      return false;
    }
  };

  const readSelectedText = (): string => {
    const active = document.activeElement;
    if (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) {
      const start = active.selectionStart ?? 0;
      const end = active.selectionEnd ?? 0;
      if (end > start) {
        return active.value.slice(start, end);
      }
      if (active.value) {
        return active.value;
      }
    }
    return window.getSelection?.()?.toString() || '';
  };

  const nav = navigator as Navigator & { clipboard?: Clipboard };
  const hadClipboard = Boolean(nav.clipboard);
  const origClipboardDescriptor = Object.getOwnPropertyDescriptor(nav, 'clipboard');
  const origClipboard = nav.clipboard;
  const origWriteText =
    origClipboard && typeof origClipboard.writeText === 'function'
      ? origClipboard.writeText
      : null;
  const origWrite =
    origClipboard && typeof origClipboard.write === 'function' ? origClipboard.write : null;
  const origExecCommand =
    typeof document.execCommand === 'function' ? document.execCommand : null;

  let patchedClipboardObject = false;
  let patchedWriteText = false;
  let patchedWrite = false;
  let patchedExecCommand = false;
  let inBridgeSync = false;
  const hadOwnWriteText = Boolean(
    origClipboard && Object.prototype.hasOwnProperty.call(origClipboard, 'writeText'),
  );
  const hadOwnWrite = Boolean(
    origClipboard && Object.prototype.hasOwnProperty.call(origClipboard, 'write'),
  );

  const wrappedWriteText = async function (this: unknown, text: string): Promise<void> {
    if (origWriteText) {
      try {
        return await origWriteText.call(this ?? origClipboard, text);
      } catch (nativeErr) {
        const ok = await bridgeAsync(String(text ?? ''));
        if (ok) return;
        throw nativeErr;
      }
    }
    const ok = await bridgeAsync(String(text ?? ''));
    if (ok) return;
    throw new DOMException('Clipboard write failed.', 'NotAllowedError');
  };

  const wrappedWrite = async function (this: unknown, items: ClipboardItems): Promise<void> {
    if (origWrite) {
      try {
        return await origWrite.call(this ?? origClipboard, items);
      } catch (nativeErr) {
        let plainText: string | null = null;
        if (Array.isArray(items)) {
          for (const item of items) {
            if (item && typeof item.getType === 'function' && item.types?.includes('text/plain')) {
              try {
                const blob = await item.getType('text/plain');
                plainText = await blob.text();
                break;
              } catch {
                // try next item
              }
            }
          }
        }
        if (plainText !== null) {
          const ok = await bridgeAsync(plainText);
          if (ok) return;
        }
        throw nativeErr;
      }
    }
    throw new DOMException('Clipboard write failed.', 'NotAllowedError');
  };

  if (origClipboard) {
    try {
      Object.defineProperty(origClipboard, 'writeText', {
        value: wrappedWriteText,
        configurable: true,
        writable: true,
      });
      patchedWriteText = true;
    } catch {
      // Clipboard instance may not allow property override
    }
    if (origWrite) {
      try {
        Object.defineProperty(origClipboard, 'write', {
          value: wrappedWrite,
          configurable: true,
          writable: true,
        });
        patchedWrite = true;
      } catch {
        // Ignore if non-configurable
      }
    }
  } else {
    // Non-HTTPS pages (e.g., http://192.168.x.x) have navigator.clipboard === undefined
    try {
      Object.defineProperty(nav, 'clipboard', {
        value: {
          writeText: wrappedWriteText,
          write: wrappedWrite,
        },
        configurable: true,
      });
      patchedClipboardObject = true;
    } catch {
      // Ignore if navigator.clipboard cannot be defined
    }
  }

  if (origExecCommand) {
    try {
      document.execCommand = function (
        this: Document,
        commandId: string,
        showUI?: boolean,
        value?: string,
      ): boolean {
        const nativeOk = origExecCommand.call(this, commandId, showUI, value);
        if (nativeOk) return true;
        if (!inBridgeSync && String(commandId).toLowerCase() === 'copy') {
          const selected = readSelectedText();
          if (selected) {
            inBridgeSync = true;
            try {
              return bridgeSync(selected);
            } finally {
              inBridgeSync = false;
            }
          }
        }
        return false;
      };
      patchedExecCommand = true;
    } catch {
      // Ignore if execCommand cannot be wrapped
    }
  }

  const restore = () => {
    const current = win[STATE_KEY];
    if (!current) return;
    if (current.timer !== null) {
      window.clearTimeout(current.timer);
      current.timer = null;
    }
    delete win[STATE_KEY];

    if (patchedClipboardObject) {
      try {
        if (origClipboardDescriptor) {
          Object.defineProperty(nav, 'clipboard', origClipboardDescriptor);
        } else {
          delete (nav as unknown as Record<string, unknown>).clipboard;
        }
      } catch {
        // ignore
      }
    }
    if (patchedWriteText && origClipboard) {
      try {
        if (hadOwnWriteText && origWriteText) {
          Object.defineProperty(origClipboard, 'writeText', {
            value: origWriteText,
            configurable: true,
            writable: true,
          });
        } else if (Object.prototype.hasOwnProperty.call(origClipboard, 'writeText')) {
          delete (origClipboard as unknown as Record<string, unknown>).writeText;
        }
      } catch {
        // ignore
      }
    }
    if (patchedWrite && origClipboard) {
      try {
        if (hadOwnWrite && origWrite) {
          Object.defineProperty(origClipboard, 'write', {
            value: origWrite,
            configurable: true,
            writable: true,
          });
        } else if (Object.prototype.hasOwnProperty.call(origClipboard, 'write')) {
          delete (origClipboard as unknown as Record<string, unknown>).write;
        }
      } catch {
        // ignore
      }
    }
    if (patchedExecCommand && origExecCommand) {
      try {
        document.execCommand = origExecCommand;
      } catch {
        // ignore
      }
    }
  };

  const state: HookState = {
    nonce,
    timer: window.setTimeout(restore, ttlMs),
    hadClipboard,
    origClipboard,
    origWriteText,
    origWrite,
    origExecCommand,
    restore,
  };
  win[STATE_KEY] = state;
}

export function teardownClickClipboardFallbackMain(nonce: string): void {
  const STATE_KEY = '__PAGEPILOT_CLIPBOARD_HOOK__';
  const win = window as unknown as Record<
    string,
    { nonce?: string; restore?: () => void } | undefined
  >;
  const existing = win[STATE_KEY];
  if (existing && existing.nonce === nonce && typeof existing.restore === 'function') {
    existing.restore();
  }
}
