#!/usr/bin/env bash
# Octabrix for older Windows (XP SP3, Vista, 7, 8): builds Octabrix-VERSION-windows-xp.zip.
#
#   platforms/xp/build.sh VERSION            (from the repository root, after `npm run build` in client/)
#
# Needs: i686-w64-mingw32-gcc (Debian/Ubuntu: gcc-mingw-w64-i686), curl, unzip, zip.
# The zip holds:
#   OctabrixXP.exe      the launcher (launcher.c): serves game\ on 127.0.0.1, opens it in Supermium
#   game\               the built game (client/dist, no source maps)
#   supermium\          Supermium, an open-source Chromium that still runs on Windows XP
#                       (https://github.com/win32ss/supermium, BSD-3-Clause), 32-bit portable build
#   Read Me.txt
set -euo pipefail
VERSION="${1:?version}"
SUPERMIUM_TAG="${SUPERMIUM_TAG:-v150-r350}"
SUPERMIUM_ZIP="supermium_150_32_nonsetup.zip"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
OUT="$ROOT/platforms/xp/out"
PKG="$OUT/Octabrix"
rm -rf "$OUT"
mkdir -p "$PKG"

[ -f "$ROOT/client/dist/index.html" ] || { echo "client/dist is missing: build the client first" >&2; exit 1; }

# the launcher: plain Win32 + Winsock, msvcrt, XP-era APIs only
i686-w64-mingw32-gcc -O2 -s -Wall -D_WIN32_WINNT=0x0501 -mwindows -o "$PKG/OctabrixXP.exe" "$HERE/launcher.c" -lws2_32

# the game
mkdir -p "$PKG/game"
(cd "$ROOT/client/dist" && find . -type f ! -name '*.map' -exec cp --parents {} "$PKG/game/" \;)

# the browser
curl -fsSL -o "$OUT/$SUPERMIUM_ZIP" "https://github.com/win32ss/supermium/releases/download/$SUPERMIUM_TAG/$SUPERMIUM_ZIP"
unzip -q "$OUT/$SUPERMIUM_ZIP" -d "$OUT/sm"
mv "$OUT/sm/Supermium" "$PKG/supermium"
rm -rf "$OUT/sm" "$OUT/$SUPERMIUM_ZIP"

# (Windows line endings: XP's Notepad shows nothing else properly)
sed 's/\r*$/\r/' "$HERE/ReadMe.txt" > "$PKG/Read Me.txt"
(cd "$OUT" && zip -qr9 "Octabrix-$VERSION-windows-xp.zip" Octabrix)
echo "$OUT/Octabrix-$VERSION-windows-xp.zip"
