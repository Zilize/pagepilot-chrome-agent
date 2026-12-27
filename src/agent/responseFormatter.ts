import type { OutcomeVerdict } from '../types/messages';

const OPEN_THINK_TAG = '<think>';
const CLOSE_THINK_TAG = '</think>';

function trailingPartialTagLength(buffer: string, tag: string): number {
  const lower = buffer.toLowerCase();
  const maxLen = Math.min(lower.length, tag.length - 1);
  for (let len = maxLen; len > 0; len--) {
    if (lower.endsWith(tag.slice(0, len))) {
      return len;
    }
  }
  return 0;
}

/**
 * Streaming filter that strips `<think>...</think>` reasoning blocks sometimes leaked
 * into text deltas by OpenAI-compatible DeepSeek / reasoning gateways, while preserving
 * all normal `<` characters (e.g. `a < b`, HTML snippets).
 */
export class ThinkTagStreamFilter {
  private inThink = false;
  private pending = '';

  public push(chunk: string): string {
    if (!chunk) return '';
    this.pending += chunk;
    let output = '';

    while (this.pending.length > 0) {
      if (this.inThink) {
        const lower = this.pending.toLowerCase();
        const closeIdx = lower.indexOf(CLOSE_THINK_TAG);
        if (closeIdx !== -1) {
          this.pending = this.pending.slice(closeIdx + CLOSE_THINK_TAG.length);
          this.inThink = false;
          continue;
        }
        const keep = trailingPartialTagLength(this.pending, CLOSE_THINK_TAG);
        this.pending = keep > 0 ? this.pending.slice(-keep) : '';
        break;
      } else {
        const lower = this.pending.toLowerCase();
        const openIdx = lower.indexOf(OPEN_THINK_TAG);
        if (openIdx !== -1) {
          output += this.pending.slice(0, openIdx);
          this.pending = this.pending.slice(openIdx + OPEN_THINK_TAG.length);
          this.inThink = true;
          continue;
        }
        const keep = trailingPartialTagLength(this.pending, OPEN_THINK_TAG);
        if (keep > 0) {
          output += this.pending.slice(0, this.pending.length - keep);
          this.pending = this.pending.slice(-keep);
        } else {
          output += this.pending;
          this.pending = '';
        }
        break;
      }
    }

    return output;
  }

  public flush(): string {
    if (this.inThink) {
      this.pending = '';
      return '';
    }
    const rest = this.pending;
    this.pending = '';
    return rest;
  }

  public reset(): void {
    this.inThink = false;
    this.pending = '';
  }
}

/**
 * Determines whether a text segment emitted right before an action tool call is just
 * a short transitional narration (e.g. "好的，我先读取当前页面…") rather than
 * substantive user-facing content (tables, code blocks, lists, long answers).
 */
export function isLikelyToolPreamble(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (trimmed.includes('```')) return false;
  if (/\|[^\n]+\|\s*\n\s*\|[\s:-]+\|/.test(trimmed)) return false;

  const listLines = trimmed
    .split('\n')
    .filter((line) => /^\s*(?:[-*+]|\d+[.)、])\s+\S/.test(line));
  if (listLines.length >= 2) return false;

  return trimmed.length <= 180;
}

function normalizeForComparison(text: string): string {
  return text
    .toLowerCase()
    .replace(/[`*_~#>[\]()]/g, '')
    .replace(/[\s，。！？、；：,.!?;:'"“”‘’「」【】\-—·]/g, '');
}

function normalizeDisplayText(text: string): string {
  return text
    .replace(/^\s+/, '')
    .replace(/\n{3,}/g, '\n\n');
}

interface TextSegment {
  text: string;
  isToolPreamble: boolean;
}

/**
 * Tracks streamed assistant text across multi-step tool-calling turns so that:
 * 1. Leaked `<think>...</think>` reasoning blocks are never shown to users.
 * 2. Short transitional narration before browser tool calls does not pile up or glue
 *    together into verbose walls of text once later steps produce the real response.
 * 3. Substantive multi-step content is preserved with clean paragraph breaks.
 * 4. Final text does not duplicate `OutcomeCard.summary` verbatim or leave stale
 *    "let me read the page" narration hanging beneath a completed OutcomeCard.
 */
export class AgentStreamTextTracker {
  private thinkFilter = new ThinkTagStreamFilter();
  private committedSegments: TextSegment[] = [];
  private currentText = '';
  private currentHadActionTool = false;

  public startStep(): void {
    this.flushStepIntoSegments();
    // Once a new step starts, any prior step's short pre-tool chatter is stale
    this.committedSegments = this.committedSegments.filter((seg) => !seg.isToolPreamble);
    this.thinkFilter.reset();
    this.currentText = '';
    this.currentHadActionTool = false;
  }

  public onToolCall(toolName: string): void {
    // Flush any pending non-think chars before recording tool call
    const tail = this.thinkFilter.flush();
    if (tail) {
      this.currentText += tail;
    }
    if (toolName !== 'report_outcome') {
      this.currentHadActionTool = true;
      if (isLikelyToolPreamble(this.currentText)) {
        // Suppress short transitional narration immediately once the browser tool fires
        this.currentText = '';
      }
    }
  }

  public onTextDelta(delta: string): string {
    const clean = this.thinkFilter.push(delta);
    if (clean) {
      this.currentText += clean;
    }
    return this.getDisplayContent();
  }

  public getDisplayContent(): string {
    const active = this.currentText;
    const hasActiveContent = active.trim().length > 0;

    const baseSegments = hasActiveContent
      ? this.committedSegments.filter((seg) => !seg.isToolPreamble)
      : this.committedSegments;

    const parts = baseSegments
      .map((seg) => seg.text.trim())
      .filter((t) => t.length > 0);

    if (hasActiveContent) {
      parts.push(active.replace(/^\s+/, ''));
    }

    return normalizeDisplayText(parts.join('\n\n'));
  }

  public finalize(outcome?: OutcomeVerdict): string {
    this.flushStepIntoSegments();

    // If an OutcomeCard exists, drop stale pre-tool narration segments that only
    // existed as transitional chatter before executing browser actions.
    let segments = this.committedSegments;
    if (outcome) {
      segments = segments.filter((seg) => !seg.isToolPreamble);
    } else {
      const hasNonPreamble = segments.some((seg) => !seg.isToolPreamble);
      if (hasNonPreamble) {
        segments = segments.filter((seg) => !seg.isToolPreamble);
      }
    }

    let finalText = normalizeDisplayText(
      segments
        .map((seg) => seg.text.trim())
        .filter((t) => t.length > 0)
        .join('\n\n'),
    ).trim();

    if (outcome && finalText) {
      const normContent = normalizeForComparison(finalText);
      const normSummary = normalizeForComparison(outcome.summary);
      if (normContent && normSummary && normContent === normSummary) {
        finalText = '';
      }
    }

    return finalText;
  }

  private flushStepIntoSegments(): void {
    const tail = this.thinkFilter.flush();
    if (tail) {
      this.currentText += tail;
    }
    const trimmed = this.currentText.trim();
    if (!trimmed) {
      this.currentText = '';
      return;
    }

    const isPreamble = this.currentHadActionTool && isLikelyToolPreamble(trimmed);
    if (!isPreamble) {
      // Once substantive or final non-tool text arrives, discard earlier short preambles
      this.committedSegments = this.committedSegments.filter((seg) => !seg.isToolPreamble);
    } else {
      // Keep only the latest short preamble during active execution so intermediate
      // chatter never concatenates across steps
      this.committedSegments = this.committedSegments.filter((seg) => !seg.isToolPreamble);
    }

    this.committedSegments.push({
      text: trimmed,
      isToolPreamble: isPreamble,
    });
    this.currentText = '';
  }
}
