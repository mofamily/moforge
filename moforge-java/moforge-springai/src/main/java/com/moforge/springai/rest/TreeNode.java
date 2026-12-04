package com.moforge.springai.rest;

import java.util.List;

/**
 * 前端文件树节点：目录含 children，文件不含。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 17:43
 * @Version: 1.0
 */
class TreeNode {
    public String path;
    public String name;
    public String type;
    public boolean expanded;
    public List<TreeNode> children;
}
