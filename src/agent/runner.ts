import {
  experimental_createSteering,
  streamText,
  type ToolApprovalResponse,
} from 'ai';
import type {
  ActiveRunState,
  ChatSession,
  ChatTurnMessage,
  ExtensionSettings,
  PendingApproval,
  TokenAuditRecord,
  ToolStepRecord,
} from '../types/messages';
import { assessToolCallRisk } from '../shared/safety';
import { buildTokenAuditRecord } from '../shared/tokenAudit';
import type { BrowserBridge } from './browserBridge';
import { compactAgentMessages, repairInterruptedModelMessages } from './contextManager';
import { createLanguageModel, wrapModelWithTokenAudit } from './llm';
import { AgentStreamTextTracker } from './responseFormatter';
import { buildSystemPrompt } from './systemPrompt';
import { createBrowserTools, describeToolCall, summarizeToolOutput } from './tools';

export interface RunnerCallbacks {
  onSessionChange: (session: ChatSession) => void;
  onRunStateChange: (runState: ActiveRunState) => void;
  onErrorToast: (message: string) => void;
  onTokenUsage?: (record: TokenAuditRecord) => void;
}

interface ActiveExecutionContext {
  session: ChatSession;
  assistantMsg: ChatTurnMessage;
  settings: ExtensionSettings;
  abortController: AbortController | null;
  steering: ReturnType<typeof experimental_createSteering> | null;
  stepsUsed: number;
  loopId: number;
  pendingApproval: PendingApproval | null;
  takeoverRequested: boolean;
  takeoverReason: string | null;
  textTracker: AgentStreamTextTracker;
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
    pendingApproval: null,
    controlledTabId: null,
    takeoverReason: null,
  };

  constructor(bridge: BrowserBridge, callbacks: RunnerCallbacks) {
    this.bridge = bridge;
    this.callbacks = callbacks;
    this.bridge.setControlledTabListener((tabId) => {
      if (this.runState.controlledTabId !== tabId) {
        this.emitRunState({ controlledTabId: tabId });
      }
    });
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
      this.callbacks.onErrorToast('当前有任务正在执行，请先等待完成、交还控制权或点击停止。');
      return;
    }

    if (!settings.model.trim()) {
      this.callbacks.onErrorToast('请先在设置中配置模型名称与 API Key。');
      return;
    }

    if (session.messages.length === 0 && !session.customTitle) {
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

    const lockedTabId = await this.bridge.lockControlledTab();

    this.activeExec = {
      session,
      assistantMsg,
      settings,
      abortController: null,
      steering: null,
      stepsUsed: 0,
      loopId: 0,
      pendingApproval: null,
      takeoverRequested: false,
      takeoverReason: null,
      textTracker: new AgentStreamTextTracker(),
    };

    this.emitRunState({
      sessionId: session.id,
      controlledTabId: lockedTabId,
      takeoverReason: null,
    });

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

  public async pauseForTakeover(sessionId?: string, reason?: string): Promise<boolean> {
    const exec = this.activeExec;
    if (!exec) return false;
    if (sessionId && exec.session.id !== sessionId) return false;
    if (this.runState.phase === 'human_takeover' || this.runState.phase === 'idle') {
      return false;
    }

    const displayReason =
      reason ||
      (this.runState.phase === 'awaiting_approval'
        ? '页面已解锁，请亲自完成该敏感操作后点击「交还并继续」'
        : '你已手动接管页面，完成后点击「交还并继续」');

    exec.takeoverReason = displayReason;

    // Unlock the page immediately so the user can interact with zero delay
    await this.bridge.syncControlOverlay({
      mode: 'human_takeover',
      locked: false,
      status: '手动接管中',
      showOverlay: exec.settings.showPageOverlay,
    });

    if (this.runState.phase === 'awaiting_approval') {
      this.emitRunState({
        phase: 'human_takeover',
        currentActionLabel: '你正在手动接管页面',
        takeoverReason: displayReason,
      });
      return true;
    }

    // Running phase: abort active stream cleanly without terminating the task
    exec.takeoverRequested = true;
    this.emitRunState({
      phase: 'human_takeover',
      currentActionLabel: '你正在手动接管页面',
      takeoverReason: displayReason,
      pendingApproval: null,
    });

    if (exec.abortController) {
      exec.abortController.abort('HUMAN_TAKEOVER');
    }
    return true;
  }

  public async resumeFromTakeover(sessionId?: string, note?: string): Promise<boolean> {
    const exec = this.activeExec;
    if (!exec || this.runState.phase !== 'human_takeover') return false;
    if (sessionId && exec.session.id !== sessionId) return false;

    const cleanNote = note?.trim();
    exec.takeoverRequested = false;
    exec.takeoverReason = null;

    if (cleanNote) {
      exec.assistantMsg.steeringNotes = [
        ...(exec.assistantMsg.steeringNotes ?? []),
        `交还控制权：${cleanNote}`,
      ];
    }

    // Mandatory Re-observe: invalidate stale elementId cache on both Background and Content Script
    await this.bridge.invalidateSnapshot();
    const freshTab = await this.bridge.getControlledTabSummary();

    // Re-lock Strategy A overlay before resuming loop
    await this.bridge.syncControlOverlay({
      mode: 'running',
      locked: true,
      status: '已交还控制权，正在重新读取页面…',
      showOverlay: exec.settings.showPageOverlay,
    });

    if (exec.pendingApproval) {
      const approval = exec.pendingApproval;
      exec.pendingApproval = null;

      const stepRecord = exec.assistantMsg.steps?.find((s) => s.approvalId === approval.approvalId);
      if (stepRecord) {
        stepRecord.status = 'completed';
        stepRecord.outputSummary = cleanNote
          ? `用户已手动接管完成（${cleanNote}）`
          : '用户已手动接管完成此步骤';
        stepRecord.finishedAt = Date.now();
      }

      const approvalResponse: ToolApprovalResponse = {
        type: 'tool-approval-response',
        approvalId: approval.approvalId,
        approved: false,
        reason: `User manually took over the browser to handle this step${cleanNote ? ` (${cleanNote})` : ''}. Current page is "${freshTab.title}" (${freshTab.url}). Previous elementId numbers are invalidated. Do NOT repeat this action; call get_page_state first to observe the latest page state and continue.`,
      };

      exec.session.modelMessages.push({
        role: 'tool',
        content: [approvalResponse],
      });
    } else {
      exec.session.modelMessages = repairInterruptedModelMessages(exec.session.modelMessages);
      exec.session.modelMessages.push({
        role: 'user',
        content: `[系统通知] 用户刚刚手动接管并操作了浏览器页面${cleanNote ? `，补充说明：“${cleanNote}”` : ''}。当前受控页面为「${freshTab.title}」（${freshTab.url}），此前的 elementId 编号已全部失效。请先调用 get_page_state 重新读取最新页面状态，基于真实变化继续推进剩余目标，切勿重复用户已完成的操作。`,
      });
    }

    this.emitSession(exec.session);
    await this.continueLoop();
    return true;
  }

  public async stopActiveRun(sessionId?: string): Promise<void> {
    if (!this.activeExec) return;
    if (sessionId && this.activeExec.session.id !== sessionId) return;

    const exec = this.activeExec;
    exec.takeoverRequested = false;
    exec.takeoverReason = null;

    const wasPaused =
      this.runState.phase === 'awaiting_approval' || this.runState.phase === 'human_takeover';

    this.emitRunState({
      phase: 'stopping',
      currentActionLabel: '正在停止…',
      pendingApproval: null,
      takeoverReason: null,
    });

    if (exec.abortController) {
      exec.abortController.abort('USER_STOPPED');
    }

    // If paused (awaiting approval or in human takeover), finalize immediately
    if (wasPaused || !exec.abortController) {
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
      }
      exec.session.modelMessages = repairInterruptedModelMessages(exec.session.modelMessages);
      exec.assistantMsg.isStreaming = false;
      exec.assistantMsg.stoppedManually = true;
      exec.assistantMsg.content = exec.textTracker.finalize(exec.assistantMsg.outcome);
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

    if (decision === 'takeover') {
      await this.bridge.invalidateSnapshot();
    }

    const approvalResponse: ToolApprovalResponse = {
      type: 'tool-approval-response',
      approvalId,
      approved: decision === 'approve',
      reason:
        decision === 'approve'
          ? note || 'User approved this action.'
          : decision === 'takeover'
            ? `User manually completed this step in the browser${note ? ` (${note})` : ''}. Previous elementId numbers are invalidated. Do NOT repeat this action; call get_page_state first to observe the updated page and continue.`
            : note ||
              'User denied this sensitive action. Do not retry it; briefly acknowledge and ask what to do next in 1-2 sentences.',
    };

    exec.session.modelMessages.push({
      role: 'tool',
      content: [approvalResponse],
    });
    this.emitSession(exec.session);

    await this.continueLoop();
  }

  private async continueLoop(): Promise<void> {
    const exec = this.activeExec;
    if (!exec) return;

    const { session, assistantMsg, settings } = exec;
    const loopId = ++exec.loopId;
    const isStaleLoop = () => this.activeExec !== exec || exec.loopId !== loopId;

    const abortController = new AbortController();
    const steering = experimental_createSteering();
    exec.abortController = abortController;
    exec.steering = steering;
    exec.takeoverRequested = false;

    this.emitRunState({
      sessionId: session.id,
      phase: 'running',
      currentActionLabel: '正在思考…',
      stepCount: exec.stepsUsed,
      pendingApproval: null,
      controlledTabId: this.bridge.getControlledTabId(),
      takeoverReason: null,
    });

    await this.bridge.syncControlOverlay({
      mode: 'running',
      locked: true,
      status: '正在分析请求…',
      showOverlay: settings.showPageOverlay,
    });

    try {
      const baseModel = createLanguageModel(settings);
      const model = wrapModelWithTokenAudit(baseModel, (event) => {
        const record = buildTokenAuditRecord({
          provider: settings.provider,
          presetId: settings.presetId,
          baseURL: settings.baseURL,
          model: settings.model,
          responseModel: event.responseModel,
          source: 'agent_step',
          sessionId: session.id,
          sessionTitle: session.title,
          turnId: assistantMsg.id,
          stepIndex: exec.stepsUsed > 0 ? exec.stepsUsed : undefined,
          finishReason: event.finishReason,
          latencyMs: event.latencyMs,
          usage: event.usage,
          timestamp: event.timestamp,
        });
        this.callbacks.onTokenUsage?.(record);
      });
      const activeTab = await this.bridge.getControlledTabSummary();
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
          if (isStaleLoop() || exec.takeoverRequested || abortController.signal.aborted) return;
          this.emitRunState({ currentActionLabel: status });
          await this.bridge.setOverlayStatus(status, true, settings.showPageOverlay);
        },
      });

      const result = streamText({
        model,
        system,
        messages: compactAgentMessages(repairInterruptedModelMessages(session.modelMessages)),
        tools,
        stopWhen: () => false,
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
        if (isStaleLoop() || abortController.signal.aborted) break;

        switch (part.type) {
          case 'start-step': {
            exec.textTracker.startStep();
            exec.stepsUsed += 1;
            const stepLabel =
              exec.stepsUsed === 1 ? '正在分析请求…' : `正在执行第 ${exec.stepsUsed} 步…`;
            this.emitRunState({
              stepCount: exec.stepsUsed,
              currentActionLabel: stepLabel,
            });
            await this.bridge.setOverlayStatus(stepLabel, true, settings.showPageOverlay);
            break;
          }

          case 'text-delta': {
            const nextContent = exec.textTracker.onTextDelta(part.text);
            if (nextContent !== assistantMsg.content) {
              assistantMsg.content = nextContent;
              throttledEmitSession();
            }
            break;
          }

          case 'tool-call': {
            exec.textTracker.onToolCall(part.toolName);
            assistantMsg.content = exec.textTracker.getDisplayContent();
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

      if (isStaleLoop()) return;

      // Persist completed response messages from this stream turn
      const response = await Promise.resolve(result.response).catch(() => null);
      if (isStaleLoop()) return;

      if (response?.messages && response.messages.length > 0) {
        session.modelMessages = compactAgentMessages(
          repairInterruptedModelMessages([...session.modelMessages, ...response.messages]),
          2,
        );
      }

      if (exec.takeoverRequested || abortController.signal.reason === 'HUMAN_TAKEOVER') {
        this.finalizePausedStepsForTakeover(exec);
        exec.abortController = null;
        exec.steering = null;
        this.emitSession(session);
        await this.bridge.syncControlOverlay({
          mode: 'human_takeover',
          locked: false,
          status: '手动接管中',
          showOverlay: settings.showPageOverlay,
        });
        this.emitRunState({
          phase: 'human_takeover',
          currentActionLabel: '你正在手动接管页面',
          takeoverReason: exec.takeoverReason || '你已手动接管页面，完成后点击「交还并继续」',
          pendingApproval: null,
        });
        return;
      }

      if (abortController.signal.aborted) {
        assistantMsg.content = exec.textTracker.finalize(assistantMsg.outcome);
        assistantMsg.isStreaming = false;
        assistantMsg.stoppedManually = true;
        this.emitSession(session);
        await this.finishIdle();
        return;
      }

      if (pendingApprovalFromStream || stoppedBy === 'approval') {
        assistantMsg.content = exec.textTracker.getDisplayContent();
        exec.pendingApproval = pendingApprovalFromStream;
        exec.abortController = null;
        exec.steering = null;
        await this.bridge.syncControlOverlay({
          mode: 'awaiting_approval',
          locked: true,
          status: '等待你在侧边栏确认敏感操作…',
          showOverlay: settings.showPageOverlay,
        });
        const targetElId = pendingApprovalFromStream?.input?.elementId;
        if (typeof targetElId === 'number' && pendingApprovalFromStream) {
          await this.bridge.highlightElement(
            targetElId,
            `等待确认 · ${pendingApprovalFromStream.label}`,
            true,
            settings.showPageOverlay,
          );
        }
        this.emitRunState({
          phase: 'awaiting_approval',
          currentActionLabel: '等待确认敏感操作',
          pendingApproval: pendingApprovalFromStream,
          takeoverReason: null,
        });
        this.emitSession(session);
        return;
      }

      assistantMsg.content = exec.textTracker.finalize(assistantMsg.outcome);
      assistantMsg.isStreaming = false;
      this.emitSession(session);
      await this.finishIdle();
    } catch (err) {
      if (isStaleLoop()) return;

      if (exec.takeoverRequested || abortController.signal.reason === 'HUMAN_TAKEOVER') {
        this.finalizePausedStepsForTakeover(exec);
        exec.abortController = null;
        exec.steering = null;
        session.modelMessages = repairInterruptedModelMessages(session.modelMessages);
        this.emitSession(session);
        await this.bridge.syncControlOverlay({
          mode: 'human_takeover',
          locked: false,
          status: '手动接管中',
          showOverlay: settings.showPageOverlay,
        });
        this.emitRunState({
          phase: 'human_takeover',
          currentActionLabel: '你正在手动接管页面',
          takeoverReason: exec.takeoverReason || '你已手动接管页面，完成后点击「交还并继续」',
          pendingApproval: null,
        });
        return;
      }

      if (abortController.signal.aborted) {
        assistantMsg.content = exec.textTracker.finalize(assistantMsg.outcome);
        assistantMsg.isStreaming = false;
        assistantMsg.stoppedManually = true;
      } else {
        const message = err instanceof Error ? err.message : String(err);
        assistantMsg.content = exec.textTracker.finalize(assistantMsg.outcome);
        assistantMsg.isStreaming = false;
        assistantMsg.error = message;
      }
      this.emitSession(session);
      await this.finishIdle();
    }
  }

  private finalizePausedStepsForTakeover(exec: ActiveExecutionContext): void {
    for (const step of exec.assistantMsg.steps ?? []) {
      if (step.status === 'running') {
        step.status = 'completed';
        step.outputSummary = '已由用户手动接管暂停';
        step.finishedAt = Date.now();
      }
    }
  }

  private async finishIdle(): Promise<void> {
    this.activeExec = null;
    await this.bridge.clearOverlay();
    this.bridge.clearControlledTab();
    this.emitRunState({
      sessionId: null,
      phase: 'idle',
      currentActionLabel: null,
      stepCount: 0,
      pendingApproval: null,
      controlledTabId: null,
      takeoverReason: null,
    });
  }
}
