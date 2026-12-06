[CmdletBinding()]
param(
    [string]$OutputDirectory,
    [switch]$PackageRelease,
    [switch]$DesktopOnly,
    [string]$CoreBinary
)

$ErrorActionPreference = 'Stop'
if ($DesktopOnly -and ($PackageRelease -or $CoreBinary)) {
    throw '-DesktopOnly builds the workbench alone. Use -CoreBinary with a paired build or -PackageRelease.'
}
if ($CoreBinary) {
    $CoreBinary = (Get-Item -LiteralPath $CoreBinary -ErrorAction Stop).FullName
}
if (-not $OutputDirectory) {
    $OutputDirectory = Join-Path $PSScriptRoot $(if ($PackageRelease) { 'build/release' } else { 'build' })
}
$destination = [IO.Path]::GetFullPath($OutputDirectory)
$environment = @{
    GOWORK = $env:GOWORK
    GOOS = $env:GOOS
    GOARCH = $env:GOARCH
    CGO_ENABLED = $env:CGO_ENABLED
}
$stagingDirectory = $null
$desktopResource = $null
$setupResource = $null
$stagedFiles = @()

Push-Location $PSScriptRoot
try {
    $env:GOWORK = 'off'
    $goHost = go env -json GOHOSTOS GOHOSTARCH | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0) { throw 'Cannot identify the Go host platform' }
    if ($goHost.GOHOSTOS -ne 'windows' -or $goHost.GOHOSTARCH -notin @('amd64', 'arm64')) {
        throw 'This build requires Go for Windows amd64 or arm64'
    }
    if ($PackageRelease -and $goHost.GOHOSTARCH -ne 'amd64') {
        throw 'The self-extracting release requires Go for Windows amd64'
    }
    $env:GOOS = $goHost.GOHOSTOS
    $env:GOARCH = $goHost.GOHOSTARCH
    $env:CGO_ENABLED = '0'

    $engineVersion = go list -mod=readonly -m -f '{{.Replace.Version}}' github.com/sipeed/picoclaw
    if ($LASTEXITCODE -ne 0) { throw 'Cannot resolve the engine fork' }
    $engineRevision = ($engineVersion -split '-')[-1]
    if ($CoreBinary) {
        $info = go version -m -json $CoreBinary | ConvertFrom-Json
        if ($LASTEXITCODE -ne 0 -or $info.Path -ne 'github.com/sipeed/picoclaw/cmd/picoclaw') {
            throw 'Expected the PicoClaw core executable.'
        }
        $settings = @{}
        foreach ($item in $info.Settings) { $settings[$item.Key] = $item.Value }
        $fromPinnedModule = $info.Main.Replace.Path -eq 'github.com/sky5454/picoclaw_afj' -and
            $info.Main.Replace.Version -eq $engineVersion
        $fromPinnedCheckout = $settings['vcs.modified'] -eq 'false' -and
            $settings['vcs.revision'] -like "$engineRevision*"
        if ($settings['GOOS'] -ne 'windows' -or $settings['GOARCH'] -ne $env:GOARCH -or
            -not ($fromPinnedModule -or $fromPinnedCheckout)) {
            throw "Expected a Windows $($env:GOARCH) core at revision $engineRevision."
        }
    }

    Push-Location frontend
    try {
        & corepack.cmd pnpm install --frozen-lockfile
        if ($LASTEXITCODE -ne 0) { throw "pnpm install failed ($LASTEXITCODE)" }
        & corepack.cmd pnpm run build
        if ($LASTEXITCODE -ne 0) { throw "frontend build failed ($LASTEXITCODE)" }
    } finally {
        Pop-Location
    }

    $guiRevision = git rev-parse --short=12 HEAD
    if ($LASTEXITCODE -ne 0) { throw 'Cannot identify the GUI checkout' }
    $goVersion = go env GOVERSION
    if ($LASTEXITCODE -ne 0) { throw 'Cannot identify the Go toolchain' }

    $pkg = 'github.com/sipeed/picoclaw/pkg/config'
    $buildTime = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')
    $commonFlags = "-s -w -X $pkg.BuildTime=$buildTime -X $pkg.GoVersion=$goVersion"
    $engineFlags = "$commonFlags -X $pkg.Version=$engineVersion -X $pkg.GitCommit=$engineRevision"
    $desktopFlags = "-H=windowsgui $commonFlags -X $pkg.Version=webgui-$guiRevision -X $pkg.GitCommit=$guiRevision"

    $stagingDirectory = Join-Path $destination ([guid]::NewGuid().ToString('N'))
    [IO.Directory]::CreateDirectory($stagingDirectory) | Out-Null
    $resourceName = "rsrc_windows_$($env:GOARCH).syso"
    $resource = Join-Path $stagingDirectory $resourceName
    $engine = Join-Path $stagingDirectory 'picoclaw.exe'
    $desktop = Join-Path $stagingDirectory 'picoclaw-desktop.exe'
    $stagedFiles = @($resource, $engine, $desktop)

    & go run -p=2 github.com/tc-hib/go-winres@v0.3.3 make --in packaging/windows/winres.json --arch $env:GOARCH --out (Join-Path $stagingDirectory 'rsrc')
    if ($LASTEXITCODE -ne 0) { throw "Windows resource generation failed ($LASTEXITCODE)" }

    if ($CoreBinary) {
        [IO.File]::Copy($CoreBinary, $engine)
    } elseif (-not $DesktopOnly) {
        & go build -p=2 -mod=readonly -trimpath -tags goolm,stdjson -ldflags $engineFlags -o $engine github.com/sipeed/picoclaw/cmd/picoclaw
        if ($LASTEXITCODE -ne 0) { throw "engine build failed ($LASTEXITCODE)" }
    }
    $resourcePath = Join-Path $PSScriptRoot "cmd/picoclaw-desktop/$resourceName"
    [IO.File]::Move($resource, $resourcePath)
    $desktopResource = $resourcePath
    & go build -p=2 -mod=readonly -trimpath -tags production,goolm,stdjson -ldflags $desktopFlags -o $desktop ./cmd/picoclaw-desktop
    if ($LASTEXITCODE -ne 0) { throw "desktop build failed ($LASTEXITCODE)" }

    if ($PackageRelease) {
        $stub = Join-Path $stagingDirectory 'setup-stub.exe'
        $setup = Join-Path $stagingDirectory 'PicoClaw-WebGUI-windows-amd64-setup.exe'
        $stagedFiles += @($stub, $setup)
        $setupResourcePath = Join-Path $PSScriptRoot "packaging/windows/sfx/$resourceName"
        [IO.File]::Copy($desktopResource, $setupResourcePath)
        $setupResource = $setupResourcePath
        & go build -mod=readonly -trimpath -ldflags '-H=windowsgui -s -w' -o $stub ./packaging/windows/sfx
        if ($LASTEXITCODE -ne 0) { throw "Windows self-extractor build failed ($LASTEXITCODE)" }
        & go run -mod=readonly ./packaging/windows/sfx -pack -stub $stub -bin $stagingDirectory -out $setup
        if ($LASTEXITCODE -ne 0) { throw "Windows self-extracting ZIP could not be created ($LASTEXITCODE)" }
        Move-Item -Force -LiteralPath $engine, $setup -Destination $destination
        Write-Output "Windows x64 release assets built in $destination"
    } elseif ($DesktopOnly) {
        Move-Item -Force -LiteralPath $desktop -Destination $destination
        Write-Output "Desktop and web backend built in $destination"
    } else {
        Move-Item -Force -LiteralPath $engine, $desktop -Destination $destination
        Write-Output "Windows binaries built in $destination"
    }
} finally {
    foreach ($key in $environment.Keys) {
        [Environment]::SetEnvironmentVariable($key, $environment[$key], 'Process')
    }
    Pop-Location
    if ($desktopResource) { [IO.File]::Delete($desktopResource) }
    if ($setupResource) { [IO.File]::Delete($setupResource) }
    if ($stagingDirectory -and [IO.Directory]::Exists($stagingDirectory)) {
        foreach ($file in $stagedFiles) { [IO.File]::Delete($file) }
        [IO.Directory]::Delete($stagingDirectory)
    }
}
