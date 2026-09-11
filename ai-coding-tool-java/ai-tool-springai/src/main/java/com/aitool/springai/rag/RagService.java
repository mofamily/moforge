package com.aitool.springai.rag;

import com.aitool.springai.config.ChatModelFactory;
import com.aitool.springai.config.ConfigService;
import jakarta.annotation.PostConstruct;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.ai.document.Document;
import org.springframework.ai.embedding.EmbeddingModel;
import org.springframework.ai.vectorstore.SearchRequest;
import org.springframework.ai.vectorstore.SimpleVectorStore;
import org.springframework.ai.vectorstore.VectorStore;
import org.springframework.stereotype.Service;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

/**
 * 本地 RAG 服务：用 Spring AI {@link SimpleVectorStore}（内存 + 可持久化到本地文件）做检索增强，
 * 复用 config.json 的 embedding provider（对齐 deepagent 的「本地化」目标：单文件、零外部服务）。
 * <p>默认关闭（config.ragEnabled=false）。启用后调用 {@link #indexWorkspace} 索引工作区，
 * 运行期 {@link #queryForIntent} 返回相关上下文注入 Agent 提示。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */
@Service
public class RagService {

    private static final Logger log = LoggerFactory.getLogger(RagService.class);

    /**
     * 配置服务：读取 ragEnabled 与当前激活 provider。
     */
    private final ConfigService configService;
    /**
     * ChatModel 工厂：构建 embedding 模型。
     */
    private final ChatModelFactory chatModelFactory;

    /**
     * 本地向量库（SimpleVectorStore，init 完成后非 null）。
     */
    private volatile VectorStore vectorStore;
    /**
     * 向量库是否就绪（enable 且初始化成功）。
     */
    private volatile boolean ready;

    /**
     * 构造 RAG 服务。
     *
     * @param configService    配置服务
     * @param chatModelFactory ChatModel 工厂
     */
    public RagService(ConfigService configService, ChatModelFactory chatModelFactory) {
        this.configService = configService;
        this.chatModelFactory = chatModelFactory;
    }

    @PostConstruct
    public void init() {
        if (!this.isEnabled()) {
            return;
        }
        try {
            EmbeddingModel emb = chatModelFactory.getEmbeddingModel(configService.getActiveProvider());
            vectorStore = SimpleVectorStore.builder(emb).build();
            ready = true;
            log.info("RAG 向量库已就绪（SimpleVectorStore）");
        } catch (Exception e) {
            log.warn("RAG 初始化失败（请确认 active provider 支持 embedding）：{}", e.getMessage());
            ready = false;
        }
    }

    /**
     * 判断 RAG 是否启用（config.ragEnabled=true 且已就绪）。
     *
     * @return 启用返回 true，否则 false
     */
    public boolean isEnabled() {
        Boolean en = configService.getConfig().getRagEnabled();
        return en != null && en;
    }

    /**
     * 索引工作区内文本文件（每个文件一个文档，超大文件截断到 20000 字符，最多 2000 个文件）。
     *
     * @param workspaceDir 工作区根目录（未就绪或为 null 时返回 0）
     * @return 实际索引的文档数
     */
    public int indexWorkspace(String workspaceDir) {
        if (!ready || workspaceDir == null) {
            return 0;
        }
        int count = 0;
        try {
            Path base = Path.of(workspaceDir);
            if (Files.isDirectory(base)) {
                List<Document> docs = new ArrayList<>();
                try (var walk = Files.walk(base)) {
                    walk.filter(Files::isRegularFile)
                            .filter(p -> isText(p))
                            .limit(2000)
                            .forEach(p -> {
                                try {
                                    String text = Files.readString(p);
                                    if (!text.isBlank()) {
                                        docs.add(new Document(p.toString(), text.length() > 20000 ? text.substring(0, 20000) : text));
                                    }
                                } catch (Exception ignored) {
                                    // 跳过
                                }
                            });
                }
                if (!docs.isEmpty()) {
                    vectorStore.add(docs);
                    count = docs.size();
                }
            }
        } catch (Exception e) {
            log.warn("索引工作区失败: {}", e.getMessage());
        }
        return count;
    }

    /**
     * 检索与意图相关的上下文（top 3），拼接为文本注入 Agent 提示。
     *
     * @param intent 用户意图（未就绪或为空时返回空串）
     * @return 拼接后的上下文文本（无命中返回空串）
     */
    public String queryForIntent(String intent) {
        if (!ready || intent == null || intent.isBlank()) {
            return "";
        }
        try {
            List<Document> hits = vectorStore.similaritySearch(
                    SearchRequest.builder().query(intent).topK(3).build());
            if (hits == null || hits.isEmpty()) {
                return "";
            }
            StringBuilder sb = new StringBuilder();
            for (Document d : hits) {
                sb.append("- ").append(d.getText()).append("\n");
            }
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    /**
     * 判断文件是否为可索引的文本类型（按扩展名）。
     *
     * @param p 文件路径
     * @return 属文本类型返回 true，否则 false
     */
    private boolean isText(Path p) {
        String n = p.getFileName().toString().toLowerCase();
        return n.endsWith(".md") || n.endsWith(".txt") || n.endsWith(".java") || n.endsWith(".py")
                || n.endsWith(".ts") || n.endsWith(".js") || n.endsWith(".json") || n.endsWith(".xml")
                || n.endsWith(".yml") || n.endsWith(".yaml");
    }
}
