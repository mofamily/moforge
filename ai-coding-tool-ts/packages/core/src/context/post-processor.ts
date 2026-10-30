/**
 * Post processor。
 *
 * 导出符号：PostProcessor。
 */
import type { RagService } from "../rag/rag-service";

import type { ConversationTurn } from "../rag/rag-types";

import { ThreadManager } from "./thread-manager";

import type { LLMProvider } from "../types";

import { buildTopicSummaryPrompt } from "../prompts/topic-prompt";



/**

 * 对话后处理器 — 在每轮对话结束后做索引与摘要。

 *

 * 职责：将本轮 user/assistant 写入向量库（供后续记忆检索），

 * 并在话题轮次达到阈值时调用 LLM 生成/更新话题摘要。

 */

export class PostProcessor {

  /** 底层 RAG 服务（会话历史索引） */

  private ragService: RagService;

  /** 话题线程管理器（记录轮次归属与摘要） */

  private threadManager: ThreadManager;



/**
 * 构造对话后处理器。
 * @param ragService 底层 RAG 服务，用于本轮对话的向量索引
 * @param threadManager 话题线程管理器，用于记录轮次归属与触发摘要
 */
  constructor(ragService: RagService, threadManager: ThreadManager) {

    this.ragService = ragService;

    this.threadManager = threadManager;

  }



  /**

   * 处理一轮对话的收尾工作：索引本轮 + 必要时生成话题摘要。

   *

   * @param sessionId 会话 ID

   * @param turnId 轮次序号

   * @param threadId 所属话题 ID

   * @param userMessage 用户消息

   * @param assistantMessage 助手消息（截取前 2000 字入库）

   * @param options.skipIndexing 跳过索引（仅更新线程）

   * @param options.provider 用于生成摘要的 LLM Provider

   * @returns 索引是否入队、是否触发摘要、摘要内容

   */

  async process(

    sessionId: string,

    turnId: number,

    threadId: string,

    userMessage: string,

    assistantMessage: string,

    options?: { skipIndexing?: boolean; provider?: LLMProvider },

  ): Promise<{

    indexingQueued: boolean;

    shouldSummarize: boolean;

    summary?: string;

  }> {

    this.threadManager.addTurnToThread(sessionId, threadId, turnId);



    if (!options?.skipIndexing) {

      const turns: ConversationTurn[] = [

        {

          turnId,

          role: "user",

          content: userMessage,

          timestamp: Date.now() - 1,

        },

        {

          turnId,

          role: "assistant",

          content: assistantMessage.slice(0, 2000), // 入库截断，控制向量存储体积

          timestamp: Date.now(),

        },

      ];

      this.ragService.indexConversation(sessionId, turns).catch(() => {});

    }



    // 话题累计 6 轮后触发摘要，避免上下文无限增长

    const shouldSummarize = this.threadManager.shouldSummarize(sessionId, threadId, 6);

    let summary: string | undefined;



    if (shouldSummarize && options?.provider) {

      const thread = this.threadManager.getThread(sessionId, threadId);

      if (thread) {

        const factContent = this.threadManager

          .getKeyFactsForThread(sessionId, threadId)

          .map((f) => f.content)

          .join("; ");



        const prompt = buildTopicSummaryPrompt({

          threadName: thread.name,

          userMessage,

          assistantMessage,

          factContent,

        });



        try {

          const messages = [{ role: "user" as const, content: prompt }];

          let result = "";

          for await (const chunk of options.provider.chat(messages, { model: "" })) {

            if (chunk.content) result += chunk.content;

          }

          summary = result.trim().slice(0, 500);

          this.threadManager.updateThreadSummary(sessionId, threadId, summary);

        } catch {

          /* summary generation failed */

        }

      }

    }



    return { indexingQueued: true, shouldSummarize, summary };

  }

}

