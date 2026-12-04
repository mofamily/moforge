package com.moforge.springai.rest;

import java.util.List;

/**
 * WorkspaceService 接口。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 19:20
 * @Version: 1.0
 */
public interface WorkspaceService {

    void init();

    List<WorkspaceInfo> list();

    WorkspaceInfo create(String name, String path);

    WorkspaceInfo get(String id);

    WorkspaceInfo update(String id, String name, String path);

    boolean delete(String id);
}
