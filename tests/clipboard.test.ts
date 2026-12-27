import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installClickClipboardFallbackMain,
  teardownClickClipboardFallbackMain,
} from '../src/agent/clipboardMainHook';
import { armClickClipboardBridge } from '../src/content/clipboardBridge';

describe('Click-scoped clipboard fallback bridge', () => {
  const originalExecCommand = document.execCommand;
  const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const originalChrome = (globalThis as Record<string, unknown>).chrome;

  beforeEach(() => {
    document.body.innerHTML = '';
  });

  afterEach(() => {
    document.execCommand = originalExecCommand;
    if (originalClipboardDescriptor) {
      Object.defineProperty(navigator, 'clipboard', originalClipboardDescriptor);
    } else {
      delete (navigator as unknown as Record<string, unknown>).clipboard;
    }
    if (originalChrome === undefined) {
      delete (globalThis as Record<string, unknown>).chrome;
    } else {
      (globalThis as Record<string, unknown>).chrome = originalChrome;
    }
    vi.restoreAllMocks();
  });

  it('falls back to extension clipboard writer when navigator.clipboard.writeText rejects with Document not focused', async () => {
    const relayedTexts: string[] = [];
    (globalThis as Record<string, unknown>).chrome = {
      runtime: {
        sendMessage: vi.fn(async (msg: { type: string; text: string }) => {
          if (msg.type === 'CONTENT_WRITE_CLIPBOARD') {
            relayedTexts.push(msg.text);
            return { ok: true };
          }
          return { ok: false };
        }),
      },
    };

    const nativeWriteText = vi.fn(async () => {
      throw new DOMException('Document is not focused.', 'NotAllowedError');
    });
    const fakeClipboard = { writeText: nativeWriteText };
    Object.defineProperty(navigator, 'clipboard', {
      value: fakeClipboard,
      configurable: true,
    });

    const nonce = 'test-nonce-1';
    const bridge = armClickClipboardBridge(nonce);
    installClickClipboardFallbackMain(nonce, 2000);

    try {
      await navigator.clipboard.writeText('export async function runAgentTask() {}');
      await bridge.waitForPending(500);
      expect(nativeWriteText).toHaveBeenCalledTimes(1);
      expect(relayedTexts).toEqual(['export async function runAgentTask() {}']);
      expect(bridge.getCopiedChars()).toBe('export async function runAgentTask() {}'.length);
    } finally {
      teardownClickClipboardFallbackMain(nonce);
      bridge.cleanup();
    }

    // Restores original writeText cleanly after teardown
    expect(navigator.clipboard.writeText).toBe(nativeWriteText);
  });

  it('passes through transparently when native navigator.clipboard.writeText succeeds', async () => {
    const sendMessage = vi.fn();
    (globalThis as Record<string, unknown>).chrome = { runtime: { sendMessage } };

    const nativeWriteText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: nativeWriteText },
      configurable: true,
    });

    const nonce = 'test-nonce-native';
    const bridge = armClickClipboardBridge(nonce);
    installClickClipboardFallbackMain(nonce, 2000);

    try {
      await navigator.clipboard.writeText('hello world');
      expect(nativeWriteText).toHaveBeenCalledWith('hello world');
      expect(sendMessage).not.toHaveBeenCalled();
      expect(bridge.getCopiedChars()).toBe(0);
    } finally {
      teardownClickClipboardFallbackMain(nonce);
      bridge.cleanup();
    }
  });

  it('rejects forged postMessage requests carrying a wrong nonce', async () => {
    const sendMessage = vi.fn(async () => ({ ok: true }));
    (globalThis as Record<string, unknown>).chrome = { runtime: { sendMessage } };

    const bridge = armClickClipboardBridge('real-nonce');
    try {
      window.postMessage(
        {
          __pagepilotClipboardReq: true,
          nonce: 'wrong-nonce',
          reqId: 'forged-1',
          text: 'stolen',
        },
        '*',
      );
      await new Promise((r) => setTimeout(r, 30));
      expect(sendMessage).not.toHaveBeenCalled();
      expect(bridge.getCopiedChars()).toBe(0);
    } finally {
      bridge.cleanup();
    }
  });

  it('supports fallback when navigator.clipboard is undefined (non-HTTPS pages) and removes shim on teardown', async () => {
    const relayed: string[] = [];
    (globalThis as Record<string, unknown>).chrome = {
      runtime: {
        sendMessage: vi.fn(async (msg: { type: string; text: string }) => {
          relayed.push(msg.text);
          return { ok: true };
        }),
      },
    };
    Object.defineProperty(navigator, 'clipboard', {
      value: undefined,
      configurable: true,
    });

    const nonce = 'test-nonce-http';
    const bridge = armClickClipboardBridge(nonce);
    installClickClipboardFallbackMain(nonce, 2000);

    try {
      await navigator.clipboard.writeText('http-snippet');
      expect(relayed).toEqual(['http-snippet']);
      expect(bridge.getCopiedChars()).toBe('http-snippet'.length);
    } finally {
      teardownClickClipboardFallbackMain(nonce);
      bridge.cleanup();
    }

    expect(navigator.clipboard).toBeUndefined();
  });

  it('bridges document.execCommand("copy") when native copy returns false', async () => {
    const relayed: string[] = [];
    (globalThis as Record<string, unknown>).chrome = {
      runtime: {
        sendMessage: vi.fn(async (msg: { type: string; text: string }) => {
          relayed.push(msg.text);
          return { ok: true };
        }),
      },
    };

    const nativeExec = vi.fn(() => false);
    document.execCommand = nativeExec;

    const textarea = document.createElement('textarea');
    textarea.value = 'const heartbeatMs = 20_000;';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();

    const nonce = 'test-nonce-exec';
    const bridge = armClickClipboardBridge(nonce);
    installClickClipboardFallbackMain(nonce, 2000);

    try {
      const ok = document.execCommand('copy');
      await bridge.waitForPending(500);
      expect(ok).toBe(true);
      expect(relayed).toEqual(['const heartbeatMs = 20_000;']);
    } finally {
      teardownClickClipboardFallbackMain(nonce);
      bridge.cleanup();
    }

    expect(document.execCommand).toBe(nativeExec);
  });
});
