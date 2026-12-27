# PagePilot 浏览器控制权互斥（策略 A）与虚拟 Agent 光标技术设计

## 1. 背景与要解决的问题

PagePilot v0.1.1 采用 Manifest V3 Side Panel + Background Service Worker + Content Script 架构。当前实现存在三类人机协同体验缺口：

1. **同页人机操作冲突**：Agent 运行期间，Content Script 仅展示高亮框与状态标签，不拦截页面交互。用户在 LLM 推理间隙点击、输入或滚动，会导致短期 `elementId` 失效、表单焦点竞争与上下文状态撕裂。
2. **跨标签页串台**：`BrowserBridge` 当前通过 `getActiveTab()` 动态查找焦点标签页。用户在任务执行期间切换到其他标签页浏览，后续工具调用会错发到新标签页。
3. **缺少视觉操作引导**：`domExecutor.ts` 直接调用 DOM API 与合成事件，系统真实鼠标不会移动。用户只能看到突兀的高亮框跳变，缺少“Agent 正在把操作移动到哪里、何时按下”的连续空间感知。

本设计引入**策略 A（运行态轻遮罩 + 悬浮控制胶囊 + 显式接管状态机）**、**任务级标签页锁定**与**平滑虚拟 Agent 光标**，使交互心智对齐 ChatGPT Computer Use / Operator 与 Gemini in Chrome。

---

## 2. 控制权状态机设计

扩展 `src/types/messages.ts` 中的 `RunPhase` 与 `ActiveRunState`，确保同一时刻对受控标签页只有单一操作主体：

```text
          SEND_PROMPT (锁定 controlledTabId + 挂遮罩)
  idle ───────────────────────────────────────────────► running
   ▲                                                     │   ▲
   │                                                     │   │
   │ 正常完成 / STOP_RUN / 异常                           │   │ RESUME_FROM_TAKEOVER
   │                                    敏感操作触发审批   │   │ (失效旧 elementId + Re-observe + 重新挂遮罩)
   │                                                     ▼   │
   │                                             awaiting_approval
   │                                              (保持遮罩锁定)
   │                                                     │
   │                                    用户点击「接管」   │ 用户点击「手动接管页面」
   │                                    或按 Esc 键       │
   │                                                     ▼
   └───────────────────────── STOP_RUN ─────────── human_takeover
                                                   (撤遮罩、隐藏虚拟光标、放行页面操作)
```

### 2.1 状态语义与页面遮罩映射

| `RunPhase` | 页面输入遮罩 | 虚拟光标 | 页内悬浮胶囊 | Side Panel 控制区 |
| :--- | :--- | :--- | :--- | :--- |
| `idle` | 卸载 | 隐藏 | 隐藏 | 正常输入发送 |
| `running` | **开启锁定**（拦截点击/滚动/键盘） | **显示并平滑追踪** | 底部居中：状态 +「接管」「停止」 | 步数状态条 +「接管」「停止」+ 纠偏输入 |
| `awaiting_approval` | **开启锁定**（目标元素虚线高亮） | 停驻于待确认元素旁 | 底部居中：等待确认 +「接管页面」「停止」 | `ApprovalCard`（允许 / 手动接管页面 / 拒绝） |
| `human_takeover` | **完全撤除**（100% 放行真人操作） | 隐藏 | 右上角轻量浮标：「手动接管中 · 交还并继续 / 停止」 | 接管提示卡片 +「交还并继续」「停止」（可附带说明文字） |
| `stopping` | 立即撤除 | 隐藏 | 隐藏 | 正在停止提示 |

### 2.2 中断与消息历史完整性保证

在 `running` 态触发 `PAUSE_FOR_TAKEOVER` 时，Background 通过 `abortController.abort('HUMAN_TAKEOVER')` 中断当前 `streamText`：

- 仅当 `abortController.signal.reason === 'HUMAN_TAKEOVER'` 时进入 `human_takeover`，不将其视为 `stoppedManually` 结束任务。
- 保存流式响应产出的 `response.messages` 前，执行**工具调用配对修复（Tool-Call Hygiene）**：如果尾部的 `assistant` 消息包含尚未拿到 `tool-result` 的 `tool-call`，自动补齐对应的 `tool` 结果消息（说明“用户主动接管页面，当前操作已暂停”），避免后续调用 OpenAI / Anthropic / Gemini API 时因悬空 `tool_call_id` 报错。
- UI 时间线中仍处于 `running` 的 `ToolStepRecord` 标记为 `completed` 并注明「已暂停并交由用户接管」。

### 2.3 人工接管恢复后的强制重新观测（Re-observe）

用户点击「交还并继续」（或在接管期间从输入框发送补充说明）触发 `RESUME_FROM_TAKEOVER`：

1. 清空 `BrowserBridge` 缓存的旧 `PageSnapshot`，并向 Content Script 发送指令使 `ElementRegistry` 失效。
2. 重新锁定受控标签页的遮罩为 `running` 态。
3. 立即读取一次受控标签页的最新基础信息（`url`、`title`）。
4. 若此前处于敏感操作审批（存在 `pendingApproval`），以 `approved: false` + 人工完成原因回写 `tool-approval-response`；否则向 `session.modelMessages` 注入一条明确的系统状态说明，告知模型用户刚刚手动接管了页面、当前最新 URL/标题是什么、所有旧 `elementId` 已作废，必须先调用 `get_page_state` 再继续推进。
5. 重新进入 `continueLoop()`。

---

## 3. 标签页锁定与多页切换隔离

在 `src/agent/browserBridge.ts` 中新增任务级标签页绑定：

- **锁定机制**：任务启动时调用 `lockControlledTab()` 固定 `controlledTabId`。`sendToActiveTab`、`navigateTo`、`goBack`、`goForward`、`highlightElement`、`setOverlayStatus`、`captureVisibleScreenshot` 均通过 `resolveTargetTab(explicitTabId)` 优先路由到 `controlledTabId`，不再盲目跟随用户当前焦点 Tab。
- **Agent 主动切换**：当 Agent 调用 `open_tab(active=true)` 或 `switch_tab(tabId)` 时，`BrowserBridge` 自动将 `controlledTabId` 迁移至新标签页：先清除旧标签页的遮罩，再在新标签页挂载遮罩。
- **后台防干扰与快捷切回**：用户切到其他标签页时，原任务标签页在后台继续执行。Side Panel 顶部检测 `runState.controlledTabId !== null && activeTab.id !== runState.controlledTabId`，展示轻量提示条「任务正在另一标签页执行 · 切回任务页」，点击发送 `FOCUS_CONTROLLED_TAB` 即可一键切回。
- **截图自动避让**：`captureVisibleScreenshot()` 执行前若目标 Tab 非当前激活 Tab 则先短暂激活，且无论如何都在截图前向 Content Script 发送 `SET_OVERLAY_SCREENSHOT_HIDDEN(true)`，等待一帧后调用 `captureVisibleTab`，在 `finally` 中恢复可见，确保多模态模型看到干净无遮挡的页面画面。

---

## 4. Content Script 长连接、跳转续接与防死锁

为了解决整页跳转后的遮罩真空期与 Service Worker 异常退出后的页面锁死风险，建立独立的 Content Script Port（名称 `pagepilot-content`）：

1. **初始化主动握手**：Content Script 在 `document_idle` 启动后连接 `chrome.runtime.connect({ name: 'pagepilot-content' })`。Background 根据 `port.sender.tab.id` 判断该 Tab 是否为当前 `controlledTabId`；若是，立刻通过 Port 下发最新 `CONTROL_OVERLAY_SYNC` 状态，在页面加载完成的瞬间续接边框、遮罩与胶囊。
2. **断线自动解锁（防死锁兜底）**：Content Script 监听 `port.onDisconnect`。一旦 Background Service Worker 休眠重启、插件重载或异常崩溃，Content Script 无条件执行 `pageOverlay.emergencyUnlock()` 立即撤掉事件拦截层，保证用户网页永不卡死。
3. **页内按钮直连回传**：用户在网页悬浮胶囊点击「接管」「交还并继续」「停止」或按下 `Esc` 键时，Content Script 直接通过 `pagepilot-content` Port 向 Background 发送 `CONTENT_REQUEST_TAKEOVER` / `CONTENT_RESUME_TAKEOVER` / `CONTENT_STOP_RUN`（若 Port 暂未就绪则降级走 `chrome.runtime.sendMessage`）。

---

## 5. 策略 A 遮罩与虚拟 Agent 光标视觉实现

所有页面内 UI 统一挂载在 `src/content/overlay.ts` 的单一 Shadow DOM 宿主（`[data-pagepilot-overlay="true"]`）下，天然被 `domExtractor.ts` 过滤，不污染宿主页面的 CSS 与 DOM 结构。

### 5.1 遮罩与输入拦截层（Input Shield）

- **全屏运行态边框**：`running` 态呈现克制的深墨色呼吸内边框（`#18181B` 柔光脉冲）；`awaiting_approval` 态切为琥珀色提示边框（`#D97706`）；`human_takeover` 态仅保留极淡的虚线角标感或无边框，减少视觉打扰。
- **鼠标/触控拦截**：锁定态下透明遮罩层启用 `pointer-events: auto`，拦截 `pointerdown / mousedown / mouseup / click / dblclick / contextmenu / wheel / touchstart`。用户误点页面时，悬浮胶囊触发轻微反馈动画并弹出 2.2 秒短提示：「PagePilot 正在执行 · 点击“接管”或按 Esc 可手动操作」。
- **键盘拦截（区分人机事件）**：锁定态下在 `window` 捕获阶段监听 `keydown`。仅当 `event.isTrusted === true` 时拦截：
  - 按下 `Escape`：立刻请求人工接管；
  - 其他按键：阻止默认行为并提示用户先点接管；
  - `domExecutor.ts` 派发的合成事件 `isTrusted === false`，全部无阻碍放行。

### 5.2 平滑虚拟 Agent 光标（Virtual Cursor）

- **外观设计**：高对比度 SVG 指针图标（深墨色 `#18181B` 填充 + `1.8px` 白色描边 + 轻投影），尾部附带紧凑微型胶囊标签（如 `PagePilot`、`点击`、`输入`、`选择`）。
- **平滑过渡动画**：
  - 使用 GPU 加速的 `transform: translate3d(x, y, 0)`；
  - 根据起点与终点欧氏距离动态计算过渡时长：`durationMs = clamp(180 + distance * 0.36, 190, 460)`，配 `cubic-bezier(0.22, 1, 0.36, 1)` 缓动曲线，实现自然启停与精准落点；
  - 首次在页面出现时从视口右上偏中位置平滑淡入，避免从 `(0, 0)` 角落突兀飞出；
  - 自动尊重 `prefers-reduced-motion: reduce`（缩短至 50ms），且当 `showOverlay === false` 时完全跳过等待，不影响单元测试速度。
- **动作微交互**：
  - **`click_element`**：先滚动目标入视口 → 虚拟光标平滑滑行至元素几何中心并同步高亮 → 触发按压缩放（`scale(0.86)`）与双层点击扩散波纹（Ripple）→ 派发真实 DOM 点击。
  - **`type_text`**：虚拟光标滑行至输入框中心 → 切换微型标签为「输入」并显示轻脉冲 → 执行兼容 React/Vue/原生表单的填值。
  - **`select_option`**：虚拟光标滑行至下拉框中心并触发点击波纹 → 完成选项切换。
  - **`find_in_page` / `highlight_element`**：虚拟光标移动至匹配元素位置附近，引导用户视线聚焦。

---

## 6. 接口协议变更清单

### 6.1 Side Panel ↔ Background (`src/types/messages.ts`)

- 新增 `RunPhase`: `'human_takeover'`
- `ActiveRunState` 新增：`controlledTabId: number | null`、`takeoverReason: string | null`
- `ClientPortMessage` 新增：
  - `{ type: 'PAUSE_FOR_TAKEOVER'; sessionId: string; reason?: string }`
  - `{ type: 'RESUME_FROM_TAKEOVER'; sessionId: string; note?: string }`
  - `{ type: 'FOCUS_CONTROLLED_TAB' }`

### 6.2 Background ↔ Content Script (`src/types/page.ts`)

- 新增 `OverlayControlMode = 'idle' | 'running' | 'awaiting_approval' | 'human_takeover'`
- `ContentScriptRequest` 新增：
  - `{ type: 'SYNC_CONTROL_OVERLAY'; mode: OverlayControlMode; locked: boolean; status: string | null; showOverlay: boolean }`
  - `{ type: 'SET_OVERLAY_SCREENSHOT_HIDDEN'; hidden: boolean }`
  - `{ type: 'INVALIDATE_SNAPSHOT' }`
- Content Script → Background Port 消息（`pagepilot-content`）：
  - `{ type: 'CONTENT_READY' }`
  - `{ type: 'CONTENT_REQUEST_TAKEOVER'; reason?: string }`
  - `{ type: 'CONTENT_RESUME_TAKEOVER' }`
  - `{ type: 'CONTENT_STOP_RUN' }`

---

## 7. 验证计划

1. **单元测试（Vitest + happy-dom）**：
   - 验证 `PageOverlay` 锁定态会拦截真人点击/键盘、`Esc` 触发接管回调、`emergencyUnlock()` 无条件撤除遮罩；
   - 验证虚拟光标移动坐标更新、点击波纹节点渲染与截图隐藏切换；
   - 验证 `domExecutor` 与 `ElementRegistry` 失效重读逻辑回归通过。
2. **真实 Chromium E2E（Playwright）**：
   - 保留原有 3 个核心场景全部通过（设置与连通性保护、多步表单与 Ask 审批、标签页管理）；
   - 新增**场景 4（策略 A 防冲突 + 虚拟光标 + 人工接管闭环）**：
     1. 任务执行中验证页面存在 `[data-pagepilot-overlay="true"]`，且遮罩拦截对页面按钮的直接点击；
     2. 验证虚拟光标（`.pp-cursor`）处于可见状态并移动至目标元素坐标附近；
     3. 点击页内悬浮胶囊的「接管」按钮（或按 `Esc`），验证进入 `human_takeover`、遮罩撤除；
     4. 真人手动修改页面输入框内容，点击「交还并继续」，验证 Agent 重新观测到人类手动修改后的新值并完成任务。
