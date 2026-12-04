package com.moforge.springai.rag;

/**
 * RagService 接口。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 19:20
 * @Version: 1.0
 */
public interface RagService {

    void init();

    boolean isEnabled();

    int indexWorkspace(String workspaceDir);

    String queryForIntent(String intent);
}
