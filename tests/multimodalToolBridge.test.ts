import { describe, expect, it } from 'vitest';
import { generateText, stepCountIs, tool, wrapLanguageModel } from 'ai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { createOpenAI } from '@ai-sdk/openai';
import { z } from 'zod';
import {
  createToolImagePromotionMiddleware,
  promoteToolResultImagesInPrompt,
} from '../src/agent/multimodalToolBridge';

const SAMPLE_JPEG_BASE64 = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

function makeMockChatFetch(capturedBodies: Array<Record<string, unknown>>) {
  let callIndex = 0;
  return async (_url: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
    capturedBodies.push(body);
    callIndex += 1;

    if (callIndex === 1) {
      return new Response(
        JSON.stringify({
          id: 'chatcmpl-1',
          object: 'chat.completion',
          created: 1700000000,
          model: 'deepseek-flash',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [
                  {
                    id: 'call_shot_1',
                    type: 'function',
                    function: {
                      name: 'capture_screenshot',
                      arguments: JSON.stringify({ reason: '查看 Canvas 图表' }),
                    },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
          usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    return new Response(
      JSON.stringify({
        id: 'chatcmpl-2',
        object: 'chat.completion',
        created: 1700000001,
        model: 'deepseek-flash',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: '图表最高模型为 PagePilot-Pro，成功率 94.2%，平均 3.1 步，核验码 VIS-8492。',
            },
            finish_reason: 'stop',
          },
        ],
        usage: { prompt_tokens: 420, completion_tokens: 35, total_tokens: 455 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };
}

describe('multimodalToolBridge', () => {
  it('promotes tool-result image parts into a real image_url user message on the wire for @ai-sdk/openai-compatible', async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const provider = createOpenAICompatible({
      name: 'deepseek',
      baseURL: 'https://mock.deepseek.local/v1',
      apiKey: 'sk-test',
      fetch: makeMockChatFetch(capturedBodies),
    });

    const model = wrapLanguageModel({
      model: provider.chatModel('deepseek-flash'),
      middleware: createToolImagePromotionMiddleware(),
    });

    const result = await generateText({
      model,
      prompt: '请查看纯 Canvas 图表并报出核验码',
      stopWhen: stepCountIs(4),
      tools: {
        capture_screenshot: tool({
          description: '截取当前视口',
          inputSchema: z.object({ reason: z.string().optional() }),
          execute: async () => ({
            ok: true,
            mediaType: 'image/jpeg',
            base64: SAMPLE_JPEG_BASE64,
          }),
          toModelOutput: ({ output }) => ({
            type: 'content',
            value: [
              { type: 'text', text: '以下为当前浏览器活动标签页的可见区域截图：' },
              {
                type: 'file',
                data: { type: 'data', data: output.base64 },
                mediaType: 'image/jpeg',
              },
            ],
          }),
        }),
      },
    });

    expect(result.text).toContain('VIS-8492');
    expect(capturedBodies).toHaveLength(2);

    const secondReqMessages = (capturedBodies[1]?.messages ?? []) as Array<{
      role: string;
      tool_call_id?: string;
      content: unknown;
    }>;

    const toolMsgIndex = secondReqMessages.findIndex(
      (m) => m.role === 'tool' && m.tool_call_id === 'call_shot_1',
    );
    expect(toolMsgIndex).toBeGreaterThan(-1);

    // Crucial: role="tool" must NOT contain stringified raw base64
    const toolContent = String(secondReqMessages[toolMsgIndex]?.content);
    expect(toolContent).not.toContain(SAMPLE_JPEG_BASE64.slice(0, 24));
    expect(toolContent).toContain('多模态用户消息');

    // Immediately following message MUST be role="user" with OpenAI Vision image_url
    const userImgMsg = secondReqMessages[toolMsgIndex + 1];
    expect(userImgMsg?.role).toBe('user');
    expect(Array.isArray(userImgMsg?.content)).toBe(true);

    const parts = (userImgMsg?.content ?? []) as Array<Record<string, unknown>>;
    const imagePart = parts.find((p) => p.type === 'image_url') as
      | { type: string; image_url: { url: string } }
      | undefined;
    expect(imagePart).toBeDefined();
    expect(imagePart?.image_url.url).toBe(
      `data:image/jpeg;base64,${SAMPLE_JPEG_BASE64}`,
    );
  });

  it('promotes tool-result image parts into a real image_url user message on the wire for @ai-sdk/openai chat()', async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const provider = createOpenAI({
      apiKey: 'sk-test',
      baseURL: 'https://mock.openai.local/v1',
      fetch: makeMockChatFetch(capturedBodies),
    });

    const model = wrapLanguageModel({
      model: provider.chat('gpt-4o-mini'),
      middleware: createToolImagePromotionMiddleware(),
    });

    const result = await generateText({
      model,
      prompt: '读取图表',
      stopWhen: stepCountIs(4),
      tools: {
        capture_screenshot: tool({
          description: '截取当前视口',
          inputSchema: z.object({ reason: z.string().optional() }),
          execute: async () => ({
            ok: true,
            mediaType: 'image/jpeg',
            base64: SAMPLE_JPEG_BASE64,
          }),
          toModelOutput: ({ output }) => ({
            type: 'content',
            value: [
              { type: 'text', text: '截图如下：' },
              {
                type: 'file',
                data: { type: 'data', data: output.base64 },
                mediaType: 'image/jpeg',
              },
            ],
          }),
        }),
      },
    });

    expect(result.text).toContain('VIS-8492');
    const secondReqMessages = (capturedBodies[1]?.messages ?? []) as Array<{
      role: string;
      tool_call_id?: string;
      content: unknown;
    }>;
    const toolIdx = secondReqMessages.findIndex((m) => m.role === 'tool');
    expect(String(secondReqMessages[toolIdx]?.content)).not.toContain(
      SAMPLE_JPEG_BASE64.slice(0, 24),
    );
    const nextMsg = secondReqMessages[toolIdx + 1];
    expect(nextMsg?.role).toBe('user');
    const parts = (nextMsg?.content ?? []) as Array<{
      type: string;
      image_url?: { url: string };
    }>;
    expect(parts.some((p) => p.type === 'image_url' && p.image_url?.url.startsWith('data:image/jpeg;base64,'))).toBe(true);
  });

  it('preserves all tool-results in a parallel multi-tool turn before injecting the user image message', () => {
    const transformed = promoteToolResultImagesInPrompt([
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'call_1',
            toolName: 'get_page_state',
            output: { type: 'json', value: { title: 'Canvas Benchmark' } },
          },
          {
            type: 'tool-result',
            toolCallId: 'call_2',
            toolName: 'capture_screenshot',
            output: {
              type: 'content',
              value: [
                { type: 'text', text: '当前视口截图：' },
                {
                  type: 'file',
                  data: { type: 'data', data: SAMPLE_JPEG_BASE64 },
                  mediaType: 'image/jpeg',
                },
              ],
            },
          },
        ],
      },
    ]);

    expect(transformed).toHaveLength(2);
    const first = transformed[0];
    const second = transformed[1];
    expect(first?.role).toBe('tool');
    if (first?.role === 'tool') {
      expect(first.content).toHaveLength(2);
      expect(first.content[0]?.type).toBe('tool-result');
      expect(first.content[1]?.type).toBe('tool-result');
    }
    expect(second?.role).toBe('user');
    if (second?.role === 'user') {
      expect(second.content).toHaveLength(2);
      expect(second.content[1]?.type).toBe('file');
    }
  });

  it('merges promoted image parts into an immediately following user message to avoid consecutive user turns', () => {
    const transformed = promoteToolResultImagesInPrompt([
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'call_shot',
            toolName: 'capture_screenshot',
            output: {
              type: 'content',
              value: [
                {
                  type: 'file',
                  data: { type: 'data', data: SAMPLE_JPEG_BASE64 },
                  mediaType: 'image/png',
                },
              ],
            },
          },
        ],
      },
      {
        role: 'user',
        content: [{ type: 'text', text: '顺便把右上角核验码也告诉我' }],
      },
    ]);

    expect(transformed).toHaveLength(2);
    const first = transformed[0];
    const second = transformed[1];
    expect(first?.role).toBe('tool');
    expect(second?.role).toBe('user');
    if (second?.role === 'user') {
      expect(second.content.map((p) => p.type)).toEqual([
        'text',
        'file',
        'text',
      ]);
    }
  });

  it('returns the original prompt reference untouched when no tool-result images exist (including compacted screenshots)', () => {
    const original = [
      {
        role: 'tool' as const,
        content: [
          {
            type: 'tool-result' as const,
            toolCallId: 'call_old_shot',
            toolName: 'capture_screenshot',
            output: {
              type: 'json' as const,
              value: { compacted: true, note: '历史视口截图已省略' },
            },
          },
        ],
      },
    ];

    const result = promoteToolResultImagesInPrompt(original);
    expect(result).toBe(original);
  });
});
