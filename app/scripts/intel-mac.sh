#!/bin/sh
# An Intel Mac build, made on Apple Silicon: dist/Assume-Noting-mac-x64.dmg. Run after `pnpm build`.
# Speech to text runs on the processor (no Metal) and Apple's live speech is not offered, as on any Intel Mac.
set -e
cd "$(dirname "$0")/.."
ENGINE=../node_modules/@node-llama-cpp/mac-x64
[ -d "$ENGINE" ] || { echo "the Intel notes engine is missing: @node-llama-cpp/mac-x64" >&2; exit 1; }
out=native/.x64 whisper=native/.whisper-build
mkdir -p $out
for name in yogurt-mac yogurt-audio yogurt-mcp; do
  xcrun swiftc -O -target x86_64-apple-macos14.4 native/$name/main.swift -o $out/$name \
    -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker native/$name/Info.plist
done
[ -d $whisper/.git ] || { echo "run pnpm build first: it fetches whisper.cpp" >&2; exit 1; }
cmake -S $whisper -B $whisper/build-x64 -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_METAL=OFF -DGGML_NATIVE=OFF \
  -DGGML_AVX=ON -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON -DWHISPER_BUILD_TESTS=OFF -DCMAKE_SYSTEM_PROCESSOR=x86_64 \
  -DCMAKE_OSX_ARCHITECTURES=x86_64 -DCMAKE_OSX_DEPLOYMENT_TARGET=14.4 >/dev/null
cmake --build $whisper/build-x64 --config Release --target whisper-server -j "$(sysctl -n hw.ncpu)" >/dev/null
cp $whisper/build-x64/bin/whisper-server $out/
# the packager takes resources/bin: swapped for this build, and put back however it ends
mv resources/bin resources/bin.arm64
trap 'rm -rf resources/bin; mv resources/bin.arm64 resources/bin' EXIT INT TERM
mkdir resources/bin
cp $out/yogurt-mac $out/yogurt-audio $out/yogurt-mcp $out/whisper-server resources/bin/
# A -c.mac.files on the command line replaces the list in electron-builder.yml or adds to it, so the Intel build
# gets its own copy of the config instead: the engine exclusions turned round, and the arm64 file-copy helper left out.
config=$out/electron-builder.yml
sed -e 's/{linux,win,mac-x64}\*/{linux,win,mac-arm64}*/' \
  -e '/node-llama-cpp\/bins\/{linux,win,mac-arm64}/a\
    - "!**/node_modules/@reflink/reflink-darwin-arm64/**"' electron-builder.yml > $config
[ "$(grep -c '{linux,win,mac-arm64}\*' $config)" = 2 ] && grep -q reflink-darwin-arm64 $config ||
  { echo "electron-builder.yml changed: fix the Intel config" >&2; exit 1; }
# ELECTRON_DIST: a folder that already holds electron-v<version>-darwin-x64.zip, to build without fetching it
pnpm exec electron-builder --config $config --mac dmg --x64 -c.mac.identity=- -c.mac.notarize=false -c.npmRebuild=false \
  ${ELECTRON_DIST:+"-c.electronDist=$ELECTRON_DIST"}
app="dist/mac/Assume Noting.app/Contents/Resources/app.asar.unpacked/node_modules/@node-llama-cpp/mac-x64"
[ -f "$app/bins/mac-x64/llama-addon.node" ] || { echo "the built app has no Intel notes engine" >&2; exit 1; }
