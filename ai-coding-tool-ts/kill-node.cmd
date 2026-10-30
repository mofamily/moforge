@echo off
rem ============================================
rem  One-click fix for stuck dev:web (zombie node)
rem  Use when: pages keep spinning / API timeout /
rem  terminal closed but the app seems still alive
rem ============================================
echo.
echo [1/3] current node processes:
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-Process node -ErrorAction SilentlyContinue | Select-Object Id, StartTime | Format-Table -AutoSize | Out-String -Width 120"
echo [2/3] killing ALL node processes (dev:web related)...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$p = Get-Process node -ErrorAction SilentlyContinue; if ($p) { $p | Stop-Process -Force; Write-Output ('killed: ' + (($p | Measure-Object).Count) + ' process(es)') } else { Write-Output 'no node process found - nothing to kill' }"
echo [3/3] remaining listeners on dev ports (3001/5173/1421):
powershell -NoProfile -ExecutionPolicy Bypass -Command "$c = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in 3001,5173,1421 }; if ($c) { $c | Select-Object LocalPort, OwningProcess | Format-Table -AutoSize | Out-String } else { Write-Output '  all released' }"
echo.
echo Done. Now start dev again:  pnpm run dev:web
echo.
pause
