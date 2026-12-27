export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface InteractiveElement {
  /** Short-lived numeric ID valid for the current snapshot (e.g., 1, 2, 3...) */
  id: number;
  tag: string;
  role?: string;
  type?: string;
  text: string;
  ariaLabel?: string;
  placeholder?: string;
  name?: string;
  href?: string;
  value?: string;
  checked?: boolean;
  disabled?: boolean;
  inViewport: boolean;
  options?: Array<{ value: string; label: string; selected: boolean }>;
  bbox: BoundingBox;
}

export interface PageScrollInfo {
  scrollX: number;
  scrollY: number;
  viewportWidth: number;
  viewportHeight: number;
  scrollHeight: number;
  scrollPercent: number;
  hasMoreAbove: boolean;
  hasMoreBelow: boolean;
}

export interface PageSnapshot {
  snapshotId: string;
  url: string;
  title: string;
  capturedAt: number;
  scroll: PageScrollInfo;
  headings: string[];
  textSummary: string;
  interactiveElements: InteractiveElement[];
  totalInteractiveFound: number;
  truncatedElements: boolean;
}

export interface PageFindMatch {
  index: number;
  snippet: string;
  inViewport: boolean;
  elementId?: number;
}

export interface PageFindResult {
  query: string;
  totalMatches: number;
  matches: PageFindMatch[];
  scrolledToFirst: boolean;
}

export interface PageActionResult {
  ok: boolean;
  message: string;
  changedUrl?: boolean;
  urlAfter?: string;
  titleAfter?: string;
  details?: Record<string, unknown>;
}

export interface TabInfo {
  id: number;
  windowId: number;
  index: number;
  active: boolean;
  title: string;
  url: string;
  pinned: boolean;
  status?: string;
}

export type OverlayControlMode =
  | 'idle'
  | 'running'
  | 'awaiting_approval'
  | 'human_takeover';

export interface OverlayControlSyncPayload {
  mode: OverlayControlMode;
  locked: boolean;
  status: string | null;
  showOverlay: boolean;
}

/** Messages sent from Content Script -> Background over pagepilot-content Port */
export type ContentPortOutgoingMessage =
  | { type: 'CONTENT_READY'; url: string; title: string }
  | { type: 'CONTENT_REQUEST_TAKEOVER'; reason?: string }
  | { type: 'CONTENT_RESUME_TAKEOVER' }
  | { type: 'CONTENT_STOP_RUN' };

/** Messages sent from Background -> Content Script over pagepilot-content Port */
export type ContentPortIncomingMessage =
  | ({ type: 'CONTROL_OVERLAY_SYNC' } & OverlayControlSyncPayload)
  | { type: 'CLEAR_OVERLAY' };

export type ContentScriptRequest =
  | { type: 'PING' }
  | { type: 'GET_PAGE_STATE'; maxElements?: number; maxTextChars?: number }
  | {
      type: 'CLICK_ELEMENT';
      elementId: number;
      reason?: string;
      showOverlay?: boolean;
      clipboardNonce?: string;
    }
  | {
      type: 'TYPE_TEXT';
      elementId: number;
      text: string;
      clearFirst?: boolean;
      pressEnter?: boolean;
      reason?: string;
      showOverlay?: boolean;
    }
  | {
      type: 'SELECT_OPTION';
      elementId: number;
      valueOrLabel: string;
      reason?: string;
      showOverlay?: boolean;
    }
  | {
      type: 'SCROLL_PAGE';
      direction: 'down' | 'up' | 'top' | 'bottom';
      amount?: number;
      elementId?: number;
    }
  | { type: 'FIND_TEXT'; query: string; scrollToIndex?: number; showOverlay?: boolean }
  | {
      type: 'HIGHLIGHT_ELEMENT';
      elementId: number;
      label: string;
      persistent?: boolean;
      showOverlay?: boolean;
    }
  | { type: 'PRESS_KEY'; key: string; elementId?: number }
  | { type: 'WAIT_FOR_PAGE'; selector?: string; text?: string; timeoutMs?: number }
  | { type: 'SET_OVERLAY_STATUS'; status: string | null; active: boolean }
  | ({ type: 'SYNC_CONTROL_OVERLAY' } & OverlayControlSyncPayload)
  | { type: 'SET_OVERLAY_SCREENSHOT_HIDDEN'; hidden: boolean }
  | { type: 'INVALIDATE_SNAPSHOT' }
  | { type: 'CLEAR_OVERLAY' };
