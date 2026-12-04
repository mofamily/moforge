package com.moforge.springai.skill;

import java.util.List;

/**
 * SkillService 接口。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 19:20
 * @Version: 1.0
 */
public interface SkillService {

    void load();

    SkillRegistry registry();

    String systemContext();

    String contextForIntent(String intent);

    List<String> listSkillNames();

    String skillsDirHint();
}
