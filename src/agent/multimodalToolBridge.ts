import type { LanguageModelMiddleware } from 'ai';

type V4TransformParams = Parameters<
  NonNullable<LanguageModelMiddleware['transformParams']>
>[0]['params'];
type V4Prompt = V4TransformParams['prompt'];
type V4Message = V4Prompt[number];
type V4UserMessage = Extract<V4Message, { role: 'user' }>;
type V4UserPart = V4UserMessage['content'][number];
type V4ToolMessage = Extract<V4Message, { role: 'tool' }>;
type V4ToolPart = V4ToolMessage['content'][number];
type V4ToolResultPart = Extract<V4ToolPart, { type: 'tool-result' }>;
type V4ToolResultContentPart = Extract<
  V4ToolResultPart['output'],
  { type: 'content' }
>['value'][number];
type V4ToolResultFilePart = Extract<V4ToolResultContentPart, { type: 'file' }>;

function isImageMediaType(mediaType: string | undefined): boolean {
  if (!mediaType) return false;
  const normalized = mediaType.trim().toLowerCase();
  return normalized === 'image' || normalized.startsWith('image/');
}

function toUserImageFilePart(part: V4ToolResultFilePart): V4UserPart {
  return {
    type: 'file',
    data: part.data,
    mediaType: part.mediaType,
    ...(part.filename !== undefined ? { filename: part.filename } : {}),
    ...(part.providerOptions !== undefined
      ? { providerOptions: part.providerOptions }
      : {}),
  };
}

/**
 * OpenAI Chat Completions (`@ai-sdk/openai` `.chat()`) and OpenAI-compatible
 * providers (`@ai-sdk/openai-compatible` with default `supportsMultiPartToolContent = false`)
 * serialize `tool-result` outputs of `type: 'content'` via `JSON.stringify(...)`, turning
 * multimodal screenshot images into tens of kilobytes of plain ASCII base64 inside
 * `role: "tool"`. Vision models then cannot see the image at all.
 *
 * This pure prompt transformer extracts image `file` parts out of `role: 'tool'` results:
 * 1. Replaces the tool output with a concise text summary (zero raw base64 wasted in `role: "tool"`).
 * 2. Preserves every `tool-result` in the `role: 'tool'` message so all `tool_call_id`s are answered first.
 * 3. Attaches the extracted image `file` parts in an immediately following `role: 'user'` message
 *    (merging into the next `role: 'user'` message if one already follows, avoiding consecutive user turns),
 *    which both `@ai-sdk/openai-compatible` and `@ai-sdk/openai` serialize into standard
 *    `{ type: "image_url", image_url: { url: "data:image/...;base64,..." } }` vision blocks.
 */
export function promoteToolResultImagesInPrompt(prompt: V4Prompt): V4Prompt {
  let changed = false;
  const nextPrompt: V4Message[] = [];

  for (let i = 0; i < prompt.length; i += 1) {
    const message = prompt[i];
    if (!message) continue;
    if (message.role !== 'tool') {
      nextPrompt.push(message);
      continue;
    }

    const promotedParts: V4UserPart[] = [];
    const nextToolContent: V4ToolPart[] = [];

    for (const part of message.content) {
      if (part.type !== 'tool-result' || part.output.type !== 'content') {
        nextToolContent.push(part);
        continue;
      }

      const imageParts: V4ToolResultFilePart[] = [];
      const textSnippets: string[] = [];

      for (const item of part.output.value) {
        if (item.type === 'file' && isImageMediaType(item.mediaType)) {
          imageParts.push(item);
        } else if (item.type === 'text') {
          if (item.text.trim()) {
            textSnippets.push(item.text.trim());
          }
        }
      }

      if (imageParts.length === 0) {
        nextToolContent.push(part);
        continue;
      }

      changed = true;

      const caption =
        textSnippets.length > 0
          ? textSnippets.join('\n')
          : `工具 ${part.toolName} 返回了图像内容，请直接通过视觉读取图像中的文字、数值与细节：`;

      promotedParts.push({ type: 'text', text: caption });
      for (const img of imageParts) {
        promotedParts.push(toUserImageFilePart(img));
      }

      const toolSummary =
        textSnippets.length > 0
          ? `${textSnippets.join(' ')}（共 ${imageParts.length} 张截图已通过紧随其后的多模态用户消息附送，请直接看图识别。）`
          : `已获取 ${imageParts.length} 张截图并通过紧随其后的多模态用户消息附送，请直接看图识别。`;

      nextToolContent.push({
        ...part,
        output: {
          type: 'text',
          value: toolSummary,
        },
      });
    }

    if (promotedParts.length === 0) {
      nextPrompt.push(message);
      continue;
    }

    nextPrompt.push({
      ...message,
      content: nextToolContent,
    });

    const following = prompt[i + 1];
    if (following && following.role === 'user') {
      nextPrompt.push({
        ...following,
        content: [...promotedParts, ...following.content],
      });
      i += 1;
    } else {
      nextPrompt.push({
        role: 'user',
        content: promotedParts,
      });
    }
  }

  return changed ? nextPrompt : prompt;
}

export function createToolImagePromotionMiddleware(): LanguageModelMiddleware {
  return {
    specificationVersion: 'v4',
    transformParams: async ({ params }) => {
      const nextPrompt = promoteToolResultImagesInPrompt(params.prompt);
      if (nextPrompt === params.prompt) {
        return params;
      }
      return {
        ...params,
        prompt: nextPrompt,
      };
    },
  };
}
