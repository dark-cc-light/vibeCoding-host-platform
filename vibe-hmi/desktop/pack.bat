@echo off
REM Package the Electron version: installer + portable zip. Run npm install first.
REM   pack.bat                  build everything
REM   pack.bat --portable-only  rebuild only the portable zip
cd /d "%~dp0"
node scripts\pack.mjs %*
