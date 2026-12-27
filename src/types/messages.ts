import type { ModelMessage } from 'ai';

export type ProviderKind = 'openai-compatible' | 'openai' | 'anthropic' | 'google';

export type ApprovalMode = 'ask' | 'auto';

export interface ExtensionSettings {
  provider: ProviderKind;
  presetId: string;
  apiKey: string;
  baseURL: string;
  model: string;
  approvalMode: ApprovalMode;
  enableVisionFallback: boolean;
  showPageOverlay: boolean;
}

export type PlanStepStatus = 'pending' | 'in_progress' | 'done' | 'failed' | 'skipped';

export interface PlanStep {
  id: string;
  title: string;
  status: PlanStepStatus;
  note?: string;
}

export interface AgentPlan {
  goal: string;
  steps: PlanStep[];
  updatedAt: number;
}

export type ToolStepStatus =
  | 'running'
  | 'awaiting_approval'
  | 'approved'
  | 'denied'
  | 'completed'
  | 'error';

export interface ToolStepRecord {
  id: string;
  toolName: string;
  label: string;
  summary: string;
  input: Record<string, unknown>;
  status: ToolStepStatus;
  outputSummary?: string;
  error?: string;
  startedAt: number;
  finishedAt?: number;
  approvalId?: string;
  approvalReason?: string;
}

export type OutcomeStatus = 'success' | 'partial' | 'failed';

export interface OutcomeVerdict {
  status: OutcomeStatus;
  summary: string;
  verification: string;
  highlights: string[];
  reportedAt: number;
}

export interface PendingApproval {
  approvalId: string;
  toolCallId: string;
  toolName: string;
  label: string;
  summary: string;
  reason: string;
  input: Record<string, unknown>;
  createdAt: number;
}

export interface ChatTurnMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
  isStreaming?: boolean;
  plan?: AgentPlan;
  steps?: ToolStepRecord[];
  outcome?: OutcomeVerdict;
  error?: string;
  stoppedManually?: boolean;
  steeringNotes?: string[];
}

export interface ChatSession {
  id: string;
  title: string;
  /** True when the user explicitly renamed the session so first prompt won't overwrite it */
  customTitle?: boolean;
  createdAt: number;
  updatedAt: number;
  messages: ChatTurnMessage[];
  /** Serialized Vercel AI SDK ModelMessage history for multi-turn continuation */
  modelMessages: ModelMessage[];
}

export type RunPhase =
  | 'idle'
  | 'running'
  | 'awaiting_approval'
  | 'human_takeover'
  | 'stopping';

export interface ActiveRunState {
  sessionId: string | null;
  phase: RunPhase;
  currentActionLabel: string | null;
  stepCount: number;
  pendingApproval: PendingApproval | null;
  /** Tab ID currently bound to the running task (null when idle) */
  controlledTabId: number | null;
  /** Short explanation displayed during human_takeover */
  takeoverReason: string | null;
}

export interface ActiveTabSummary {
  id: number | null;
  title: string;
  url: string;
  injectable: boolean;
  restrictedReason?: string;
}

export type TokenAuditSource = 'agent_step' | 'connection_test';

export type TokenAuditTimeRange = 'today' | '7d' | '30d' | 'all';

export interface TokenAuditRecord {
  id: string;
  timestamp: number;
  provider: ProviderKind;
  presetId: string;
  baseURL: string;
  /** Model ID configured by the user in settings */
  model: string;
  /** Actual model ID reported by the upstream response metadata, if provided */
  responseModel?: string;
  source: TokenAuditSource;
  sessionId: string | null;
  sessionTitle: string;
  turnId: string | null;
  stepIndex?: number;
  finishReason?: string;
  latencyMs?: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  /** False when the upstream provider/proxy omitted usage in the response */
  usageAvailable: boolean;
}

export interface TokenAuditArchiveBucket {
  key: string;
  /** Local calendar date YYYY-MM-DD */
  dateKey: string;
  /** Epoch ms for local start-of-day */
  timestamp: number;
  provider: ProviderKind;
  presetId: string;
  model: string;
  source: TokenAuditSource;
  calls: number;
  unreportedCalls: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
}

export interface TokenAuditStore {
  version: 1;
  records: TokenAuditRecord[];
  archivedBuckets: TokenAuditArchiveBucket[];
  updatedAt: number;
}

/** Messages sent from Side Panel -> Background over chrome.runtime.Port */
export type ClientPortMessage =
  | { type: 'INIT_STATE' }
  | { type: 'REFRESH_ACTIVE_TAB' }
  | { type: 'SEND_PROMPT'; sessionId: string; prompt: string }
  | { type: 'STEER_RUN'; sessionId: string; message: string }
  | { type: 'STOP_RUN'; sessionId: string }
  | { type: 'PAUSE_FOR_TAKEOVER'; sessionId: string; reason?: string }
  | { type: 'RESUME_FROM_TAKEOVER'; sessionId: string; note?: string }
  | { type: 'FOCUS_CONTROLLED_TAB' }
  | {
      type: 'RESOLVE_APPROVAL';
      sessionId: string;
      approvalId: string;
      decision: 'approve' | 'deny' | 'takeover';
      note?: string;
    }
  | { type: 'CREATE_SESSION' }
  | { type: 'SELECT_SESSION'; sessionId: string }
  | { type: 'RENAME_SESSION'; sessionId: string; title: string }
  | { type: 'DELETE_SESSION'; sessionId: string }
  | { type: 'SAVE_SETTINGS'; settings: ExtensionSettings }
  | { type: 'TEST_CONNECTION'; settings: ExtensionSettings }
  | { type: 'GET_TOKEN_AUDIT' }
  | { type: 'CLEAR_TOKEN_AUDIT'; modelKey?: string }
  | { type: 'WRITE_CLIPBOARD_RESULT'; requestId: string; ok: boolean; error?: string };

/** Messages sent from Background -> Side Panel over chrome.runtime.Port */
export type ServerPortMessage =
  | {
      type: 'STATE_SYNC';
      settings: ExtensionSettings;
      sessions: ChatSession[];
      activeSessionId: string;
      runState: ActiveRunState;
      activeTab: ActiveTabSummary;
    }
  | {
      type: 'SESSION_UPDATED';
      session: ChatSession;
    }
  | {
      type: 'RUN_STATE_UPDATED';
      runState: ActiveRunState;
    }
  | {
      type: 'ACTIVE_TAB_UPDATED';
      activeTab: ActiveTabSummary;
    }
  | {
      type: 'SETTINGS_UPDATED';
      settings: ExtensionSettings;
    }
  | {
      type: 'TEST_CONNECTION_RESULT';
      ok: boolean;
      message: string;
      latencyMs?: number;
    }
  | {
      type: 'TOKEN_AUDIT_SYNC';
      store: TokenAuditStore;
    }
  | {
      type: 'TOKEN_AUDIT_RECORD_ADDED';
      record: TokenAuditRecord;
      archivedBuckets: TokenAuditArchiveBucket[];
    }
  | {
      type: 'ERROR_TOAST';
      message: string;
    }
  | {
      type: 'WRITE_CLIPBOARD';
      requestId: string;
      text: string;
    };
