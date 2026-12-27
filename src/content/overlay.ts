const OVERLAY_ATTR = 'data-pagepilot-overlay';

export class PageOverlay {
  private host: HTMLDivElement | null = null;
  private shadow: ShadowRoot | null = null;
  private highlightBox: HTMLDivElement | null = null;
  private highlightLabel: HTMLDivElement | null = null;
  private statusBar: HTMLDivElement | null = null;
  private statusText: HTMLSpanElement | null = null;
  private highlightTimer: number | null = null;
  private activeTargetEl: Element | null = null;
  private trackingRaf: number | null = null;
  private boundSyncPosition: (() => void) | null = null;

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
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
      }
      .pp-highlight {
        position: fixed;
        border: 1.5px solid #18181b;
        background: rgba(24, 24, 27, 0.06);
        border-radius: 6px;
        box-shadow: 0 0 0 3px rgba(24, 24, 27, 0.10);
        transition: opacity 140ms ease;
        opacity: 0;
        pointer-events: none;
        box-sizing: border-box;
      }
      .pp-highlight.visible {
        opacity: 1;
      }
      .pp-highlight.persistent {
        border-width: 2px;
        border-style: dashed;
        background: rgba(24, 24, 27, 0.08);
        box-shadow: 0 0 0 4px rgba(24, 24, 27, 0.14);
      }
      .pp-label {
        position: absolute;
        left: -1.5px;
        top: -27px;
        background: #18181b;
        color: #fafafa;
        font-size: 11px;
        font-weight: 500;
        line-height: 1;
        padding: 5px 8px;
        border-radius: 5px;
        white-space: nowrap;
        max-width: 280px;
        overflow: hidden;
        text-overflow: ellipsis;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.18);
      }
      .pp-status {
        position: fixed;
        top: 14px;
        right: 16px;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 7px 12px;
        border-radius: 999px;
        background: rgba(24, 24, 27, 0.94);
        color: #fafafa;
        font-size: 12px;
        font-weight: 500;
        letter-spacing: -0.01em;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
        border: 1px solid rgba(255, 255, 255, 0.10);
        backdrop-filter: blur(8px);
        opacity: 0;
        transform: translateY(-6px);
        transition: opacity 150ms ease, transform 150ms ease;
        max-width: 340px;
      }
      .pp-status.visible {
        opacity: 1;
        transform: translateY(0);
      }
      .pp-dot {
        width: 6px;
        height: 6px;
        border-radius: 999px;
        background: #fafafa;
        box-shadow: 0 0 0 0 rgba(250, 250, 250, 0.6);
        animation: pp-pulse 1.5s infinite;
        flex-shrink: 0;
      }
      .pp-status-text {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      @keyframes pp-pulse {
        0% { box-shadow: 0 0 0 0 rgba(250, 250, 250, 0.55); }
        70% { box-shadow: 0 0 0 6px rgba(250, 250, 250, 0); }
        100% { box-shadow: 0 0 0 0 rgba(250, 250, 250, 0); }
      }
    `;

    const highlightBox = document.createElement('div');
    highlightBox.className = 'pp-highlight';
    const highlightLabel = document.createElement('div');
    highlightLabel.className = 'pp-label';
    highlightBox.appendChild(highlightLabel);

    const statusBar = document.createElement('div');
    statusBar.className = 'pp-status';
    const dot = document.createElement('span');
    dot.className = 'pp-dot';
    const statusText = document.createElement('span');
    statusText.className = 'pp-status-text';
    statusBar.appendChild(dot);
    statusBar.appendChild(statusText);

    shadow.appendChild(style);
    shadow.appendChild(highlightBox);
    shadow.appendChild(statusBar);
    document.documentElement.appendChild(host);

    this.host = host;
    this.shadow = shadow;
    this.highlightBox = highlightBox;
    this.highlightLabel = highlightLabel;
    this.statusBar = statusBar;
    this.statusText = statusText;
    return true;
  }

  private positionHighlightBox(): boolean {
    if (!this.activeTargetEl || !this.highlightBox || !this.highlightLabel) {
      return false;
    }
    if (!this.activeTargetEl.isConnected) {
      this.hideHighlight();
      return false;
    }

    const rect = this.activeTargetEl.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) {
      this.hideHighlight();
      return false;
    }

    const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
    const vh = window.innerHeight || document.documentElement.clientHeight || 800;
    const pad = 3;
    const top = Math.max(2, Math.min(vh - 6, rect.top - pad));
    const left = Math.max(2, Math.min(vw - 6, rect.left - pad));
    const width = Math.max(8, Math.min(vw - left - 2, rect.width + pad * 2));
    const height = Math.max(8, Math.min(vh - top - 2, rect.height + pad * 2));

    this.highlightBox.style.top = `${top}px`;
    this.highlightBox.style.left = `${left}px`;
    this.highlightBox.style.width = `${width}px`;
    this.highlightBox.style.height = `${height}px`;

    // Place label above by default, or below when too close to top edge
    this.highlightLabel.style.top = top < 34 ? `${height + 6}px` : '-27px';
    // Prevent label overflow past right edge
    if (left > vw - 220) {
      this.highlightLabel.style.left = 'auto';
      this.highlightLabel.style.right = '-1.5px';
    } else {
      this.highlightLabel.style.left = '-1.5px';
      this.highlightLabel.style.right = 'auto';
    }
    return true;
  }

  private startTracking(): void {
    this.stopTracking();
    const sync = () => {
      if (this.trackingRaf !== null) return;
      this.trackingRaf = window.requestAnimationFrame(() => {
        this.trackingRaf = null;
        this.positionHighlightBox();
      });
    };
    this.boundSyncPosition = sync;
    window.addEventListener('scroll', sync, { passive: true, capture: true });
    window.addEventListener('resize', sync, { passive: true });
  }

  private stopTracking(): void {
    if (this.trackingRaf !== null) {
      window.cancelAnimationFrame(this.trackingRaf);
      this.trackingRaf = null;
    }
    if (this.boundSyncPosition) {
      window.removeEventListener('scroll', this.boundSyncPosition, { capture: true });
      window.removeEventListener('resize', this.boundSyncPosition);
      this.boundSyncPosition = null;
    }
  }

  public hideHighlight(): void {
    if (this.highlightTimer !== null) {
      window.clearTimeout(this.highlightTimer);
      this.highlightTimer = null;
    }
    this.stopTracking();
    this.activeTargetEl = null;
    this.highlightBox?.classList.remove('visible', 'persistent');
  }

  public highlightElement(
    el: Element,
    label: string,
    durationMs = 1500,
    persistent = false,
  ): void {
    if (!this.ensureMounted() || !this.highlightBox || !this.highlightLabel) return;

    this.activeTargetEl = el;
    if (!this.positionHighlightBox()) {
      this.activeTargetEl = null;
      return;
    }

    this.highlightLabel.textContent = `PagePilot · ${label}`;
    this.highlightBox.classList.toggle('persistent', persistent);
    this.highlightBox.classList.add('visible');
    this.startTracking();

    if (this.highlightTimer !== null) {
      window.clearTimeout(this.highlightTimer);
      this.highlightTimer = null;
    }
    if (!persistent && durationMs > 0) {
      this.highlightTimer = window.setTimeout(() => {
        this.hideHighlight();
      }, durationMs);
    }
  }

  public setStatus(status: string | null, active: boolean): void {
    if (!active || !status) {
      this.statusBar?.classList.remove('visible');
      return;
    }
    if (!this.ensureMounted() || !this.statusBar || !this.statusText) return;
    this.statusText.textContent = `PagePilot · ${status}`;
    this.statusBar.classList.add('visible');
  }

  public clear(): void {
    this.hideHighlight();
    this.statusBar?.classList.remove('visible');
  }
}

export const pageOverlay = new PageOverlay();
