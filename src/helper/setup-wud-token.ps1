# Stores the read-only token of What's Up Docker on Windows: encrypted with DPAPI for this Windows user, in the
# data folder (ADR 0009, ADR 0020). Run with: npm run wud-token
$ErrorActionPreference = 'Stop'

$dir = Join-Path $env:LOCALAPPDATA 'Homelab Update Center'
New-Item -ItemType Directory -Force -Path $dir | Out-Null

$secure = Read-Host "Token for What's Up Docker" -AsSecureString
$file = Join-Path $dir 'wud-token.dpapi'
# no line break at the end, ConvertTo-SecureString in the app would refuse it
[IO.File]::WriteAllText($file, (ConvertFrom-SecureString $secure))
Write-Host "Token stored in $file. Start Homelab Update Center again."
