/**
 * 图片工具提示词构建模块
 *
 * 多模态图片描述工具（image-tools）用到的 LLM 提示词集中于此：
 * - IMAGE_DESCRIPTION_FALLBACK：用户未给描述需求时的默认兜底文案。
 * - buildImageDescribePrompt：优先级合并用户需求与兜底文案。
 */

/**
 * 图片描述的默认兜底提示词。
 *
 * 当用户调用图片描述工具但未给出具体描述需求时，使用此默认文案
 * （部分 vision provider 对空 text 块会返回 400，故需非空兜底）。
 */
export const IMAGE_DESCRIPTION_FALLBACK = "请描述这张图片的内容";

/**
 * 构建图片描述提示词。
 *
 * 优先使用用户提供的描述需求；为空/非字符串时回退到默认兜底文案
 * （部分 vision provider 对空 text 块会返回 400，故需非空兜底）。
 *
 * @param userPrompt 用户提供的描述需求（运行时类型未知，内部做字符串校验）
 * @returns 最终用于多模态调用的文本提示词
 */
export function buildImageDescribePrompt(userPrompt?: unknown): string {
  return (typeof userPrompt === "string" ? userPrompt.trim() : "") || IMAGE_DESCRIPTION_FALLBACK; // 校验+去空格，为空则回退兜底（避免 vision provider 收到空 text 报 400）
}
