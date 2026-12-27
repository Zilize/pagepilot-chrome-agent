import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ElementRegistry, extractPageSnapshot } from '../src/content/domExtractor';
import {
  clickElementById,
  findTextInPage,
  highlightElementById,
  selectOptionById,
  typeTextById,
} from '../src/content/domExecutor';

function mockRect(el: Element, top: number, left = 20, width = 160, height = 36) {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    x: left,
    y: top,
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    toJSON: () => ({}),
  } as DOMRect);
}

describe('DOM Extractor & Executor', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <main>
        <h1>产品反馈表单</h1>
        <p>请填写以下信息以便我们跟进您的需求，定价方案包含基础版与专业版。</p>
        <form id="demo-form">
          <label for="name-input">姓名</label>
          <input id="name-input" name="username" type="text" placeholder="请输入姓名" />

          <label for="plan-select">套餐类型</label>
          <select id="plan-select" name="plan">
            <option value="free">基础版</option>
            <option value="pro">专业版</option>
          </select>

          <button id="submit-btn" type="button">保存草稿</button>
          <button id="hidden-btn" style="display: none;">隐藏按钮</button>
        </form>
      </main>
    `;

    const all = document.querySelectorAll('main, h1, p, form, label, input, select, button');
    let y = 20;
    all.forEach((el) => {
      if ((el as HTMLElement).id === 'hidden-btn') {
        mockRect(el, 0, 0, 0, 0);
      } else {
        mockRect(el, y, 20, 200, 32);
        y += 42;
      }
      if (!('scrollIntoView' in el)) {
        (el as HTMLElement).scrollIntoView = vi.fn();
      } else {
        vi.spyOn(el as HTMLElement, 'scrollIntoView').mockImplementation(() => {});
      }
    });
  });

  it('extracts visible interactive elements with sequential IDs and skips hidden ones', () => {
    const registry = new ElementRegistry();
    const snapshot = extractPageSnapshot({ registry });

    expect(snapshot.headings).toContain('h1: 产品反馈表单');
    expect(snapshot.textSummary).toContain('定价方案');
    expect(snapshot.interactiveElements.map((e) => e.text)).toEqual([
      '姓名',
      '套餐类型',
      '保存草稿',
    ]);
    expect(snapshot.interactiveElements.map((e) => e.id)).toEqual([1, 2, 3]);
  });

  it('executes typing, select option, click, and in-page text search accurately', async () => {
    const registry = new ElementRegistry();
    const snapshot = extractPageSnapshot({ registry });

    const nameId = snapshot.interactiveElements.find((e) => e.name === 'username')!.id;
    const selectId = snapshot.interactiveElements.find((e) => e.name === 'plan')!.id;
    const btnId = snapshot.interactiveElements.find((e) => e.text === '保存草稿')!.id;

    let clicked = false;
    document.getElementById('submit-btn')!.addEventListener('click', () => {
      clicked = true;
    });

    const typeRes = await typeTextById(nameId, '张伟', { clearFirst: true }, { registry, showOverlay: false });
    expect(typeRes.ok).toBe(true);
    expect((document.getElementById('name-input') as HTMLInputElement).value).toBe('张伟');

    const selRes = await selectOptionById(selectId, '专业版', undefined, { registry, showOverlay: false });
    expect(selRes.ok).toBe(true);
    expect((document.getElementById('plan-select') as HTMLSelectElement).value).toBe('pro');

    const clickRes = await clickElementById(btnId, '保存', { registry, showOverlay: false });
    expect(clickRes.ok).toBe(true);
    expect(clicked).toBe(true);

    const found = findTextInPage('定价方案', 0, { registry, showOverlay: false });
    expect(found.totalMatches).toBe(1);
    expect(found.scrolledToFirst).toBe(true);
  });

  it('returns clear error when elementId is stale or detached', async () => {
    const registry = new ElementRegistry();
    extractPageSnapshot({ registry });
    document.getElementById('submit-btn')!.remove();

    const res = await clickElementById(3, undefined, { registry, showOverlay: false });
    expect(res.ok).toBe(false);
    expect(res.message).toContain('get_page_state');
  });

  it('extracts interactive elements inside open Shadow DOM and types into contenteditable', async () => {
    const host = document.createElement('div');
    mockRect(host, 260, 20, 240, 80);
    const shadow = host.attachShadow({ mode: 'open' });
    const shadowBtn = document.createElement('button');
    shadowBtn.textContent = '影子节点按钮';
    mockRect(shadowBtn, 270, 24, 140, 32);
    vi.spyOn(shadowBtn, 'scrollIntoView').mockImplementation(() => {});
    shadow.appendChild(shadowBtn);

    const richEditor = document.createElement('div');
    richEditor.setAttribute('contenteditable', 'true');
    richEditor.setAttribute('aria-label', '富文本备注');
    mockRect(richEditor, 320, 20, 240, 48);
    vi.spyOn(richEditor, 'scrollIntoView').mockImplementation(() => {});

    document.body.appendChild(host);
    document.body.appendChild(richEditor);

    const registry = new ElementRegistry();
    const snapshot = extractPageSnapshot({ registry });

    const shadowItem = snapshot.interactiveElements.find((e) => e.text === '影子节点按钮');
    const richItem = snapshot.interactiveElements.find((e) => e.ariaLabel === '富文本备注');
    expect(shadowItem).toBeDefined();
    expect(richItem).toBeDefined();

    let shadowClicked = false;
    shadowBtn.addEventListener('click', () => {
      shadowClicked = true;
    });
    const clickRes = await clickElementById(shadowItem!.id, '点击影子节点', {
      registry,
      showOverlay: false,
    });
    expect(clickRes.ok).toBe(true);
    expect(shadowClicked).toBe(true);

    const richRes = await typeTextById(
      richItem!.id,
      '请优先安排加急发货',
      { clearFirst: true },
      { registry, showOverlay: false },
    );
    expect(richRes.ok).toBe(true);
    expect(richEditor.textContent).toBe('请优先安排加急发货');

    const hiRes = await highlightElementById(shadowItem!.id, '等待确认', true, {
      registry,
      showOverlay: false,
    });
    expect(hiRes.ok).toBe(true);
  });
});
