import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
  assert.equal(registryEnabled({ MOFORGE_DATA_DIR: dataDir }), false);
  assert.equal(registryEnabled({ NODE_TEST_CONTEXT: "1" }), false);
  assert.equal(registryEnabled({ MOFORGE_DATA_DIR: dataDir, MOFORGE_REGISTRY: "1" }), true);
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
