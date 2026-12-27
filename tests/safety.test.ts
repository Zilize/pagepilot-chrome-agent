import { describe, expect, it } from 'vitest';
import type { ModelMessage } from 'ai';
import { assessToolCallRisk, checkUrlInjectable } from '../src/shared/safety';
import { compactAgentMessages } from '../src/agent/contextManager';
import type { PageSnapshot } from '../src/types/page';

const mockSnapshot: PageSnapshot = {
  snapshotId: 'snap_1',
  url: 'https://example.com/checkout',
  title: 'Checkout',
  capturedAt: Date.now(),
  scroll: {
    scrollX: 0,
    scrollY: 0,
    viewportWidth: 1280,
    viewportHeight: 800,
    scrollHeight: 1600,
    scrollPercent: 0,
    hasMoreAbove: false,
    hasMoreBelow: true,
  },
  headings: ['h1: Checkout'],
  textSummary: 'Checkout page',
  totalInteractiveFound: 4,
  truncatedElements: false,
  interactiveElements: [
    {
      id: 1,
      tag: 'input',
      type: 'search',
      text: '搜索商品',
      placeholder: '输入关键词搜索',
      inViewport: true,
      bbox: { x: 10, y: 10, width: 200, height: 32 },
    },
    {
      id: 2,
      tag: 'input',
      type: 'password',
      text: '账户密码',
      name: 'password',
      inViewport: true,
      bbox: { x: 10, y: 60, width: 200, height: 32 },
    },
    {
      id: 3,
      tag: 'button',
      type: 'submit',
      text: '确认提交订单',
      inViewport: true,
      bbox: { x: 10, y: 120, width: 120, height: 36 },
    },
    {
      id: 4,
      tag: 'a',
      text: '查看帮助文档',
      href: 'https://example.com/docs',
      inViewport: true,
      bbox: { x: 10, y: 180, width: 100, height: 24 },
    },
  ],
};

describe('checkUrlInjectable', () => {
  it('blocks chrome internal pages and webstore', () => {
    expect(checkUrlInjectable('chrome://extensions').injectable).toBe(false);
    expect(checkUrlInjectable('chrome-extension://abc/sidepanel.html').injectable).toBe(false);
    expect(checkUrlInjectable('https://chromewebstore.google.com/detail/xyz').injectable).toBe(false);
    expect(checkUrlInjectable('about:blank').injectable).toBe(false);
  });

  it('allows normal http/https pages', () => {
    expect(checkUrlInjectable('https://github.com/vercel/ai').injectable).toBe(true);
    expect(checkUrlInjectable('http://localhost:3000').injectable).toBe(true);
  });
});

describe('assessToolCallRisk', () => {
  it('allows safe browsing clicks and search typing in ask mode', () => {
    expect(
      assessToolCallRisk('click_element', { elementId: 4 }, 'ask', mockSnapshot).requiresApproval,
    ).toBe(false);
    expect(
      assessToolCallRisk(
        'type_text',
        { elementId: 1, text: 'keyboard', pressEnter: true },
        'ask',
        mockSnapshot,
      ).requiresApproval,
    ).toBe(false);
  });

  it('requires approval for password input, submit buttons, and bulk tab closing in ask mode', () => {
    expect(
      assessToolCallRisk('type_text', { elementId: 2, text: 'secret' }, 'ask', mockSnapshot)
        .requiresApproval,
    ).toBe(true);
    expect(
      assessToolCallRisk('click_element', { elementId: 3 }, 'ask', mockSnapshot).requiresApproval,
    ).toBe(true);
    expect(
      assessToolCallRisk('close_tabs', { tabIds: [1, 2, 3] }, 'ask', mockSnapshot).requiresApproval,
    ).toBe(true);
  });

  it('skips approval prompts in auto mode', () => {
    expect(
      assessToolCallRisk('click_element', { elementId: 3 }, 'auto', mockSnapshot).requiresApproval,
    ).toBe(false);
  });
});

describe('compactAgentMessages', () => {
  it('compacts stale get_page_state tool results while preserving latest 2 tool messages', () => {
    const mkToolMsg = (id: string, title: string): ModelMessage => ({
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: id,
          toolName: 'get_page_state',
          output: {
            type: 'json',
            value: { title, url: `https://example.com/${id}`, textSummary: 'x'.repeat(3000) },
          },
        },
      ],
    });

    const msgs: ModelMessage[] = [
      { role: 'user', content: 'start' },
      mkToolMsg('t1', 'Page 1'),
      mkToolMsg('t2', 'Page 2'),
      mkToolMsg('t3', 'Page 3'),
    ];

    const compacted = compactAgentMessages(msgs, 2);
    const firstTool = compacted[1] as { content: Array<{ output: { value: Record<string, unknown> } }> };
    const lastTool = compacted[3] as { content: Array<{ output: { value: Record<string, unknown> } }> };

    expect(firstTool.content[0]?.output.value.compacted).toBe(true);
    expect(lastTool.content[0]?.output.value.title).toBe('Page 3');
  });

  it('keeps latest get_page_state intact even after multiple subsequent action tool messages', () => {
    const msgs: ModelMessage[] = [
      { role: 'user', content: 'fill form' },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'snap1',
            toolName: 'get_page_state',
            output: { type: 'json', value: { title: 'Form', interactiveElements: [{ id: 1 }] } },
          },
        ],
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'act1',
            toolName: 'type_text',
            output: { type: 'json', value: { ok: true } },
          },
        ],
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'act2',
            toolName: 'select_option',
            output: { type: 'json', value: { ok: true } },
          },
        ],
      },
    ];

    const compacted = compactAgentMessages(msgs, 1);
    const snapMsg = compacted[1] as { content: Array<{ output: { value: Record<string, unknown> } }> };
    expect(snapMsg.content[0]?.output.value.title).toBe('Form');
    expect(snapMsg.content[0]?.output.value.compacted).toBeUndefined();
  });
});
