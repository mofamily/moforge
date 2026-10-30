/**
 * 本机系统信息 API。
 *
 * #123：「跟随系统」主题的真实判定源——浏览器沙箱里网页拿不到 Windows 设置
 * （prefers-color-scheme 是浏览器转述的，国产浏览器多数不跟随系统）；
 * 而本应用的 server 跑在用户本机，可以直接读注册表拿到真实系统模式，
 * 为前端「跟随系统」提供绕过浏览器的权威判定。
 */
import { Router } from "express";
import { execFile } from "child_process";
import { logger } from "../logger.js";

export const systemRouter: Router = Router();

interface ThemeCache {
  theme: "dark" | "light" | null;
  at: number;
}

let themeCache: ThemeCache | null = null;
const THEME_CACHE_MS = 10_000;

/** 读 Windows「应用模式」深浅色（个性化→颜色→选择模式）。0x0=深色，0x1=浅色。 */
function readWindowsAppsTheme(): Promise<"dark" | "light" | null> {
  return new Promise((resolve) => {
    execFile(
      "reg",
      ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", "/v", "AppsUseLightTheme"],
      { timeout: 3000 },
      (err, stdout) => {
        if (err) return resolve(null);
        const m = /AppsUseLightTheme\s+REG_DWORD\s+0x([0-9a-fA-F]+)/.exec(String(stdout));
        if (!m) return resolve(null);
        resolve(parseInt(m[1], 16) === 1 ? "light" : "dark");
      },
    );
  });
}

/**
 * GET /api/system/theme — 本机系统深浅色模式。
 * 返回 { theme: "dark" | "light" | null, source }；theme=null 表示无法判定（非 Windows / 注册表读取失败），
 * 前端应回退 prefers-color-scheme。结果缓存 10s（避免频繁 spawn reg 进程）。
 */
systemRouter.get("/theme", async (_req, res) => {
  if (themeCache && Date.now() - themeCache.at < THEME_CACHE_MS) {
    return res.json({ theme: themeCache.theme, source: themeCache.theme ? "registry" : "unavailable", cached: true });
  }
  if (process.platform !== "win32") {
    themeCache = { theme: null, at: Date.now() };
    return res.json({ theme: null, source: "unavailable" });
  }
  try {
    const theme = await readWindowsAppsTheme();
    themeCache = { theme, at: Date.now() };
    if (theme) logger.debug("system", `系统模式（注册表直读）: ${theme}`);
    res.json({ theme, source: theme ? "registry" : "unavailable" });
  } catch (err) {
    themeCache = { theme: null, at: Date.now() };
    res.json({ theme: null, source: "unavailable" });
  }
});

/**
 * #125：弹出 Windows 原生目录选择框（FolderBrowserDialog）——「像系统文件选择器一样选工作目录」。
 * 浏览器安全模型拿不到本地绝对路径（input[type=file] 只给内容不给路径），但本应用 server 运行在
 * 用户桌面会话中，可由 server 代为弹出系统对话框；用户选中后把真实绝对路径返回给前端回填。
 * 并发锁：同一时刻只允许一个对话框；前端超时/用户取消均返回 { path: null }。
 */
let directoryPickerBusy = false;

systemRouter.post("/pick-directory", async (_req, res) => {
  if (process.platform !== "win32") {
    return res.status(400).json({ error: "仅 Windows 支持系统目录选择弹窗" });
  }
  if (directoryPickerBusy) {
    return res.status(409).json({ error: "已有一个目录选择窗口打开中" });
  }
  directoryPickerBusy = true;
  try {
    const picked = await new Promise<string | null>((resolve) => {
      // FolderBrowserDialog 需要 STA 线程（-STA）；windowsHide 只隐藏宿主控制台，WinForms 对话框正常弹出；
      // stdout 显式 UTF-8，避免中文路径按 OEM 编码解码乱码；300s 无操作按取消处理。
      const script = [
        "$ErrorActionPreference='Stop';",
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;",
        "Add-Type -AssemblyName System.Windows.Forms | Out-Null;",
        "$d = New-Object System.Windows.Forms.FolderBrowserDialog;",
        "$d.Description = '选择工作目录';",
        "$d.ShowNewFolderButton = $true;",
        "if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.SelectedPath) }",
      ].join("; ");
      execFile(
        "powershell.exe",
        ["-NoProfile", "-STA", "-NonInteractive", "-Command", script],
        { timeout: 300_000, windowsHide: true, maxBuffer: 1024 * 64 },
        (err, stdout) => {
          const pickedPath = String(stdout || "").trim();
          resolve(!err && pickedPath ? pickedPath : null);
        },
      );
    });
    res.json({ path: picked });
  } catch {
    res.json({ path: null });
  } finally {
    directoryPickerBusy = false;
  }
});
