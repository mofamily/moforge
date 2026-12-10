import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import path from "node:path";
import test, { after } from "node:test";

// 必须在导入 core/app 之前隔离；模块级 DATA_DIR 与 AUTH_TOKEN 只读取一次。
const sandbox = mkdtempSync(path.join(tmpdir(), "mofang-family-test-"));
const dataDir = path.join(sandbox, "data");
const env = {
  APPDATA: path.join(sandbox, "appdata"),
  LOCALAPPDATA: path.join(sandbox, "localappdata"),
  HOME: sandbox,
  USERPROFILE: sandbox,
  MOFORGE_DATA_DIR: dataDir,
  AUTH_TOKEN: "separate-web-auth-token",
};
const previous = {
  APPDATA: process.env.APPDATA,
  LOCALAPPDATA: process.env.LOCALAPPDATA,
  HOME: process.env.HOME,
  USERPROFILE: process.env.USERPROFILE,
  MOFORGE_DATA_DIR: process.env.MOFORGE_DATA_DIR,
  AUTH_TOKEN: process.env.AUTH_TOKEN,
};
Object.assign(process.env, env);
after(() => {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try { core.getSessionManager().close(); } catch { /* 未初始化时无需关闭 */ }
  rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const kernel = await import("@mofamily/kernel");
const core = await import("@moforge/core");
const { createApp } = await import("../dist/app.js");
const {
  ensureFamilyToken,
  FAMILY_PRODUCT_ID,
  registryEnabled,
  resolveFamilyDataDir,
  startFamilyRegistry,
} = await import("../dist/family.js");

async function listen(app) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  return server;
}

async function close(server) {
  if (!server.listening) return;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

test("data directory override is shared with core resolution", () => {
  assert.equal(resolveFamilyDataDir(sandbox, env), dataDir);
  assert.equal(resolveFamilyDataDir(sandbox, { ...env, MOFORGE_DATA_DIR: undefined }), path.join(sandbox, ".moforge"));
  mkdirSync(path.join(sandbox, ".ai-coding-tool"));
  assert.equal(resolveFamilyDataDir(sandbox, { ...env, MOFORGE_DATA_DIR: undefined }), path.join(sandbox, ".ai-coding-tool"));
  mkdirSync(path.join(sandbox, ".moforge"));
  writeFileSync(path.join(sandbox, ".moforge", "config.json"), "{}");
  assert.equal(resolveFamilyDataDir(sandbox, { ...env, MOFORGE_DATA_DIR: undefined }), path.join(sandbox, ".moforge"));
});

test("isolated and test processes cannot register unless explicitly enabled", () => {
  // v3 起 MOFORGE_DATA_DIR 是每个正常用户都会注入的托管 env，不能再据此推断隔离测试。
  assert.equal(registryEnabled({ MOFORGE_DATA_DIR: dataDir }), true);
  assert.equal(registryEnabled({ MOFORGE_ISOLATED: "1" }), false);
  assert.equal(registryEnabled({ NODE_TEST_CONTEXT: "1" }), false);
  assert.equal(registryEnabled({ MOFORGE_ISOLATED: "1", MOFORGE_REGISTRY: "1" }), true);
  assert.equal(registryEnabled({ MOFORGE_REGISTRY: "0" }), false);
  assert.equal(registryEnabled({}), true);
});

test("family token stays stable and has private permissions", async () => {
  const first = await ensureFamilyToken(dataDir);
  const second = await ensureFamilyToken(dataDir);
  assert.equal(first, second);
  assert.ok(first.length >= 32);
  assert.equal(readFileSync(path.join(dataDir, "token"), "utf8"), first);
  if (process.platform !== "win32") assert.equal(statSync(path.join(dataDir, "token")).mode & 0o777, 0o600);
});

test("real app family endpoint is independent of AUTH_TOKEN and returns a kernel envelope", async () => {
  const token = await ensureFamilyToken(dataDir);
  const { app, httpServer } = createApp({ familyToken: token });
  const server = await listen(app);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const denied = await fetch(`${base}/family/health`);
    assert.equal(denied.status, 401);
    const wrongAuth = await fetch(`${base}/family/health`, { headers: { Authorization: `Bearer ${env.AUTH_TOKEN}` } });
    assert.equal(wrongAuth.status, 401);
    const browser = await fetch(`${base}/family/health`, {
      headers: { Authorization: `Bearer ${token}`, Origin: "http://localhost:1421" },
    });
    assert.equal(browser.status, 403);
    const missing = await fetch(`${base}/family/missing`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(missing.status, 404);
    const response = await fetch(`${base}/family/health`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200);
    const verified = kernel.verifyEnvelope(await response.json());
    assert.equal(verified.product, FAMILY_PRODUCT_ID);
    assert.equal(verified.phase, "ready");
    const protectedApi = await fetch(`${base}/api/config`);
    assert.equal(protectedApi.status, 401);
  } finally {
    httpServer.closeAllConnections?.();
    await close(server);
  }
});

test("registry stores actual port and real familyCall discovers and invokes it", async () => {
  const token = await ensureFamilyToken(dataDir);
  const { app } = createApp({ familyToken: token });
  const server = await listen(app);
  const port = server.address().port;
  const logs = [];
  const registryEnv = { ...env, MOFORGE_REGISTRY: "1" };
  const lifecycle = await startFamilyRegistry({
    port,
    dataDir,
    version: "0.1.0-test",
    env: registryEnv,
    log: (message) => logs.push(message),
  });
  try {
    assert.ok(logs.length === 0, `family self-check failed: ${logs.join("; ")}`);
    const entries = await kernel.list({ env: registryEnv });
    const own = entries.find((entry) => entry.id === FAMILY_PRODUCT_ID);
    assert.equal(own.port, port);
    assert.equal(own.dataDir, dataDir);
    assert.equal(own.instanceId, lifecycle.instanceId);
    const called = await kernel.familyCall({
      productId: FAMILY_PRODUCT_ID,
      path: "/family/health",
      env: registryEnv,
    });
    assert.equal(called.ok, true);
    assert.equal(called.json.product, FAMILY_PRODUCT_ID);
  } finally {
    await lifecycle.stop();
    await lifecycle.stop();
    server.closeAllConnections?.();
    await close(server);
  }
  assert.equal((await kernel.list({ env: registryEnv })).some((entry) => entry.id === FAMILY_PRODUCT_ID), false);
});

test("an old instance cannot unregister a newer registry owner", async () => {
  const { app } = createApp({ familyToken: await ensureFamilyToken(dataDir) });
  const server = await listen(app);
  const registryEnv = { ...env, MOFORGE_REGISTRY: "1" };
  const options = { port: server.address().port, dataDir, version: "test", env: registryEnv, log: () => {} };
  const old = await startFamilyRegistry(options);
  const current = await startFamilyRegistry(options);
  try {
    await old.stop();
    const entries = await kernel.list({ env: registryEnv });
    assert.equal(entries.find((entry) => entry.id === FAMILY_PRODUCT_ID)?.instanceId, current.instanceId);
  } finally {
    await current.stop();
    await old.stop();
    server.closeAllConnections?.();
    await close(server);
  }
});

test("disabled lifecycle creates no real registry directory", async () => {
  const registryRoot = path.join(sandbox, "disabled-appdata");
  const lifecycle = await startFamilyRegistry({
    port: 1,
    dataDir,
    version: "test",
    env: { ...env, APPDATA: registryRoot, MOFORGE_REGISTRY: "0" },
  });
  await lifecycle.stop();
  assert.equal(existsSync(path.join(registryRoot, "MoFamily", "registry")), false);
});

// 内容梳理：真实回环模型服务 + 真实墨坊应用 + 真实 registry + 内核客户端，全程不替换传输。
async function listenModel(upstream) {
  const server = createServer(upstream);
  await new Promise((resolve, reject) => {
    server.listen(0, "127.0.0.1", resolve);
    server.once("error", reject);
  });
  return server;
}

function readJson(req) {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => resolve(raw ? JSON.parse(raw) : {}));
  });
}

test("family refine uses the active provider and only keeps anchors and references from the request", async () => {  const seen = [];
  let failUpstream = false;
  const upstream = await listenModel(async (req, res) => {
    const body = await readJson(req);
    seen.push({ authorization: req.headers.authorization, url: req.url, model: body.model, temperature: body.temperature, tools: body.tools });
    if (failUpstream) { res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "quota" } })); return; }
    const output = {
      summary: "摘要",
      point_anchors: ["p2", "编造的锚点", "p1"],
      references: [{ title: "站内", url: "https://example.com/a" }, { title: "伪造", url: "https://evil.example/x" }],
    };
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message: { content: "结果如下：\n" + JSON.stringify(output) } }] }));
  });
  const { loadConfig, saveConfig } = await import("../dist/routes/config.js");
  const modelPort = upstream.address().port;
  saveConfig({
    ...loadConfig(),
    providers: [{ id: "family-test", name: "家族测试模型", baseURL: `http://127.0.0.1:${modelPort}/v1`, apiKey: "family-test-key", model: "family-test-model" }],
    activeProvider: "family-test",
  });
  const token = await ensureFamilyToken(dataDir);
  const { app, httpServer } = createApp({ familyToken: token });
  const server = await listen(app);
  const base = `http://127.0.0.1:${server.address().port}`;
  const registryEnv = { ...env, MOFORGE_REGISTRY: "1" };
  const lifecycle = await startFamilyRegistry({ port: server.address().port, dataDir, version: "0.1.0-test", env: registryEnv, log: () => {} });
  const request = { title: "标题", source_url: "https://example.com/a", points: [{ anchor: "p1", content: "一", verify_url: "https://example.com/a" }, { anchor: "p2", content: "二" }] };
  try {
    const refined = await kernel.familyApi.mofang.refine(request, { env: registryEnv });
    assert.equal(refined.ok, true, refined.error);
    assert.deepEqual(refined.data, {
      summary: "摘要", point_anchors: ["p2", "p1"], references: [{ title: "站内", url: "https://example.com/a" }],
      model: "family-test-model", provider: "family-test",
    });
    assert.equal(seen[0].authorization, "Bearer family-test-key");
    assert.equal(seen[0].url, "/v1/chat/completions");
    assert.equal(seen[0].model, "family-test-model");
    assert.equal(seen[0].temperature, 0);
    assert.equal(seen[0].tools, undefined, "内容梳理不携带工具");

    const denied = await fetch(`${base}/family/refine`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(request) });
    assert.equal(denied.status, 401);
    const browser = await fetch(`${base}/family/refine`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, Origin: "http://localhost:1421", "content-type": "application/json" }, body: JSON.stringify(request),
    });
    assert.equal(browser.status, 403);
    const invalid = await kernel.familyCall({ productId: FAMILY_PRODUCT_ID, path: kernel.FAMILY_API.mofang.refine, method: "POST", body: { points: [] }, env: registryEnv });
    assert.equal(invalid.ok, false);
    assert.equal(invalid.status, 400);
    assert.match(invalid.error, /points 不能为空/);

    failUpstream = true;
    const failed = await kernel.familyApi.mofang.refine(request, { env: registryEnv });
    assert.equal(failed.ok, false);
    assert.equal(failed.status, 502);
    assert.match(failed.error, /quota/);
    assert.equal(JSON.stringify(refined).includes("family-test-key"), false, "密钥不出现在结果里");
  } finally {
    await lifecycle.stop();
    httpServer.closeAllConnections?.();
    await close(server);
    upstream.closeAllConnections?.();
    await new Promise((resolve) => upstream.close(() => resolve()));
  }
});

test("family chat is the unified model channel: messages pass through, model forced to the active provider", async () => {
  const seen = [];
  const upstream = await listenModel(async (req, res) => {
    const body = await readJson(req);
    seen.push({ url: req.url, model: body.model, messages: body.messages, temperature: body.temperature, max_tokens: body.max_tokens });
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message: { content: "通用通道回复" } }] }));
  });
  const { loadConfig, saveConfig } = await import("../dist/routes/config.js");
  const { app, httpServer } = createApp({ familyToken: await ensureFamilyToken(dataDir) });
  const server = await listen(app);
  const registryEnv = { ...env, MOFORGE_REGISTRY: "1" };
  const lifecycle = await startFamilyRegistry({ port: server.address().port, dataDir, version: "0.1.0-test", env: registryEnv, log: () => {} });
  try {
    saveConfig({
      ...loadConfig(),
      providers: [{ id: "family-test", name: "家族测试模型", baseURL: `http://127.0.0.1:${upstream.address().port}/v1`, apiKey: "family-test-key", model: "family-test-model" }],
      activeProvider: "family-test",
    });

    const chat = await kernel.familyApi.mofang.chat(
      { messages: [{ role: "system", content: "你是测试系统提示词" }, { role: "user", content: "你好" }], temperature: 0.3, max_tokens: 512 },
      { env: registryEnv },
    );
    assert.equal(chat.ok, true, chat.error);
    assert.deepEqual(chat.data, { content: "通用通道回复", model: "family-test-model", provider: "family-test" });
    assert.equal(seen[0].url, "/v1/chat/completions");
    assert.equal(seen[0].model, "family-test-model", "模型强制为墨坊当前启用提供方");
    assert.deepEqual(seen[0].messages, [{ role: "system", content: "你是测试系统提示词" }, { role: "user", content: "你好" }], "messages 原样透传");
    assert.equal(seen[0].temperature, 0.3);
    assert.equal(seen[0].max_tokens, 512);

    // 调用方不得指定模型（统一通道只用墨坊启用的模型）
    const rejected = await kernel.familyApi.mofang.chat({ model: "other", messages: [{ role: "user", content: "你好" }] }, { env: registryEnv });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.status, 400);
    assert.match(rejected.error, /不允许指定 model/);

    const denied = await fetch(`http://127.0.0.1:${server.address().port}/family/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: "你好" }] }) });
    assert.equal(denied.status, 401);
    assert.equal(JSON.stringify(chat).includes("family-test-key"), false, "密钥不出现在结果里");
  } finally {
    await lifecycle.stop();
    await close(server);
    httpServer.closeAllConnections?.();
    upstream.closeAllConnections?.();
    await new Promise((resolve) => upstream.close(() => resolve()));
  }
});
