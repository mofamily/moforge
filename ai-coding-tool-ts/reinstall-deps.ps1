#Requires -Version 5.1
<#
.SYNOPSIS
  一键清理 npm 依赖并按 lockfile 精确重装（pnpm monorepo 专用）。

.DESCRIPTION
  删除范围（精确白名单，绝不触碰源码/配置）：
    - 根目录及所有子包的 node_modules（含 .pnpm 虚拟 store、.vite 缓存）
    - 所有 packages/**/*.tsbuildinfo（TS 增量编译账本，**默认清理**，见下方说明）
    - [-Deep] 额外清理各包 dist 构建产物（重装后 dev:web 的 predev 会自动重建）

  绝不触碰：package.json / pnpm-lock.yaml / pnpm-workspace.yaml / 源码 / .git / docs / .workbuddy

.PARAMETER ScanOnly
  只列出将被删除的清单，不做任何删除/安装（预览用）。

.PARAMETER Deep
  额外清理构建产物（各包 dist）。

.PARAMETER Yes
  跳过确认提示（谨慎使用）。

.EXAMPLE
  .\reinstall-deps.ps1                # 交互：清 node_modules + TS 增量账本 + 重装
  .\reinstall-deps.ps1 -ScanOnly      # 只预览清单
  .\reinstall-deps.ps1 -Deep          # 额外清各包 dist 构建产物
#>
param(
  [switch]$ScanOnly,
  [switch]$Deep,
  [switch]$Yes
)

$ErrorActionPreference = "Stop"
$root = $PSScriptRoot

# ---------- 防呆 1：必须在 monorepo 根（放错位置直接拒绝，防误删） ----------
$required = @("package.json", "pnpm-workspace.yaml", "pnpm-lock.yaml")
foreach ($f in $required) {
  if (-not (Test-Path -LiteralPath (Join-Path $root $f))) {
    Write-Host "[X] root missing $f -- put this script in the monorepo root (ai-coding-tool-ts) !" -ForegroundColor Red
    exit 1
  }
}
Write-Host "project root : $root"
Write-Host "lockfile     : pnpm-lock.yaml (kept, reinstall will be exact)"

# ---------- 收集 node_modules（嵌套去重：父目录入选后不再深入其子树） ----------
$targetsRaw = New-Object System.Collections.Generic.List[string]
$rootNm = Join-Path $root "node_modules"

if (Test-Path -LiteralPath $rootNm) {
  $targetsRaw.Add($rootNm)
}

# 递归扫描全根；根 node_modules 子树的命中直接跳过（已被 $rootNm 覆盖，避免数万条 .pnpm 内部路径拖慢扫描）
$scan = Get-ChildItem -LiteralPath $root -Recurse -Directory -Filter "node_modules" -ErrorAction SilentlyContinue |
  # 排除根 node_modules 自身（已在 targets）与其子树（已被根覆盖）
  Where-Object { $_.FullName -ne $rootNm -and -not $_.FullName.StartsWith($rootNm + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase) }

foreach ($d in ($scan | Sort-Object { $_.FullName.Length })) {
  $p = $d.FullName
  $insideExisting = $false
  foreach ($t in $targetsRaw) {
    if ($p.StartsWith($t + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { $insideExisting = $true; break }
  }
  if (-not $insideExisting) { $targetsRaw.Add($p) }
}

# ---------- TS 增量编译账本（默认清理，修 /api 500 的关键一步） ----------
# tsconfig.tsbuildinfo 是 tsc 的「增量编译账本」。dist 被清空后若账本还在，
# tsc 可能判定「源文件没变、无需输出」，导致 dist/types/index.js 等产物缺失，
# server 启动即报 Cannot find module './types' → /api 代理失败 → 500。
# 删账本 = 让编译器失忆，下次 dev:web 的 predev 会做一次全量 core 重建。
$buildInfos = Get-ChildItem -LiteralPath $root -Recurse -File -Filter "*.tsbuildinfo" -ErrorAction SilentlyContinue |
  # 排除 node_modules 与打包产物目录内的文件
  Where-Object { $_.FullName -notmatch "\\(node_modules|release|build|out)\\" }
foreach ($f in $buildInfos) { $targetsRaw.Add($f.FullName) }

# ---------- [-Deep] 构建产物（排除 node_modules 内的产物） ----------
if ($Deep) {
  $buildDirs = Get-ChildItem -LiteralPath $root -Recurse -Directory -Filter "dist" -ErrorAction SilentlyContinue |
    # 排除 node_modules 内部与打包产物目录（release/build/out 里的 dist 是发布产物，不属于依赖）
    Where-Object { $_.FullName -notmatch "\\(node_modules|release|build|out)\\" }
  foreach ($d in $buildDirs) { $targetsRaw.Add($d.FullName) }
}

# ---------- 去重（双保险：防同一路径重复删除导致误报失败） ----------
$targets = New-Object System.Collections.Generic.List[string]
foreach ($u in ($targetsRaw | Sort-Object -Unique)) { $targets.Add($u) }

# ---------- 防呆 2：所有目标必须在项目根内 ----------
foreach ($t in $targets) {
  if (-not $t.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) {
    Write-Host "[X] path outside project root, refusing: $t" -ForegroundColor Red
    exit 1
  }
}

# ---------- 清单 ----------
Write-Host ""
if ($targets.Count -eq 0) {
  Write-Host "nothing installed yet (no node_modules found). install only." -ForegroundColor Yellow
} else {
  Write-Host ("will DELETE ({0} item(s)):" -f $targets.Count) -ForegroundColor Yellow
  foreach ($t in $targets) { Write-Host "  DEL  $t" }
  Write-Host ""
  Write-Host "NEVER touched: package.json / pnpm-lock.yaml / pnpm-workspace.yaml / src / .git / docs" -ForegroundColor Green
}

if ($ScanOnly) {
  Write-Host ""
  Write-Host "[ScanOnly] preview only -- nothing deleted, nothing installed." -ForegroundColor Cyan
  exit 0
}

# ---------- 确认 ----------
if (-not $Yes) {
  Write-Host ""
  $confirm = Read-Host "delete above and reinstall via pnpm? (Y/N)"
  if ($confirm -notin @("Y", "y")) {
    Write-Host "cancelled. nothing changed."
    exit 0
  }
}

# ---------- 删除 ----------
$fail = 0
foreach ($t in $targets) {
  try {
    Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction Stop
    Write-Host "[OK] removed  $t" -ForegroundColor Green
  } catch {
    $fail++
    Write-Host "[FAIL] $t" -ForegroundColor Red
    Write-Host "       $($_.Exception.Message)" -ForegroundColor DarkRed
  }
}
if ($fail -gt 0) {
  Write-Host ""
  Write-Host "[X] $fail path(s) failed to delete -- usually locked by VSCode / terminal / node process." -ForegroundColor Red
  Write-Host "    Close apps using this project, then re-run this script." -ForegroundColor Red
  exit 1
}

# ---------- 重装 ----------
$pnpm = Get-Command pnpm -ErrorAction SilentlyContinue
if (-not $pnpm) {
  Write-Host "[X] pnpm not found in PATH. install it first: npm i -g pnpm" -ForegroundColor Red
  exit 1
}
Write-Host ""
Write-Host "=== pnpm install ===" -ForegroundColor Cyan
& pnpm install
if ($LASTEXITCODE -ne 0) {
  Write-Host "[X] pnpm install failed (exit $LASTEXITCODE)." -ForegroundColor Red
  exit 1
}

Write-Host ""
Write-Host "=== DONE ===" -ForegroundColor Green
Write-Host "deps reinstalled exactly per pnpm-lock.yaml."
Write-Host "TS incremental cache (*.tsbuildinfo) cleared; next dev:web does a FULL core rebuild." -ForegroundColor Green
Write-Host "next: pnpm run dev:web   (predev hook rebuilds core automatically)"
