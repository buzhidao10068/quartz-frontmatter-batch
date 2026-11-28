@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Install Node.js 22 or later before running this tool.
  set "batch_exit_code=1"
  goto finish
)
if not exist "%~dp0scripts\batch-frontmatter.mjs" (
  echo [ERROR] Keep this BAT together with the scripts and node_modules folders.
  set "batch_exit_code=1"
  goto finish
)
pushd "%~dp0"
if errorlevel 1 (
  echo [ERROR] Could not open the tool directory.
  set "batch_exit_code=1"
  goto finish
)
node "%~dp0scripts\batch-frontmatter.mjs" %*
set "batch_exit_code=%errorlevel%"
popd

:finish
if "%~1"=="" pause
exit /b %batch_exit_code%
