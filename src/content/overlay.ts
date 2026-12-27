import type { OverlayControlMode, OverlayControlSyncPayload } from '../types/page';

const OVERLAY_ATTR = 'data-pagepilot-overlay';

export interface OverlayActionCallbacks {
  onRequestTakeover?: (reason?: string) => void;
  onResumeTakeover?: () => void;
  onStopRun?: () => void;
}

export type VirtualCursorAction = 'idle' | 'move' | 'click' | 'type' | 'select' | 'find';

export interface MoveCursorOptions {
  action?: VirtualCursorAction;
  badgeText?: string;
  immediate?: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function prefersReducedMotion(): boolean {
  try {
    return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  } catch {
    return false;
  }
}

export class PageOverlay {
  private host: HTMLDivElement | null = null;
  private shadow: ShadowRoot | null = null;
  private frameEl: HTMLDivElement | null = null;
  private shieldEl: HTMLDivElement | null = null;
  private cursorLayer: HTMLDivElement | null = null;
  private cursorEl: HTMLDivElement | null = null;
  private cursorTagEl: HTMLSpanElement | null = null;
  private capsuleWrap: HTMLDivElement | null = null;
  private hintEl: HTMLDivElement | null = null;
  private capsuleEl: HTMLDivElement | null = null;
  private statusDotEl: HTMLSpanElement | null = null;
  private statusTextEl: HTMLSpanElement | null = null;
  private takeoverBtnEl: HTMLButtonElement | null = null;
  private resumeBtnEl: HTMLButtonElement | null = null;
  private stopBtnEl: HTMLButtonElement | null = null;

  private callbacks: OverlayActionCallbacks = {};
  private mode: OverlayControlMode = 'idle';
  private locked = false;
  private showOverlayEnabled = true;
  private currentStatus: string | null = null;

  private hintTimer: number | null = null;
  private pressTimer: number | null = null;
  private boundKeydownGuard: ((e: KeyboardEvent) => void) | null = null;

  private cursorVisible = false;
  private cursorX = 0;
  private cursorY = 0;

  public setActionCallbacks(callbacks: OverlayActionCallbacks): void {
    this.callbacks = callbacks;
  }

  public isLocked(): boolean {
    return this.locked;
  }

  public getMode(): OverlayControlMode {
    return this.mode;
  }

  public getCursorPosition(): { x: number; y: number; visible: boolean } {
    return { x: this.cursorX, y: this.cursorY, visible: this.cursorVisible };
  }

  private ensureMounted(): boolean {
    if (typeof document === 'undefined' || !document.documentElement) {
      return false;
    }
    if (this.host && this.host.isConnected && this.shadow) {
      return true;
    }

    const existing = document.querySelector<HTMLDivElement>(`[${OVERLAY_ATTR}="true"]`);
    if (existing) {
      existing.remove();
    }

    const host = document.createElement('div');
    host.setAttribute(OVERLAY_ATTR, 'true');
    host.style.position = 'fixed';
    host.style.inset = '0';
    host.style.pointerEvents = 'none';
    host.style.zIndex = '2147483647';
    host.style.margin = '0';
    host.style.padding = '0';

    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      :host {
        all: initial;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "HarmonyOS Sans SC", "MiSans", "Noto Sans SC", "Noto Sans CJK SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif;
        font-optical-sizing: auto;
        text-rendering: optimizeLegibility;
        -webkit-font-smoothing: antialiased;
      }

      /* 1. Luminous Soft Wide Inward Translucent Viewport Edge Gradient (Expanded Coverage) */
      .pp-frame {
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 1;
        opacity: 0;
        will-change: opacity;
        transition: opacity 320ms cubic-bezier(0.22, 1, 0.36, 1);
        box-sizing: border-box;
      }
      .pp-frame.mode-running {
        opacity: 1;
        background-image:
          radial-gradient(ellipse farthest-corner at 50% 50%, rgba(156, 210, 255, 0) 0%, rgba(136, 200, 255, 0.020) 34%, rgba(88, 172, 255, 0.065) 60%, rgba(56, 152, 255, 0.100) 82%, rgba(56, 152, 255, 0.120) 100%),
          linear-gradient(to bottom, rgba(56, 152, 255, 0.165) 0%, rgba(88, 172, 255, 0.105) clamp(68px, 10vh, 118px), rgba(136, 200, 255, 0.048) clamp(156px, 22vh, 252px), rgba(156, 210, 255, 0) clamp(268px, 37vh, 420px)),
          linear-gradient(to top, rgba(56, 152, 255, 0.165) 0%, rgba(88, 172, 255, 0.105) clamp(68px, 10vh, 118px), rgba(136, 200, 255, 0.048) clamp(156px, 22vh, 252px), rgba(156, 210, 255, 0) clamp(268px, 37vh, 420px)),
          linear-gradient(to right, rgba(56, 152, 255, 0.150) 0%, rgba(88, 172, 255, 0.095) clamp(64px, 9vw, 116px), rgba(136, 200, 255, 0.044) clamp(148px, 20vw, 248px), rgba(156, 210, 255, 0) clamp(256px, 33vw, 410px)),
          linear-gradient(to left, rgba(56, 152, 255, 0.150) 0%, rgba(88, 172, 255, 0.095) clamp(64px, 9vw, 116px), rgba(136, 200, 255, 0.044) clamp(148px, 20vw, 248px), rgba(156, 210, 255, 0) clamp(256px, 33vw, 410px));
        animation: pp-frame-breathe 3.4s ease-in-out infinite;
      }
      .pp-frame.mode-approval {
        opacity: 1;
        background-image:
          radial-gradient(ellipse farthest-corner at 50% 50%, rgba(254, 222, 138, 0) 0%, rgba(253, 210, 110, 0.022) 34%, rgba(252, 196, 74, 0.068) 60%, rgba(251, 176, 36, 0.105) 82%, rgba(251, 176, 36, 0.125) 100%),
          linear-gradient(to bottom, rgba(251, 176, 36, 0.175) 0%, rgba(252, 196, 74, 0.110) clamp(68px, 10vh, 118px), rgba(253, 212, 116, 0.052) clamp(156px, 22vh, 252px), rgba(254, 222, 138, 0) clamp(268px, 37vh, 420px)),
          linear-gradient(to top, rgba(251, 176, 36, 0.175) 0%, rgba(252, 196, 74, 0.110) clamp(68px, 10vh, 118px), rgba(253, 212, 116, 0.052) clamp(156px, 22vh, 252px), rgba(254, 222, 138, 0) clamp(268px, 37vh, 420px)),
          linear-gradient(to right, rgba(251, 176, 36, 0.160) 0%, rgba(252, 196, 74, 0.100) clamp(64px, 9vw, 116px), rgba(253, 212, 116, 0.048) clamp(148px, 20vw, 248px), rgba(254, 222, 138, 0) clamp(256px, 33vw, 410px)),
          linear-gradient(to left, rgba(251, 176, 36, 0.160) 0%, rgba(252, 196, 74, 0.100) clamp(64px, 9vw, 116px), rgba(253, 212, 116, 0.048) clamp(148px, 20vw, 248px), rgba(254, 222, 138, 0) clamp(256px, 33vw, 410px));
        animation: pp-frame-approval-breathe 2.8s ease-in-out infinite;
      }
      @keyframes pp-frame-breathe {
        0%, 100% {
          opacity: 0.80;
        }
        50% {
          opacity: 1;
        }
      }
      @keyframes pp-frame-approval-breathe {
        0%, 100% {
          opacity: 0.84;
        }
        50% {
          opacity: 1;
        }
      }

      /* 2. Strategy A Input Shield (blocks accidental user clicks/scrolls while locked) */
      .pp-shield {
        position: fixed;
        inset: 0;
        z-index: 2;
        pointer-events: none;
        background: transparent;
      }
      .pp-shield.locked {
        pointer-events: auto;
        cursor: default;
      }

      /* 3. Smooth Virtual Agent Cursor (Sole Element Focus Indicator) */
      .pp-cursor-layer {
        position: fixed;
        inset: 0;
        z-index: 4;
        pointer-events: none;
        overflow: hidden;
      }
      .pp-cursor {
        position: fixed;
        top: 0;
        left: 0;
        display: inline-flex;
        align-items: flex-start;
        pointer-events: none;
        opacity: 0;
        will-change: transform, opacity;
        transform: translate3d(-100px, -100px, 0);
      }
      .pp-cursor.visible {
        opacity: 1;
      }
      .pp-cursor-svg {
        width: 24px;
        height: 24px;
        display: block;
        filter: drop-shadow(0 4px 8px rgba(0, 0, 0, 0.26)) drop-shadow(0 1px 2px rgba(0, 0, 0, 0.18));
        transform-origin: 4px 3px;
        transition: transform 110ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      .pp-cursor.pressing .pp-cursor-svg {
        transform: scale(0.82) rotate(-3deg);
      }
      .pp-cursor-tag {
        margin-left: 2px;
        margin-top: 14px;
        padding: 3px 8px 3px 6px;
        border-radius: 999px;
        background: rgba(20, 20, 23, 0.92);
        backdrop-filter: blur(10px);
        color: #fafafa;
        font-size: 10.5px;
        font-weight: 500;
        line-height: 1.2;
        letter-spacing: -0.01em;
        white-space: nowrap;
        border: 1px solid rgba(255, 255, 255, 0.16);
        box-shadow: 0 6px 16px rgba(0, 0, 0, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.12);
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      .pp-cursor-tag::before {
        content: "";
        width: 5px;
        height: 5px;
        border-radius: 999px;
        background: #60a5fa;
        flex-shrink: 0;
      }
      .pp-cursor.typing .pp-cursor-tag::before {
        background: #34d399;
      }
      .pp-cursor.approval .pp-cursor-tag {
        background: rgba(20, 20, 22, 0.92);
        border-color: rgba(251, 191, 36, 0.38);
      }
      .pp-cursor.approval .pp-cursor-tag::before {
        background: #fbbf24;
      }
      .pp-cursor.typing .pp-cursor-tag::after {
        content: "";
        display: inline-block;
        width: 1.5px;
        height: 9px;
        background: #fafafa;
        animation: pp-caret 0.8s steps(2, start) infinite;
      }
      @keyframes pp-caret {
        0%, 100% { opacity: 1; }
        50% { opacity: 0; }
      }
      .pp-ripple {
        position: fixed;
        width: 14px;
        height: 14px;
        margin-left: -7px;
        margin-top: -7px;
        border-radius: 999px;
        border: 2px solid rgba(56, 152, 255, 0.78);
        background: rgba(96, 178, 255, 0.14);
        box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.65);
        pointer-events: none;
        animation: pp-ripple-expand 460ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
      }
      @keyframes pp-ripple-expand {
        0% {
          transform: scale(0.45);
          opacity: 0.95;
        }
        100% {
          transform: scale(3.8);
          opacity: 0;
        }
      }

      /* 5. Floating Control Capsule */
      .pp-capsule-wrap {
        position: fixed;
        left: 50%;
        bottom: 18px;
        transform: translateX(-50%);
        z-index: 5;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 8px;
        pointer-events: none;
        transition: opacity 160ms ease, transform 160ms ease;
        opacity: 0;
      }
      .pp-capsule-wrap.visible {
        opacity: 1;
      }
      .pp-capsule-wrap.corner-takeover {
        left: auto;
        right: 16px;
        bottom: auto;
        top: 14px;
        transform: none;
        align-items: flex-end;
      }
      .pp-hint {
        padding: 6px 12px;
        border-radius: 999px;
        background: rgba(20, 20, 23, 0.95);
        backdrop-filter: blur(12px);
        color: #ffffff;
        font-size: 11.5px;
        font-weight: 500;
        letter-spacing: -0.01em;
        box-shadow: 0 10px 26px rgba(0, 0, 0, 0.26), inset 0 1px 0 rgba(255, 255, 255, 0.14);
        border: 1px solid rgba(255, 255, 255, 0.16);
        opacity: 0;
        transform: translateY(5px);
        transition: opacity 140ms ease, transform 160ms cubic-bezier(0.22, 1, 0.36, 1);
        white-space: nowrap;
        pointer-events: none;
      }
      .pp-hint.visible {
        opacity: 1;
        transform: translateY(0);
      }
      .pp-capsule-wrap.corner-takeover .pp-hint {
        display: none;
      }
      .pp-capsule {
        pointer-events: auto;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 6px 7px 6px 13px;
        border-radius: 999px;
        background: rgba(20, 20, 23, 0.92);
        color: #fafafa;
        font-size: 12px;
        font-weight: 500;
        letter-spacing: -0.01em;
        box-shadow:
          0 14px 36px rgba(0, 0, 0, 0.26),
          0 2px 6px rgba(0, 0, 0, 0.14),
          inset 0 1px 0 rgba(255, 255, 255, 0.14);
        border: 1px solid rgba(255, 255, 255, 0.14);
        backdrop-filter: blur(14px) saturate(140%);
        max-width: min(92vw, 540px);
      }
      .pp-kbd {
        display: inline-flex;
        align-items: center;
        padding: 1px 4px;
        margin-left: 5px;
        border-radius: 4px;
        background: rgba(24, 24, 27, 0.10);
        color: #52525b;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 9.5px;
        font-weight: 600;
        line-height: 1.2;
      }
      .pp-capsule.nudge {
        animation: pp-capsule-nudge 260ms ease;
      }
      @keyframes pp-capsule-nudge {
        0%, 100% { transform: scale(1); }
        40% { transform: scale(1.035); }
      }
      .pp-dot {
        width: 7px;
        height: 7px;
        border-radius: 999px;
        background: #60a5fa;
        box-shadow: 0 0 0 0 rgba(96, 165, 250, 0.65);
        animation: pp-pulse 1.5s infinite;
        flex-shrink: 0;
      }
      .pp-dot.approval {
        background: #f59e0b;
        box-shadow: 0 0 0 0 rgba(245, 158, 11, 0.6);
      }
      .pp-dot.takeover {
        background: #10b981;
        animation: none;
        box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.22);
      }
      .pp-status-text {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        max-width: 260px;
      }
      .pp-divider {
        width: 1px;
        height: 14px;
        background: rgba(255, 255, 255, 0.16);
        flex-shrink: 0;
      }
      .pp-btn {
        all: unset;
        box-sizing: border-box;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 4px 10px;
        border-radius: 999px;
        font-size: 11.5px;
        font-weight: 500;
        line-height: 1.2;
        cursor: pointer;
        white-space: nowrap;
        transition: background 120ms ease, color 120ms ease, transform 100ms ease;
      }
      .pp-btn:active {
        transform: scale(0.96);
      }
      .pp-btn-primary {
        background: #fafafa;
        color: #18181b;
      }
      .pp-btn-primary:hover {
        background: #e4e4e7;
      }
      .pp-btn-ghost {
        background: rgba(255, 255, 255, 0.10);
        color: #e4e4e7;
      }
      .pp-btn-ghost:hover {
        background: rgba(255, 255, 255, 0.20);
        color: #ffffff;
      }
      .pp-btn.hidden {
        display: none;
      }
      @keyframes pp-pulse {
        0% { box-shadow: 0 0 0 0 rgba(96, 165, 250, 0.60); }
        70% { box-shadow: 0 0 0 6px rgba(96, 165, 250, 0); }
        100% { box-shadow: 0 0 0 0 rgba(96, 165, 250, 0); }
      }
    `;

    const frameEl = document.createElement('div');
    frameEl.className = 'pp-frame';

    const shieldEl = document.createElement('div');
    shieldEl.className = 'pp-shield';
    shieldEl.setAttribute('data-pp-shield', 'true');

    const blockUserEvent = (e: Event) => {
      if (!this.locked) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.type === 'pointerdown' || e.type === 'mousedown' || e.type === 'click') {
        this.showShieldHint();
      }
    };
    for (const evtName of [
      'pointerdown',
      'pointerup',
      'mousedown',
      'mouseup',
      'click',
      'dblclick',
      'contextmenu',
      'wheel',
      'touchstart',
    ]) {
      shieldEl.addEventListener(evtName, blockUserEvent, { passive: false });
    }

    const cursorLayer = document.createElement('div');
    cursorLayer.className = 'pp-cursor-layer';

    const cursorEl = document.createElement('div');
    cursorEl.className = 'pp-cursor';
    cursorEl.setAttribute('data-pp-cursor', 'true');
    cursorEl.innerHTML = `
      <svg class="pp-cursor-svg" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M4.5 2.6L19.2 10.9C19.8 11.2 19.6 12.1 19 12.3L12.7 13.7L10.3 19.6C10 20.2 9.1 20.1 8.9 19.5L4.1 3.3C3.9 2.7 4.1 2.4 4.5 2.6Z"
          fill="#18181B"
          stroke="#FFFFFF"
          stroke-width="1.9"
          stroke-linejoin="round"
        />
      </svg>
    `;
    const cursorTagEl = document.createElement('span');
    cursorTagEl.className = 'pp-cursor-tag';
    cursorTagEl.textContent = 'PagePilot';
    cursorEl.appendChild(cursorTagEl);
    cursorLayer.appendChild(cursorEl);

    const capsuleWrap = document.createElement('div');
    capsuleWrap.className = 'pp-capsule-wrap';

    const hintEl = document.createElement('div');
    hintEl.className = 'pp-hint';
    hintEl.textContent = 'PagePilot 正在执行 · 点击「接管」或按 Esc 可手动操作';

    const capsuleEl = document.createElement('div');
    capsuleEl.className = 'pp-capsule';
    capsuleEl.setAttribute('data-pp-capsule', 'true');

    const statusDotEl = document.createElement('span');
    statusDotEl.className = 'pp-dot';

    const statusTextEl = document.createElement('span');
    statusTextEl.className = 'pp-status-text';

    const divider = document.createElement('span');
    divider.className = 'pp-divider';

    const takeoverBtnEl = document.createElement('button');
    takeoverBtnEl.type = 'button';
    takeoverBtnEl.className = 'pp-btn pp-btn-primary';
    takeoverBtnEl.setAttribute('data-pp-action', 'takeover');
    takeoverBtnEl.innerHTML = '接管<span class="pp-kbd">Esc</span>';
    takeoverBtnEl.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onRequestTakeover?.('用户在页面悬浮条点击了「接管」');
    });

    const resumeBtnEl = document.createElement('button');
    resumeBtnEl.type = 'button';
    resumeBtnEl.className = 'pp-btn pp-btn-primary hidden';
    resumeBtnEl.setAttribute('data-pp-action', 'resume');
    resumeBtnEl.textContent = '交还并继续';
    resumeBtnEl.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onResumeTakeover?.();
    });

    const stopBtnEl = document.createElement('button');
    stopBtnEl.type = 'button';
    stopBtnEl.className = 'pp-btn pp-btn-ghost';
    stopBtnEl.setAttribute('data-pp-action', 'stop');
    stopBtnEl.textContent = '停止';
    stopBtnEl.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onStopRun?.();
    });

    capsuleEl.appendChild(statusDotEl);
    capsuleEl.appendChild(statusTextEl);
    capsuleEl.appendChild(divider);
    capsuleEl.appendChild(takeoverBtnEl);
    capsuleEl.appendChild(resumeBtnEl);
    capsuleEl.appendChild(stopBtnEl);

    capsuleWrap.appendChild(hintEl);
    capsuleWrap.appendChild(capsuleEl);

    shadow.appendChild(style);
    shadow.appendChild(frameEl);
    shadow.appendChild(shieldEl);
    shadow.appendChild(cursorLayer);
    shadow.appendChild(capsuleWrap);
    document.documentElement.appendChild(host);

    this.host = host;
    this.shadow = shadow;
    this.frameEl = frameEl;
    this.shieldEl = shieldEl;
    this.cursorLayer = cursorLayer;
    this.cursorEl = cursorEl;
    this.cursorTagEl = cursorTagEl;
    this.capsuleWrap = capsuleWrap;
    this.hintEl = hintEl;
    this.capsuleEl = capsuleEl;
    this.statusDotEl = statusDotEl;
    this.statusTextEl = statusTextEl;
    this.takeoverBtnEl = takeoverBtnEl;
    this.resumeBtnEl = resumeBtnEl;
    this.stopBtnEl = stopBtnEl;
    return true;
  }

  private attachKeydownGuard(): void {
    if (this.boundKeydownGuard || typeof window === 'undefined') return;
    const handler = (e: KeyboardEvent) => {
      if (!this.locked) return;
      // Only intercept real human keyboard events; let PagePilot synthetic events pass through!
      if (!e.isTrusted) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.callbacks.onRequestTakeover?.('用户按下 Esc 键手动接管页面');
        return;
      }

      // Allow browser/OS shortcuts (e.g., Ctrl+Tab, Cmd+W, Cmd+T, Cmd+C)
      if (e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') {
        return;
      }

      e.preventDefault();
      e.stopPropagation();
      this.showShieldHint();
    };
    this.boundKeydownGuard = handler;
    window.addEventListener('keydown', handler, true);
  }

  private detachKeydownGuard(): void {
    if (this.boundKeydownGuard && typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.boundKeydownGuard, true);
      this.boundKeydownGuard = null;
    }
  }

  public showShieldHint(customText?: string): void {
    if (!this.hintEl || !this.capsuleEl) return;
    if (customText) {
      this.hintEl.textContent = customText;
    } else {
      this.hintEl.textContent = 'PagePilot 正在执行 · 点击「接管」或按 Esc 可手动操作';
    }
    this.hintEl.classList.add('visible');
    this.capsuleEl.classList.remove('nudge');
    // Force reflow for repeated nudge
    void this.capsuleEl.offsetWidth;
    this.capsuleEl.classList.add('nudge');

    if (this.hintTimer !== null) {
      window.clearTimeout(this.hintTimer);
    }
    this.hintTimer = window.setTimeout(() => {
      this.hintTimer = null;
      this.hintEl?.classList.remove('visible');
      this.capsuleEl?.classList.remove('nudge');
    }, 2200);
  }

  public syncControlMode(payload: OverlayControlSyncPayload): void {
    this.mode = payload.mode;
    this.showOverlayEnabled = payload.showOverlay;
    this.currentStatus = payload.status;

    if (payload.mode === 'idle') {
      this.clear();
      return;
    }

    if (!this.ensureMounted()) return;

    const shouldLock =
      payload.locked &&
      (payload.mode === 'running' || payload.mode === 'awaiting_approval');
    this.locked = shouldLock;

    if (shouldLock) {
      this.shieldEl?.classList.add('locked');
      this.attachKeydownGuard();
    } else {
      this.shieldEl?.classList.remove('locked');
      this.detachKeydownGuard();
    }

    // Frame styling (always show subtle frame when locked, or if showOverlay is true)
    this.frameEl?.classList.remove('mode-running', 'mode-approval');
    if (payload.mode === 'running' && (payload.showOverlay || shouldLock)) {
      this.frameEl?.classList.add('mode-running');
    } else if (payload.mode === 'awaiting_approval') {
      this.frameEl?.classList.add('mode-approval');
    }

    // Capsule UI
    this.capsuleWrap?.classList.add('visible');
    this.capsuleWrap?.classList.toggle('corner-takeover', payload.mode === 'human_takeover');

    this.statusDotEl?.classList.remove('approval', 'takeover');
    if (payload.mode === 'awaiting_approval') {
      this.statusDotEl?.classList.add('approval');
    } else if (payload.mode === 'human_takeover') {
      this.statusDotEl?.classList.add('takeover');
    }

    if (this.statusTextEl) {
      if (payload.mode === 'human_takeover') {
        this.statusTextEl.textContent = payload.status || '手动接管中';
      } else if (payload.mode === 'awaiting_approval') {
        this.statusTextEl.textContent = payload.status || '等待侧边栏确认敏感操作';
      } else {
        this.statusTextEl.textContent = payload.status
          ? `PagePilot · ${payload.status}`
          : 'PagePilot · 正在执行…';
      }
    }

    if (payload.mode === 'human_takeover') {
      if (this.hintTimer !== null) {
        window.clearTimeout(this.hintTimer);
        this.hintTimer = null;
      }
      this.takeoverBtnEl?.classList.add('hidden');
      this.resumeBtnEl?.classList.remove('hidden');
      this.hideCursor();
      this.hideHighlight();
      this.hintEl?.classList.remove('visible');
      this.capsuleEl?.classList.remove('nudge');
    } else {
      this.takeoverBtnEl?.classList.remove('hidden');
      if (this.takeoverBtnEl) {
        this.takeoverBtnEl.innerHTML =
          payload.mode === 'awaiting_approval'
            ? '接管页面<span class="pp-kbd">Esc</span>'
            : '接管<span class="pp-kbd">Esc</span>';
      }
      this.resumeBtnEl?.classList.add('hidden');
    }
  }

  public setScreenshotHidden(hidden: boolean): void {
    if (!this.host) return;
    this.host.style.visibility = hidden ? 'hidden' : 'visible';
  }

  public async moveCursorToPoint(
    targetX: number,
    targetY: number,
    options: MoveCursorOptions = {},
  ): Promise<void> {
    if (!this.showOverlayEnabled || this.mode === 'human_takeover') return;
    if (!this.ensureMounted() || !this.cursorEl || !this.cursorTagEl) return;

    const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
    const vh = window.innerHeight || document.documentElement.clientHeight || 800;
    const x = Math.round(clamp(targetX, 6, vw - 12));
    const y = Math.round(clamp(targetY, 6, vh - 12));

    const badge = options.badgeText ?? this.badgeForAction(options.action);
    this.cursorTagEl.textContent = badge;
    this.cursorEl.classList.toggle('typing', options.action === 'type');
    this.cursorEl.classList.toggle('approval', this.mode === 'awaiting_approval');

    if (!this.cursorVisible) {
      // Spawn gracefully near upper-right / center-right rather than jumping from (0,0)
      const startX = Math.round(clamp(x + 120, 40, vw - 48));
      const startY = Math.round(clamp(y - 72, 32, vh - 48));
      this.cursorX = startX;
      this.cursorY = startY;
      this.cursorEl.style.transition = 'opacity 160ms ease';
      this.cursorEl.style.transform = `translate3d(${startX}px, ${startY}px, 0)`;
      this.cursorEl.classList.add('visible');
      this.cursorVisible = true;
      // Flush initial position so the glide transition runs smoothly
      void this.cursorEl.offsetWidth;
    }

    const dx = x - this.cursorX;
    const dy = y - this.cursorY;
    const distance = Math.hypot(dx, dy);

    const reduced = prefersReducedMotion();
    const durationMs = options.immediate
      ? 0
      : reduced
        ? 50
        : distance < 12
          ? 90
          : clamp(Math.round(180 + distance * 0.36), 190, 460);

    this.cursorEl.style.transition =
      durationMs > 0
        ? `transform ${durationMs}ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease`
        : 'opacity 160ms ease';
    this.cursorEl.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    this.cursorX = x;
    this.cursorY = y;

    if (durationMs > 0) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, durationMs));
    }
  }

  public async moveCursorToElement(
    el: Element,
    options: MoveCursorOptions = {},
  ): Promise<{ x: number; y: number } | null> {
    if (!el.isConnected) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) return null;
    const x = Math.round(rect.left + rect.width / 2);
    const y = Math.round(rect.top + rect.height / 2);
    await this.moveCursorToPoint(x, y, options);
    return { x, y };
  }

  public async playClickEffect(x = this.cursorX, y = this.cursorY): Promise<void> {
    if (!this.showOverlayEnabled || this.mode === 'human_takeover') return;
    if (!this.ensureMounted() || !this.cursorEl || !this.cursorLayer) return;

    this.cursorEl.classList.add('pressing');
    if (this.pressTimer !== null) {
      window.clearTimeout(this.pressTimer);
    }
    this.pressTimer = window.setTimeout(() => {
      this.pressTimer = null;
      this.cursorEl?.classList.remove('pressing');
    }, 150);

    const ripple = document.createElement('div');
    ripple.className = 'pp-ripple';
    ripple.style.left = `${Math.round(x)}px`;
    ripple.style.top = `${Math.round(y)}px`;
    this.cursorLayer.appendChild(ripple);
    window.setTimeout(() => {
      ripple.remove();
    }, 480);

    const delay = prefersReducedMotion() ? 30 : 90;
    await new Promise<void>((resolve) => window.setTimeout(resolve, delay));
  }

  public hideCursor(): void {
    this.cursorVisible = false;
    this.cursorEl?.classList.remove('visible', 'pressing', 'typing');
  }

  private badgeForAction(action?: VirtualCursorAction): string {
    switch (action) {
      case 'click':
        return '点击';
      case 'type':
        return '输入';
      case 'select':
        return '选择';
      case 'find':
        return '查找';
      default:
        return 'PagePilot';
    }
  }

  public hideHighlight(): void {
    // DOM element highlight boxes are intentionally disabled; virtual cursor serves as the visual indicator.
  }

  public highlightElement(
    _el: Element,
    _label: string,
    _durationMs = 1500,
    _persistent = false,
  ): void {
    // DOM element highlight boxes are intentionally disabled; virtual cursor serves as the visual indicator.
  }

  public setStatus(status: string | null, active: boolean): void {
    if (!active || !status) {
      if (this.mode === 'idle') {
        this.capsuleWrap?.classList.remove('visible');
      }
      return;
    }
    this.currentStatus = status;
    if (!this.ensureMounted() || !this.statusTextEl || !this.capsuleWrap) return;
    if (this.mode === 'idle') {
      this.syncControlMode({
        mode: 'running',
        locked: true,
        status,
        showOverlay: this.showOverlayEnabled,
      });
      return;
    }
    this.statusTextEl.textContent =
      this.mode === 'human_takeover'
        ? status
        : this.mode === 'awaiting_approval'
          ? status
          : `PagePilot · ${status}`;
    this.capsuleWrap.classList.add('visible');
  }

  public emergencyUnlock(): void {
    this.clear();
  }

  public clear(): void {
    this.mode = 'idle';
    this.locked = false;
    this.currentStatus = null;
    this.detachKeydownGuard();
    this.hideHighlight();
    this.hideCursor();

    if (this.hintTimer !== null) {
      window.clearTimeout(this.hintTimer);
      this.hintTimer = null;
    }
    if (this.pressTimer !== null) {
      window.clearTimeout(this.pressTimer);
      this.pressTimer = null;
    }

    this.frameEl?.classList.remove('mode-running', 'mode-approval');
    this.shieldEl?.classList.remove('locked');
    this.capsuleWrap?.classList.remove('visible', 'corner-takeover');
    this.hintEl?.classList.remove('visible');
    this.capsuleEl?.classList.remove('nudge');
    if (this.host) {
      this.host.style.visibility = 'visible';
    }
  }
}

export const pageOverlay = new PageOverlay();
