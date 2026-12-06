#!/usr/bin/env bash
set -euo pipefail

if (( $# > 1 )); then
    printf 'Usage: bash %s [output-directory]\n' "$0" >&2
    exit 2
fi

webgui_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
output_dir=${1:-"$webgui_dir/build"}
mkdir -p -- "$output_dir"
output_dir=$(cd -- "$output_dir" && pwd)
cd -- "$webgui_dir"

required_go=$(awk '$1 == "go" { print $2; exit }' go.mod)
if [[ ! "$required_go" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    printf 'Expected a pinned Go release in %s/go.mod.\n' "$webgui_dir" >&2
    exit 1
fi

export GOTOOLCHAIN="go$required_go" GOWORK=off GOOS=linux CGO_ENABLED=0
arch=${GOARCH:-$(go env GOHOSTARCH)}
case "$arch" in
    amd64|arm64) export GOARCH="$arch" ;;
    *) printf 'Linux packages support amd64 and arm64. Got %s.\n' "$arch" >&2; exit 2 ;;
esac

engine_version=$(go list -mod=readonly -m -f '{{.Replace.Version}}' github.com/sipeed/picoclaw)
if [[ -z "$engine_version" ]]; then
    printf 'Expected the pinned PicoClaw core fork in go.mod.\n' >&2
    exit 1
fi
engine_revision=${engine_version##*-}
gui_revision=${GUI_REVISION:-$(git rev-parse --short=12 HEAD 2>/dev/null || printf '%s\n' dev)}
go_version=$(go env GOVERSION)
build_time=$(date -u +%Y-%m-%dT%H:%M:%SZ)
config_package=github.com/sipeed/picoclaw/pkg/config
common_flags="-s -w -X $config_package.BuildTime=$build_time -X $config_package.GoVersion=$go_version"
engine_flags="$common_flags -X $config_package.Version=$engine_version -X $config_package.GitCommit=$engine_revision"
web_flags="$common_flags -X $config_package.Version=webgui-$gui_revision -X $config_package.GitCommit=$gui_revision"

if [[ ${PICOCLAW_REUSE_FRONTEND:-} == 1 ]]; then
    if [[ ! -f frontend/dist/index.html ]]; then
        printf 'PICOCLAW_REUSE_FRONTEND=1 requires a built frontend/dist/index.html.\n' >&2
        exit 1
    fi
else
    (
        cd -- frontend
        corepack pnpm install --frozen-lockfile
        corepack pnpm run build
    )
fi

archive_base="PicoClaw-WebGUI-linux-$arch"
staging=$(mktemp -d "$output_dir/.linux-$arch.XXXXXXXX")
trap 'rm -rf -- "$staging"' EXIT
package_dir="$staging/$archive_base"
install -d -- "$package_dir/bin" "$package_dir/share/licenses/picoclaw"

go build -mod=readonly -trimpath -tags goolm,stdjson -ldflags "$engine_flags" \
    -o "$package_dir/bin/picoclaw" github.com/sipeed/picoclaw/cmd/picoclaw
go build -mod=readonly -trimpath -tags production,goolm,stdjson -ldflags "$web_flags" \
    -o "$package_dir/bin/picoclaw-web" ./cmd/picoclaw-web

engine_dir=$(go list -mod=readonly -m -f '{{.Dir}}' github.com/sipeed/picoclaw)
install -m 0644 -- LICENSE "$package_dir/share/licenses/picoclaw/WebGUI-LICENSE"
install -m 0644 -- NOTICE.md "$package_dir/share/licenses/picoclaw/WebGUI-NOTICE.md"
install -m 0644 -- "$engine_dir/LICENSE" "$package_dir/share/licenses/picoclaw/Core-LICENSE"
tar -C "$staging" -czf "$staging/$archive_base.tar.gz" "$archive_base"

release_dir="$output_dir/linux-$arch"
if [[ -e "$release_dir" ]]; then
    mv -- "$release_dir" "$staging/previous"
fi
if ! mv -- "$package_dir" "$release_dir"; then
    if [[ -e "$staging/previous" ]]; then
        mv -- "$staging/previous" "$release_dir"
    fi
    exit 1
fi
mv -f -- "$staging/$archive_base.tar.gz" "$output_dir/$archive_base.tar.gz"
printf 'Linux executables: %s/bin\nLinux release archive: %s/%s.tar.gz\n' "$release_dir" "$output_dir" "$archive_base"
