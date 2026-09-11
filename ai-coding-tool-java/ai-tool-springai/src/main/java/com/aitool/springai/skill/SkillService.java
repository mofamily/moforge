package com.aitool.springai.skill;

import com.aitool.springai.config.ConfigService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import jakarta.annotation.PostConstruct;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

/**
 * 技能服务：在 Agent 启动（应用启动）时扫描并载入技能目录，注入注册表。
 * <p>满足「agent 启动的时候自己载入相关的技能」：启动时同时加载（1）jar 内置示例技能
 * {@code resources/skills/*} 与（2）外部技能目录 {@code config.json#skillsDir}（默认
 * {@code ~/.ai-coding-tool/skills}）。运行期按意图渐进式披露（{@link #contextForIntent}）。</p>
 
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
*/
@Service
public class SkillService {

    private static final Logger log = LoggerFactory.getLogger(SkillService.class);

    /** jar 内置示例技能资源（打包后也能从 classpath 读取）。 */
    private static final String[] BUNDLED = {
            "skills/code-review.md",
            "skills/refactor.md"
    };

    private final ConfigService configService;
    private final SkillRegistry registry = new SkillRegistry();

    public SkillService(ConfigService configService) {
        this.configService = configService;
    }

    @PostConstruct
    public void load() {
        int before = registry.size();
        // 1) 内置示例技能
        for (String res : BUNDLED) {
            try (InputStream in = getClass().getClassLoader().getResourceAsStream("/" + res)) {
                if (in != null) {
                    registry.register(SkillLoader.parseString(new String(in.readAllBytes()), res));
                }
            } catch (IOException e) {
                log.warn("加载内置技能失败: {}", res, e);
            }
        }
        // 2) 外部技能目录
        String dir = configService.skillsDir();
        try {
            Path p = Path.of(dir);
            if (Files.isDirectory(p)) {
                try (var stream = Files.list(p)) {
                    stream.filter(f -> {
                        String n = f.getFileName().toString().toLowerCase();
                        return n.endsWith(".md") || n.endsWith(".json");
                    }).forEach(f -> {
                        try {
                            registry.register(SkillLoader.parse(f));
                        } catch (IOException e) {
                            log.warn("加载外部技能失败: {}", f, e);
                        }
                    });
                }
            }
        } catch (Exception e) {
            log.warn("扫描外部技能目录失败: {}", dir, e);
        }
        log.info("技能加载完成：共 {} 个（本次新增 {}）", registry.size(), registry.size() - before);
    }

    public SkillRegistry registry() {
        return registry;
    }

    /** 全部技能的常驻系统上下文（注入 agent 系统提示）。 */
    public String systemContext() {
        return registry.toSystemContext();
    }

    /** 按意图匹配的相关技能指令（渐进式披露）。 */
    public String contextForIntent(String intent) {
        return registry.toContextForIntent(intent);
    }

    /** 列出已加载技能名（供 /api/skills 调试）。 */
    public List<String> listSkillNames() {
        return registry.all().stream().map(SkillDefinition::getName).toList();
    }

    /** 当前扫描的技能目录（供 /api/skills 调试展示）。 */
    public String skillsDirHint() {
        return configService.skillsDir();
    }
}
