@echo off
title PdfFlow Launcher
cd /d "%~dp0client"

echo Starting PdfFlow (everything runs in your browser; no server needed)
echo Opening http://localhost:3000 when the site is ready...
start "" http://localhost:3000
call npm run dev
pause
