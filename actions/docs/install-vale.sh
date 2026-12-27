#!/usr/bin/env bash
set -euo pipefail
version=3.26.0
system=$(uname -s)
machine=$(uname -m)
case "$system/$machine" in
  MINGW* | MSYS* | CYGWIN*)
    asset=Windows_64-bit.zip
    default_sha256=c42f4b413aa29b6b36fa4e3ac0c18322588a54ac860db4c84b8255997f7d1ec2
    binary=vale.exe
    ;;
  Linux/x86_64)
    asset=Linux_64-bit.tar.gz
    default_sha256=22aa69a556558e4a9dfc63c17030777383d8d3c48dcdfad655fa98e839d666ed
    binary=vale
    ;;
  *)
    echo "::error title=Vale install failed::unsupported platform $system $machine, install Vale and set VALE_BIN" >&2
    exit 1
    ;;
esac
url=${VALE_DOWNLOAD_URL:-https://github.com/errata-ai/vale/releases/download/v${version}/vale_${version}_${asset}}
sha256=${VALE_DOWNLOAD_SHA256:-$default_sha256}
retries=5
target=${1:?usage: install-vale.sh <directory>}
mkdir -p "$target"
archive="$target/vale.archive"
status=$(curl --fail --silent --show-error --location --output "$archive" \
  --retry "$retries" --retry-connrefused --retry-delay "${VALE_RETRY_DELAY:-10}" \
  --write-out '%{http_code}' "$url") || {
  echo "::error title=Vale download failed::HTTP $status (curl exit $?) from $url after up to $retries retries" >&2
  exit 1
}
echo "$sha256  $archive" | sha256sum --check --quiet >&2
case "$url" in
  *.zip)
    zip_path="$archive.zip"
    mv "$archive" "$zip_path"
    archive=$zip_path
    VALE_ZIP=$(cygpath -w "$archive") VALE_DEST=$(cygpath -w "$target") \
      powershell.exe -NoProfile -NonInteractive -Command \
      'Expand-Archive -LiteralPath $env:VALE_ZIP -DestinationPath $env:VALE_DEST -Force'
    [ -f "$target/$binary" ]
    ;;
  *) (cd "$target" && tar --extract --gzip --file vale.archive "$binary") ;;
esac
rm "$archive"
printf '%s\n' "$target/$binary"
