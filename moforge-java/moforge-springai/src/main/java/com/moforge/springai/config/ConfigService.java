package com.moforge.springai.config;

import java.io.IOException;
import java.util.List;
import java.util.Map;

/**
 * ConfigService 接口。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 19:20
 * @Version: 1.0
 */
public interface ConfigService {

    void init();

    AppConfig getConfig();

    AppConfig.ProviderConfig getActiveProvider();

    List<Map<String, String>> listModels();

    String skillsDir();

    void saveConfig(AppConfig newConfig) throws IOException;
}
