@echo off
title Codex (Patched)
cd /d "%~dp0codex-portable"
start "" "Codex.exe" --remote-debugging-port=9229 %*
