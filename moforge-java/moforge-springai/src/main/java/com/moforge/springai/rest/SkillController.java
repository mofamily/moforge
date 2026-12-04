package com.moforge.springai.rest;

import com.moforge.springai.skill.SkillService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

/**
 * 技能调试接口：暴露当前已加载的技能清单，便于确认「启动自动载入」是否生效。
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */

@RestController
@RequestMapping("/api")
public class SkillController {

    /**
     * 技能服务：提供已加载的技能清单。
     */
    private final SkillService skillService;

    /**
     * Skill Controller。
     *
     * @param skillService skill Service
     */
    public SkillController(SkillService skillService) {
        this.skillService = skillService;
    }

    /**
     * 返回已加载技能清单与扫描目录（用于调试确认启动自动载入是否生效）。
     *
     * @return 包含 count / skills / skillsDir 的信息
     */
    @GetMapping("/skills")
    public Map<String, Object> listSkills() {
        List<String> names = skillService.listSkillNames();
        return Map.of("count", names.size(), "skills", names,
                "skillsDir", skillService.skillsDirHint());
    }
}
