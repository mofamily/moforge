/**
 * Image tools。
 *
 * 导出符号：imageInfoTool, imageDescribeTool, createImageTools。
 */
import type { Tool, ToolContext, Message, LLMProvider } from "../types";
import { buildImageDescribePrompt } from "../prompts/image-prompt";
import { readFileSync, statSync } from "fs";
import { extname, resolve } from "path";
import { WorkspaceAuthorizer } from "../security/workspace-auth";
import { checkProtectedPath } from "../security/protected-path";
import { realResolveWithin } from "../security/real-path";

/**
 * 图片处理工具（问题6/§4.6.2-2）。
 *
 * 首版提供：
 * - image_info：读取图片文件的基本信息（尺寸/类型/大小），不依赖 sharp
 * - image_describe：用多模态 LLM（通过 context.provider，由 agent-loop 注入）生成图片描述
 *
 * image_resize（用 sharp 缩放）留后续——sharp 体积大，首版不上。
 */

/**
 * 图片工具的路径解析——#174 起与文件工具**同一套**围栏（此前是第三套实现）：
 *   ① WorkspaceAuthorizer.assertWithin：工作目录或授权目录内才放行（旧实现硬绑工作目录，
 *      用户在授权卡里批准的目录对图片工具无效，口径分裂）；
 *   ② realResolveWithin + 复检：拦 symlink 逃逸（旧实现没有这一层）；
 *   ③ checkProtectedPath：用共享的 16 条凭据黑名单（旧实现走 security-manager.validatePath，
 *      规则集不同、且那条路径黑名单在 Windows 上因分隔符问题整条失效，见 #169）。
 */
function resolveInWorkspace(rawPath: unknown, ctx: ToolContext): string {
  const abs = resolve(ctx.workspacePath, String(rawPath ?? ""));
  const auth = new WorkspaceAuthorizer(ctx.workspacePath, ctx.sessionId);
  const verdict = auth.assertWithin(abs);
  if (!verdict.ok) {
    throw new Error(
      `路径越界: "${rawPath}" 不在工作目录或授权目录内 (请求绝对路径: ${verdict.requestedDir})`,
    );
  }
  const real = realResolveWithin(abs);
  const realVerdict = auth.assertWithin(real);
  if (!realVerdict.ok) {
    throw new Error(
      `路径越界(symlink): "${rawPath}" 经符号链接解析后逃出授权目录 (${real})`,
    );
  }
  checkProtectedPath(real);
  return abs;
}

export const imageInfoTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "image_info",
      description: "读取图片文件的基本信息（文件大小、扩展名、是否为图片格式），不读取二进制内容",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "图片文件路径" },
        },
        required: ["path"],
      },
    },
  },
  riskLevel: "moderate",
  requiresApproval: true,
  handler: async (params, context) => {
    const filePath = resolveInWorkspace(params.path, context);
    try {
      const stat = statSync(filePath);
      const ext = extname(filePath).toLowerCase();
      const imageExts = [".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".svg"];
      const isImage = imageExts.includes(ext);
      return {
        success: true,
        output: JSON.stringify({
          path: filePath,
          size: stat.size,
          sizeFormatted:
            stat.size > 1024 * 1024
              ? `${(stat.size / 1024 / 1024).toFixed(2)} MB`
              : `${(stat.size / 1024).toFixed(1)} KB`,
          extension: ext,
          isImage,
        }),
      };
    } catch (err: any) {
      return { success: false, output: "", error: err.message };
    }
  },
};

export const imageDescribeTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "image_describe",
      description:
        "用多模态 LLM 生成图片描述（前提：当前会话的模型支持 vision，如 gpt-4o/qwen-vl）。读取图片为 base64 并发给 LLM。",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "图片文件路径" },
          prompt: {
            type: "string",
            description: '描述需求（如"描述这张图片的内容"或"提取图中的文字"）',
          },
        },
        required: ["path"],
      },
    },
  },
  riskLevel: "moderate",
  requiresApproval: true,
  handler: async (params, context) => {
    const filePath = resolveInWorkspace(params.path, context);
    // m3：prompt 可能为空/纯空白（某些 vision provider 会对空 text 块 400），trim 后为空则回退默认文案
    const prompt = buildImageDescribePrompt(params.prompt);
    try {
      const buffer = readFileSync(filePath);
      const ext = extname(filePath).toLowerCase().slice(1) || "png";
      const mimeMap: Record<string, string> = {
        png: "image/png",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        webp: "image/webp",
        gif: "image/gif",
        bmp: "image/bmp",
      };
      const mime = mimeMap[ext] || "image/png";
      const base64 = buffer.toString("base64");
      const dataUrl = `data:${mime};base64,${base64}`;

      // 通过 agent-loop 注入到 ToolContext 的 provider 调用多模态 LLM（§4.6.2）
      const provider = context.provider as LLMProvider | undefined;
      if (!provider || typeof provider.chat !== "function") {
        return { success: false, output: "", error: "当前会话无可用 Provider，无法调用多模态能力" };
      }

      // 构造 vision 消息（OpenAI 兼容格式，对齐 core 的 Message/ContentBlock 类型）
      const messages: Message[] = [
        {
          role: "user",
          content: [
            { type: "text" as const, text: prompt },
            { type: "image_url" as const, image_url: { url: dataUrl } },
          ],
        },
      ];

      // 非流式调用（只需最终结果）：provider.chat(messages, options)
      const result = await provider.chat(messages, { model: context.model || "", maxTokens: 500 });
      let description = "";
      for await (const chunk of result) {
        if (chunk.content) description += chunk.content;
      }
      return { success: true, output: description || "（无描述）" };
    } catch (err: any) {
      return { success: false, output: "", error: err.message };
    }
  },
};

/** 创建图片工具集：image_info（轻量元信息）+ image_describe（多模态 LLM 描述）。image_resize 等留待后续。 */
export function createImageTools(): Tool[] {
  return [imageInfoTool, imageDescribeTool];
}
