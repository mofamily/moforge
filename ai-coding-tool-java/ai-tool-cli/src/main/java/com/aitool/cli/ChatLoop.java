package com.aitool.cli;

import com.aitool.core.agent.*;
import com.aitool.core.llm.*;
import com.aitool.core.model.*;
import com.aitool.core.tools.*;

import java.util.*;

/**
 * CLI 对话循环 -- Phase 2 Agent 模式。
 *
 * 集成 AgentLoopImpl，AI 可以自主调用工具：
 * - 读取/写入/编辑文件
 * - 搜索代码（grep/glob）
 * - 执行 Shell 命令
 */
public class ChatLoop {

    private final AgentLoopImpl agent;
    private final Scanner scanner = new Scanner(System.in);

    public ChatLoop(LLMProvider provider, String model, String workspacePath) {
        // 创建工具注册表，注册所有 Phase 2 工具
        ToolRegistry toolRegistry = new ToolRegistry();
        toolRegistry.registerAll(FileTools.createAll());
        toolRegistry.register(BashTool.create());
        toolRegistry.registerAll(SearchTools.createAll());

        this.agent = new AgentLoopImpl(provider, toolRegistry, model, 30, workspacePath);
    }

    public void start() {
        System.out.println("AI Coding Tool (Java) - Phase 2 Agent 模式");
        System.out.println("Tools: read_file, write_file, edit_file, list_files, bash, grep, glob");
        System.out.println("输入消息开始对话，输入 /exit 退出，输入 /clear 清空历史");
        System.out.println();

        while (true) {
            System.out.print("\nYou > ");
            String input = scanner.nextLine().trim();

            if (input.isEmpty()) continue;
            if ("/exit".equals(input)) { System.out.println("再见！"); break; }
            if ("/clear".equals(input)) { agent.clearHistory(); System.out.println("对话历史已清空。"); continue; }

            System.out.print("\nAI  > ");

            agent.run(input, event -> {
                if (event instanceof TextEvent te) {
                    System.out.print(te.content());
                } else if (event instanceof ToolStartEvent ts) {
                    System.out.printf("\n  [工具] %s(%s)...", ts.toolName(), ts.params());
                } else if (event instanceof ToolEndEvent te) {
                    String preview = te.result().output();
                    if (preview.length() > 200) preview = preview.substring(0, 200) + "...";
                    System.out.print(te.result().success()
                            ? "\n  [完成] " + preview.split("\n")[0]
                            : "\n  [失败] " + (te.result().error() != null ? te.result().error() : "未知错误"));
                    System.out.print("\n\nAI  > ");
                } else if (event instanceof ErrorEvent ee) {
                    System.err.println("\n[错误] " + ee.message());
                }
                // DoneEvent: no action needed
            });

            System.out.println();
        }
        scanner.close();
    }
}
