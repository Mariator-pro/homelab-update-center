# setup-system for Windows without bash: same arguments, checks and result as setup-system, which it must stay in
# step with (CLAUDE.md). Windows OpenSSH has no ControlMaster, so it gets by with two connections (password asked
# up to twice): scp copies one new folder to the home folder on the system, ssh runs update-center-setup from it
# in this terminal and removes it.
$ErrorActionPreference = 'Stop'

function Fail([string]$msg, [int]$code = 1) {
	[Console]::Error.WriteLine("Error: $msg")
	exit $code
}
function Usage {
	Fail 'usage: setup-system USER@HOST install docker [FOLDER] | install pve|pbs | check docker [FOLDER] | check pve|pbs | fix POINT | uninstall docker|pve|pbs' 2
}

# next to this script in the app, or where they are in the repo
function SourceFile([string]$name) {
	foreach ($f in (Join-Path $PSScriptRoot $name), (Join-Path $PSScriptRoot "../vm/$name")) {
		if (Test-Path -LiteralPath $f -PathType Leaf) { return $f }
	}
	Fail "$name is missing next to setup-system"
}

$a = @($args)
if ($a.Count -lt 3) { Usage }
$target, $action, $kind = $a[0], $a[1], $a[2]
$user = $target.Split('@')[0]
# no IPv6 address: scp would read its colons as the path
if ($target -cnotmatch '^[a-z_][a-z0-9_-]*@[A-Za-z0-9][A-Za-z0-9.-]*$') { Fail "USER@HOST is not valid: $target" 2 }

$folder = ''
switch -CaseSensitive ("$action $kind") {
	{ $_ -cin 'install docker', 'check docker' } {
		if ($a.Count -gt 4) { Usage }
		if ($a.Count -eq 4) { $folder = $a[3] }
		if ($folder -and $folder -cnotmatch '^~?[A-Za-z0-9._/-]+$') { Fail 'the folder has characters that are not supported' 2 }
		if ($user -eq 'root') { Fail 'set up a Docker VM as its Docker user, not as root' 2 }
		break
	}
	'uninstall docker' {
		if ($a.Count -ne 3) { Usage }
		if ($user -eq 'root') { Fail 'set up a Docker VM as its Docker user, not as root' 2 }
		break
	}
	{ $_ -cin 'install pve', 'install pbs', 'check pve', 'check pbs', 'uninstall pve', 'uninstall pbs' } {
		if ($a.Count -ne 3) { Usage }
		if ($user -ne 'root') { Fail 'set up Proxmox as root@HOST' 2 }
		break
	}
	default {
		if (-not ($action -ceq 'fix' -and $a.Count -eq 3 -and $kind -cmatch '^[a-z-]+$')) { Usage }
	}
}

$key = if ($env:UPDATE_CENTER_KEY) { $env:UPDATE_CENTER_KEY } else { Join-Path $HOME '.ssh/update-center' }
$files = @(SourceFile 'update-center-setup')
if ($action -eq 'install') {
	if (-not (Test-Path -LiteralPath "$key.pub")) { Fail "the app key $key.pub is missing; make it with: ssh-keygen -t ed25519 -f $key" }
	$files += SourceFile 'update-center'
	if ($kind -eq 'docker') { $files += SourceFile 'update.sh' }
}

# the OpenSSH of Windows, as the app uses it (not the one of Git Bash); elsewhere the one on PATH
$ssh, $scp = 'ssh', 'scp'
if ($IsWindows -ne $false) {
	# Windows PowerShell 5.1 has no $IsWindows
	$sys = Join-Path ([Environment]::SystemDirectory) 'OpenSSH'
	if (Test-Path (Join-Path $sys 'ssh.exe')) { $ssh, $scp = (Join-Path $sys 'ssh.exe'), (Join-Path $sys 'scp.exe') }
}

# a random name instead of mktemp on the system, so that one connection fewer is needed
$name = 'update-center-setup.' + -join ((1..12) | ForEach-Object { '0123456789abcdef'[(Get-Random -Maximum 16)] })
$local = Join-Path ([IO.Path]::GetTempPath()) $name
New-Item -ItemType Directory -Path $local | Out-Null
try {
	foreach ($f in $files) { Copy-Item -LiteralPath $f -Destination $local }
	if ($action -eq 'install') { Copy-Item -LiteralPath "$key.pub" -Destination (Join-Path $local 'app-key.pub') }
	# scp -r creates the folder in the home folder on the system
	& $scp -q -r $local "${target}:"
	if ($LASTEXITCODE -ne 0) { Fail "can't connect to $target" }
	# every word is checked above; FOLDER stays unquoted, so ~ is the home folder on the system
	$rest = if ($folder) { " $folder" } else { '' }
	& $ssh -t $target ('bash ~/{0}/update-center-setup {1} {2}{3} ; rc=$? ; rm -rf ~/{0} ; exit $rc' -f $name, $action, $kind, $rest)
	exit $LASTEXITCODE
} finally {
	Remove-Item -LiteralPath $local -Recurse -Force -ErrorAction SilentlyContinue
}
