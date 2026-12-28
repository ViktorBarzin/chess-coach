#!/bin/sh
# Downloads the official Stockfish 19 Linux x86-64 release into a directory
# (default: engine/.stockfish) and checks it against a pinned sha256.
# Idempotent: a directory that already holds this release is left as it is.
#
#   engine/scripts/fetch-stockfish.sh [dir]
#
# Stockfish 19 ships one "universal" x86-64 binary that picks the best code
# for the CPU at run time (AVX2 on the devvm and the cluster nodes); there is
# no separate avx2 build. The node-limited, one-thread search gives the same
# result on every code path, which the fixture test relies on.
#
# The directory gets `stockfish` (the binary), `Copying.txt` (its GPL v3
# licence) and `SOURCE.txt` (where its source is). STOCKFISH_PATH points at
# the binary.
set -eu

TAG=sf_19
ASSET=stockfish-linux-x86-64-universal
SHA256=9defc0d4e55d49c65a6d042f3e571a39fcea499ade6dbe741b53b8c65e03611f
URL="https://github.com/official-stockfish/Stockfish/releases/download/${TAG}/${ASSET}.tar.gz"
SOURCE="https://github.com/official-stockfish/Stockfish/tree/${TAG}"

dir=${1:-$(dirname "$0")/../.stockfish}
stamp="${TAG} ${SHA256}"

if [ -x "$dir/stockfish" ] && [ "$(cat "$dir/RELEASE" 2>/dev/null)" = "$stamp" ]; then
	exit 0
fi

mkdir -p "$dir"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

echo "fetching Stockfish ${TAG} into $dir" >&2
curl -fsSL --retry 3 -o "$tmp/sf.tar.gz" "$URL"
echo "${SHA256}  $tmp/sf.tar.gz" | sha256sum -c - >/dev/null
tar -xzf "$tmp/sf.tar.gz" -C "$tmp" "stockfish/${ASSET}" stockfish/Copying.txt

mv "$tmp/stockfish/${ASSET}" "$dir/stockfish"
chmod 0755 "$dir/stockfish"
mv "$tmp/stockfish/Copying.txt" "$dir/Copying.txt"
printf 'Stockfish %s, the official release binary %s.tar.gz.\nSource: %s\n' \
	"${TAG#sf_}" "$ASSET" "$SOURCE" >"$dir/SOURCE.txt"
echo "$stamp" >"$dir/RELEASE"
