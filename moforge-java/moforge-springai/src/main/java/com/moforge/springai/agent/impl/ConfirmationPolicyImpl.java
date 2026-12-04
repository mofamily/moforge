package com.moforge.springai.agent.impl;

import com.moforge.springai.agent.ConfirmationPolicy;
import com.moforge.springai.agent.PlanStep;
import org.springframework.stereotype.Component;

import java.util.Set;

/**
 * 确认策略：决定某个任务步骤是否需要走 HITL 授权门（对齐 deepagent confirmation_policy）。
 * <p>首版规则：步骤文本命中「危险/命令执行」关键词即需确认；其余（safe/risky 但非命令）直接执行。
 * 后续可扩展为按 config.json 的 preset（strict / normal / loose）分级。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */
@Component
public class ConfirmationPolicyImpl implements ConfirmationPolicy {

    /**
     * 命中即需走 HITL 授权门的「危险 / 命令执行」关键词集合（匹配时统一转小写）。
     */
    private static final Set<String> DANGER_KEYWORDS = Set.of(
            "执行命令", "运行命令", "run_command", "删除", "移除", "deploy", "部署",
            "格式化", "安装依赖", "npm install", "mvn", "rm ", "kill", "重启", "停止服务"
    );

    /**
     * 判定某步骤是否需经 HITL 授权门。
     *
     * <p>规则：将步骤标题与描述拼接后转小写，若包含任一危险关键词则返回 true（需用户确认），否则免确认。</p>
     *
     * @param step 待判定步骤（title / description 为 null 时按空串处理）
     * @return 需确认返回 true，否则 false
     */
    public boolean needsApproval(PlanStep step) {
        String text = ((step.title == null ? "" : step.title) + " "
                + (step.description == null ? "" : step.description)).toLowerCase();
        for (String kw : DANGER_KEYWORDS) {
            if (text.contains(kw.toLowerCase())) {
                return true;
            }
        }
        return false;
    }
}
