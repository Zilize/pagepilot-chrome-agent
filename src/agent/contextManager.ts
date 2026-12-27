import type { ModelMessage } from 'ai';

const HEAVY_SNAPSHOT_TOOLS = new Set(['get_page_state', 'capture_screenshot']);

function messageHasHeavySnapshot(msg: ModelMessage): boolean {
  if (msg.role !== 'tool' || !Array.isArray(msg.content)) return false;
  return msg.content.some(
    (part) => part.type === 'tool-result' && HEAVY_SNAPSHOT_TOOLS.has(part.toolName),
  );
}

/**
 * Compacts superseded older bulky page snapshots in tool result messages while
 * ALWAYS preserving the most recent snapshot(s) even when several action tool calls
 * occur afterwards, plus keeping all user/assistant messages intact.
 */
export function compactAgentMessages(
  messages: ModelMessage[],
  keepRecentSnapshots = 2,
): ModelMessage[] {
  const snapshotMessageIndices: number[] = [];
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (msg && messageHasHeavySnapshot(msg)) {
      snapshotMessageIndices.push(i);
    }
  }

  if (snapshotMessageIndices.length <= keepRecentSnapshots) {
    return messages;
  }

  const protectedStart =
    snapshotMessageIndices[snapshotMessageIndices.length - keepRecentSnapshots] ?? 0;

  return messages.map((msg, index) => {
    if (msg.role !== 'tool' || index >= protectedStart || !Array.isArray(msg.content)) {
      return msg;
    }

    const compactedParts = msg.content.map((part) => {
      if (part.type !== 'tool-result' || !HEAVY_SNAPSHOT_TOOLS.has(part.toolName)) {
        return part;
      }

      const rawOutput = part.output as
        | { type?: string; value?: Record<string, unknown> }
        | undefined;
      const val =
        rawOutput && typeof rawOutput === 'object' && 'value' in rawOutput
          ? (rawOutput.value as Record<string, unknown> | undefined)
          : undefined;

      const summaryUrl = typeof val?.url === 'string' ? val.url : '';
      const summaryTitle = typeof val?.title === 'string' ? val.title : '';

      return {
        ...part,
        output: {
          type: 'json' as const,
          value: {
            compacted: true,
            note: `历史页面快照已折叠以节省上下文${summaryTitle ? `（${summaryTitle}）` : ''}${summaryUrl ? ` ${summaryUrl}` : ''}。如需当前页面元素编号，请重新调用 get_page_state。`,
          },
        },
      };
    });

    return {
      ...msg,
      content: compactedParts,
    } as ModelMessage;
  });
}

/**
 * Ensures message history remains strictly valid for LLM providers after an abrupt
 * mid-stream abort (e.g., user manual takeover): any assistant `tool-call` part that
 * lacks a matching `tool-result` or `tool-approval-request` receives a synthetic
 * `tool-result` explaining the interruption.
 */
export function repairInterruptedModelMessages(messages: ModelMessage[]): ModelMessage[] {
  const resolvedCallIds = new Set<string>();

  for (const msg of messages) {
    if (!Array.isArray(msg.content)) continue;
    for (const part of msg.content) {
      if (part && typeof part === 'object') {
        if (part.type === 'tool-result' && typeof part.toolCallId === 'string') {
          resolvedCallIds.add(part.toolCallId);
        } else if (
          part.type === 'tool-approval-request' &&
          'toolCallId' in part &&
          typeof part.toolCallId === 'string'
        ) {
          resolvedCallIds.add(part.toolCallId);
        }
      }
    }
  }

  const output: ModelMessage[] = [];
  for (const msg of messages) {
    output.push(msg);
    if (msg.role === 'assistant' && Array.isArray(msg.content)) {
      const missingParts: Array<{
        type: 'tool-result';
        toolCallId: string;
        toolName: string;
        output: { type: 'text'; value: string };
      }> = [];

      for (const part of msg.content) {
        if (
          part &&
          typeof part === 'object' &&
          part.type === 'tool-call' &&
          typeof part.toolCallId === 'string' &&
          !resolvedCallIds.has(part.toolCallId)
        ) {
          resolvedCallIds.add(part.toolCallId);
          missingParts.push({
            type: 'tool-result',
            toolCallId: part.toolCallId,
            toolName: typeof part.toolName === 'string' ? part.toolName : 'unknown_tool',
            output: {
              type: 'text',
              value: 'Interrupted because the user manually took over browser control.',
            },
          });
        }
      }

      if (missingParts.length > 0) {
        output.push({
          role: 'tool',
          content: missingParts,
        } as ModelMessage);
      }
    }
  }

  return output;
}
