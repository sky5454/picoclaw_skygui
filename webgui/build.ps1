[CmdletBinding()]
param([string]$OutputDirectory = (Join-Path $PSScriptRoot 'build'))

$ErrorActionPreference = 'Stop'
$destination = [IO.Path]::GetFullPath($OutputDirectory)
$previousWorkspace = $env:GOWORK
Push-Location $PSScriptRoot
try {
    $env:GOWORK = 'off'
    Push-Location frontend
    try {
        & corepack.cmd pnpm install --frozen-lockfile
        if ($LASTEXITCODE -ne 0) { throw "pnpm install failed ($LASTEXITCODE)" }
        & corepack.cmd pnpm run build
        if ($LASTEXITCODE -ne 0) { throw "frontend build failed ($LASTEXITCODE)" }
    } finally {
        Pop-Location
    }

    $engineVersion = go list -mod=readonly -m -f '{{.Replace.Version}}' github.com/sipeed/picoclaw
    if ($LASTEXITCODE -ne 0) { throw 'Cannot resolve the engine fork' }
    $engineRevision = ($engineVersion -split '-')[-1]
    $guiRevision = git rev-parse --short=12 HEAD
    if ($LASTEXITCODE -ne 0) { throw 'Cannot identify the GUI checkout' }
    $goVersion = go env GOVERSION
    if ($LASTEXITCODE -ne 0) { throw 'Cannot identify the Go toolchain' }

    $pkg = 'github.com/sipeed/picoclaw/pkg/config'
    $buildTime = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')
    $commonFlags = "-s -w -X $pkg.BuildTime=$buildTime -X $pkg.GoVersion=$goVersion"
    $engineFlags = "$commonFlags -X $pkg.Version=$engineVersion -X $pkg.GitCommit=$engineRevision"
    $launcherFlags = "-H=windowsgui $commonFlags -X $pkg.Version=webgui-$guiRevision -X $pkg.GitCommit=$guiRevision"

    New-Item -ItemType Directory -Force -Path $destination | Out-Null
    & go build -p=2 -mod=readonly -trimpath -tags goolm,stdjson -ldflags $engineFlags -o (Join-Path $destination 'picoclaw.exe') github.com/sipeed/picoclaw/cmd/picoclaw
    if ($LASTEXITCODE -ne 0) { throw "gateway build failed ($LASTEXITCODE)" }
    & go build -p=2 -mod=readonly -trimpath -tags goolm,stdjson -ldflags $launcherFlags -o (Join-Path $destination 'picoclaw-launcher.exe') ./cmd/picoclaw-launcher
    if ($LASTEXITCODE -ne 0) { throw "launcher build failed ($LASTEXITCODE)" }
    Write-Output "Windows binaries built in $destination"
} finally {
    $env:GOWORK = $previousWorkspace
    Pop-Location
}
