@echo off
rem One-click: clean npm deps + reinstall (pnpm monorepo)
rem Usage:
rem   reinstall-deps.cmd            interactive clean + reinstall (+ clears *.tsbuildinfo)
rem   reinstall-deps.cmd -ScanOnly  preview list only (no changes)
rem   reinstall-deps.cmd -Deep      also clean build outputs (dist)
rem   reinstall-deps.cmd -Yes       skip confirmation
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0reinstall-deps.ps1" %*
echo.
pause
