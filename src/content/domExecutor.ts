import type { PageActionResult, PageFindMatch, PageFindResult } from '../types/page';
import { armClickClipboardBridge } from './clipboardBridge';
import { ElementRegistry, elementRegistry, getScrollInfo, isElementVisible } from './domExtractor';
import { PageOverlay, pageOverlay } from './overlay';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function setNativeInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto =
    el instanceof HTMLTextAreaElement
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  if (descriptor && typeof descriptor.set === 'function') {
    descriptor.set.call(el, value);
  } else {
    el.value = value;
  }
}

function dispatchKey(el: EventTarget, key: string): void {
  const init: KeyboardEventInit = {
    key,
    code: key === 'Enter' ? 'Enter' : key === 'Escape' ? 'Escape' : key,
    bubbles: true,
    cancelable: true,
  };
  el.dispatchEvent(new KeyboardEvent('keydown', init));
  el.dispatchEvent(new KeyboardEvent('keypress', init));
  el.dispatchEvent(new KeyboardEvent('keyup', init));
}

function isDisabled(el: HTMLElement): boolean {
  if (
    el instanceof HTMLButtonElement ||
    el instanceof HTMLInputElement ||
    el instanceof HTMLSelectElement ||
    el instanceof HTMLTextAreaElement
  ) {
    if (el.disabled) return true;
  }
  return el.getAttribute('aria-disabled') === 'true';
}

function describeElement(el: HTMLElement, id: number): string {
  const label =
    (el.innerText || el.textContent || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 36);
  return label ? `[${id}] "${label}"` : `[${id}] <${el.tagName.toLowerCase()}>`;
}

export interface ExecutorDeps {
  registry?: ElementRegistry;
  overlay?: PageOverlay;
  showOverlay?: boolean;
  clipboardNonce?: string;
}

export async function highlightElementById(
  elementId: number,
  _label: string,
  persistent = true,
  deps: ExecutorDeps = {},
): Promise<PageActionResult> {
  const registry = deps.registry ?? elementRegistry;
  const overlay = deps.overlay ?? pageOverlay;
  const el = registry.get(elementId);
  if (!el) {
    return { ok: false, message: `未找到编号为 [${elementId}] 的元素。` };
  }
  el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
  await sleep(160);
  if (deps.showOverlay !== false) {
    await overlay.moveCursorToElement(el, {
      action: 'move',
      badgeText: persistent ? '等待确认' : '定位',
    });
  }
  return { ok: true, message: `已定位元素 ${describeElement(el, elementId)}。` };
}

export async function clickElementById(
  elementId: number,
  reason?: string,
  deps: ExecutorDeps = {},
): Promise<PageActionResult> {
  const registry = deps.registry ?? elementRegistry;
  const overlay = deps.overlay ?? pageOverlay;
  const el = registry.get(elementId);

  if (!el) {
    return {
      ok: false,
      message: `未找到编号为 [${elementId}] 的元素（页面可能已刷新或结构变化），请先调用 get_page_state 重新读取页面。`,
    };
  }
  if (isDisabled(el)) {
    return {
      ok: false,
      message: `元素 ${describeElement(el, elementId)} 当前处于禁用状态（disabled），无法点击。`,
    };
  }

  const urlBefore = window.location.href;
  el.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' });
  await sleep(60);

  if (deps.showOverlay !== false) {
    const pos = await overlay.moveCursorToElement(el, { action: 'click' });
    if (pos) {
      await overlay.playClickEffect(pos.x, pos.y);
    }
  }

  if (overlay.getMode() === 'human_takeover') {
    return {
      ok: false,
      message: '用户已手动接管页面，已取消本次点击操作。',
    };
  }

  const rect = el.getBoundingClientRect();
  const clientX = Math.round(rect.left + rect.width / 2);
  const clientY = Math.round(rect.top + rect.height / 2);

  el.focus({ preventScroll: true });

  const mouseInit: MouseEventInit = {
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX,
    clientY,
    button: 0,
  };
  const clipboardBridge = deps.clipboardNonce
    ? armClickClipboardBridge(deps.clipboardNonce)
    : null;

  try {
    el.dispatchEvent(new PointerEvent('pointerdown', mouseInit));
    el.dispatchEvent(new MouseEvent('mousedown', mouseInit));
    el.dispatchEvent(new PointerEvent('pointerup', mouseInit));
    el.dispatchEvent(new MouseEvent('mouseup', mouseInit));
    el.click();

    await sleep(180);
    if (clipboardBridge) {
      await clipboardBridge.waitForPending(600);
    }

    const copiedChars = clipboardBridge?.getCopiedChars() ?? 0;
    const urlAfter = window.location.href;
    const copiedNote =
      copiedChars > 0 ? `，已写入系统剪贴板（${copiedChars} 字符）` : '';
    return {
      ok: true,
      message: `已点击元素 ${describeElement(el, elementId)}${copiedNote}${urlAfter !== urlBefore ? `，页面已跳转至 ${urlAfter}` : ''}。`,
      changedUrl: urlAfter !== urlBefore,
      urlAfter,
      titleAfter: document.title,
      details: copiedChars > 0 ? { copiedChars } : undefined,
    };
  } finally {
    clipboardBridge?.cleanup();
  }
}

export async function typeTextById(
  elementId: number,
  text: string,
  options: { clearFirst?: boolean; pressEnter?: boolean; reason?: string } = {},
  deps: ExecutorDeps = {},
): Promise<PageActionResult> {
  const registry = deps.registry ?? elementRegistry;
  const overlay = deps.overlay ?? pageOverlay;
  const el = registry.get(elementId);

  if (!el) {
    return {
      ok: false,
      message: `未找到编号为 [${elementId}] 的输入框，请先调用 get_page_state 重新读取页面。`,
    };
  }
  if (isDisabled(el)) {
    return {
      ok: false,
      message: `输入框 ${describeElement(el, elementId)} 当前已禁用，无法输入。`,
    };
  }

  const clearFirst = options.clearFirst !== false;
  const urlBefore = window.location.href;
  el.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' });
  await sleep(50);

  if (deps.showOverlay !== false) {
    const pos = await overlay.moveCursorToElement(el, { action: 'type' });
    if (pos) {
      await overlay.playClickEffect(pos.x, pos.y);
    }
  }

  if (overlay.getMode() === 'human_takeover') {
    return {
      ok: false,
      message: '用户已手动接管页面，已取消本次输入操作。',
    };
  }

  el.focus({ preventScroll: true });

  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const nextValue = clearFirst ? text : `${el.value}${text}`;
    setNativeInputValue(el, nextValue);
    el.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        cancelable: true,
        data: text,
        inputType: 'insertText',
      }),
    );
    el.dispatchEvent(new Event('change', { bubbles: true }));
  } else if (el.isContentEditable) {
    let insertedViaCommand = false;
    try {
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(el);
        if (!clearFirst) {
          range.collapse(false);
        }
        selection.removeAllRanges();
        selection.addRange(range);
        if (typeof document.execCommand === 'function') {
          insertedViaCommand = document.execCommand('insertText', false, text);
        }
      }
    } catch {
      insertedViaCommand = false;
    }
    if (!insertedViaCommand) {
      el.textContent = clearFirst ? text : `${el.textContent || ''}${text}`;
      el.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          cancelable: true,
          data: text,
          inputType: 'insertText',
        }),
      );
    }
    el.dispatchEvent(new Event('change', { bubbles: true }));
  } else {
    return {
      ok: false,
      message: `元素 ${describeElement(el, elementId)} 不是可输入控件（标签为 <${el.tagName.toLowerCase()}>）。`,
    };
  }

  if (options.pressEnter) {
    await sleep(60);
    dispatchKey(el, 'Enter');
    if (el instanceof HTMLInputElement && el.form) {
      const submitBtn = el.form.querySelector<HTMLElement>(
        'button[type="submit"], input[type="submit"], button:not([type])',
      );
      if (submitBtn && !isDisabled(submitBtn)) {
        submitBtn.click();
      } else if (typeof el.form.requestSubmit === 'function') {
        try {
          el.form.requestSubmit();
        } catch {
          // Ignore if form validation blocks or custom handler already handled Enter
        }
      }
    }
    await sleep(200);
  }

  const urlAfter = window.location.href;
  const maskedText =
    el instanceof HTMLInputElement && el.type.toLowerCase() === 'password' ? '••••••' : text;

  return {
    ok: true,
    message: `已在 ${describeElement(el, elementId)} 输入「${maskedText}」${options.pressEnter ? '并按回车提交' : ''}。`,
    changedUrl: urlAfter !== urlBefore,
    urlAfter,
    titleAfter: document.title,
  };
}

export async function selectOptionById(
  elementId: number,
  valueOrLabel: string,
  reason?: string,
  deps: ExecutorDeps = {},
): Promise<PageActionResult> {
  const registry = deps.registry ?? elementRegistry;
  const overlay = deps.overlay ?? pageOverlay;
  const el = registry.get(elementId);

  if (!el) {
    return {
      ok: false,
      message: `未找到编号为 [${elementId}] 的下拉框，请先调用 get_page_state 重新读取页面。`,
    };
  }
  if (!(el instanceof HTMLSelectElement)) {
    return {
      ok: false,
      message: `元素 ${describeElement(el, elementId)} 不是原生 <select> 下拉框（若是自定义下拉菜单，请使用 click_element 展开并点击选项）。`,
    };
  }

  const target = valueOrLabel.trim().toLowerCase();
  const options = Array.from(el.options);
  const matched =
    options.find((o) => o.value.toLowerCase() === target) ||
    options.find((o) => (o.textContent || o.label || '').trim().toLowerCase() === target) ||
    options.find((o) => (o.textContent || o.label || '').trim().toLowerCase().includes(target));

  if (!matched) {
    const available = options
      .slice(0, 12)
      .map((o) => `${(o.textContent || o.label || '').trim()} (${o.value})`)
      .join('、');
    return {
      ok: false,
      message: `在下拉框 [${elementId}] 中未找到选项「${valueOrLabel}」。可选项包括：${available}`,
    };
  }

  el.scrollIntoView({ behavior: 'auto', block: 'center' });
  if (deps.showOverlay !== false) {
    const pos = await overlay.moveCursorToElement(el, { action: 'select' });
    if (pos) {
      await overlay.playClickEffect(pos.x, pos.y);
    }
  }

  if (overlay.getMode() === 'human_takeover') {
    return {
      ok: false,
      message: '用户已手动接管页面，已取消本次下拉选择操作。',
    };
  }

  el.focus({ preventScroll: true });
  el.value = matched.value;
  matched.selected = true;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));

  return {
    ok: true,
    message: `已在下拉框 ${describeElement(el, elementId)} 选择「${matched.textContent?.trim() || matched.value}」。`,
    urlAfter: window.location.href,
    titleAfter: document.title,
  };
}

export async function scrollPageAction(
  direction: 'down' | 'up' | 'top' | 'bottom',
  amount?: number,
  elementId?: number,
  deps: ExecutorDeps = {},
): Promise<PageActionResult> {
  const registry = deps.registry ?? elementRegistry;
  const stepPx = amount ?? Math.round((window.innerHeight || 800) * 0.78);

  if (elementId !== undefined) {
    const container = registry.get(elementId);
    if (!container) {
      return { ok: false, message: `未找到编号为 [${elementId}] 的滚动容器。` };
    }
    if (direction === 'top') container.scrollTop = 0;
    else if (direction === 'bottom') container.scrollTop = container.scrollHeight;
    else if (direction === 'down') container.scrollTop += stepPx;
    else container.scrollTop -= stepPx;
    await sleep(120);
    return {
      ok: true,
      message: `已滚动容器 [${elementId}]（方向：${direction}）。`,
      details: { scrollTop: container.scrollTop, scrollHeight: container.scrollHeight },
    };
  }

  if (direction === 'top') {
    window.scrollTo({ top: 0, behavior: 'auto' });
  } else if (direction === 'bottom') {
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'auto' });
  } else if (direction === 'down') {
    window.scrollBy({ top: stepPx, behavior: 'auto' });
  } else {
    window.scrollBy({ top: -stepPx, behavior: 'auto' });
  }

  await sleep(150);
  const info = getScrollInfo();
  return {
    ok: true,
    message: `页面已向 ${direction} 滚动，当前进度 ${info.scrollPercent}%（${info.hasMoreBelow ? '下方仍有内容' : '已接近底部'}）。`,
    details: { scroll: info },
  };
}

export function findTextInPage(
  query: string,
  scrollToIndex = 0,
  deps: ExecutorDeps = {},
): PageFindResult {
  const registry = deps.registry ?? elementRegistry;
  const overlay = deps.overlay ?? pageOverlay;
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return { query, totalMatches: 0, matches: [], scrolledToFirst: false };
  }

  const root = document.body ?? document.documentElement;
  const skipTags = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'TEMPLATE']);
  const matchedNodes: Array<{ el: HTMLElement; snippet: string; inViewport: boolean; elementId?: number }> = [];

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || skipTags.has(parent.tagName) || !isElementVisible(parent)) {
        return NodeFilter.FILTER_REJECT;
      }
      const txt = node.textContent || '';
      return txt.toLowerCase().includes(needle)
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_SKIP;
    },
  });

  const vh = window.innerHeight || 800;
  let cur = walker.nextNode();
  while (cur && matchedNodes.length < 30) {
    const parent = cur.parentElement!;
    const raw = (cur.textContent || '').replace(/\s+/g, ' ').trim();
    const pos = raw.toLowerCase().indexOf(needle);
    const start = Math.max(0, pos - 40);
    const end = Math.min(raw.length, pos + needle.length + 60);
    const snippet = `${start > 0 ? '…' : ''}${raw.slice(start, end)}${end < raw.length ? '…' : ''}`;
    const rect = parent.getBoundingClientRect();
    const inViewport = rect.bottom > 0 && rect.top < vh;

    matchedNodes.push({
      el: parent,
      snippet,
      inViewport,
      elementId: registry.findIdForNode(parent),
    });
    cur = walker.nextNode();
  }

  let scrolled = false;
  if (matchedNodes.length > 0) {
    const targetIdx = Math.max(0, Math.min(scrollToIndex, matchedNodes.length - 1));
    const target = matchedNodes[targetIdx];
    if (target) {
      target.el.scrollIntoView({ behavior: 'auto', block: 'center' });
      if (deps.showOverlay !== false) {
        void overlay.moveCursorToElement(target.el, { action: 'find' });
      }
      scrolled = true;
    }
  }

  const matches: PageFindMatch[] = matchedNodes.slice(0, 12).map((m, idx) => ({
    index: idx,
    snippet: m.snippet,
    inViewport: m.inViewport,
    elementId: m.elementId,
  }));

  return {
    query,
    totalMatches: matchedNodes.length,
    matches,
    scrolledToFirst: scrolled,
  };
}

export async function pressKeyAction(
  key: string,
  elementId?: number,
  deps: ExecutorDeps = {},
): Promise<PageActionResult> {
  const registry = deps.registry ?? elementRegistry;
  const overlay = deps.overlay ?? pageOverlay;
  if (overlay.getMode() === 'human_takeover') {
    return {
      ok: false,
      message: '用户已手动接管页面，已取消本次按键操作。',
    };
  }
  let target: HTMLElement | null = null;
  if (elementId !== undefined) {
    target = registry.get(elementId) ?? null;
    if (!target) {
      return { ok: false, message: `未找到编号为 [${elementId}] 的元素。` };
    }
    target.focus({ preventScroll: true });
  } else {
    target = (document.activeElement as HTMLElement | null) ?? document.body;
  }

  const urlBefore = window.location.href;
  dispatchKey(target || document.body, key);
  await sleep(160);
  const urlAfter = window.location.href;

  return {
    ok: true,
    message: `已按下按键「${key}」。`,
    changedUrl: urlAfter !== urlBefore,
    urlAfter,
    titleAfter: document.title,
  };
}

export async function waitForPageCondition(
  selector?: string,
  text?: string,
  timeoutMs = 5000,
): Promise<PageActionResult> {
  const deadline = Date.now() + Math.min(Math.max(timeoutMs, 300), 15000);
  const lowerText = text?.trim().toLowerCase();

  while (Date.now() < deadline) {
    const selectorOk = !selector || document.querySelector(selector) !== null;
    const textOk =
      !lowerText || (document.body?.innerText || '').toLowerCase().includes(lowerText);
    if (selectorOk && textOk) {
      return {
        ok: true,
        message: `等待条件已满足${selector ? `（选择器 ${selector}）` : ''}${text ? `（文本「${text}」）` : ''}。`,
        urlAfter: window.location.href,
        titleAfter: document.title,
      };
    }
    await sleep(200);
  }

  return {
    ok: false,
    message: `等待超时（${timeoutMs}ms），未检测到预期条件${selector ? ` ${selector}` : ''}${text ? `「${text}」` : ''}。`,
    urlAfter: window.location.href,
    titleAfter: document.title,
  };
}
