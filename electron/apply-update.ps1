# Loaded from app.asar by the desktop updater. No arguments come from the renderer.
$ErrorActionPreference = 'Stop'
$target = $env:SYNHALE_TARGET
$package = $env:SYNHALE_PACKAGE
$ready = $env:SYNHALE_READY
$apply = $package + '.apply'
$env:SYNHALE_WORKER = $null
$directory = [IO.Path]::GetDirectoryName($target)
$portable = $env:SYNHALE_MODE -eq 'portable'
$parent = Get-Process -Id ([int]$env:SYNHALE_PID)
$null = $parent.Handle

function Assert-UpdatePackage([string] $File) {
    $stream = [IO.File]::OpenRead($File)
    $algorithm = [Security.Cryptography.SHA256]::Create()
    try {
        $actual = [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-', '')
    } finally {
        $stream.Dispose()
        $algorithm.Dispose()
    }
    if ($actual -ine $env:SYNHALE_DIGEST) {
        throw 'Package verification failed.'
    }
}

function Start-Synhale {
    Start-Process -FilePath $target -WorkingDirectory $directory
}

$stage = $null
$backup = $null
$approved = $false
try {
    if ((Get-Item -LiteralPath $target).Attributes -band [IO.FileAttributes]::ReparsePoint) { exit 2 }
    if ($portable) {
        # This is electron-builder's outer, still-running portable launcher, not the extracted client.
        $launcher = Get-Process -Id ([int]$env:SYNHALE_PARENT)
        $null = $launcher.Handle
        if ($launcher.Path -ine $target) { exit 3 }
        $stage = Join-Path $directory ('.synhale-' + [guid]::NewGuid().ToString() + '.tmp')
        $backup = $stage + '.bak'
        [IO.File]::Copy($package, $stage, $false)
        Assert-UpdatePackage $stage
    } else {
        if ($env:SYNHALE_MODE -ne 'installed' -or $parent.Path -ine $target) { exit 4 }
        if (-not [IO.File]::Exists((Join-Path $directory 'Uninstall Synhale.exe'))) { exit 5 }
        Assert-UpdatePackage $package
    }
    # Require the client to acknowledge this specific helper before waiting for shutdown.
    [IO.File]::WriteAllText($ready, [string]$PID)
    for ($i = 0; $i -lt 300; $i++) {
        if ([IO.File]::Exists($apply) -and [IO.File]::ReadAllText($apply) -eq [string]$PID) { break }
        Start-Sleep -Milliseconds 100
    }
    if ($i -eq 300) { exit 6 }
    $approved = $true
    if (-not $parent.WaitForExit(60000)) { throw 'Application is still running.' }
    if ($portable) {
        if (-not $launcher.WaitForExit(60000)) { throw 'Launcher is still running.' }
        Assert-UpdatePackage $stage
        [IO.File]::Replace($stage, $target, $backup)
        try {
            Start-Synhale
        } catch {
            [IO.File]::Replace($backup, $target, $stage)
            throw
        }
        try { [IO.File]::Delete($backup) } catch {}
    } else {
        Assert-UpdatePackage $package
        # The existing NSIS update path preserves scope, location and user data.
        $setup = Start-Process -FilePath $package -ArgumentList '/S --updated' -PassThru
        $setup.WaitForExit()
        if ($setup.ExitCode -ne 0) { throw "Installer returned $($setup.ExitCode)." }
        Start-Synhale
    }
} catch {
    if ($approved) {
        $failure = Join-Path ([IO.Path]::GetDirectoryName($package)) 'failed'
        [IO.File]::WriteAllText($failure, [string]$_)
        if ($parent.HasExited -and [IO.File]::Exists($target)) { Start-Synhale }
    }
    exit 1
} finally {
    try { [IO.File]::Delete($ready) } catch {}
    try { [IO.File]::Delete($apply) } catch {}
    if ($stage) { try { [IO.File]::Delete($stage) } catch {} }
    if ($approved) { try { [IO.File]::Delete($package) } catch {} }
}
