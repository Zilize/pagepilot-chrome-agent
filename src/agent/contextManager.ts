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
