# Install the versioned desktop application for the current Windows user.
# No elevation, login changes or background services. Never copy a live profile.
[CmdletBinding()]
param(
    [string]$Source = $PSScriptRoot,
    [switch]$UpdateShortcut
)
$ErrorActionPreference = 'Stop'
$sourceDir = (Resolve-Path -LiteralPath $Source).Path.TrimEnd('\')
$sourceExe = Join-Path $sourceDir 'linku.exe'
$version = (Get-Item -LiteralPath $sourceExe).VersionInfo.ProductVersion
if ($version -notmatch '^\d+\.\d+\.\d+$' -or
    !(Test-Path -LiteralPath (Join-Path $sourceDir 'runtime\linku.Host.exe') -PathType Leaf) -or
    !(Test-Path -LiteralPath (Join-Path $sourceDir 'runtime\resources\app.asar') -PathType Leaf)) {
    throw 'Select an unpacked linku Windows release.'
}
$base = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs\linku'
$dest = Join-Path $base $version
$exe = Join-Path $dest 'linku.exe'
$parent = Split-Path -LiteralPath $sourceDir
$portable = Join-Path $parent 'BullBear-Desktop-Data'
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$marker = Join-Path $base 'portable-root.txt'
$legacyMarker = Join-Path (Split-Path -LiteralPath $base) 'BullBear\portable-root.txt'
$existing = Test-Path -LiteralPath (Join-Path $portable "$sid\store\workspace.json") -PathType Leaf

function Assert-PlainDirectory([string]$Directory) {
    $item = Get-Item -LiteralPath $Directory -Force
    if (!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Expected an ordinary directory at $Directory"
    }
}

[void][IO.Directory]::CreateDirectory($base)
Assert-PlainDirectory $base
Assert-PlainDirectory $sourceDir
# Upgrading from BullBear can start in any directory. Reuse only the path,
# never copy an active profile or overwrite an existing installation's marker.
$pointer = if (Test-Path -LiteralPath $marker) { $marker } else { $legacyMarker }
if (Test-Path -LiteralPath $pointer) {
    Assert-PlainDirectory (Split-Path -LiteralPath $pointer)
    $item = Get-Item -LiteralPath $pointer -Force
    if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.Length -gt 32768) {
        throw 'Invalid workspace pointer.'
    }
    $saved = [IO.File]::ReadAllText($pointer).Trim()
    if ($saved -notmatch '^[A-Za-z]:\\' -or [IO.Path]::GetFileName($saved) -ne 'BullBear-Desktop-Data' -or
        !(Test-Path -LiteralPath (Join-Path $saved "$sid\store\workspace.json") -PathType Leaf)) {
        throw 'Restore the original BullBear-Desktop-Data folder before upgrading.'
    }
    if ($existing -and $saved -ne $portable) {
        throw 'The portable workspace differs from the existing installation. Both were left unchanged.'
    }
    $portable = $saved
    $existing = $true
}
if ($existing) {
    Assert-PlainDirectory $portable
    Assert-PlainDirectory (Join-Path $portable $sid)
}

# Only install program files. The application, its workspace file and the runtime
# must never be mixed with the customer data next to a portable release.
$files = @(Get-ChildItem -LiteralPath $sourceDir -File -Force | Where-Object {
    $_.Name -match '^(linku\.exe|linku-(Desktop|Web)\.cmd|LICENSE-[\w.-]+\.txt|README\.md|account\.md|account-schema\.sql|ENTERPRISE\.md|policy\.example\.json|Install-linku\.ps1)$'
})
$runtime = Join-Path $sourceDir 'runtime'
Assert-PlainDirectory $runtime
$files += @(Get-ChildItem -LiteralPath $runtime -File -Recurse -Force)
if ((Get-ChildItem -LiteralPath $runtime -Recurse -Force -Attributes ReparsePoint) -or
    ($files | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint })) {
    throw 'Unexpected link in distribution.'
}
$fresh = !(Test-Path -LiteralPath $dest)
$stage = if ($fresh) { Join-Path $base ('staging-' + [guid]::NewGuid().ToString('N')) } else { $dest }
if ($fresh) { [void][IO.Directory]::CreateDirectory($stage) }
Assert-PlainDirectory $stage
if (!$fresh -and (Get-ChildItem -LiteralPath $stage -Recurse -Force -Attributes ReparsePoint)) {
    throw 'Unexpected link in installation.'
}
foreach ($file in $files) {
    $relative = $file.FullName.Substring($sourceDir.Length + 1)
    $target = Join-Path $stage $relative
    if ($fresh) {
        [void][IO.Directory]::CreateDirectory((Split-Path -LiteralPath $target))
        Copy-Item -LiteralPath $file.FullName -Destination $target
    }
    if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash) {
        throw "File mismatch. Existing installations are never overwritten: $relative"
    }
}
if ($fresh) {
    $resolved = (Resolve-Path -LiteralPath $stage).Path
    if ((Split-Path -LiteralPath $resolved) -ne $base -or (Split-Path -LiteralPath $dest) -ne $base -or
        (Split-Path -Leaf $resolved) -notmatch '^staging-[0-9a-f]{32}$' -or (Test-Path -LiteralPath $dest)) {
        throw 'Invalid staging directory.'
    }
    [IO.Directory]::Move($resolved, $dest)
}
if ($existing -and !(Test-Path -LiteralPath $marker)) {
    $stream = [IO.File]::Open($marker, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try {
        $bytes = [Text.Encoding]::UTF8.GetBytes($portable)
        $stream.Write($bytes,0,$bytes.Length)
    } finally { $stream.Dispose() }
}
if ($UpdateShortcut) {
    $ws = New-Object -ComObject WScript.Shell
    $shortcut = $ws.CreateShortcut((Join-Path $parent 'linku 工作台.lnk'))
    $shortcut.TargetPath = $exe
    $shortcut.WorkingDirectory = $dest
    $shortcut.Arguments = ''
    $shortcut.IconLocation = $exe + ',0'
    $shortcut.WindowStyle = 1
    $shortcut.Description = 'linku 工作台 ' + $version
    $shortcut.Save()
}
Write-Output "Verified $($files.Count) installed files. Existing portable data: $existing"
Write-Output $exe
