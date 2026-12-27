import { tool, type ToolSet } from 'ai';
import { z } from 'zod';
import type { AgentPlan, ExtensionSettings, OutcomeVerdict } from '../types/messages';
import type { PageSnapshot } from '../types/page';
import type { BrowserBridge } from './browserBridge';

export interface ToolRuntimeCallbacks {
  onPlanUpdate: (plan: AgentPlan) => void;
  onOutcomeReport: (outcome: OutcomeVerdict) => void;
  onOverlayStatus: (status: string) => Promise<void>;
}

function formatSnapshotForModel(snapshot: PageSnapshot) {
  return {
    snapshotId: snapshot.snapshotId,
    url: snapshot.url,
    title: snapshot.title,
    scroll: snapshot.scroll,
    headings: snapshot.headings,
    textSummary: snapshot.textSummary,
    totalInteractiveFound: snapshot.totalInteractiveFound,
    truncatedElements: snapshot.truncatedElements,
    interactiveElements: snapshot.interactiveElements.map((el) => ({
      id: el.id,
      tag: el.tag,
      ...(el.role ? { role: el.role } : {}),
      ...(el.type ? { type: el.type } : {}),
      ...(el.text ? { text: el.text } : {}),
      ...(el.ariaLabel && el.ariaLabel !== el.text ? { ariaLabel: el.ariaLabel } : {}),
      ...(el.placeholder ? { placeholder: el.placeholder } : {}),
      ...(el.name ? { name: el.name } : {}),
      ...(el.value !== undefined && el.value !== '' ? { value: el.value } : {}),
      ...(el.checked !== undefined ? { checked: el.checked } : {}),
      ...(el.disabled ? { disabled: true } : {}),
      ...(el.href ? { href: el.href } : {}),
      ...(el.options ? { options: el.options } : {}),
      inViewport: el.inViewport,
    })),
  };
}

export function describeToolCall(
  toolName: string,
  input: Record<string, unknown>,
  snapshot?: PageSnapshot | null,
): { label: string; summary: string } {
  const findElText = (id: unknown) => {
    if (typeof id !== 'number' || !snapshot) return '';
    const el = snapshot.interactiveElements.find((e) => e.id === id);
    if (!el) return '';
    const name = el.text || el.ariaLabel || el.placeholder || el.name || el.tag;
    return name ? `「${name.slice(0, 20)}」` : '';
  };
  const shortReason = (reason: unknown) => {
    if (typeof reason !== 'string') return '';
    const clean = reason.trim();
    if (!clean) return '';
    return clean.length > 22 ? `${clean.slice(0, 22)}…` : clean;
  };

  switch (toolName) {
    case 'update_plan': {
      const steps = Array.isArray(input.steps) ? input.steps.length : 0;
      return {
        label: '更新执行计划',
        summary: `${typeof input.goal === 'string' ? input.goal : '规划步骤'}（${steps} 步）`,
      };
    }
    case 'report_outcome': {
      const status =
        input.status === 'success'
          ? '已完成'
          : input.status === 'partial'
            ? '部分完成'
            : '未能完成';
      return {
        label: '核验并汇报结果',
        summary: `${status}：${typeof input.summary === 'string' ? input.summary.slice(0, 50) : ''}`,
      };
    }
    case 'get_page_state':
      return {
        label: '读取当前页面',
        summary: input.tabId ? `标签页 #${input.tabId}` : '当前活动页',
      };
    case 'capture_screenshot':
      return {
        label: '截取页面视口',
        summary: '捕获当前可见画面',
      };
    case 'find_in_page':
      return {
        label: '页内查找',
        summary: `查找「${String(input.query ?? '').slice(0, 20)}」`,
      };
    case 'click_element': {
      const elName = findElText(input.elementId);
      const reason = shortReason(input.reason);
      return {
        label: '点击元素',
        summary: elName ? `点击${elName}` : reason || `点击元素 #${String(input.elementId ?? '?')}`,
      };
    }
    case 'type_text': {
      const txt = String(input.text ?? '');
      const preview = txt.length > 20 ? `${txt.slice(0, 20)}…` : txt;
      const elName = findElText(input.elementId);
      return {
        label: '填写文本',
        summary: `${elName ? `在${elName}` : ''}输入「${preview}」${input.pressEnter ? '并回车' : ''}`,
      };
    }
    case 'select_option': {
      const elName = findElText(input.elementId);
      return {
        label: '选择下拉项',
        summary: `${elName ? `在${elName}` : ''}选择「${String(input.valueOrLabel ?? '').slice(0, 20)}」`,
      };
    }
    case 'scroll_page': {
      const dirMap: Record<string, string> = {
        down: '向下滚动',
        up: '向上滚动',
        top: '回到顶部',
        bottom: '滚到底部',
      };
      const dir = dirMap[String(input.direction ?? 'down')] || '滚动页面';
      return {
        label: '滚动页面',
        summary: input.elementId ? `${dir}（容器 [${String(input.elementId)}]）` : dir,
      };
    }
    case 'press_key':
      return {
        label: '按下按键',
        summary: `按下「${String(input.key ?? '')}」`,
      };
    case 'wait_for_page':
      return {
        label: '等待页面就绪',
        summary: input.text
          ? `等待出现文本「${String(input.text)}」`
          : input.selector
            ? `等待元素 ${String(input.selector)}`
            : `等待 ${String(input.ms ?? 1000)}ms`,
      };
    case 'navigate_to':
      return {
        label: '跳转网址',
        summary: `打开 ${String(input.url ?? '')}`,
      };
    case 'go_back':
      return { label: '后退', summary: '返回上一页' };
    case 'go_forward':
      return { label: '前进', summary: '前进到下一页' };
    case 'list_tabs':
      return { label: '查看标签页', summary: '获取已打开标签页' };
    case 'open_tab':
      return { label: '新建标签页', summary: `新建并打开 ${String(input.url ?? '空白页')}` };
    case 'switch_tab':
      return { label: '切换标签页', summary: `切换到标签页 #${String(input.tabId ?? '?')}` };
    case 'close_tabs': {
      const ids = Array.isArray(input.tabIds) ? input.tabIds : [];
      return { label: '关闭标签页', summary: `关闭 ${ids.length} 个标签页（#${ids.join(', #')}）` };
    }
    default:
      return { label: toolName, summary: JSON.stringify(input).slice(0, 80) };
  }
}

export function summarizeToolOutput(toolName: string, output: unknown): string {
  if (!output || typeof output !== 'object') {
    return typeof output === 'string' ? output.slice(0, 100) : '已完成';
  }
  const obj = output as Record<string, unknown>;
  if (typeof obj.message === 'string' && obj.message) {
    return obj.message.slice(0, 140);
  }
  if (toolName === 'get_page_state' && typeof obj.title === 'string') {
    const count = Array.isArray(obj.interactiveElements) ? obj.interactiveElements.length : 0;
    return `已读取「${obj.title}」· ${count} 个可交互元素`;
  }
  if (toolName === 'list_tabs' && Array.isArray(obj.tabs)) {
    return `共发现 ${obj.tabs.length} 个已打开的标签页`;
  }
  if (toolName === 'find_in_page' && typeof obj.totalMatches === 'number') {
    return obj.totalMatches > 0
      ? `找到 ${obj.totalMatches} 处匹配并已滚动定位`
      : '页面中未找到匹配文本';
  }
  if (toolName === 'update_plan') {
    return '计划已更新';
  }
  if (toolName === 'report_outcome') {
    return '已记录最终核验结论';
  }
  if (toolName === 'capture_screenshot') {
    return obj.ok ? '已捕获当前视口截图' : '截图失败';
  }
  return obj.ok === false ? '操作未成功' : '执行成功';
}

export function createBrowserTools(
  bridge: BrowserBridge,
  settings: ExtensionSettings,
  callbacks: ToolRuntimeCallbacks,
): ToolSet {
  // Serialize browser-mutating operations so parallel tool calls never race in DOM
  let chain: Promise<unknown> = Promise.resolve();
  const runExclusive = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.then(fn, fn);
    chain = next.catch(() => {});
    return next;
  };

  const tools: ToolSet = {
    update_plan: tool({
      description:
        '声明或更新多步浏览器任务的行动计划（建议 2~5 步，极简人话，不出现工具名或 elementId）。普通对话与单步问答无需调用。',
      inputSchema: z.object({
        goal: z.string().describe('一句话任务目标（≤ 18 字，去客套，如「筛选键盘并提交采购单」）'),
        steps: z
          .array(
            z.object({
              id: z.string().describe('步骤唯一 ID，例如 s1, s2'),
              title: z.string().describe('极简步骤名（≤ 14 字，动宾短语，不出现技术术语）'),
              status: z
                .enum(['pending', 'in_progress', 'done', 'failed', 'skipped'])
                .describe('步骤当前状态'),
              note: z.string().optional().describe('默认省略；仅在遇阻或关键结果时用 ≤ 12 字短语补充'),
            }),
          )
          .min(1)
          .max(10),
      }),
      execute: async (input) => {
        const plan: AgentPlan = {
          goal: input.goal,
          steps: input.steps,
          updatedAt: Date.now(),
        };
        callbacks.onPlanUpdate(plan);
        return { ok: true, message: `计划已更新：${input.goal}（${input.steps.length} 步）` };
      },
    }),

    report_outcome: tool({
      description:
        '在多步浏览器任务结束前，基于最终观察到的真实页面或标签页状态汇报简洁结论与核验依据。卡片内容需简短说人话，调用后无需在正文重复复述卡片内容。',
      inputSchema: z.object({
        status: z
          .enum(['success', 'partial', 'failed'])
          .describe('最终结果状态：success 完全成功 / partial 部分完成 / failed 未能完成'),
        summary: z.string().describe('一句话结果结论（≤ 35 字，直说结果，禁止客套）'),
        verification: z
          .string()
          .describe('一句话客观页面验证依据（≤ 45 字，用人话描述看到的页面变化，禁止暴露 elementId/DOM/工具名）'),
        highlights: z
          .array(z.string())
          .max(6)
          .default([])
          .describe('最多 3 条关键产出、核心数据或卡点（每条 ≤ 25 字）；纯动作任务可传 []，禁止复述点击/滚动等过程步骤'),
      }),
      execute: async (input) => {
        const verdict: OutcomeVerdict = {
          status: input.status,
          summary: input.summary,
          verification: input.verification,
          highlights: input.highlights,
          reportedAt: Date.now(),
        };
        callbacks.onOutcomeReport(verdict);
        return { ok: true, message: `已汇报最终状态（${input.status}）` };
      },
    }),

    get_page_state: tool({
      description:
        '读取当前活动标签页（或指定 tabId）的标题、URL、滚动位置、标题结构、正文摘要和带编号（id）的可交互元素列表。每次点击/输入前及页面变化后应调用以获取最新 elementId。',
      inputSchema: z.object({
        tabId: z.number().int().optional().describe('可选，指定读取的标签页 ID；默认读取当前活动页'),
        maxElements: z.number().int().min(20).max(150).optional().describe('最多返回的可交互元素数量，默认 85'),
      }),
      execute: async ({ tabId, maxElements }) =>
        runExclusive(async () => {
          await callbacks.onOverlayStatus('正在读取当前页面结构…');
          const snapshot = await bridge.getPageState({ tabId, maxElements });
          return formatSnapshotForModel(snapshot);
        }),
    }),

    find_in_page: tool({
      description:
        '在当前网页正文中搜索指定关键词，自动滚动并高亮匹配位置，返回上下文片段与附近的可交互元素编号。',
      inputSchema: z.object({
        query: z.string().min(1).describe('要查找的文本或关键词'),
        scrollToIndex: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('滚动定位到第几个匹配项（从 0 开始，默认 0）'),
      }),
      execute: async ({ query, scrollToIndex }) =>
        runExclusive(async () => {
          await callbacks.onOverlayStatus(`正在页内查找「${query.slice(0, 18)}」…`);
          return bridge.findInPage(query, scrollToIndex ?? 0, undefined, settings.showPageOverlay);
        }),
    }),

    click_element: tool({
      description:
        '点击当前页面上指定 elementId 的可交互元素（按钮、链接、复选框、标签、菜单项等）。elementId 必须来自最近一次 get_page_state 的结果。',
      inputSchema: z.object({
        elementId: z.number().int().positive().describe('目标元素的数字编号'),
        reason: z.string().optional().describe('可选，≤ 10 字极简人话短语（如「点击搜索」「提交表单」）'),
      }),
      execute: async ({ elementId, reason }) =>
        runExclusive(async () => {
          const shortStatus = reason?.trim().slice(0, 18);
          await callbacks.onOverlayStatus(shortStatus || '正在点击页面元素…');
          const res = await bridge.performPageAction({
            type: 'CLICK_ELEMENT',
            elementId,
            reason,
            showOverlay: settings.showPageOverlay,
          });
          if (res.changedUrl) {
            const active = await bridge.resolveTargetTab();
            if (active?.id !== undefined) {
              await bridge.waitForTabComplete(active.id, 8000);
            }
          }
          return res;
        }),
    }),

    type_text: tool({
      description:
        '在指定 elementId 的输入框、文本域或可编辑区域填写文本，兼容 React/Vue/原生表单。可选择是否先清空原有内容以及输入后是否按回车。',
      inputSchema: z.object({
        elementId: z.number().int().positive().describe('目标输入框的数字编号'),
        text: z.string().describe('要输入的文本内容'),
        clearFirst: z.boolean().optional().default(true).describe('输入前是否清空原内容，默认 true'),
        pressEnter: z
          .boolean()
          .optional()
          .default(false)
          .describe('输入完成后是否按 Enter 键提交/搜索，默认 false'),
        reason: z.string().optional().describe('可选，≤ 10 字极简人话短语（如「填写联系人」）'),
      }),
      execute: async ({ elementId, text, clearFirst, pressEnter, reason }) =>
        runExclusive(async () => {
          const shortStatus = reason?.trim().slice(0, 18);
          await callbacks.onOverlayStatus(shortStatus || '正在填写文本…');
          const res = await bridge.performPageAction({
            type: 'TYPE_TEXT',
            elementId,
            text,
            clearFirst,
            pressEnter,
            reason,
            showOverlay: settings.showPageOverlay,
          });
          if (pressEnter || res.changedUrl) {
            const active = await bridge.resolveTargetTab();
            if (active?.id !== undefined) {
              await bridge.waitForTabComplete(active.id, 6000);
            }
          }
          return res;
        }),
    }),

    select_option: tool({
      description: '在原生 <select> 下拉框中选择指定值或文本标签的选项。',
      inputSchema: z.object({
        elementId: z.number().int().positive().describe('下拉框元素的数字编号'),
        valueOrLabel: z.string().min(1).describe('要选择的选项 value 或可见文本'),
        reason: z.string().optional().describe('可选，≤ 10 字极简人话短语（如「选择服务等级」）'),
      }),
      execute: async ({ elementId, valueOrLabel, reason }) =>
        runExclusive(async () => {
          const shortStatus = reason?.trim().slice(0, 18);
          await callbacks.onOverlayStatus(shortStatus || `正在选择「${valueOrLabel.slice(0, 12)}」…`);
          return bridge.performPageAction({
            type: 'SELECT_OPTION',
            elementId,
            valueOrLabel,
            reason,
            showOverlay: settings.showPageOverlay,
          });
        }),
    }),

    scroll_page: tool({
      description: '滚动当前页面（或指定的滚动容器元素），以便查看更多内容或定位屏幕外元素。',
      inputSchema: z.object({
        direction: z.enum(['down', 'up', 'top', 'bottom']).describe('滚动方向'),
        amount: z.number().int().min(100).max(4000).optional().describe('滚动像素距离（可选）'),
        elementId: z.number().int().positive().optional().describe('可选，指定要滚动的内部容器编号'),
      }),
      execute: async ({ direction, amount, elementId }) =>
        runExclusive(async () => {
          await callbacks.onOverlayStatus(`正在${direction === 'down' ? '向下' : direction === 'up' ? '向上' : direction === 'top' ? '回到顶部' : '滚到底部'}滚动页面…`);
          return bridge.performPageAction({
            type: 'SCROLL_PAGE',
            direction,
            amount,
            elementId,
          });
        }),
    }),

    press_key: tool({
      description: '发送单个键盘按键事件（如 Enter、Escape、Tab、ArrowDown 等）。',
      inputSchema: z.object({
        key: z.string().min(1).describe('标准 KeyboardEvent.key，如 Enter / Escape / Tab'),
        elementId: z.number().int().positive().optional().describe('可选，先聚焦指定元素再按键'),
      }),
      execute: async ({ key, elementId }) =>
        runExclusive(async () => {
          await callbacks.onOverlayStatus(`正在按下按键「${key}」…`);
          return bridge.performPageAction({ type: 'PRESS_KEY', key, elementId });
        }),
    }),

    wait_for_page: tool({
      description: '等待页面动态内容加载完成（可指定等待出现的 CSS 选择器、文本，或短暂等待指定毫秒数）。',
      inputSchema: z.object({
        selector: z.string().optional().describe('等待出现的 CSS 选择器'),
        text: z.string().optional().describe('等待页面出现的文本'),
        ms: z.number().int().min(200).max(10000).optional().describe('最长等待毫秒数，默认 3000'),
      }),
      execute: async ({ selector, text, ms }, options) =>
        runExclusive(async () => {
          if (!selector && !text) {
            const delay = Math.min(Math.max(ms ?? 1000, 200), 8000);
            await new Promise<void>((resolve) => {
              if (options?.abortSignal?.aborted) {
                resolve();
                return;
              }
              const timer = setTimeout(() => {
                options?.abortSignal?.removeEventListener('abort', onAbort);
                resolve();
              }, delay);
              const onAbort = () => {
                clearTimeout(timer);
                resolve();
              };
              options?.abortSignal?.addEventListener('abort', onAbort, { once: true });
            });
            return { ok: true, message: `已等待 ${delay}ms。` };
          }
          await callbacks.onOverlayStatus(text ? `等待页面出现「${text}」…` : '等待页面内容加载…');
          return bridge.performPageAction({
            type: 'WAIT_FOR_PAGE',
            selector,
            text,
            timeoutMs: ms ?? 5000,
          });
        }),
    }),

    navigate_to: tool({
      description: '让当前活动标签页跳转到指定 URL，并等待加载完成。',
      inputSchema: z.object({
        url: z.string().min(1).describe('目标网页地址（可省略 https://）'),
      }),
      execute: async ({ url }) =>
        runExclusive(async () => {
          return bridge.navigateTo(url);
        }),
    }),

    go_back: tool({
      description: '在当前活动标签页执行浏览器后退操作。',
      inputSchema: z.object({}),
      execute: async () => runExclusive(() => bridge.goBack()),
    }),

    go_forward: tool({
      description: '在当前活动标签页执行浏览器前进操作。',
      inputSchema: z.object({}),
      execute: async () => runExclusive(() => bridge.goForward()),
    }),

    list_tabs: tool({
      description: '列出浏览器当前所有已打开的标签页（含 tabId、标题、URL、是否激活、是否固定）。',
      inputSchema: z.object({}),
      execute: async () =>
        runExclusive(async () => {
          const tabs = await bridge.listTabs();
          return { ok: true, count: tabs.length, tabs };
        }),
    }),

    open_tab: tool({
      description: '新建一个标签页打开指定网址，默认切换为当前活动页。',
      inputSchema: z.object({
        url: z.string().min(1).describe('要在新标签页打开的网址'),
        active: z.boolean().optional().default(true).describe('是否立即切换到新标签页，默认 true'),
      }),
      execute: async ({ url, active }) =>
        runExclusive(async () => {
          const tab = await bridge.openTab(url, active);
          return { ok: true, message: `已在新标签页 #${tab.id} 打开 ${tab.url}`, tab };
        }),
    }),

    switch_tab: tool({
      description: '切换到指定 tabId 的标签页使其成为当前活动页。',
      inputSchema: z.object({
        tabId: z.number().int().positive().describe('目标标签页 ID（来自 list_tabs）'),
      }),
      execute: async ({ tabId }) =>
        runExclusive(async () => {
          const tab = await bridge.switchTab(tabId);
          return { ok: true, message: `已切换到标签页 #${tab.id}「${tab.title}」`, tab };
        }),
    }),

    close_tabs: tool({
      description: '关闭指定的一个或多个标签页。',
      inputSchema: z.object({
        tabIds: z.array(z.number().int().positive()).min(1).describe('要关闭的标签页 ID 列表'),
      }),
      execute: async ({ tabIds }) =>
        runExclusive(async () => {
          const res = await bridge.closeTabs(tabIds);
          return {
            ok: true,
            message: `已关闭 ${res.closedCount} 个标签页（#${res.closedIds.join(', #')}）`,
            ...res,
          };
        }),
    }),
  };

  if (settings.enableVisionFallback) {
    tools.capture_screenshot = tool({
      description:
        '截取当前浏览器活动标签页的可见区域截图（JPEG），用于识别纯图标按钮、Canvas/图片图表或复杂视觉布局。仅在 DOM 文本信息不足时使用。',
      inputSchema: z.object({
        reason: z.string().optional().describe('可选，≤ 10 字简述截图原因'),
      }),
      execute: async () =>
        runExclusive(async () => {
          await callbacks.onOverlayStatus('正在截取当前页面视口…');
          const dataUrl = await bridge.captureVisibleScreenshot();
          const base64 = dataUrl.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
          return { ok: true, mediaType: 'image/jpeg', base64 };
        }),
      toModelOutput: ({ output }) => {
        if (!output?.ok || !output.base64) {
          return { type: 'text', value: '未能获取页面截图。' };
        }
        return {
          type: 'content',
          value: [
            {
              type: 'text',
              text: '以下为当前浏览器活动标签页的可见区域截图，请直接通过视觉观察图中的文字、数值、图表与核验码：',
            },
            {
              type: 'file',
              data: { type: 'data', data: output.base64 },
              mediaType: 'image/jpeg',
            },
          ],
        };
      },
    });
  }

  return tools;
}
