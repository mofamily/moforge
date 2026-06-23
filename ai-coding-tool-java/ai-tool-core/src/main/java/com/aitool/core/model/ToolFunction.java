package com.aitool.core.model;

import java.util.Map;

/**
 * 工具函数定义 -- Function Calling 工具描述的一部分。
 */
public record ToolFunction(String name, String description, Map<String, Object> parameters) {}
