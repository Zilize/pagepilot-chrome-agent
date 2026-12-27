import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { chromium } from 'playwright-core';

const LOCAL_EXTENSION_PATH = path.resolve('.output', 'chrome-mv3');
const EXTENSION_PATH = fs.existsSync(LOCAL_EXTENSION_PATH)
  ? LOCAL_EXTENSION_PATH
  : path.resolve('..', 'chrome-browser-agent', '.output', 'chrome-mv3');
const SCREENSHOT_DIR = path.resolve('.e2e-artifacts');
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

// 1. Real interactive multi-step test web app (search, filter, scroll, form, submit)
function createTestWebApp() {
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>NovaGear 硬件商店 — 真实交互测试页</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; margin: 0; background: #f8fafc; color: #0f172a; }
    header { background: #0f172a; color: #fff; padding: 18px 28px; display: flex; justify-content: space-between; align-items: center; }
    main { max-width: 900px; margin: 24px auto; padding: 0 20px 80px; }
    .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; margin-bottom: 20px; }
    .search-row { display: flex; gap: 10px; }
    input, select { padding: 9px 12px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 14px; }
    button { padding: 9px 16px; border-radius: 8px; border: none; background: #2563eb; color: #fff; font-weight: 600; cursor: pointer; }
    .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 14px; margin-top: 16px; }
    .product { border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px; }
    .product.selected { border-color: #2563eb; background: #eff6ff; }
    .spacer { height: 560px; display: flex; align-items: center; justify-content: center; color: #94a3b8; border: 1px dashed #cbd5e1; border-radius: 12px; margin-bottom: 20px; }
    #order-result { margin-top: 16px; padding: 14px; border-radius: 10px; background: #ecfdf5; border: 1px solid #6ee7b7; color: #065f46; display: none; font-weight: 600; }
  </style>
</head>
<body>
  <header>
    <div><strong>NovaGear</strong> 智能外设采购平台</div>
    <span id="status-pill">在线库存充足</span>
  </header>
  <main>
    <section class="card">
      <h1>企业采购目录</h1>
      <p>搜索设备、选择型号并填写下方采购询价单。</p>
      <div class="search-row">
        <input id="search-input" type="search" placeholder="输入产品关键词搜索，例如 机械键盘" style="flex:1" />
        <button id="search-btn" type="button">搜索</button>
      </div>
      <div id="product-list" class="grid"></div>
    </section>

    <div class="spacer">向下滚动查看企业采购询价单</div>

    <section class="card">
      <h2>提交采购询价单</h2>
      <p id="selected-summary">当前未选择设备</p>
      <form id="inquiry-form" style="display:grid; gap:12px; max-width:460px;">
        <div>
          <label for="buyer-name">采购联系人</label><br/>
          <input id="buyer-name" name="buyerName" type="text" placeholder="请输入联系人姓名" style="width:100%" />
        </div>
        <div>
          <label for="tier-select">服务等级</label><br/>
          <select id="tier-select" name="tier" style="width:100%">
            <option value="standard">标准质保（1年）</option>
            <option value="enterprise">企业尊享（3年上门）</option>
          </select>
        </div>
        <div>
          <button id="submit-order-btn" type="submit">提交采购单</button>
        </div>
      </form>
      <div id="order-result"></div>
    </section>

    <section class="card">
      <h2>二、基于 Port 的流式事件协议与中断控制</h2>
      <pre id="code-sample">export async function runAgentTask(port) { return keepAlive(port, 20000); }</pre>
      <div style="display:flex;align-items:center;gap:12px;margin-top:10px;">
        <button id="copy-code-btn" type="button">复制代码</button>
        <span id="copy-status">未复制</span>
      </div>
    </section>

    <section class="card" id="canvas-benchmark">
      <h2>三、纯 Canvas 视觉基准图（DOM_TEXT: NONE）</h2>
      <canvas id="benchmark-canvas" width="640" height="220" style="width:100%;max-width:640px;border:1px solid #cbd5e1;border-radius:8px;display:block;"></canvas>
    </section>
  </main>
  <script>
    const PRODUCTS = [
      { id: 'kb-1', name: 'KeyPro 87 静音机械键盘', price: '¥699', tag: '机械键盘' },
      { id: 'ms-1', name: 'AeroMouse Pro 无线鼠标', price: '¥399', tag: '鼠标' },
      { id: 'mn-1', name: 'UltraView 27 4K 显示器', price: '¥2499', tag: '显示器' },
    ];
    let selectedProduct = null;

    function renderProducts(filter = '') {
      const list = document.getElementById('product-list');
      const f = filter.trim().toLowerCase();
      const items = PRODUCTS.filter(p => !f || p.name.toLowerCase().includes(f) || p.tag.toLowerCase().includes(f));
      list.innerHTML = items.map(p => \`
        <div class="product \${selectedProduct === p.name ? 'selected' : ''}">
          <h3>\${p.name}</h3>
          <p>价格：\${p.price}</p>
          <button type="button" data-select="\${p.name}">选择此设备</button>
        </div>
      \`).join('') || '<p>未找到匹配设备</p>';

      list.querySelectorAll('button[data-select]').forEach(btn => {
        btn.addEventListener('click', () => {
          selectedProduct = btn.getAttribute('data-select');
          document.getElementById('selected-summary').textContent = '已选择设备：' + selectedProduct;
          renderProducts(document.getElementById('search-input').value);
        });
      });
    }

    document.getElementById('search-btn').addEventListener('click', () => {
      renderProducts(document.getElementById('search-input').value);
    });

    document.getElementById('inquiry-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = document.getElementById('buyer-name').value;
      const tier = document.getElementById('tier-select').value;
      const res = document.getElementById('order-result');
      res.style.display = 'block';
      res.textContent = \`提交成功！单号 #ORD-2026 | 设备：\${selectedProduct || '未选'} | 联系人：\${name} | 等级：\${tier}\`;
    });

    document.getElementById('copy-code-btn').addEventListener('click', async () => {
      const status = document.getElementById('copy-status');
      const code = document.getElementById('code-sample').textContent || '';
      try {
        await navigator.clipboard.writeText(code);
        status.textContent = '已复制代码';
      } catch (err) {
        status.textContent = '复制失败，请检查浏览器剪贴板权限';
      }
    });

    renderProducts();

    // Draw pure-pixel Canvas chart with zero DOM text
    (function drawCanvasChart() {
      const canvas = document.getElementById('benchmark-canvas');
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText('Agent Success Rate Benchmark', 20, 32);
      ctx.fillStyle = '#2563eb';
      ctx.fillText('CODE: VIS-8492', 480, 32);
      ctx.fillStyle = '#16a34a';
      ctx.fillRect(20, 60, 460, 34);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText('PagePilot-Pro  94.2%  (3.1 steps)', 32, 82);
    })();
  </script>
</body>
</html>`;

  const server = http.createServer((req, res) => {
    if (req.url === '/about') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><head><title>NovaGear 关于我们</title></head><body><h1>关于 NovaGear</h1><p>企业级外设采购服务。</p></body></html>');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

// 2. Deterministic OpenAI-compatible SSE streaming server exercising real Vercel AI SDK v7 client
function createMockOpenAIServer(appUrl) {
  let sawIncludeUsage = false;
  let expectedAudit = { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, cacheReadTokens: 0 };

  function buildStreamUsage(promptTokens, completionTokens, cachedTokens = 0) {
    expectedAudit.calls += 1;
    expectedAudit.inputTokens += promptTokens;
    expectedAudit.outputTokens += completionTokens;
    expectedAudit.totalTokens += promptTokens + completionTokens;
    expectedAudit.cacheReadTokens += cachedTokens;
    return {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens,
      prompt_tokens_details: { cached_tokens: cachedTokens },
    };
  }

  function sendSSEText(res, text, usage = buildStreamUsage(180, 45, 60)) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Access-Control-Allow-Origin': '*',
    });
    const id = 'chatcmpl-' + Date.now();
    const chunks = [text.slice(0, Math.ceil(text.length / 2)), text.slice(Math.ceil(text.length / 2))];
    for (const c of chunks) {
      if (!c) continue;
      res.write(`data: ${JSON.stringify({
        id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: 'mock-gpt',
        choices: [{ index: 0, delta: { role: 'assistant', content: c }, finish_reason: null }],
      })}\n\n`);
    }
    res.write(`data: ${JSON.stringify({
      id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: 'mock-gpt',
      choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
    })}\n\n`);
    res.write(`data: ${JSON.stringify({
      id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: 'mock-gpt',
      choices: [],
      usage,
    })}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
  }

  function sendSSEToolCalls(res, toolCalls, preambleText = '', usage = buildStreamUsage(320, 64, 120)) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Access-Control-Allow-Origin': '*',
    });
    const id = 'chatcmpl-' + Date.now();
    if (preambleText) {
      res.write(`data: ${JSON.stringify({
        id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: 'mock-gpt',
        choices: [{ index: 0, delta: { role: 'assistant', content: preambleText }, finish_reason: null }],
      })}\n\n`);
    }
    toolCalls.forEach((tc, index) => {
      res.write(`data: ${JSON.stringify({
        id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: 'mock-gpt',
        choices: [{
          index: 0,
          delta: {
            role: 'assistant',
            tool_calls: [{
              index,
              id: tc.id,
              type: 'function',
              function: { name: tc.name, arguments: JSON.stringify(tc.args) },
            }],
          },
          finish_reason: null,
        }],
      })}\n\n`);
    });
    res.write(`data: ${JSON.stringify({
      id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: 'mock-gpt',
      choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
    })}\n\n`);
    res.write(`data: ${JSON.stringify({
      id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: 'mock-gpt',
      choices: [],
      usage,
    })}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
  }

  let taskStep = 0;
  let tabStep = 0;
  let takeoverStep = 0;
  let visionAudit = null;

  const server = http.createServer((req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': '*',
        'Access-Control-Allow-Methods': '*',
      });
      res.end();
      return;
    }

    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const payload = JSON.parse(body || '{}');
      const messages = payload.messages || [];
      if (payload.stream && payload.stream_options?.include_usage === true) {
        sawIncludeUsage = true;
      }

      // Non-streaming connection test
      if (!payload.stream) {
        if (payload.model === 'blocked-model-test') {
          res.writeHead(403, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
          res.end(JSON.stringify({
            error: { message: 'Model blocked by guardrail: 1 endpoint excluded' },
          }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        expectedAudit.calls += 1;
        expectedAudit.inputTokens += 5;
        expectedAudit.outputTokens += 2;
        expectedAudit.totalTokens += 7;
        res.end(JSON.stringify({
          id: 'chatcmpl-test',
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: 'mock-gpt',
          choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
        }));
        return;
      }

      const lastUser = [...messages].reverse().find((m) => m.role === 'user');
      const userText = typeof lastUser?.content === 'string' ? lastUser.content : JSON.stringify(lastUser?.content || '');
      const allUserText = messages
        .filter((m) => m.role === 'user')
        .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content || '')))
        .join('\n');
      const toolResults = messages.filter((m) => m.role === 'tool');

      // Find latest get_page_state snapshot from tool results
      let latestSnapshot = null;
      for (const m of [...toolResults].reverse()) {
        try {
          const parsed = typeof m.content === 'string' ? JSON.parse(m.content) : m.content;
          if (parsed && Array.isArray(parsed.interactiveElements)) {
            latestSnapshot = parsed;
            break;
          }
        } catch {}
      }

      // Scenario 1: Basic conversational chat
      if (userText.includes('你好，请简单介绍')) {
        sendSSEText(res, '你好！我是 **PagePilot**，可以陪你日常对话，也能理解当前网页并替你完成查找、滚动、点击、填表和标签页管理等连续操作。');
        return;
      }

      // Scenario 7: Pure Canvas chart multimodal screenshot promotion verification
      if (allUserText.includes('纯 Canvas 视觉基准图')) {
        const shotToolIdx = messages.findIndex(
          (m) => m.role === 'tool' && m.tool_call_id === 'vis_shot_1',
        );
        if (shotToolIdx === -1) {
          sendSSEToolCalls(res, [
            {
              id: 'vis_shot_1',
              name: 'capture_screenshot',
              args: { reason: '查看 Canvas 基准图' },
            },
          ]);
          return;
        }
        const toolContent = String(messages[shotToolIdx]?.content || '');
        const nextUserMsg = messages[shotToolIdx + 1];
        const nextParts = Array.isArray(nextUserMsg?.content) ? nextUserMsg.content : [];
        const imgPart = nextParts.find(
          (p) => p && p.type === 'image_url' && typeof p.image_url?.url === 'string',
        );
        const dataUrl = imgPart?.image_url?.url || '';
        const base64Body = dataUrl.startsWith('data:image/jpeg;base64,')
          ? dataUrl.slice('data:image/jpeg;base64,'.length)
          : '';
        const rawBuf = base64Body ? Buffer.from(base64Body, 'base64') : Buffer.alloc(0);
        const jpegMagicValid =
          rawBuf.length > 3 && rawBuf[0] === 0xff && rawBuf[1] === 0xd8 && rawBuf[2] === 0xff;
        visionAudit = {
          toolHadRawBase64: toolContent.includes('/9j/') || toolContent.length > 500,
          promotedUserRole: nextUserMsg?.role === 'user',
          promotedUserHadImageUrl: Boolean(imgPart),
          jpegMagicValid,
          jpegBytes: rawBuf.length,
          toolContentPreview: toolContent.slice(0, 260),
          nextMsgRole: nextUserMsg?.role ?? null,
        };
        sendSSEText(
          res,
          '已通过多模态截图读取 Canvas 图表：最高成功率模型为 PagePilot-Pro（94.2%，平均 3.1 步），视觉核验码 VIS-8492。',
        );
        return;
      }

      // Scenario 6: Unfocused webpage "复制代码" button (navigator.clipboard.writeText fallback bridge)
      if (userText.includes('测试点击复制代码按钮')) {
        if (toolResults.length === 0) {
          sendSSEToolCalls(res, [{ id: 'clip_read_1', name: 'get_page_state', args: {} }]);
          return;
        }
        if (toolResults.length === 1) {
          const copyBtn = latestSnapshot?.interactiveElements?.find((e) => e.text.includes('复制代码'));
          sendSSEToolCalls(res, [{
            id: 'clip_click_1',
            name: 'click_element',
            args: { elementId: copyBtn.id, reason: '点击复制代码' },
          }]);
          return;
        }
        sendSSEText(res, '已成功点击「复制代码」并将代码写入系统剪贴板。');
        return;
      }

      // Scenario 4: Strategy A Input Shield + Virtual Cursor + Human Takeover + Re-observe
      if (userText.includes('测试人工接管与虚拟光标') || userText.includes('用户刚刚手动接管')) {
        if (userText.includes('用户刚刚手动接管')) {
          // Find if a fresh get_page_state occurred AFTER the takeover system notice
          const lastUserIdx = [...messages].map((m) => m.role).lastIndexOf('user');
          const postTakeoverTools = messages.slice(lastUserIdx + 1).filter((m) => m.role === 'tool');
          if (postTakeoverTools.length === 0) {
            sendSSEToolCalls(res, [{ id: 'tk_read_after', name: 'get_page_state', args: {} }]);
            return;
          }
          const buyerAfter = latestSnapshot?.interactiveElements?.find((e) => e.name === 'buyerName')?.value || '';
          sendSSEText(res, `已重新读取页面并确认你手动修改后的联系人姓名为：**${buyerAfter}**，人工接管与重新观测闭环正常。`);
          return;
        }
        takeoverStep += 1;
        if (takeoverStep === 1) {
          sendSSEToolCalls(res, [{ id: 'tk_read_1', name: 'get_page_state', args: {} }]);
          return;
        }
        if (takeoverStep === 2) {
          const buyerInput = latestSnapshot?.interactiveElements?.find((e) => e.name === 'buyerName');
          sendSSEToolCalls(res, [{
            id: 'tk_type_1',
            name: 'type_text',
            args: { elementId: buyerInput.id, text: '自动填写初稿', clearFirst: true, pressEnter: false, reason: '初填采购联系人' },
          }]);
          return;
        }
        if (takeoverStep === 3) {
          // Pause briefly on a wait tool so the E2E test can verify shield locking, virtual cursor, and click in-page "接管"
          sendSSEToolCalls(res, [{ id: 'tk_wait', name: 'wait_for_page', args: { ms: 6000 } }]);
          return;
        }
        sendSSEText(res, '等待结束。');
        return;
      }

      // Scenario 3: Tab management
      if (userText.includes('测试标签页管理')) {
        tabStep += 1;
        if (tabStep === 1) {
          sendSSEToolCalls(res, [{
            id: 'tab_open_1',
            name: 'open_tab',
            args: { url: `${appUrl}/about`, active: false },
          }]);
          return;
        }
        if (tabStep === 2) {
          sendSSEToolCalls(res, [{ id: 'tab_list_1', name: 'list_tabs', args: {} }]);
          return;
        }
        if (tabStep === 3) {
          const lastTool = JSON.parse(toolResults[toolResults.length - 1].content);
          const aboutTab = (lastTool.tabs || []).find((t) => (t.url || '').includes('/about'));
          if (aboutTab) {
            sendSSEToolCalls(res, [{ id: 'tab_close_1', name: 'close_tabs', args: { tabIds: [aboutTab.id] } }]);
            return;
          }
        }
        sendSSEText(res, '已完成标签页管理测试：已打开 `/about` 新标签页、读取全部标签页列表并关闭了临时标签页。');
        return;
      }

      // Scenario 2: Full Multi-step Browser Task (Plan -> Read -> Search -> Click -> Scroll -> Fill Form -> Approval on Submit -> Verify -> Outcome)
      taskStep += 1;
      if (taskStep === 1) {
        sendSSEToolCalls(res, [{
          id: 'c_plan_1',
          name: 'update_plan',
          args: {
            goal: '搜索机械键盘并填写提交企业采购询价单',
            steps: [
              { id: 's1', title: '读取当前商店页面并搜索「机械键盘」', status: 'in_progress' },
              { id: 's2', title: '选择 KeyPro 87 机械键盘', status: 'pending' },
              { id: 's3', title: '滚动到表单区填写联系人与服务等级', status: 'pending' },
              { id: 's4', title: '提交采购单并核验单号', status: 'pending' },
            ],
          },
        }]);
        return;
      }
      if (taskStep === 2) {
        // Simulate DeepSeek-style leaked <think> and pre-tool chatter to verify runtime suppression
        sendSSEToolCalls(
          res,
          [{ id: 'c_read_1', name: 'get_page_state', args: {} }],
          '<think>检查DOM与elementId</think>好的，我先为您读取当前页面结构。',
        );
        return;
      }
      if (taskStep === 3) {
        const searchEl = latestSnapshot.interactiveElements.find((e) => e.type === 'search');
        sendSSEToolCalls(res, [{
          id: 'c_type_search',
          name: 'type_text',
          args: { elementId: searchEl.id, text: '机械键盘', clearFirst: true, pressEnter: false, reason: '输入搜索关键词' },
        }]);
        return;
      }
      if (taskStep === 4) {
        const searchBtn = latestSnapshot.interactiveElements.find((e) => e.text === '搜索');
        sendSSEToolCalls(res, [{
          id: 'c_click_search',
          name: 'click_element',
          args: { elementId: searchBtn.id, reason: '点击搜索按钮筛选商品' },
        }]);
        return;
      }
      if (taskStep === 5) {
        sendSSEToolCalls(res, [{ id: 'c_read_2', name: 'get_page_state', args: {} }]);
        return;
      }
      if (taskStep === 6) {
        const selectBtn = latestSnapshot.interactiveElements.find((e) => e.text === '选择此设备');
        sendSSEToolCalls(res, [{
          id: 'c_select_prod',
          name: 'click_element',
          args: { elementId: selectBtn.id, reason: '选择 KeyPro 87 机械键盘' },
        }]);
        return;
      }
      if (taskStep === 7) {
        sendSSEToolCalls(res, [{ id: 'c_scroll', name: 'scroll_page', args: { direction: 'bottom' } }]);
        return;
      }
      if (taskStep === 8) {
        sendSSEToolCalls(res, [{ id: 'c_read_3', name: 'get_page_state', args: {} }]);
        return;
      }
      if (taskStep === 9) {
        const buyerInput = latestSnapshot.interactiveElements.find((e) => e.name === 'buyerName');
        sendSSEToolCalls(res, [{
          id: 'c_type_buyer',
          name: 'type_text',
          args: { elementId: buyerInput.id, text: '林明', clearFirst: true, pressEnter: false, reason: '填写采购联系人姓名' },
        }]);
        return;
      }
      if (taskStep === 10) {
        const tierSelect = latestSnapshot.interactiveElements.find((e) => e.name === 'tier');
        sendSSEToolCalls(res, [{
          id: 'c_select_tier',
          name: 'select_option',
          args: { elementId: tierSelect.id, valueOrLabel: '企业尊享（3年上门）', reason: '选择企业尊享服务等级' },
        }]);
        return;
      }
      if (taskStep === 11) {
        // Clicking type="submit" button triggers Ask Mode Approval Card!
        const submitBtn = latestSnapshot.interactiveElements.find((e) => e.type === 'submit');
        sendSSEToolCalls(res, [{
          id: 'c_submit',
          name: 'click_element',
          args: { elementId: submitBtn.id, reason: '点击提交采购单' },
        }]);
        return;
      }
      if (taskStep === 12) {
        sendSSEToolCalls(res, [{ id: 'c_read_final', name: 'get_page_state', args: {} }]);
        return;
      }
      if (taskStep === 13) {
        const verified = (latestSnapshot?.textSummary || '').includes('#ORD-2026');
        sendSSEToolCalls(res, [
          {
            id: 'c_plan_done',
            name: 'update_plan',
            args: {
              goal: '搜索机械键盘并填写提交企业采购询价单',
              steps: [
                { id: 's1', title: '读取当前商店页面并搜索「机械键盘」', status: 'done' },
                { id: 's2', title: '选择 KeyPro 87 机械键盘', status: 'done' },
                { id: 's3', title: '滚动到表单区填写联系人与服务等级', status: 'done' },
                { id: 's4', title: '提交采购单并核验单号', status: verified ? 'done' : 'failed' },
              ],
            },
          },
          {
            id: 'c_outcome',
            name: 'report_outcome',
            args: {
              status: verified ? 'success' : 'failed',
              summary: verified
                ? '已成功搜索并选中 KeyPro 87 静音机械键盘，填写采购单并在你的确认后完成提交。'
                : '未能检测到提交成功单号。',
              verification: verified
                ? '最终页面已显示「提交成功！单号 #ORD-2026 | 设备：KeyPro 87 静音机械键盘 | 联系人：林明 | 等级：enterprise」。'
                : '未发现订单回执文本。',
              highlights: [
                '已筛选并选中：KeyPro 87 静音机械键盘（¥699）',
                '联系人：林明 · 服务等级：企业尊享（3年上门）',
                '回执单号：#ORD-2026',
              ],
            },
          },
        ]);
        return;
      }

      sendSSEText(res, '采购询价单已全部完成并核验成功！最终页面回执显示单号 **`#ORD-2026`**，设备为 **KeyPro 87 静音机械键盘**，联系人 **林明**，服务等级 **企业尊享（3年上门）**。');
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        url: `http://127.0.0.1:${addr.port}/v1`,
        getAuditStats: () => ({ sawIncludeUsage, ...expectedAudit }),
        getVisionAudit: () => visionAudit,
      });
    });
  });
}

async function main() {
  const webApp = await createTestWebApp();
  const mockLlm = await createMockOpenAIServer(webApp.url);
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pagepilot-e2e-'));

  console.log('Test WebApp:', webApp.url);
  console.log('Mock OpenAI:', mockLlm.url);
  console.log('Extension path:', EXTENSION_PATH);

  const context = await chromium.launchPersistentContext(userDataDir, {
    executablePath: '/usr/bin/chromium',
    headless: false,
    args: [
      '--headless=new',
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
      '--no-sandbox',
      '--disable-gpu',
      '--window-size=1280,860',
    ],
  });

  try {
    // Wait for MV3 service worker to register and extract extension ID
    let [sw] = context.serviceWorkers();
    if (!sw) {
      sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
    }
    const extId = new URL(sw.url()).host;
    console.log('Loaded Extension ID:', extId);

    // Open target webpage in Window 1
    const appPage = await context.newPage();
    await appPage.setViewportSize({ width: 1024, height: 820 });
    await appPage.goto(webApp.url, { waitUntil: 'networkidle' });

    // Open Side Panel UI in a dedicated 410x820 viewport page (same chrome-extension:// origin & Port!)
    const panelPage = await context.newPage();
    await panelPage.setViewportSize({ width: 410, height: 820 });
    await panelPage.goto(`chrome-extension://${extId}/sidepanel.html`, { waitUntil: 'networkidle' });

    // Bring appPage back as active tab via chrome.tabs API so activeTab points to appPage!
    // Actually in a single window, whichever tab is active is returned by chrome.tabs.query({active:true}).
    // Let's keep Side Panel in its own narrow window or pin active tab via chrome.windows.create!
    // Even better: open Side Panel in a separate popup window via sw.evaluate so appPage stays the active tab in the main window!
    await panelPage.close();

    // Bring appPage front
    await appPage.bringToFront();

    // Create a second window for sidepanel.html? Wait: lastFocusedWindow would be panel window if focused.
    // Let's check what getActiveTab() does: chrome.tabs.query({ active: true, lastFocusedWindow: true }).
    // In real Chrome, Side Panel is NOT a tab, so the active tab is always appPage!
    // To simulate that cleanly in Playwright, let's open sidepanel.html in a separate browser window AND ensure appPage is the active tab of the normal window, OR let's open sidepanel.html as a tab in a second window while keeping appPage focused—wait: when Playwright clicks inside panelPage, panelPage's window becomes lastFocusedWindow!
    // Let's check: in browserBridge.ts, if activeTab is chrome-extension://, shouldn't getActiveTab() prefer the active non-extension tab when available?!
    // YES!! That's ALSO a real improvement if a user ever opens sidepanel.html in a standalone tab!
    console.log('Opening sidepanel.html for UI & E2E verification...');
    const sp = await context.newPage();
    await sp.setViewportSize({ width: 410, height: 820 });
    await sp.goto(`chrome-extension://${extId}/sidepanel.html`, { waitUntil: 'networkidle' });
    await sp.getByText('你想在浏览器里完成什么').waitFor({ timeout: 10000 });
    await sp.screenshot({ path: path.join(SCREENSHOT_DIR, '00-home.png') });

    // Open Settings Modal, configure Mock OpenAI server, test connection, save
    await sp.getByTitle('模型与安全设置').click();
    // Verify maxSteps slider is removed
    if (await sp.getByText('单次任务最大步数').count() !== 0) {
      throw new Error('Expected 单次任务最大步数 to be removed from SettingsModal');
    }
    // Verify updated DeepSeek preset uses deepseek-flash
    await sp.locator('select').selectOption('deepseek');
    const dsModel = await sp.locator('input[type="text"]').inputValue();
    if (dsModel !== 'deepseek-flash') {
      throw new Error(`Expected DeepSeek default model to be deepseek-flash, got ${dsModel}`);
    }
    await sp.locator('select').selectOption('openai-compat');

    // Verify failed connection test does NOT clear unsaved form inputs
    await sp.locator('input[type="url"]').fill(mockLlm.url);
    await sp.locator('input[type="password"]').fill('test-key-123');
    await sp.locator('input[type="text"]').fill('blocked-model-test');
    await sp.getByRole('button', { name: '测试模型连通性' }).click();
    await sp.getByText('连接失败').waitFor({ timeout: 10000 });
    const keptUrl = await sp.locator('input[type="url"]').inputValue();
    const keptKey = await sp.locator('input[type="password"]').inputValue();
    const keptModel = await sp.locator('input[type="text"]').inputValue();
    if (keptUrl !== mockLlm.url || keptKey !== 'test-key-123' || keptModel !== 'blocked-model-test') {
      throw new Error(`Settings form cleared after failed test: url=${keptUrl} key=${keptKey} model=${keptModel}`);
    }
    console.log('[PASS] Failed connection test preserves all unsaved form fields.');

    // Switch to valid model and confirm test succeeds
    await sp.locator('input[type="text"]').fill('gpt-6.2-sol');
    await sp.getByRole('button', { name: '测试模型连通性' }).click();
    await sp.getByText('连接成功').waitFor({ timeout: 10000 });
    console.log('[PASS] Settings & model connection test succeeded.');

    await sp.screenshot({ path: path.join(SCREENSHOT_DIR, '01-settings-connected.png') });
    await sp.getByRole('button', { name: '保存设置' }).click();

    // Test 1: Basic Conversational Chat
    const textarea = sp.locator('textarea');
    await textarea.fill('你好，请简单介绍一下你能做什么？');
    await textarea.press('Enter');
    await sp.getByText('日常对话').waitFor({ timeout: 10000 });
    console.log('[PASS] Scenario 1: Basic streaming chat works.');

    // Make appPage active? Notice we haven't updated getActiveTab yet — let's check what happens right now!
    await sp.screenshot({ path: path.join(SCREENSHOT_DIR, '02-chat.png') });

    // Test 2: Multi-step browser automation with Ask Mode Approval
    await sp.getByTitle('新建对话').click();
    await textarea.fill('帮我搜索机械键盘，选择 KeyPro 87，填写联系人林明、企业尊享服务等级并提交采购单');
    await textarea.press('Enter');

    // Wait for Approval Card triggered by Ask Mode on submit button!
    await sp.getByText('需要你的确认').waitFor({ timeout: 20000 });
    console.log('[PASS] Scenario 2a: Plan Card + Multi-step DOM actions + Ask Mode Approval Card triggered!');
    // Verify minimalist StepsTimeline: details hidden by default, shown on click
    if (await sp.getByText('操作说明').count() !== 0) {
      throw new Error('Expected tool step details to stay collapsed by default');
    }
    await sp.screenshot({ path: path.join(SCREENSHOT_DIR, '03-approval-card.png') });
    await sp.getByRole('button', { name: /填写文本/ }).first().click();
    await sp.getByText('操作说明').waitFor({ timeout: 5000 });
    console.log('[PASS] Minimalist StepsTimeline expands step details cleanly on click.');
    await sp.screenshot({ path: path.join(SCREENSHOT_DIR, '03c-step-expanded.png') });
    await appPage.bringToFront();
    await appPage.waitForTimeout(250);
    await appPage.screenshot({ path: path.join(SCREENSHOT_DIR, '03b-webpage-approval-highlight.png') });
    await sp.bringToFront();

    // Click Approve ("允许执行")
    await sp.getByRole('button', { name: '允许执行' }).click();

    // Wait for Outcome Card ("已完成") and final verified order number #ORD-2026
    await sp.getByText('已完成', { exact: true }).waitFor({ timeout: 20000 });
    await sp.getByText('#ORD-2026').first().waitFor({ timeout: 10000 });
    const spFinalText = await sp.locator('main').innerText();
    if (
      spFinalText.includes('检查DOM与elementId') ||
      spFinalText.includes('<think>') ||
      spFinalText.includes('好的，我先为您读取当前页面结构')
    ) {
      throw new Error(`Expected leaked <think> and pre-tool chatter to be stripped, got: ${spFinalText}`);
    }
    console.log('[PASS] Scenario 2b-check: Leaked <think> blocks and pre-tool chatter cleanly suppressed!');
    console.log('[PASS] Scenario 2b: Approval resumed seamlessly, form submitted, verified Outcome Card rendered!');
    await sp.screenshot({ path: path.join(SCREENSHOT_DIR, '04-outcome-verified.png') });

    // Verify actual DOM state on appPage
    const orderResultText = await appPage.locator('#order-result').textContent();
    if (!orderResultText || !orderResultText.includes('#ORD-2026') || !orderResultText.includes('林明')) {
      throw new Error(`Expected real page #order-result to contain #ORD-2026 and 林明, got: ${orderResultText}`);
    }
    console.log('[PASS] Real webpage DOM verified:', orderResultText);
    await appPage.bringToFront();
    await appPage.waitForTimeout(200);
    await appPage.screenshot({ path: path.join(SCREENSHOT_DIR, '05-webpage-submitted.png') });

    // Test 3: Tab management
    await sp.bringToFront();
    await sp.getByTitle('新建对话').click();
    await textarea.fill('测试标签页管理：新建 about 页面、查看列表并关闭它');
    await textarea.press('Enter');
    await sp.getByText('已完成标签页管理测试').waitFor({ timeout: 15000 });
    console.log('[PASS] Scenario 3: Tab open / list / close verified!');

    // Test 4: Strategy A Input Shield + Virtual Agent Cursor + In-Page Takeover + Re-observe
    await appPage.bringToFront();
    await appPage.goto(webApp.url, { waitUntil: 'networkidle' });
    await sp.bringToFront();
    await sp.getByTitle('新建对话').click();
    await textarea.fill('测试人工接管与虚拟光标：先帮我填一下采购联系人');
    await textarea.press('Enter');

    // Switch to appPage while agent is executing (during tk_wait) and inspect Strategy A Overlay + Virtual Cursor
    await appPage.bringToFront();
    await appPage.waitForFunction(() => {
      const host = document.querySelector('[data-pagepilot-overlay="true"]');
      if (!host || !host.shadowRoot) return false;
      const shield = host.shadowRoot.querySelector('[data-pp-shield="true"]');
      const cursor = host.shadowRoot.querySelector('[data-pp-cursor="true"]');
      return Boolean(shield?.classList.contains('locked') && cursor?.classList.contains('visible'));
    }, { timeout: 15000 });

    // Verify clicking on the webpage while locked is intercepted by the Input Shield (hint pops up & button doesn't get clicked)
    // Verify clicking a visible button on the webpage while locked is intercepted by the Input Shield (form is NOT submitted & hint pops up)
    const submitBtnBox = await appPage.locator('#submit-order-btn').boundingBox();
    if (!submitBtnBox) {
      throw new Error('Expected #submit-order-btn to have a bounding box');
    }
    await appPage.mouse.click(submitBtnBox.x + submitBtnBox.width / 2, submitBtnBox.y + submitBtnBox.height / 2);
    const orderResultVisibleDuringLock = await appPage.locator('#order-result').isVisible();
    if (orderResultVisibleDuringLock) {
      throw new Error('Strategy A Input Shield failed: clicking #submit-order-btn passed through and submitted the form!');
    }
    const hintVisible = await appPage.evaluate(() => {
      const host = document.querySelector('[data-pagepilot-overlay="true"]');
      return Boolean(host?.shadowRoot?.querySelector('.pp-hint')?.classList.contains('visible'));
    });
    if (!hintVisible) {
      throw new Error('Expected Strategy A Input Shield to intercept click and show takeover hint');
    }
    await appPage.screenshot({ path: path.join(SCREENSHOT_DIR, '06-strategy-a-shield-and-cursor.png') });
    console.log('[PASS] Scenario 4a: Strategy A Input Shield blocked user click and Virtual Agent Cursor rendered cleanly!');

    // Click in-page floating capsule "接管" button to unlock page and enter human_takeover
    await appPage.evaluate(() => {
      const host = document.querySelector('[data-pagepilot-overlay="true"]');
      host?.shadowRoot?.querySelector('[data-pp-action="takeover"]')?.click();
    });

    // Verify shield unlocks immediately and Side Panel shows takeover card
    await appPage.waitForFunction(() => {
      const host = document.querySelector('[data-pagepilot-overlay="true"]');
      const shield = host?.shadowRoot?.querySelector('[data-pp-shield="true"]');
      return Boolean(shield && !shield.classList.contains('locked'));
    }, { timeout: 8000 });

    // Human edits the buyer-name input directly on the unlocked webpage
    await appPage.waitForTimeout(220);
    await appPage.locator('#buyer-name').fill('陈思远（人工修改）');
    await appPage.screenshot({ path: path.join(SCREENSHOT_DIR, '07-human-takeover-unlocked.png') });

    // Verify Side Panel shows "你正在手动接管页面" and click "交还并继续"
    await sp.bringToFront();
    await sp.getByText('你正在手动接管页面', { exact: true }).waitFor({ timeout: 10000 });
    await sp.screenshot({ path: path.join(SCREENSHOT_DIR, '08-sidepanel-takeover-card.png') });
    await sp.getByRole('button', { name: '交还并继续' }).click();

    // Agent re-observes DOM and reports the exact human-edited value!
    await sp.getByText('陈思远（人工修改）').waitFor({ timeout: 15000 });
    console.log('[PASS] Scenario 4b: Human takeover unlocked page, manual edit persisted, resume forced Re-observe!');

    // Test 5: BYOK Token Audit in Settings Page
    const auditStats = mockLlm.getAuditStats();
    if (!auditStats.sawIncludeUsage) {
      throw new Error('Expected @ai-sdk/openai-compatible to send stream_options.include_usage=true');
    }
    await sp.getByTitle('模型与安全设置').click();
    await sp.getByRole('button', { name: /Token 审计/ }).click();
    await sp.getByText('BYOK Token 审计').waitFor({ timeout: 5000 });

    const expectedTotalFormatted = auditStats.totalTokens.toLocaleString('en-US');
    const expectedInputFormatted = auditStats.inputTokens.toLocaleString('en-US');
    const expectedOutputFormatted = auditStats.outputTokens.toLocaleString('en-US');

    const renderedTotal = (await sp.getByTestId('audit-total-tokens').textContent())?.trim();
    const renderedInput = (await sp.getByTestId('audit-input-tokens').textContent())?.trim();
    const renderedOutput = (await sp.getByTestId('audit-output-tokens').textContent())?.trim();

    if (
      renderedTotal !== expectedTotalFormatted ||
      renderedInput !== expectedInputFormatted ||
      renderedOutput !== expectedOutputFormatted
    ) {
      throw new Error(
        `Token Audit mismatch! expected total=${expectedTotalFormatted} in=${expectedInputFormatted} out=${expectedOutputFormatted}, got total=${renderedTotal} in=${renderedInput} out=${renderedOutput}`,
      );
    }
    console.log(
      `[PASS] Scenario 5a: Exact BYOK Token Audit verified (${renderedTotal} total = ${renderedInput} in + ${renderedOutput} out across ${auditStats.calls} calls)!`,
    );
    await sp.screenshot({ path: path.join(SCREENSHOT_DIR, '09-settings-token-audit-model.png') });

    // Switch across breakdown dimensions to verify provider, date, and session views render cleanly
    await sp.getByRole('button', { name: '按服务商' }).click();
    await sp.getByText('OpenAI 兼容').first().waitFor({ timeout: 5000 });
    await sp.getByRole('button', { name: '按日期' }).click();
    await sp.getByText('今天', { exact: true }).waitFor({ timeout: 5000 });
    await sp.getByRole('button', { name: '按会话' }).click();
    await sp.getByText('模型连通性测试').first().waitFor({ timeout: 5000 });
    await sp.screenshot({ path: path.join(SCREENSHOT_DIR, '10-settings-token-audit-session.png') });
    await sp.getByRole('button', { name: '按模型' }).click();

    // Verify model filter & clear all audit records flow
    await sp.getByRole('button', { name: '清空', exact: true }).click();
    await sp.getByRole('button', { name: '确认清空', exact: true }).click();
    await sp.getByText('暂无 Token 审计记录').waitFor({ timeout: 5000 });
    console.log('[PASS] Scenario 5b: Multi-dimension breakdown (model/provider/date/session) and clear audit verified!');

    // Close settings modal and run Scenario 6: Copy Code button on unfocused webpage
    await sp.getByRole('button', { name: '完成', exact: true }).click();
    await sp.getByTitle('新建对话').click();
    await sp.bringToFront();

    // In --headless=new, background tabs may still report document.hasFocus()=true.
    // Force the exact real-Chrome Side Panel rejection (NotAllowedError: Document is not focused.)
    // on Clipboard.prototype.writeText so we prove our MAIN-world click hook intercepts the failure,
    // relays through Background -> Side Panel to write the real OS clipboard, resolves the page's
    // promise, and cleans itself up afterwards.
    await appPage.evaluate(() => {
      const proto = Object.getPrototypeOf(navigator.clipboard);
      window.__origClipboardProtoWriteText = proto.writeText;
      proto.writeText = async () => {
        throw new DOMException('Document is not focused.', 'NotAllowedError');
      };
    });

    await textarea.fill('测试点击复制代码按钮');
    await textarea.press('Enter');
    await sp.getByText('已成功点击「复制代码」并将代码写入系统剪贴板。').waitFor({ timeout: 15000 });

    const copyStatus = (await appPage.locator('#copy-status').textContent())?.trim();
    if (copyStatus !== '已复制代码') {
      throw new Error(`Expected webpage copy status to be "已复制代码", got "${copyStatus}"`);
    }
    const hasLeftoverHook = await appPage.evaluate(() => {
      const hasState = Boolean(window.__PAGEPILOT_CLIPBOARD_HOOK__);
      const hasOwnPatch = Object.prototype.hasOwnProperty.call(navigator.clipboard, 'writeText');
      const proto = Object.getPrototypeOf(navigator.clipboard);
      if (window.__origClipboardProtoWriteText) {
        proto.writeText = window.__origClipboardProtoWriteText;
      }
      return hasState || hasOwnPatch;
    });
    if (hasLeftoverHook) {
      throw new Error('Expected MAIN-world clipboard hook to be cleanly torn down after click');
    }
    await context.grantPermissions(['clipboard-read'], { origin: webApp.url });
    await appPage.bringToFront();
    const realClipboardText = await appPage.evaluate(() => navigator.clipboard.readText());
    const expectedCode = 'export async function runAgentTask(port) { return keepAlive(port, 20000); }';
    if (realClipboardText !== expectedCode) {
      throw new Error(`Real clipboard mismatch! expected "${expectedCode}", got "${realClipboardText}"`);
    }
    console.log('[PASS] Scenario 6: Unfocused webpage "复制代码" succeeded, wrote exact code to real system clipboard, and tore down MAIN hook cleanly!');

    // Scenario 7: Pure Canvas chart multimodal capture_screenshot (real captureVisibleTab -> promoted image_url user message)
    await appPage.bringToFront();
    await appPage.locator('#canvas-benchmark').scrollIntoViewIfNeeded();
    await sp.bringToFront();
    await sp.getByTitle('模型与安全设置').click();
    await sp.getByText('视口截图多模态兜底').click();
    await sp.getByRole('button', { name: '保存设置' }).click();
    await sp.getByTitle('新建对话').click();
    await textarea.fill('请查看本页的纯 Canvas 视觉基准图并读取核验码');
    await textarea.press('Enter');
    await sp.getByText('VIS-8492').waitFor({ timeout: 15000 });

    const visionAudit = mockLlm.getVisionAudit();
    if (
      !visionAudit ||
      visionAudit.toolHadRawBase64 ||
      !visionAudit.promotedUserRole ||
      !visionAudit.promotedUserHadImageUrl ||
      !visionAudit.jpegMagicValid ||
      visionAudit.jpegBytes < 2000
    ) {
      throw new Error(`Scenario 7 multimodal vision payload failed: ${JSON.stringify(visionAudit)}`);
    }
    console.log(
      `[PASS] Scenario 7: capture_screenshot promoted valid JPEG (${visionAudit.jpegBytes} bytes) to role="user" image_url with zero raw base64 in role="tool"!`,
    );

    console.log('\nALL E2E SCENARIOS PASSED!');
  } finally {
    await context.close();
    webApp.server.close();
    mockLlm.server.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
