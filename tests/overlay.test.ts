import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelMessage } from 'ai';
import { PageOverlay } from '../src/content/overlay';
import { repairInterruptedModelMessages } from '../src/agent/contextManager';

describe('PageOverlay Strategy A Shield & Virtual Agent Cursor', () => {
  let overlay: PageOverlay;

  beforeEach(() => {
    document.body.innerHTML = '<button id="page-btn" type="button">页面按钮</button>';
    document.querySelectorAll('[data-pagepilot-overlay="true"]').forEach((n) => n.remove());
    overlay = new PageOverlay();
  });

  it('locks input shield in running mode, shows hint on shield click, and unlocks on human_takeover', () => {
    const onRequestTakeover = vi.fn();
    const onResumeTakeover = vi.fn();
    const onStopRun = vi.fn();
    overlay.setActionCallbacks({ onRequestTakeover, onResumeTakeover, onStopRun });

    overlay.syncControlMode({
      mode: 'running',
      locked: true,
      status: '正在点击搜索按钮',
      showOverlay: true,
    });

    expect(overlay.isLocked()).toBe(true);
    expect(overlay.getMode()).toBe('running');

    const host = document.querySelector<HTMLDivElement>('[data-pagepilot-overlay="true"]');
    expect(host).not.toBeNull();
    const shadow = host!.shadowRoot!;
    const frame = shadow.querySelector<HTMLDivElement>('.pp-frame')!;
    const shield = shadow.querySelector<HTMLDivElement>('[data-pp-shield="true"]')!;
    const hint = shadow.querySelector<HTMLDivElement>('.pp-hint')!;
    const takeoverBtn = shadow.querySelector<HTMLButtonElement>('[data-pp-action="takeover"]')!;
    const resumeBtn = shadow.querySelector<HTMLButtonElement>('[data-pp-action="resume"]')!;

    expect(frame.classList.contains('mode-running')).toBe(true);
    expect(frame.classList.contains('mode-approval')).toBe(false);
    const styleText = shadow.querySelector('style')?.textContent || '';
    expect(styleText).toContain('radial-gradient(ellipse farthest-corner at 50% 50%');
    expect(styleText).toContain('clamp(268px, 37vh, 420px)');
    expect(shield.classList.contains('locked')).toBe(true);
    expect(takeoverBtn.classList.contains('hidden')).toBe(false);
    expect(resumeBtn.classList.contains('hidden')).toBe(true);

    // Clicking the shield blocks propagation and displays the takeover hint
    shield.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(hint.classList.contains('visible')).toBe(true);

    // Clicking in-page "接管" triggers takeover callback
    takeoverBtn.click();
    expect(onRequestTakeover).toHaveBeenCalledTimes(1);

    // Transitioning to human_takeover removes the shield lock and exposes "交还并继续"
    overlay.syncControlMode({
      mode: 'human_takeover',
      locked: false,
      status: '手动接管中',
      showOverlay: true,
    });

    expect(overlay.isLocked()).toBe(false);
    expect(frame.classList.contains('mode-running')).toBe(false);
    expect(frame.classList.contains('mode-approval')).toBe(false);
    expect(shield.classList.contains('locked')).toBe(false);
    expect(takeoverBtn.classList.contains('hidden')).toBe(true);
    expect(resumeBtn.classList.contains('hidden')).toBe(false);

    resumeBtn.click();
    expect(onResumeTakeover).toHaveBeenCalledTimes(1);

    const stopBtn = shadow.querySelector<HTMLButtonElement>('[data-pp-action="stop"]')!;
    stopBtn.click();
    expect(onStopRun).toHaveBeenCalledTimes(1);
  });

  it('smoothly moves the virtual agent cursor, spawns click ripple, hides for screenshots, and unlocks on emergencyUnlock', async () => {
    overlay.syncControlMode({
      mode: 'running',
      locked: true,
      status: '正在执行点击',
      showOverlay: true,
    });

    await overlay.moveCursorToPoint(320, 240, { action: 'click', immediate: true });
    const pos = overlay.getCursorPosition();
    expect(pos.visible).toBe(true);
    expect(pos.x).toBe(320);
    expect(pos.y).toBe(240);

    const host = document.querySelector<HTMLDivElement>('[data-pagepilot-overlay="true"]')!;
    const shadow = host.shadowRoot!;
    const cursor = shadow.querySelector<HTMLDivElement>('[data-pp-cursor="true"]')!;
    expect(cursor.classList.contains('visible')).toBe(true);
    expect(cursor.style.transform).toContain('320px, 240px');

    await overlay.playClickEffect(320, 240);
    expect(shadow.querySelectorAll('.pp-ripple').length).toBeGreaterThanOrEqual(1);

    // Hide cleanly for screenshot capture and restore
    overlay.setScreenshotHidden(true);
    expect(host.style.visibility).toBe('hidden');
    overlay.setScreenshotHidden(false);
    expect(host.style.visibility).toBe('visible');

    // Emergency fail-safe unlock (e.g. background worker disconnected)
    overlay.emergencyUnlock();
    expect(overlay.isLocked()).toBe(false);
    expect(overlay.getMode()).toBe('idle');
    expect(overlay.getCursorPosition().visible).toBe(false);
  });
});

describe('repairInterruptedModelMessages', () => {
  it('synthesizes a tool-result for dangling assistant tool-calls after mid-stream takeover abort', () => {
    const messages: ModelMessage[] = [
      { role: 'user', content: '帮我提交表单' },
      {
        role: 'assistant',
        content: [
          {
            type: 'tool-call',
            toolCallId: 'call_done',
            toolName: 'get_page_state',
            input: {},
          },
        ],
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'call_done',
            toolName: 'get_page_state',
            output: { type: 'json', value: { title: 'Demo' } },
          },
        ],
      },
      {
        role: 'assistant',
        content: [
          {
            type: 'tool-call',
            toolCallId: 'call_aborted',
            toolName: 'click_element',
            input: { elementId: 5 },
          },
        ],
      },
    ];

    const repaired = repairInterruptedModelMessages(messages);
    expect(repaired.length).toBe(5);
    const tail = repaired[4]!;
    expect(tail.role).toBe('tool');
    expect(Array.isArray(tail.content)).toBe(true);
    if (Array.isArray(tail.content)) {
      const part = tail.content[0] as { type: string; toolCallId: string; toolName: string };
      expect(part.type).toBe('tool-result');
      expect(part.toolCallId).toBe('call_aborted');
      expect(part.toolName).toBe('click_element');
    }
  });
});
