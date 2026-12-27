# PagePilot — Chrome Side Panel Browser Agent

PagePilot 是一个运行在 Chrome Manifest V3 Side Panel 中的自然语言浏览器 Agent 插件。它在同一个侧边栏会话流中融合了**多轮流式对话**与**真实网页多步连续操作**，并通过计划卡片、实时步骤时间线、页面高亮层、高风险操作确认与最终结果核验卡片，让用户全程清楚 Agent **准备做什么、正在做什么、最终是否成功**。

## 核心能力

- **基础对话 + 页面问答 + 多步操作合一**：普通问答直接流式回复；页面问答自动读页作答；复杂任务自动拆解计划并连续执行。
- **语义化页面感知与稳健 DOM 操作**：提取当前页面正文摘要、标题结构、滚动位置与带短期数字编号（`elementId`）的可交互元素；支持点击、填写表单（兼容 React / Vue 受控输入框与 `contenteditable`）、下拉选择、滚动、页内查找高亮、按键、等待加载与按需视口截图多模态兜底。
- **跨标签页管理**：支持查看所有打开的标签页、新建、切换、关闭、网址跳转与前进/后退。
- **全程可观测与可控**：
  - **准备做什么**：结构化任务计划卡片（`PlanCard`），实时更新各步进度。
  - **正在做什么**：侧边栏步骤时间线（含耗时与可展开参数）+ 网页内 Shadow DOM 目标元素高亮框与状态浮条；支持随时**停止**与**运行中纠偏（Steering）**。
  - **最终是否成功**：基于最后一次真实页面状态输出结构化结果核验卡片（`已完成` / `部分完成` / `未能完成` + 核验依据）。
- **Ask / Auto 安全确认策略**：默认 Ask 模式，在执行表单提交、发送、删除、登录、支付、密码输入或批量关闭标签页前弹出确认卡片，支持「允许执行」「我已手动完成，继续」「拒绝」。
- **多模型 BYOK 直连**：支持 OpenAI 兼容接口（OpenAI / DeepSeek / 通义千问 / OpenRouter / 本地 Ollama）以及 OpenAI / Anthropic / Google Gemini 原生 Provider，并内置一键连通性测试。
- **精确 BYOK Token 审计（设置页）**：开启流式 `include_usage` 并通过模型层 v4 中间件在每次 LLM 响应完成时即时记账（即使工具中途停止或人工接管也不会丢账）；支持在设置页「Token 审计」标签按模型、服务商、日期、会话与时间范围精确查看输入 / 输出 / 缓存读取 / 缓存写入 / 推理思考 Tokens 与逐次调用明细，并提供 CSV / JSON 账单导出及单模型或全量清空。

## 技术栈

- **插件框架与 UI**：WXT (Manifest V3) + React 19 + TypeScript + Tailwind CSS v4
- **Agent Loop 引擎**：Vercel AI SDK (`ai` v7 `streamText` + `stopWhen` + `prepareStep` + `toolApproval` + `experimental_createSteering`) + Zod
- **测试验证**：Vitest（单元测试）+ Playwright + Chromium（真实插件加载端到端测试）

## 快速安装与使用

### 1. 安装依赖并构建

```bash
pnpm install
pnpm build
```

构建产物位于 `.output/chrome-mv3/`（如需打包分发 ZIP，可运行 `pnpm zip`）。

### 2. 加载到 Chrome 浏览器

1. 打开 Chrome 地址栏并访问 `chrome://extensions`。
2. 打开右上角 **开发者模式（Developer mode）**。
3. 点击 **加载已解压的扩展程序（Load unpacked）**，选择本项目的 `.output/chrome-mv3` 目录。
4. 点击浏览器右上角工具栏中的 **PagePilot** 图标，即可在当前网页右侧打开 Side Panel。
5. 点击侧边栏右上角设置图标，选择模型服务商预设、填写 API Key（或本地 Ollama 地址），点击 **测试模型连通性** 并保存。

## 开发与测试命令

```bash
pnpm dev        # 开发模式（热重载）
pnpm typecheck  # TypeScript 严格类型检查
pnpm test       # 运行 Vitest 单元测试
pnpm build      # 构建生产版 Chrome MV3 扩展 (.output/chrome-mv3)
pnpm zip        # 打包 Chrome 扩展 ZIP (.output/*.zip)
node scripts/verify-e2e.mjs  # 在真实 Chromium 中加载扩展并验证对话、多步表单、审批流与标签页管理
```

## 目录结构

```text
entrypoints/
  background.ts           # MV3 Service Worker：Port 通信、会话持久化、AgentRunner 调度
  content.ts              # Content Script：DOM 提取、交互执行、Shadow DOM 页面高亮
  sidepanel/              # Side Panel React 应用入口与样式
  src/
    agent/                  # Vercel AI SDK AgentRunner、工具集、上下文裁剪、Provider 工厂、BrowserBridge
    content/                # domExtractor、domExecutor、PageOverlay
    shared/                 # Provider 预设、Token 审计引擎、安全分类器（Ask/Auto & 受限页面检测）、storage 封装
    sidepanel/components/   # PlanCard、StepsTimeline、ApprovalCard、OutcomeCard、SettingsModal、TokenAuditPanel、HistoryDrawer
    types/                  # 共享类型与通信协议定义
tests/                    # Vitest 单元测试
scripts/                  # Playwright 真实 Chromium 插件 E2E 验证脚本
```
