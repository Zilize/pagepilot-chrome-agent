import type { InteractiveElement, PageScrollInfo, PageSnapshot } from '../types/page';

const OVERLAY_ATTR = 'data-pagepilot-overlay';

const INTERACTIVE_SELECTOR = [
  'a[href]',
  'button',
  'input:not([type="hidden"])',
  'textarea',
  'select',
  'summary',
  '[role="button"]',
  '[role="link"]',
  '[role="menuitem"]',
  '[role="tab"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="switch"]',
  '[role="combobox"]',
  '[role="textbox"]',
  '[role="searchbox"]',
  '[role="option"]',
  '[contenteditable="true"]',
  '[contenteditable=""]',
  '[onclick]',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export class ElementRegistry {
  private map = new Map<number, HTMLElement>();
  private reverseMap = new WeakMap<HTMLElement, number>();
  private currentSnapshotId = '';

  public reset(snapshotId: string): void {
    this.map.clear();
    this.reverseMap = new WeakMap<HTMLElement, number>();
    this.currentSnapshotId = snapshotId;
  }

  public invalidate(): void {
    this.reset('');
  }

  public register(id: number, el: HTMLElement): void {
    this.map.set(id, el);
    this.reverseMap.set(el, id);
  }

  public get(id: number): HTMLElement | undefined {
    const el = this.map.get(id);
    if (!el || !el.isConnected) {
      return undefined;
    }
    return el;
  }

  public findIdForNode(node: Node | null): number | undefined {
    let cur: Node | null = node;
    while (cur && cur instanceof HTMLElement) {
      const id = this.reverseMap.get(cur);
      if (id !== undefined) return id;
      cur = cur.parentElement;
    }
    return undefined;
  }

  public getSnapshotId(): string {
    return this.currentSnapshotId;
  }
}

export const elementRegistry = new ElementRegistry();

function cleanWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1)}…`;
}

function isInsideOverlay(el: Element): boolean {
  return el.closest(`[${OVERLAY_ATTR}="true"]`) !== null;
}

/**
 * Recursively collects elements matching selector across the document and any open Shadow DOM roots,
 * while ignoring PagePilot's own overlay host.
 */
function queryAllDeep<T extends Element>(root: Document | ShadowRoot | Element, selector: string): T[] {
  const results: T[] = [];
  const visited = new Set<Element>();

  const walk = (scope: Document | ShadowRoot | Element, depth: number) => {
    if (depth > 6) return;
    const matched = scope.querySelectorAll<T>(selector);
    for (const el of matched) {
      if (!visited.has(el) && !isInsideOverlay(el)) {
        visited.add(el);
        results.push(el);
      }
    }
    const allNodes = scope.querySelectorAll('*');
    for (const node of allNodes) {
      if (node.getAttribute(OVERLAY_ATTR) === 'true') continue;
      if (node.shadowRoot) {
        walk(node.shadowRoot, depth + 1);
      }
    }
  };

  walk(root, 0);
  return results;
}

export function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected || isInsideOverlay(el)) return false;
  if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;

  const style = window.getComputedStyle(el);
  if (
    style.display === 'none' ||
    style.visibility === 'hidden' ||
    Number.parseFloat(style.opacity || '1') === 0
  ) {
    return false;
  }

  const rect = el.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) {
    return false;
  }
  return true;
}

function isInViewport(rect: DOMRect): boolean {
  const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
  const vh = window.innerHeight || document.documentElement.clientHeight || 800;
  return rect.bottom > 0 && rect.top < vh && rect.right > 0 && rect.left < vw;
}

function findAssociatedLabelText(el: HTMLElement): string {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    if (el.labels && el.labels.length > 0) {
      const joined = Array.from(el.labels)
        .map((label) => cleanWhitespace(label.innerText || label.textContent || ''))
        .filter(Boolean)
        .join(' ');
      if (joined) return joined;
    }
    const id = el.getAttribute('id');
    if (id) {
      const label = document.querySelector(`label[for="${CSS.escape(id)}"]`);
      if (label) {
        const txt = cleanWhitespace(label.textContent || '');
        if (txt) return txt;
      }
    }
  }
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const parts = labelledBy
      .split(/\s+/)
      .map((id) => cleanWhitespace(document.getElementById(id)?.textContent || ''))
      .filter(Boolean);
    if (parts.length > 0) return parts.join(' ');
  }
  return '';
}

function getElementLabelText(el: HTMLElement): string {
  const associated = findAssociatedLabelText(el);
  if (el instanceof HTMLInputElement) {
    const type = (el.type || 'text').toLowerCase();
    if (['button', 'submit', 'reset'].includes(type)) {
      return cleanWhitespace(el.value || el.getAttribute('aria-label') || associated || type);
    }
    return cleanWhitespace(associated || el.getAttribute('aria-label') || el.placeholder || el.name || '');
  }
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    return cleanWhitespace(associated || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.name || '');
  }

  const rawText = cleanWhitespace(el.innerText || el.textContent || '');
  if (rawText) return rawText;

  const aria = cleanWhitespace(el.getAttribute('aria-label') || el.getAttribute('title') || '');
  if (aria) return aria;

  const imgAlt = el.querySelector('img[alt]')?.getAttribute('alt');
  if (imgAlt) return cleanWhitespace(imgAlt);

  return associated;
}

export function getScrollInfo(): PageScrollInfo {
  const docEl = document.documentElement;
  const body = document.body;
  const viewportWidth = window.innerWidth || docEl.clientWidth || 1280;
  const viewportHeight = window.innerHeight || docEl.clientHeight || 800;
  const scrollHeight = Math.max(docEl.scrollHeight || 0, body?.scrollHeight || 0, viewportHeight);
  const scrollY = window.scrollY || docEl.scrollTop || body?.scrollTop || 0;
  const scrollX = window.scrollX || docEl.scrollLeft || body?.scrollLeft || 0;
  const maxScroll = Math.max(0, scrollHeight - viewportHeight);
  const scrollPercent = maxScroll === 0 ? 100 : Math.min(100, Math.round((scrollY / maxScroll) * 100));

  return {
    scrollX: Math.round(scrollX),
    scrollY: Math.round(scrollY),
    viewportWidth: Math.round(viewportWidth),
    viewportHeight: Math.round(viewportHeight),
    scrollHeight: Math.round(scrollHeight),
    scrollPercent,
    hasMoreAbove: scrollY > 10,
    hasMoreBelow: scrollY + viewportHeight < scrollHeight - 10,
  };
}

function extractHeadings(): string[] {
  const nodes = queryAllDeep<HTMLElement>(document, 'h1, h2, h3');
  const results: string[] = [];
  const seen = new Set<string>();

  for (const node of nodes) {
    if (!(node instanceof HTMLElement) || !isElementVisible(node)) continue;
    const txt = truncate(cleanWhitespace(node.innerText || node.textContent || ''), 120);
    if (!txt || seen.has(txt)) continue;
    seen.add(txt);
    results.push(`${node.tagName.toLowerCase()}: ${txt}`);
    if (results.length >= 16) break;
  }
  return results;
}

function extractReadableText(maxChars: number): string {
  const root =
    document.querySelector('main, article, [role="main"]') ??
    document.body ??
    document.documentElement;
  if (!root) return '';

  const skipTags = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'TEMPLATE', 'IFRAME']);
  const chunks: string[] = [];
  let totalLen = 0;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (skipTags.has(parent.tagName) || isInsideOverlay(parent)) {
        return NodeFilter.FILTER_REJECT;
      }
      if (!isElementVisible(parent)) {
        return NodeFilter.FILTER_REJECT;
      }
      const txt = cleanWhitespace(node.textContent || '');
      if (!txt) return NodeFilter.FILTER_SKIP;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  let current = walker.nextNode();
  while (current && totalLen < maxChars) {
    const txt = cleanWhitespace(current.textContent || '');
    if (txt) {
      chunks.push(txt);
      totalLen += txt.length + 1;
    }
    current = walker.nextNode();
  }

  return truncate(chunks.join('\n'), maxChars);
}

export interface ExtractSnapshotOptions {
  maxElements?: number;
  maxTextChars?: number;
  registry?: ElementRegistry;
}

export function extractPageSnapshot(options: ExtractSnapshotOptions = {}): PageSnapshot {
  const maxElements = options.maxElements ?? 85;
  const maxTextChars = options.maxTextChars ?? 4200;
  const registry = options.registry ?? elementRegistry;

  const snapshotId = `snap_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  registry.reset(snapshotId);

  const candidates = queryAllDeep<HTMLElement>(document, INTERACTIVE_SELECTOR);
  const accepted: Array<{ el: HTMLElement; rect: DOMRect; inView: boolean; distance: number }> = [];
  const acceptedSet = new Set<HTMLElement>();

  const vh = window.innerHeight || document.documentElement.clientHeight || 800;

  for (const el of candidates) {
    if (!isElementVisible(el)) continue;

    // Skip trivial nested element inside an already-accepted button or link
    const parentInteractive = el.parentElement?.closest('button, a[href], select, summary');
    if (parentInteractive && parentInteractive !== el && acceptedSet.has(parentInteractive as HTMLElement)) {
      continue;
    }

    const rect = el.getBoundingClientRect();
    const inView = isInViewport(rect);
    const distance = inView ? 0 : Math.min(Math.abs(rect.top), Math.abs(rect.bottom - vh));

    accepted.push({ el, rect, inView, distance });
    acceptedSet.add(el);
  }

  // Prioritize visible viewport elements in natural top-to-bottom reading order, then nearby off-screen elements
  accepted.sort((a, b) => {
    if (a.inView !== b.inView) return a.inView ? -1 : 1;
    if (a.inView && b.inView) {
      const yDiff = a.rect.top - b.rect.top;
      if (Math.abs(yDiff) > 12) return yDiff;
      return a.rect.left - b.rect.left;
    }
    return a.distance - b.distance;
  });

  const sliced = accepted.slice(0, maxElements);
  const interactiveElements: InteractiveElement[] = sliced.map((item, idx) => {
    const id = idx + 1;
    const { el, rect, inView } = item;
    registry.register(id, el);

    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role') || undefined;
    const type = el instanceof HTMLInputElement || el instanceof HTMLButtonElement ? el.type || undefined : undefined;
    const ariaLabel = cleanWhitespace(el.getAttribute('aria-label') || '') || undefined;
    const placeholder =
      el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
        ? cleanWhitespace(el.placeholder || '') || undefined
        : undefined;
    const name = el.getAttribute('name') || undefined;
    const href = el instanceof HTMLAnchorElement ? truncate(el.href, 180) : undefined;
    const disabled =
      (el instanceof HTMLButtonElement ||
        el instanceof HTMLInputElement ||
        el instanceof HTMLSelectElement ||
        el instanceof HTMLTextAreaElement) &&
      el.disabled
        ? true
        : el.getAttribute('aria-disabled') === 'true'
          ? true
          : undefined;

    let value: string | undefined;
    let checked: boolean | undefined;
    let optionsList: InteractiveElement['options'];

    if (el instanceof HTMLInputElement) {
      const t = (el.type || 'text').toLowerCase();
      if (t === 'checkbox' || t === 'radio') {
        checked = el.checked;
      } else if (t === 'password') {
        value = el.value ? '••••••' : '';
      } else if (!['button', 'submit', 'reset'].includes(t)) {
        value = truncate(el.value, 120);
      }
    } else if (el instanceof HTMLTextAreaElement) {
      value = truncate(el.value, 160);
    } else if (el instanceof HTMLSelectElement) {
      value = el.value;
      optionsList = Array.from(el.options)
        .slice(0, 20)
        .map((opt) => ({
          value: opt.value,
          label: cleanWhitespace(opt.textContent || opt.label || opt.value),
          selected: opt.selected,
        }));
    } else if (el.isContentEditable) {
      value = truncate(cleanWhitespace(el.innerText || el.textContent || ''), 160);
    }

    return {
      id,
      tag,
      role,
      type,
      text: truncate(getElementLabelText(el), 100),
      ariaLabel,
      placeholder,
      name,
      href,
      value,
      checked,
      disabled,
      inViewport: inView,
      options: optionsList,
      bbox: {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
    };
  });

  return {
    snapshotId,
    url: window.location.href,
    title: document.title || window.location.hostname || '未命名页面',
    capturedAt: Date.now(),
    scroll: getScrollInfo(),
    headings: extractHeadings(),
    textSummary: extractReadableText(maxTextChars),
    interactiveElements,
    totalInteractiveFound: accepted.length,
    truncatedElements: accepted.length > maxElements,
  };
}
