import {
  experimental_createSteering,
  isStepCount,
  streamText,
  type ModelMessage,
  type ToolApprovalResponse,
} from 'ai';
import type {
  ActiveRunState,
  ChatSession,
  ChatTurnMessage,
  ExtensionSettings,
  PendingApproval,
  ToolStepRecord,
} from '../types/messages';
import { assessToolCallRisk } from '../shared/safety';
import type { BrowserBridge } from './browserBridge';
import { compactAgentMessages } from './contextManager';
import { createLanguageModel } from './llm';
import { buildSystemPrompt } from './systemPrompt';
import { createBrowserTools, describeToolCall, summarizeToolOutput } from './tools';

export interface RunnerCallbacks {
  onSessionChange: (session: ChatSession) => void;
  onRunStateChange: (runState: ActiveRunState) => void;
  onErrorToast: (message: string) => void;
}

interface ActiveExecutionContext {
  session: ChatSession;
  assistantMsg: ChatTurnMessage;
  settings: ExtensionSettings;
  abortController: AbortController | null;
  steering: ReturnType<typeof experimental_createSteering> | null;
  stepsUsed: number;
  pendingApproval: PendingApproval | null;
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function deriveSessionTitle(prompt: string): string {
  const clean = prompt.replace(/\s+/g, ' ').trim();
  if (!clean) return '新对话';
  return clean.length > 22 ? `${clean.slice(0, 22)}…` : clean;
}

export class AgentRunner {
  private bridge: BrowserBridge;
  private callbacks: RunnerCallbacks;
  private activeExec: ActiveExecutionContext | null = null;
  private runState: ActiveRunState = {
    sessionId: null,
    phase: 'idle',
    currentActionLabel: null,
    stepCount: 0,
    maxSteps: 18,
    pendingApproval: null,
  };

  constructor(bridge: BrowserBridge, callbacks: RunnerCallbacks) {
    this.bridge = bridge;
    this.callbacks = callbacks;
  }

  public getRunState(): ActiveRunState {
    return { ...this.runState };
  }

  private emitRunState(partial: Partial<ActiveRunState>): void {
    this.runState = { ...this.runState, ...partial };
    this.callbacks.onRunStateChange({ ...this.runState });
  }

  private emitSession(session: ChatSession): void {
    session.updatedAt = Date.now();
    this.callbacks.onSessionChange({
      ...session,
      messages: [...session.messages],
      modelMessages: [...session.modelMessages],
    });
  }

  public async startPrompt(
    session: ChatSession,
    prompt: string,
    settings: ExtensionSettings,
  ): Promise<void> {
    const trimmed = prompt.trim();
    if (!trimmed) return;

    if (this.activeExec && this.runState.phase !== 'idle') {
      this.callbacks.onErrorToast('当前有任务正在执行，请先等待完成、处理审批或点击停止。');
      return;
    }

    if (!settings.model.trim()) {
      this.callbacks.onErrorToast('请先在设置中配置模型名称与 API Key。');
      return;
    }

    if (session.messages.length === 0) {
      session.title = deriveSessionTitle(trimmed);
    }

    const userMsg: ChatTurnMessage = {
      id: makeId('msg_u'),
      role: 'user',
      content: trimmed,
      createdAt: Date.now(),
    };
    const assistantMsg: ChatTurnMessage = {
      id: makeId('msg_a'),
      role: 'assistant',
      content: '',
      createdAt: Date.now(),
      isStreaming: true,
      steps: [],
      steeringNotes: [],
    };

    session.messages.push(userMsg, assistantMsg);
    session.modelMessages.push({ role: 'user', content: trimmed });
    this.emitSession(session);

    this.activeExec = {
      session,
      assistantMsg,
      settings,
      abortController: null,
      steering: null,
      stepsUsed: 0,
      pendingApproval: null,
    };

    await this.continueLoop();
  }

  public async steerActiveRun(sessionId: string, message: string): Promise<boolean> {
    const trimmed = message.trim();
    if (!trimmed || !this.activeExec || this.activeExec.session.id !== sessionId) {
      return false;
    }
    if (!this.activeExec.steering || this.runState.phase !== 'running') {
      return false;
    }
    this.activeExec.assistantMsg.steeringNotes = [
      ...(this.activeExec.assistantMsg.steeringNotes ?? []),
      trimmed,
    ];
    this.emitSession(this.activeExec.session);
    try {
      await this.activeExec.steering.steer(trimmed);
      return true;
    } catch {
      return false;
    }
  }

  public async stopActiveRun(sessionId?: string): Promise<void> {
    if (!this.activeExec) return;
    if (sessionId && this.activeExec.session.id !== sessionId) return;

    const exec = this.activeExec;
    this.emitRunState({
      phase: 'stopping',
      currentActionLabel: '正在停止…',
      pendingApproval: null,
    });

    if (exec.abortController) {
      exec.abortController.abort('USER_STOPPED');
    }

    // If paused awaiting approval, finalize immediately
    if (exec.pendingApproval) {
      const approval = exec.pendingApproval;
      exec.pendingApproval = null;
      const step = exec.assistantMsg.steps?.find((s) => s.approvalId === approval.approvalId);
      if (step) {
        step.status = 'denied';
        step.outputSummary = '已取消执行';
        step.finishedAt = Date.now();
      }
      exec.session.modelMessages.push({
        role: 'tool',
        content: [
          {
            type: 'tool-approval-response',
            approvalId: approval.approvalId,
            approved: false,
            reason: 'User stopped the task.',
          } as ToolApprovalResponse,
        ],
      });
      exec.assistantMsg.isStreaming = false;
      exec.assistantMsg.stoppedManually = true;
      this.emitSession(exec.session);
      await this.finishIdle();
    }
  }

  public async resolveApproval(
    sessionId: string,
    approvalId: string,
    decision: 'approve' | 'deny' | 'takeover',
    note?: string,
  ): Promise<void> {
    const exec = this.activeExec;
    if (!exec || exec.session.id !== sessionId || !exec.pendingApproval) {
      return;
    }
    if (exec.pendingApproval.approvalId !== approvalId) {
      return;
    }

    const pending = exec.pendingApproval;
    exec.pendingApproval = null;

    const stepRecord = exec.assistantMsg.steps?.find((s) => s.approvalId === approvalId);
    if (stepRecord) {
      if (decision === 'approve') {
        stepRecord.status = 'running';
      } else if (decision === 'takeover') {
        stepRecord.status = 'completed';
        stepRecord.outputSummary = '用户已手动接管完成此步骤';
        stepRecord.finishedAt = Date.now();
      } else {
        stepRecord.status = 'denied';
        stepRecord.outputSummary = note ? `用户已拒绝（${note}）` : '用户已拒绝此操作';
        stepRecord.finishedAt = Date.now();
      }
    }

    const approvalResponse: ToolApprovalResponse = {
      type: 'tool-approval-response',
      approvalId,
      approved: decision === 'approve',
      reason:
        decision === 'approve'
          ? note || 'User approved this action.'
          : decision === 'takeover'
            ? `User manually completed this step in the browser${note ? ` (${note})` : ''}. Do NOT repeat this action; call get_page_state first to observe the updated page and continue.`
            : note || 'User denied this sensitive action. Do not retry it; explain or ask what to do next.',
    };

    exec.session.modelMessages.push({
      role: 'tool',
      content: [approvalResponse],
    });
    this.emitSession(exec.session);
    if (decision !== 'approve') {
      await this.bridge.clearOverlay();
    }

    await this.continueLoop();
  }

  private async continueLoop(): Promise<void> {
    const exec = this.activeExec;
    if (!exec) return;

    const { session, assistantMsg, settings } = exec;
    const remainingSteps = Math.max(1, settings.maxSteps - exec.stepsUsed);

    const abortController = new AbortController();
    const steering = experimental_createSteering();
    exec.abortController = abortController;
    exec.steering = steering;

    this.emitRunState({
      sessionId: session.id,
      phase: 'running',
      currentActionLabel: '正在思考…',
      stepCount: exec.stepsUsed,
      maxSteps: settings.maxSteps,
      pendingApproval: null,
    });

    try {
      const model = createLanguageModel(settings);
      const activeTab = await this.bridge.getActiveTabSummary();
      const system = buildSystemPrompt({
        activeTab,
        approvalMode: settings.approvalMode,
        enableVisionFallback: settings.enableVisionFallback,
      });

      const tools = createBrowserTools(this.bridge, settings, {
        onPlanUpdate: (plan) => {
          assistantMsg.plan = plan;
          this.emitSession(session);
        },
        onOutcomeReport: (outcome) => {
          assistantMsg.outcome = outcome;
          this.emitSession(session);
        },
        onOverlayStatus: async (status) => {
          this.emitRunState({ currentActionLabel: status });
          await this.bridge.setOverlayStatus(status, true, settings.showPageOverlay);
        },
      });

      const result = streamText({
        model,
        system,
        messages: compactAgentMessages(session.modelMessages),
        tools,
        stopWhen: isStepCount(remainingSteps),
        abortSignal: abortController.signal,
        experimental_steering: steering,
        prepareStep: async ({ messages }) => {
          return {
            messages: compactAgentMessages(messages),
          };
        },
        toolApproval: ({ toolCall }) => {
          const input = (toolCall.input ?? {}) as Record<string, unknown>;
          const risk = assessToolCallRisk(
            toolCall.toolName,
            input,
            settings.approvalMode,
            this.bridge.getCachedSnapshot(),
          );
          if (risk.requiresApproval) {
            return {
              type: 'user-approval',
              reason: risk.reason || '此操作可能触发敏感变更，需要你的确认。',
            };
          }
          return undefined;
        },
      });

      let pendingApprovalFromStream: PendingApproval | null = null;
      let stoppedBy: string | undefined;
      let lastEmit = 0;

      const throttledEmitSession = () => {
        const now = Date.now();
        if (now - lastEmit >= 45) {
          lastEmit = now;
          this.emitSession(session);
        }
      };

      for await (const part of result.fullStream) {
        switch (part.type) {
          case 'start-step': {
            exec.stepsUsed += 1;
            this.emitRunState({
              stepCount: exec.stepsUsed,
              currentActionLabel: exec.stepsUsed === 1 ? '正在分析请求…' : `正在执行第 ${exec.stepsUsed} 步…`,
            });
            break;
          }

          case 'text-delta': {
            assistantMsg.content += part.text;
            throttledEmitSession();
            break;
          }

          case 'tool-call': {
            const input = (part.input ?? {}) as Record<string, unknown>;
            const { label, summary } = describeToolCall(
              part.toolName,
              input,
              this.bridge.getCachedSnapshot(),
            );
            const existing = assistantMsg.steps?.find((s) => s.id === part.toolCallId);
            if (!existing) {
              const record: ToolStepRecord = {
                id: part.toolCallId,
                toolName: part.toolName,
                label,
                summary,
                input,
                status: 'running',
                startedAt: Date.now(),
              };
              assistantMsg.steps = [...(assistantMsg.steps ?? []), record];
            }
            this.emitRunState({ currentActionLabel: `${label}：${summary}` });
            this.emitSession(session);
            break;
          }

          case 'tool-approval-request': {
            const tc = part.toolCall;
            const input = (tc.input ?? {}) as Record<string, unknown>;
            const { label, summary } = describeToolCall(
              tc.toolName,
              input,
              this.bridge.getCachedSnapshot(),
            );
            const reason = part.reason || '此操作涉及敏感变更，请确认是否继续。';

            pendingApprovalFromStream = {
              approvalId: part.approvalId,
              toolCallId: tc.toolCallId,
              toolName: tc.toolName,
              label,
              summary,
              reason,
              input,
              createdAt: Date.now(),
            };

            const existing = assistantMsg.steps?.find((s) => s.id === tc.toolCallId);
            if (existing) {
              existing.status = 'awaiting_approval';
              existing.approvalId = part.approvalId;
              existing.approvalReason = reason;
            } else {
              assistantMsg.steps = [
                ...(assistantMsg.steps ?? []),
                {
                  id: tc.toolCallId,
                  toolName: tc.toolName,
                  label,
                  summary,
                  input,
                  status: 'awaiting_approval',
                  approvalId: part.approvalId,
                  approvalReason: reason,
                  startedAt: Date.now(),
                },
              ];
            }
            this.emitSession(session);
            break;
          }

          case 'tool-result': {
            const rec = assistantMsg.steps?.find((s) => s.id === part.toolCallId);
            if (rec) {
              const out = part.output as Record<string, unknown> | undefined;
              rec.status = out?.ok === false ? 'error' : 'completed';
              rec.outputSummary = summarizeToolOutput(part.toolName, part.output);
              rec.finishedAt = Date.now();
            }
            this.emitSession(session);
            break;
          }

          case 'tool-error': {
            const rec = assistantMsg.steps?.find((s) => s.id === part.toolCallId);
            const errMsg =
              part.error instanceof Error ? part.error.message : String(part.error ?? '工具执行异常');
            if (rec) {
              rec.status = 'error';
              rec.error = errMsg;
              rec.outputSummary = errMsg.slice(0, 140);
              rec.finishedAt = Date.now();
            }
            this.emitSession(session);
            break;
          }

          case 'tool-output-denied': {
            const rec = assistantMsg.steps?.find((s) => s.id === part.toolCallId);
            if (rec && rec.status !== 'completed') {
              rec.status = 'denied';
              rec.outputSummary = '操作未获批准';
              rec.finishedAt = Date.now();
            }
            this.emitSession(session);
            break;
          }

          case 'finish': {
            stoppedBy = part.stoppedBy;
            break;
          }

          case 'error': {
            const errText =
              part.error instanceof Error ? part.error.message : String(part.error ?? '模型调用失败');
            assistantMsg.error = errText;
            this.emitSession(session);
            break;
          }

          default:
            break;
        }
      }

      // Persist new response messages from this stream turn
      const response = await Promise.resolve(result.response).catch(() => null);
      if (response?.messages && response.messages.length > 0) {
        session.modelMessages = [...session.modelMessages, ...response.messages];
      }

      if (abortController.signal.aborted) {
        assistantMsg.isStreaming = false;
        assistantMsg.stoppedManually = true;
        this.emitSession(session);
        await this.finishIdle();
        return;
      }

      if (pendingApprovalFromStream || stoppedBy === 'approval') {
        exec.pendingApproval = pendingApprovalFromStream;
        exec.abortController = null;
        exec.steering = null;
        const targetElId = pendingApprovalFromStream?.input?.elementId;
        if (typeof targetElId === 'number' && pendingApprovalFromStream) {
          await this.bridge.highlightElement(
            targetElId,
            `等待确认 · ${pendingApprovalFromStream.label}`,
            true,
            settings.showPageOverlay,
          );
        }
        await this.bridge.setOverlayStatus('等待你在侧边栏确认敏感操作…', true, settings.showPageOverlay);
        this.emitRunState({
          phase: 'awaiting_approval',
          currentActionLabel: '等待确认敏感操作',
          pendingApproval: pendingApprovalFromStream,
        });
        this.emitSession(session);
        return;
      }

      if (stoppedBy === 'stop-condition' && !assistantMsg.outcome) {
        assistantMsg.outcome = {
          status: 'partial',
          summary: `已达到单次任务最大步数上限（${settings.maxSteps} 步），任务已安全暂停。`,
          verification: '达到预设的最大步数保护条件，如需继续请发送“继续执行”。',
          highlights: [],
          reportedAt: Date.now(),
        };
      }

      assistantMsg.isStreaming = false;
      this.emitSession(session);
      await this.finishIdle();
    } catch (err) {
      if (abortController.signal.aborted) {
        assistantMsg.isStreaming = false;
        assistantMsg.stoppedManually = true;
      } else {
        const message = err instanceof Error ? err.message : String(err);
        assistantMsg.isStreaming = false;
        assistantMsg.error = message;
      }
      this.emitSession(session);
      await this.finishIdle();
    }
  }

  private async finishIdle(): Promise<void> {
    this.activeExec = null;
    await this.bridge.clearOverlay();
    this.emitRunState({
      sessionId: null,
      phase: 'idle',
      currentActionLabel: null,
      stepCount: 0,
      pendingApproval: null,
    });
  }
}
