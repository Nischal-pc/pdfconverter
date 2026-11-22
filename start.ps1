# PdfFlow runs entirely in the browser. This only starts the local website.
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Write-Host "Starting PdfFlow on http://localhost:3000 (no server needed: files stay in your browser)"
Set-Location (Join-Path $root 'client')
npm run dev
