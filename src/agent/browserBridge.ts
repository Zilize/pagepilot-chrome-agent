import type { ActiveTabSummary } from '../types/messages';
import type {
  ContentScriptRequest,
  OverlayControlSyncPayload,
  PageActionResult,
  PageFindResult,
  PageSnapshot,
  TabInfo,
} from '../types/page';
import { checkUrlInjectable } from '../shared/safety';
import {
  installClickClipboardFallbackMain,
  teardownClickClipboardFallbackMain,
} from './clipboardMainHook';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class BrowserBridge {
  private latestSnapshots = new Map<number, PageSnapshot>();
  private lastTouchedTabId: number | null = null;
  private touchedTabIds = new Set<number>();
  private controlledTabId: number | null = null;
  private currentOverlayState: OverlayControlSyncPayload | null = null;
  private onControlledTabChange: ((tabId: number | null) => void) | null = null;

  public setControlledTabListener(listener: (tabId: number | null) => void): void {
    this.onControlledTabChange = listener;
  }

  public getControlledTabId(): number | null {
    return this.controlledTabId;
  }

  public getCurrentOverlayState(): OverlayControlSyncPayload | null {
    return this.currentOverlayState ? { ...this.currentOverlayState } : null;
  }

  public async lockControlledTab(explicitTabId?: number): Promise<number | null> {
    const tab =
      explicitTabId !== undefined
        ? await chrome.tabs.get(explicitTabId).catch(() => null)
        : await this.getActiveTab();
    const nextId = tab?.id ?? null;
    this.controlledTabId = nextId;
    if (nextId !== null) {
      this.lastTouchedTabId = nextId;
      this.touchedTabIds.add(nextId);
    }
    this.onControlledTabChange?.(this.controlledTabId);
    return this.controlledTabId;
  }

  public async transferControlledTab(newTabId: number): Promise<void> {
    const prevId = this.controlledTabId;
    if (prevId !== null && prevId !== newTabId) {
      await chrome.tabs
        .sendMessage(prevId, { type: 'CLEAR_OVERLAY' } as ContentScriptRequest)
        .catch(() => {});
    }
    this.controlledTabId = newTabId;
    this.lastTouchedTabId = newTabId;
    this.touchedTabIds.add(newTabId);
    this.onControlledTabChange?.(newTabId);

    if (this.currentOverlayState && this.currentOverlayState.mode !== 'idle') {
      await this.syncControlOverlay(this.currentOverlayState, newTabId);
    }
  }

  public clearControlledTab(): void {
    this.controlledTabId = null;
    this.currentOverlayState = null;
    this.onControlledTabChange?.(null);
  }

  public async focusControlledTab(): Promise<boolean> {
    if (this.controlledTabId === null) return false;
    try {
      const updated = await chrome.tabs.update(this.controlledTabId, { active: true });
      if (updated?.windowId !== undefined) {
        await chrome.windows.update(updated.windowId, { focused: true }).catch(() => {});
      }
      return true;
    } catch {
      return false;
    }
  }

  public async getControlledTabSummary(): Promise<ActiveTabSummary> {
    if (this.controlledTabId !== null) {
      const tab = await chrome.tabs.get(this.controlledTabId).catch(() => null);
      if (tab && tab.id !== undefined) {
        const url = tab.url || '';
        const check = checkUrlInjectable(url);
        return {
          id: tab.id,
          title: tab.title || url || '新标签页',
          url,
          injectable: check.injectable,
          restrictedReason: check.reason,
        };
      }
    }
    return this.getActiveTabSummary();
  }

  public getCachedSnapshot(tabId?: number): PageSnapshot | null {
    if (tabId !== undefined) {
      return this.latestSnapshots.get(tabId) ?? null;
    }
    if (this.controlledTabId !== null) {
      return this.latestSnapshots.get(this.controlledTabId) ?? null;
    }
    if (this.lastTouchedTabId !== null) {
      return this.latestSnapshots.get(this.lastTouchedTabId) ?? null;
    }
    return null;
  }

  public async invalidateSnapshot(tabId?: number): Promise<void> {
    const targetId = tabId ?? this.controlledTabId ?? this.lastTouchedTabId;
    if (targetId === null) return;
    this.latestSnapshots.delete(targetId);
    await chrome.tabs
      .sendMessage(targetId, { type: 'INVALIDATE_SNAPSHOT' } as ContentScriptRequest)
      .catch(() => {});
  }

  public handleTabRemoved(tabId: number): void {
    this.latestSnapshots.delete(tabId);
    this.touchedTabIds.delete(tabId);
    if (this.lastTouchedTabId === tabId) {
      this.lastTouchedTabId = null;
    }
    if (this.controlledTabId === tabId) {
      this.controlledTabId = null;
      this.onControlledTabChange?.(null);
    }
  }

  public async getActiveTab(): Promise<chrome.tabs.Tab | null> {
    const selfPrefix = chrome.runtime.getURL('');
    const isOwnPanelTab = (t?: chrome.tabs.Tab) => Boolean(t?.url?.startsWith(selfPrefix));

    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tabs[0] && !isOwnPanelTab(tabs[0])) return tabs[0];

    const activeOther = (await chrome.tabs.query({ active: true })).find((t) => !isOwnPanelTab(t));
    if (activeOther) return activeOther;

    const allNormal = (await chrome.tabs.query({ currentWindow: true })).filter(
      (t) => !isOwnPanelTab(t) && Boolean(t.url),
    );
    const injectableTab = allNormal.find((t) => checkUrlInjectable(t.url).injectable);
    return injectableTab ?? allNormal[0] ?? tabs[0] ?? null;
  }

  public async resolveTargetTab(explicitTabId?: number): Promise<chrome.tabs.Tab | null> {
    if (explicitTabId !== undefined) {
      return chrome.tabs.get(explicitTabId).catch(() => null);
    }
    if (this.controlledTabId !== null) {
      const bound = await chrome.tabs.get(this.controlledTabId).catch(() => null);
      if (bound && bound.id !== undefined) {
        return bound;
      }
      this.controlledTabId = null;
      this.onControlledTabChange?.(null);
    }
    const fallback = await this.getActiveTab();
    if (fallback?.id !== undefined && this.currentOverlayState && this.currentOverlayState.mode !== 'idle') {
      this.controlledTabId = fallback.id;
      this.onControlledTabChange?.(fallback.id);
    }
    return fallback;
  }

  public async getActiveTabSummary(): Promise<ActiveTabSummary> {
    const tab = await this.getActiveTab();
    if (!tab || tab.id === undefined) {
      return {
        id: null,
        title: '无活动标签页',
        url: '',
        injectable: false,
        restrictedReason: '未找到活动的浏览器标签页。',
      };
    }
    const url = tab.url || '';
    const check = checkUrlInjectable(url);
    return {
      id: tab.id,
      title: tab.title || url || '新标签页',
      url,
      injectable: check.injectable,
      restrictedReason: check.reason,
    };
  }

  public async listTabs(): Promise<TabInfo[]> {
    const tabs = await chrome.tabs.query({});
    return tabs
      .filter((t): t is chrome.tabs.Tab & { id: number } => typeof t.id === 'number')
      .map((t) => ({
        id: t.id,
        windowId: t.windowId,
        index: t.index,
        active: Boolean(t.active),
        title: t.title || '未命名标签页',
        url: t.url || '',
        pinned: Boolean(t.pinned),
        status: t.status,
      }));
  }

  public async waitForTabComplete(tabId: number, timeoutMs = 12000): Promise<void> {
    const existing = await chrome.tabs.get(tabId).catch(() => null);
    if (!existing || existing.status === 'complete') {
      await sleep(180);
      return;
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        chrome.tabs.onUpdated.removeListener(onUpdated);
        clearTimeout(timer);
        resolve();
      };

      const onUpdated = (updatedId: number, changeInfo: { status?: string }) => {
        if (updatedId === tabId && changeInfo.status === 'complete') {
          done();
        }
      };

      const timer = setTimeout(done, timeoutMs);
      chrome.tabs.onUpdated.addListener(onUpdated);
    });

    await sleep(220);
  }

  private async ensureContentScriptReady(tabId: number): Promise<void> {
    const tab = await chrome.tabs.get(tabId);
    const check = checkUrlInjectable(tab.url);
    if (!check.injectable) {
      throw new Error(check.reason || '当前页面不支持脚本注入。');
    }

    try {
      const ping = (await chrome.tabs.sendMessage(tabId, { type: 'PING' } as ContentScriptRequest)) as
        | { ok?: boolean }
        | undefined;
      if (ping?.ok) return;
    } catch {
      // Fall through to dynamic injection
    }

    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content-scripts/content.js'],
    });
    await sleep(120);
  }

  public async sendToActiveTab<T = unknown>(
    request: ContentScriptRequest,
    explicitTabId?: number,
  ): Promise<{ tab: chrome.tabs.Tab; response: T }> {
    const tab = await this.resolveTargetTab(explicitTabId);

    if (!tab || tab.id === undefined) {
      throw new Error('未找到可操作的浏览器标签页。');
    }

    await this.ensureContentScriptReady(tab.id);
    const response = (await chrome.tabs.sendMessage(tab.id, request)) as T;
    this.lastTouchedTabId = tab.id;
    this.touchedTabIds.add(tab.id);
    return { tab, response };
  }

  public async getPageState(options?: {
    tabId?: number;
    maxElements?: number;
    maxTextChars?: number;
  }): Promise<PageSnapshot> {
    const { tab, response } = await this.sendToActiveTab<{
      ok: boolean;
      snapshot?: PageSnapshot;
      message?: string;
    }>(
      {
        type: 'GET_PAGE_STATE',
        maxElements: options?.maxElements ?? 85,
        maxTextChars: options?.maxTextChars ?? 4200,
      },
      options?.tabId,
    );

    if (!response?.ok || !response.snapshot) {
      throw new Error(response?.message || '读取当前页面状态失败。');
    }
    if (tab.id !== undefined) {
      this.latestSnapshots.set(tab.id, response.snapshot);
    }
    return response.snapshot;
  }

  public async performPageAction(
    request: ContentScriptRequest,
    tabId?: number,
  ): Promise<PageActionResult> {
    if (request.type === 'CLICK_ELEMENT') {
      const tab = await this.resolveTargetTab(tabId);
      if (!tab || tab.id === undefined) {
        throw new Error('未找到可操作的浏览器标签页。');
      }
      const nonce =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `pp_clip_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      let mainHookInstalled = false;
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          world: 'MAIN',
          func: installClickClipboardFallbackMain,
          args: [nonce, 3000],
        });
        mainHookInstalled = true;
      } catch {
        // Non-fatal: proceed with regular click if MAIN-world injection is unavailable
      }

      try {
        const { response } = await this.sendToActiveTab<PageActionResult>(
          { ...request, clipboardNonce: nonce },
          tab.id,
        );
        if (!response) {
          return { ok: false, message: '页面脚本未返回结果。' };
        }
        return response;
      } finally {
        if (mainHookInstalled) {
          await chrome.scripting
            .executeScript({
              target: { tabId: tab.id },
              world: 'MAIN',
              func: teardownClickClipboardFallbackMain,
              args: [nonce],
            })
            .catch(() => {});
        }
      }
    }

    const { response } = await this.sendToActiveTab<PageActionResult>(request, tabId);
    if (!response) {
      return { ok: false, message: '页面脚本未返回结果。' };
    }
    return response;
  }

  public async findInPage(
    query: string,
    scrollToIndex = 0,
    tabId?: number,
    showOverlay = true,
  ): Promise<PageFindResult> {
    const { response } = await this.sendToActiveTab<{
      ok: boolean;
      result?: PageFindResult;
      message?: string;
    }>({ type: 'FIND_TEXT', query, scrollToIndex, showOverlay }, tabId);

    if (!response?.ok || !response.result) {
      throw new Error(response?.message || '页内查找失败。');
    }
    return response.result;
  }

  public async highlightElement(
    elementId: number,
    label: string,
    persistent = true,
    enabled = true,
  ): Promise<void> {
    if (!enabled) return;
    const tab = await this.resolveTargetTab().catch(() => null);
    if (!tab || tab.id === undefined) return;
    const check = checkUrlInjectable(tab.url);
    if (!check.injectable) return;
    this.touchedTabIds.add(tab.id);
    await chrome.tabs
      .sendMessage(tab.id, {
        type: 'HIGHLIGHT_ELEMENT',
        elementId,
        label,
        persistent,
        showOverlay: true,
      } as ContentScriptRequest)
      .catch(() => {});
  }

  public async navigateTo(url: string, tabId?: number): Promise<PageActionResult> {
    const tab = await this.resolveTargetTab(tabId);
    if (!tab || tab.id === undefined) {
      return { ok: false, message: '未找到活动标签页。' };
    }
    let normalized = url.trim();
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(normalized)) {
      normalized = `https://${normalized}`;
    }

    await chrome.tabs.update(tab.id, { url: normalized });
    await this.waitForTabComplete(tab.id);
    const updated = await chrome.tabs.get(tab.id);
    this.latestSnapshots.delete(tab.id);
    this.lastTouchedTabId = tab.id;
    if (this.currentOverlayState && this.currentOverlayState.mode !== 'idle') {
      await this.syncControlOverlay(this.currentOverlayState, tab.id);
    }
    return {
      ok: true,
      message: `已导航至 ${updated.url || normalized}`,
      changedUrl: true,
      urlAfter: updated.url || normalized,
      titleAfter: updated.title || '',
    };
  }

  public async goBack(tabId?: number): Promise<PageActionResult> {
    const tab = await this.resolveTargetTab(tabId);
    if (!tab || tab.id === undefined) return { ok: false, message: '未找到活动标签页。' };
    await chrome.tabs.goBack(tab.id);
    await this.waitForTabComplete(tab.id);
    const updated = await chrome.tabs.get(tab.id);
    this.latestSnapshots.delete(tab.id);
    if (this.currentOverlayState && this.currentOverlayState.mode !== 'idle') {
      await this.syncControlOverlay(this.currentOverlayState, tab.id);
    }
    return {
      ok: true,
      message: `已返回上一页（${updated.title || updated.url || ''}）。`,
      changedUrl: true,
      urlAfter: updated.url,
      titleAfter: updated.title,
    };
  }

  public async goForward(tabId?: number): Promise<PageActionResult> {
    const tab = await this.resolveTargetTab(tabId);
    if (!tab || tab.id === undefined) return { ok: false, message: '未找到活动标签页。' };
    await chrome.tabs.goForward(tab.id);
    await this.waitForTabComplete(tab.id);
    const updated = await chrome.tabs.get(tab.id);
    this.latestSnapshots.delete(tab.id);
    if (this.currentOverlayState && this.currentOverlayState.mode !== 'idle') {
      await this.syncControlOverlay(this.currentOverlayState, tab.id);
    }
    return {
      ok: true,
      message: `已前进至下一页（${updated.title || updated.url || ''}）。`,
      changedUrl: true,
      urlAfter: updated.url,
      titleAfter: updated.title,
    };
  }

  public async openTab(url: string, active = true): Promise<TabInfo> {
    let normalized = url.trim();
    if (normalized && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(normalized)) {
      normalized = `https://${normalized}`;
    }
    const created = await chrome.tabs.create({ url: normalized || undefined, active });
    if (created.id !== undefined) {
      await this.waitForTabComplete(created.id);
      const updated = await chrome.tabs.get(created.id);
      if (active) {
        await this.transferControlledTab(created.id);
      }
      return {
        id: created.id,
        windowId: updated.windowId,
        index: updated.index,
        active: Boolean(updated.active),
        title: updated.title || normalized,
        url: updated.url || normalized,
        pinned: Boolean(updated.pinned),
        status: updated.status,
      };
    }
    throw new Error('新建标签页失败。');
  }

  public async switchTab(tabId: number): Promise<TabInfo> {
    const updated = await chrome.tabs.update(tabId, { active: true });
    if (!updated || updated.id === undefined) {
      throw new Error(`未找到 ID 为 ${tabId} 的标签页。`);
    }
    if (updated.windowId !== undefined) {
      await chrome.windows.update(updated.windowId, { focused: true }).catch(() => {});
    }
    await this.transferControlledTab(updated.id);
    return {
      id: updated.id,
      windowId: updated.windowId,
      index: updated.index,
      active: true,
      title: updated.title || '',
      url: updated.url || '',
      pinned: Boolean(updated.pinned),
      status: updated.status,
    };
  }

  public async closeTabs(tabIds: number[]): Promise<{ closedCount: number; closedIds: number[] }> {
    const validIds: number[] = [];
    for (const id of tabIds) {
      const exists = await chrome.tabs.get(id).catch(() => null);
      if (exists && typeof exists.id === 'number') {
        validIds.push(exists.id);
        this.latestSnapshots.delete(exists.id);
      }
    }
    if (validIds.length > 0) {
      await chrome.tabs.remove(validIds);
    }
    return { closedCount: validIds.length, closedIds: validIds };
  }

  public async captureVisibleScreenshot(): Promise<string> {
    const tab = await this.resolveTargetTab();
    if (!tab || tab.id === undefined || tab.windowId === undefined) {
      throw new Error('未找到可截图的活动窗口。');
    }

    // Ensure the controlled tab is visible before captureVisibleTab
    if (!tab.active) {
      await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
      await sleep(80);
    }

    const injectable = checkUrlInjectable(tab.url).injectable;
    if (injectable) {
      await chrome.tabs
        .sendMessage(tab.id, {
          type: 'SET_OVERLAY_SCREENSHOT_HIDDEN',
          hidden: true,
        } as ContentScriptRequest)
        .catch(() => {});
      await sleep(60);
    }

    try {
      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
        format: 'jpeg',
        quality: 75,
      });
      return dataUrl;
    } finally {
      if (injectable) {
        await chrome.tabs
          .sendMessage(tab.id, {
            type: 'SET_OVERLAY_SCREENSHOT_HIDDEN',
            hidden: false,
          } as ContentScriptRequest)
          .catch(() => {});
      }
    }
  }

  public async syncControlOverlay(
    payload: OverlayControlSyncPayload,
    explicitTabId?: number,
  ): Promise<void> {
    this.currentOverlayState = payload.mode === 'idle' ? null : { ...payload };

    const tab = await this.resolveTargetTab(explicitTabId).catch(() => null);
    if (!tab || tab.id === undefined) return;
    const check = checkUrlInjectable(tab.url);
    if (!check.injectable) return;

    this.touchedTabIds.add(tab.id);
    try {
      await this.ensureContentScriptReady(tab.id);
      await chrome.tabs.sendMessage(tab.id, {
        type: 'SYNC_CONTROL_OVERLAY',
        ...payload,
      } as ContentScriptRequest);
    } catch {
      // Tab may be mid-navigation; content port handshake will re-sync upon load
    }
  }

  public async setOverlayStatus(status: string | null, active: boolean, enabled: boolean): Promise<void> {
    if (this.currentOverlayState && this.currentOverlayState.mode !== 'idle') {
      this.currentOverlayState = {
        ...this.currentOverlayState,
        status,
        showOverlay: enabled,
      };
    }
    const tab = await this.resolveTargetTab().catch(() => null);
    if (!tab || tab.id === undefined) return;
    const check = checkUrlInjectable(tab.url);
    if (!check.injectable) return;
    this.touchedTabIds.add(tab.id);
    await chrome.tabs
      .sendMessage(tab.id, {
        type: 'SET_OVERLAY_STATUS',
        status,
        active,
      } as ContentScriptRequest)
      .catch(() => {});
  }

  public async clearOverlay(): Promise<void> {
    this.currentOverlayState = null;
    const tabs = await chrome.tabs.query({ active: true }).catch(() => []);
    const targetIds = new Set<number>(this.touchedTabIds);
    if (this.controlledTabId !== null) targetIds.add(this.controlledTabId);
    for (const t of tabs) {
      if (typeof t.id === 'number') targetIds.add(t.id);
    }
    this.touchedTabIds.clear();
    await Promise.all(
      Array.from(targetIds).map((tabId) =>
        chrome.tabs
          .sendMessage(tabId, { type: 'CLEAR_OVERLAY' } as ContentScriptRequest)
          .catch(() => {}),
      ),
    );
  }
}
