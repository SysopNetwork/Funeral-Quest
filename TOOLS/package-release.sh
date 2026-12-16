#!/usr/bin/env bash
# 26.12.15.5 07:20PM
# Build a release package from a clean, committed tree:
#   DIST/funeral-quest-vX.Y.Z/       the unpacked package
#   DIST/funeral-quest-vX.Y.Z.zip    what goes on the GitHub release
#   DIST/funeral-quest-vX.Y.Z.zip.sha256
# The version comes from package.json and must match SRC/server/build-info.ts.
# An existing package for the same version is never overwritten: bump the version instead.
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION=$(node -p "require('./package.json').version")
NAME="funeral-quest-v$VERSION"
OUT="DIST/$NAME"

[ -z "$(git status --porcelain)" ] || { echo "The working tree has changes; commit them first."; exit 1; }
[ ! -e "$OUT" ] && [ ! -e "$OUT.zip" ] || { echo "$OUT already exists; never rebuild a released version."; exit 1; }
case "$VERSION" in *-*) echo "package.json has a pre-release version ($VERSION)."; exit 1;; esac

echo "==> Type-check, test, build $VERSION"
npm run --silent typecheck
npx vitest run --reporter=dot
rm -rf BUILD/out && npm run --silent build
BUILT=$(node -e "import('./BUILD/out/server/build-info.js').then(m=>console.log(m.BUILD_INFO.version))")
[ "$BUILT" = "$VERSION" ] || { echo "build-info.ts says $BUILT, package.json says $VERSION"; exit 1; }

echo "==> Stage $OUT"
mkdir -p "$OUT/BUILD" "$OUT/seed-data"
cp -r BUILD/out "$OUT/BUILD/out"
cp package.json package-lock.json ecosystem.config.cjs LICENSE THIRD_PARTY_NOTICES.MD README.MD CHANGELOG.MD "$OUT/"
cp SRC/config/.env.example "$OUT/.env.example"
mkdir -p "$OUT/DOCS"
cp DOCS/DEPLOYMENT.MD DOCS/ADMINISTRATION.MD DOCS/GAMEPLAY.MD "$OUT/DOCS/"
# The original game's content tables (Proton SDK License, see THIRD_PARTY_NOTICES.MD), for the seeder.
SRC_TABLES="REFERENCE/FuneralQuest/dist"
for f in events.txt news_blurbs.txt no_customers.txt yangs.txt yangs_nice.txt risks.txt soft_sell.txt hard_sell.txt ratings.txt karma.txt swear_words.txt; do
  cp "$SRC_TABLES/$f" "$OUT/seed-data/"
done
# Never ship source maps or local config.
find "$OUT" \( -name '*.map' -o -name '.env' \) -delete

echo "==> Zip"
node -e "
const { execFileSync } = require('child_process');
process.chdir('DIST');
if (process.platform === 'win32') execFileSync('tar', ['-a', '-cf', '$NAME.zip', '$NAME'], { stdio: 'inherit' });
else execFileSync('zip', ['-qr', '$NAME.zip', '$NAME'], { stdio: 'inherit' });
"
( cd DIST && sha256sum "$NAME.zip" > "$NAME.zip.sha256" && cat "$NAME.zip.sha256" )
echo "    commit $(git rev-parse --short HEAD)"
