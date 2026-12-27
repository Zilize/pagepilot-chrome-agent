import { describe, expect, it } from 'vitest';
import {
  AgentStreamTextTracker,
  ThinkTagStreamFilter,
  isLikelyToolPreamble,
} from '../src/agent/responseFormatter';
import { buildSystemPrompt } from '../src/agent/systemPrompt';
import { describeToolCall } from '../src/agent/tools';
import type { OutcomeVerdict } from '../src/types/messages';
import type { PageSnapshot } from '../src/types/page';

describe('ThinkTagStreamFilter', () => {
  it('strips <think>...</think> blocks across chunk boundaries', () => {
    const filter = new ThinkTagStreamFilter();
    const out = [
      filter.push('好的<thi'),
      filter.push('nk>先分析一下 DOM elementId=3，决定点击搜索'),
      filter.push('</thi'),
      filter.push('nk>已完成筛选。'),
      filter.flush(),
    ].join('');
    expect(out).toBe('好的已完成筛选。');
  });

  it('preserves normal angle brackets and comparisons', () => {
    const filter = new ThinkTagStreamFilter();
    const out = [
      filter.push('价格 < 500 元，包含 <select> 下拉项'),
      filter.flush(),
    ].join('');
    expect(out).toBe('价格 < 500 元，包含 <select> 下拉项');
  });

  it('does not leak unclosed <think> content on flush', () => {
    const filter = new ThinkTagStreamFilter();
    const out = [filter.push('<think>未闭合的内部思考'), filter.flush()].join('');
    expect(out).toBe('');
  });
});

describe('AgentStreamTextTracker', () => {
  const sampleOutcome: OutcomeVerdict = {
    status: 'success',
    summary: '已提交采购单，回执单号 #ORD-2026。',
    verification: '页面已显示提交成功与单号 #ORD-2026。',
    highlights: ['设备：KeyPro 87', '联系人：林明'],
    reportedAt: Date.now(),
  };

  it('replaces verbose DeepSeek pre-tool chatter once the final response arrives', () => {
    const tracker = new AgentStreamTextTracker();

    tracker.startStep();
    tracker.onTextDelta('好的，我先为您读取当前页面的结构和可交互元素。');
    tracker.onToolCall('get_page_state');
    expect(tracker.getDisplayContent()).toBe('');

    tracker.startStep();
    tracker.onTextDelta('我已经看到搜索框了，接下来帮您填写机械键盘并点击搜索。');
    tracker.onToolCall('type_text');
    expect(tracker.getDisplayContent()).toBe('');

    tracker.startStep();
    tracker.onToolCall('report_outcome');

    tracker.startStep();
    const live = tracker.onTextDelta('采购单已提交，单号 #ORD-2026。');
    expect(live).toBe('采购单已提交，单号 #ORD-2026。');
    expect(tracker.finalize(sampleOutcome)).toBe('采购单已提交，单号 #ORD-2026。');
  });

  it('drops stale pre-tool narration if model finishes right after report_outcome', () => {
    const tracker = new AgentStreamTextTracker();

    tracker.startStep();
    tracker.onTextDelta('好的，我先查看页面元素。');
    tracker.onToolCall('get_page_state');

    tracker.startStep();
    tracker.onToolCall('report_outcome');

    expect(tracker.finalize(sampleOutcome)).toBe('');
  });

  it('deduplicates final text that repeats OutcomeCard.summary verbatim', () => {
    const tracker = new AgentStreamTextTracker();

    tracker.startStep();
    tracker.onToolCall('report_outcome');

    tracker.startStep();
    tracker.onTextDelta('已提交采购单，回执单号 #ORD-2026');

    expect(tracker.finalize(sampleOutcome)).toBe('');
  });

  it('preserves substantive multi-line list content emitted before a tool call with clean spacing', () => {
    const tracker = new AgentStreamTextTracker();
    const substantive = '当前页面包含以下关键配置：\n- 键盘：KeyPro 87（¥699）\n- 鼠标：AeroMouse Pro（¥399）';
    expect(isLikelyToolPreamble(substantive)).toBe(false);

    tracker.startStep();
    tracker.onTextDelta(substantive);
    tracker.onToolCall('scroll_page');

    tracker.startStep();
    tracker.onTextDelta('底部表单已定位完毕。');

    expect(tracker.finalize()).toBe(`${substantive}\n\n底部表单已定位完毕。`);
  });

  it('keeps normal conversational replies completely intact', () => {
    const tracker = new AgentStreamTextTracker();
    tracker.startStep();
    tracker.onTextDelta('<think>用户只是在打招呼</think>');
    const live = tracker.onTextDelta('你好，我是 PagePilot。');
    expect(live).toBe('你好，我是 PagePilot。');
    expect(tracker.finalize()).toBe('你好，我是 PagePilot。');
  });
});

describe('buildSystemPrompt & describeToolCall style guidance', () => {
  it('enforces concise silent execution, anti-duplication, and no internal jargon', () => {
    const prompt = buildSystemPrompt({
      activeTab: {
        id: 1,
        title: 'NovaGear',
        url: 'https://example.com',
        injectable: true,
      },
      approvalMode: 'ask',
      enableVisionFallback: false,
    });

    expect(prompt).toContain('静音执行');
    expect(prompt).toContain('严禁与界面卡片重复');
    expect(prompt).toContain('说人话，隐藏技术实现');
    expect(prompt).toContain('禁止客服开场白与收尾废话');
  });

  it('formats click and type tool summaries concisely without raw elementId brackets when named', () => {
    const snap: PageSnapshot = {
      snapshotId: 's1',
      url: 'https://example.com',
      title: 'Shop',
      capturedAt: Date.now(),
      scroll: {
        scrollX: 0,
        scrollY: 0,
        viewportWidth: 1280,
        viewportHeight: 800,
        scrollHeight: 800,
        scrollPercent: 0,
        hasMoreAbove: false,
        hasMoreBelow: false,
      },
      headings: [],
      textSummary: '',
      totalInteractiveFound: 2,
      truncatedElements: false,
      interactiveElements: [
        {
          id: 5,
          tag: 'button',
          text: '搜索',
          inViewport: true,
          bbox: { x: 0, y: 0, width: 60, height: 30 },
        },
        {
          id: 6,
          tag: 'input',
          text: '',
          placeholder: '采购联系人',
          inViewport: true,
          bbox: { x: 0, y: 40, width: 200, height: 30 },
        },
      ],
    };

    expect(
      describeToolCall('click_element', { elementId: 5, reason: '点击搜索按钮以筛选商品' }, snap)
        .summary,
    ).toBe('点击「搜索」');
    expect(
      describeToolCall('type_text', { elementId: 6, text: '林明' }, snap).summary,
    ).toBe('在「采购联系人」输入「林明」');
  });
});
