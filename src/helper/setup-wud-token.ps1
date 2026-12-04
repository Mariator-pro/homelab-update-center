# Stores the read-only token of What's Up Docker on Windows: encrypted with DPAPI for this Windows user, in the
# data folder (ADR 0009, ADR 0020). The assistant shows the command with this app's path; from the repo: npm run wud-token
$ErrorActionPreference = 'Stop'

$dir = Join-Path $env:LOCALAPPDATA 'Homelab Update Center'
New-Item -ItemType Directory -Force -Path $dir | Out-Null

$secure = Read-Host "Token for What's Up Docker" -AsSecureString
$file = Join-Path $dir 'wud-token.dpapi'
# no line break at the end, ConvertTo-SecureString in the app would refuse it
[IO.File]::WriteAllText($file, (ConvertFrom-SecureString $secure))
# the assistant reads the token anew on each test; a running app keeps the old one until it starts again
Write-Host "Token stored in $file. In the assistant, select `"Test connection`". If the app already shows container versions, start it again."
