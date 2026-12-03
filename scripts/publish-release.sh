#!/usr/bin/env bash
#
# Build the Fortune Cookie Zepp OS mini program and publish the resulting .zab
# as the single asset of the GitHub release, then verify the published bytes.
#
#   scripts/publish-release.sh              build, replace assets, verify
#   scripts/publish-release.sh --dry-run    print the plan, no build/no writes
#   scripts/publish-release.sh --tag v1.2.0 --repo owner/repo
#   scripts/publish-release.sh --no-readme  leave README.md alone
#
# The token is read from GH_TOKEN/GITHUB_TOKEN or from `git credential fill`
# (Git Credential Manager) and is never printed or written to a file.
#
set -euo pipefail

REPO="josephwmi/fortune-cookie"
TAG="v1.2.0"
BRANCH="master"
DRY_RUN=0
UPDATE_README=1
API="https://api.github.com"
UPLOAD_API="https://uploads.github.com"

usage() {
  cat <<'USAGE'
Build the Fortune Cookie mini program and replace the .zab asset on its GitHub
release, then download it back and compare sha256.

Options:
  --dry-run       print every step; no build, no deletes, no uploads
  --tag <tag>     release tag (default v1.2.0)
  --repo <r>      release repository as owner/repo
                  (default josephwmi/fortune-cookie)
  --no-readme     do not point README.md at the new asset
  -h, --help      show this help

Token: GH_TOKEN, GITHUB_TOKEN, or `git credential fill` for host=github.com.
USAGE
}
die() { printf 'error: %s\n' "$*" >&2; exit 1; }
step() { printf '== %s\n' "$*"; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=1; shift ;;
    --tag)
      [[ $# -ge 2 ]] || die "--tag needs a value"
      TAG=$2; shift 2 ;;
    --repo)
      [[ $# -ge 2 ]] || die "--repo needs a value"
      REPO=$2; shift 2 ;;
    --no-readme) UPDATE_README=0; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown option: $1 (try --help)" ;;
  esac
done

[[ -n $TAG ]] || die "--tag cannot be empty"
[[ $REPO == */* ]] || die "--repo must look like owner/repo"

PROJECT_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$PROJECT_ROOT"

TMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/fortune-release.XXXXXX") || die "cannot create a temp dir"
cleanup() { rm -rf "$TMP_DIR"; }
trap cleanup EXIT

BUILD="scripts/build.sh"
TOKEN=""
API_VERSION_HEADER="X-GitHub-Api-Version: 2022-11-28"

api_get() {
  local path=$1 out=$2
  local args=(-sS -m 60 -o "$out" -w '%{http_code}'
    -H "Accept: application/vnd.github+json" -H "$API_VERSION_HEADER")
  if [[ -n $TOKEN ]]; then args+=(-H "Authorization: Bearer $TOKEN"); fi
  curl "${args[@]}" "$API$path"
}

api_write() {
  local method=$1 path=$2 data=$3 out=$4
  local args=(-sS -m 120 -X "$method" -o "$out" -w '%{http_code}'
    -H "Accept: application/vnd.github+json" -H "$API_VERSION_HEADER")
  if [[ -n $TOKEN ]]; then args+=(-H "Authorization: Bearer $TOKEN"); fi
  if [[ -n $data ]]; then args+=(-H "Content-Type: application/json" --data-binary @"$data"); fi
  curl "${args[@]}" "$API$path"
}

# json_field <file> <js expression on r>; prints the value, fails if empty.
json_field() {
  local file=$1 expr=$2
  node -e "let r; try { r = JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8')) } catch (e) { process.exit(3) } const v = ($expr); if (v === undefined || v === null || v === '') process.exit(4); process.stdout.write(String(v))" "$file"
}

# 1. Build.
if [[ $DRY_RUN -eq 0 ]]; then
  [[ -x $BUILD ]] || die "missing $BUILD - it wraps zeus build --png2vg false"
  step "build: $BUILD"
  "$BUILD" || die "the build failed, nothing was published"
else
  step "build: $BUILD (dry run: skipped)"
fi

# 2. Newest build output, its size and sha256.
ZAB=$(ls -t dist/*.zab 2>/dev/null | head -1 || true)
if [[ -z $ZAB || ! -f $ZAB ]]; then
  if [[ $DRY_RUN -eq 1 ]]; then
    step "no dist/*.zab yet; a real run would build one"
    step "dry run: no build, no network writes, nothing changed"
    exit 0
  fi
  die "no dist/*.zab build output found"
fi
NAME=$(basename "$ZAB")
SIZE=$(wc -c < "$ZAB" | tr -d ' ')
SHA=$(sha256sum "$ZAB" | cut -d' ' -f1)
step "package: $NAME ($SIZE bytes)"
step "local sha256: $SHA"

# The package must carry a PNG icon, whatever produced it.
if [[ $DRY_RUN -eq 0 ]]; then
  step "check icon: PNG in every device package"
  node scripts/check-icon.mjs "$ZAB" || die "the package has no PNG icon, nothing was published"
fi

# 3. App id from the built file name, cross-checked against app.json.
BASE=${NAME%.zab}
APP_ID=${BASE%%-*}
[[ $APP_ID =~ ^[0-9]+$ ]] || die "cannot read the app id from '$NAME' (expected <appId>-<name>-<version>-<timestamp>.zab)"
VERSION=${BASE%-*}
VERSION=${VERSION##*-}
if [[ -f app.json ]]; then
  JSON_APP_ID=$(node -e 'try { const a = require("./app.json"); process.stdout.write(String(a.app.appId)) } catch (e) { process.stdout.write("") }' 2>/dev/null || true)
  if [[ -n $JSON_APP_ID ]]; then
    [[ $JSON_APP_ID == "$APP_ID" ]] || die "build '$NAME' has app id $APP_ID but app.json has $JSON_APP_ID - rebuild before publishing"
    step "app id: $APP_ID (matches app.json), version $VERSION"
  else
    step "app id: $APP_ID (app.json appId unreadable; name used as the source)"
  fi
else
  step "app id: $APP_ID (no app.json to cross-check), version $VERSION"
fi

# The tag, app.json and package.json must agree on the version, and the package
# name must carry it too: the release is labelled with all four.
step "check version: $TAG, app.json, package.json, $NAME"
node scripts/check-version.mjs "$TAG" || die "the version in $TAG, app.json or package.json does not agree"
case "$NAME" in
  *"-$VERSION-"*) step "package name carries version $VERSION" ;;
  *) die "package '$NAME' does not carry version $VERSION from app.json" ;;
esac

# 4. Token, only for real runs, never printed.
if [[ $DRY_RUN -eq 0 ]]; then
  if [[ -n ${GH_TOKEN:-} ]]; then
    TOKEN=$GH_TOKEN
  elif [[ -n ${GITHUB_TOKEN:-} ]]; then
    TOKEN=$GITHUB_TOKEN
  else
    TOKEN=$(printf 'protocol=https\nhost=github.com\n\n' | git credential fill 2>/dev/null | sed -n 's/^password=//p' || true)
  fi
  [[ -n $TOKEN ]] || die "no GitHub token: set GH_TOKEN or run: git credential-manager github login"
  step "token: loaded (not printed)"
fi

# 5. Find (or create) the release.
RELEASE_ID=""
step "lookup release $REPO@$TAG"
CODE=$(api_get "/repos/$REPO/releases/tags/$TAG" "$TMP_DIR/release.json" || echo "000")
if [[ $CODE =~ ^2 ]]; then
  RELEASE_ID=$(json_field "$TMP_DIR/release.json" 'r.id' || true)
  [[ -n $RELEASE_ID ]] || die "release $TAG has no id"
  step "release id: $RELEASE_ID"
elif [[ $CODE == 404 ]]; then
  if [[ $DRY_RUN -eq 1 ]]; then
    step "release $TAG does not exist yet; publishing would create it from $BRANCH"
  else
    step "create release $TAG from $BRANCH"
    node - "$TAG" "$BRANCH" "$VERSION" > "$TMP_DIR/new-release.json" <<'NODE'
const [tag, branch, version] = process.argv.slice(2)
process.stdout.write(JSON.stringify({
  tag_name: tag,
  target_commitish: branch,
  name: 'Fortune Cookie ' + version,
  draft: false,
  prerelease: false,
  body: 'Installable Zepp OS package - download the .zab asset below.'
}))
NODE
    CODE=$(api_write POST "/repos/$REPO/releases" "$TMP_DIR/new-release.json" "$TMP_DIR/created.json" || echo "000")
    [[ $CODE == 201 ]] || die "creating release $TAG failed (HTTP $CODE): $(head -c 400 "$TMP_DIR/created.json" 2>/dev/null)"
    RELEASE_ID=$(json_field "$TMP_DIR/created.json" 'r.id' || true)
    [[ -n $RELEASE_ID ]] || die "the created release has no id"
    step "created release id: $RELEASE_ID"
  fi
elif [[ $DRY_RUN -eq 1 ]]; then
  step "release lookup unavailable without a token (HTTP $CODE); a real run looks it up again"
else
  die "reading release $TAG failed (HTTP $CODE)"
fi

# 6. Remove every existing .zab asset so exactly one package stays attached.
if [[ -n $RELEASE_ID ]]; then
  step "list assets of release $RELEASE_ID"
  CODE=$(api_get "/repos/$REPO/releases/$RELEASE_ID/assets" "$TMP_DIR/assets.json" || echo "000")
  [[ $CODE =~ ^2 ]] || die "listing release assets failed (HTTP $CODE)"
  OLD_COUNT=0
  while read -r ASSET_ID ASSET_NAME; do
    [[ -n $ASSET_ID ]] || continue
    OLD_COUNT=$((OLD_COUNT + 1))
    if [[ $DRY_RUN -eq 1 ]]; then
      step "would delete asset $ASSET_ID ($ASSET_NAME)"
    else
      step "delete asset $ASSET_ID ($ASSET_NAME)"
      CODE=$(api_write DELETE "/repos/$REPO/releases/assets/$ASSET_ID" "" "$TMP_DIR/deleted.json" || echo "000")
      if [[ $CODE != 204 && $CODE != 200 ]]; then
        die "deleting asset $ASSET_ID failed (HTTP $CODE): $(head -c 400 "$TMP_DIR/deleted.json" 2>/dev/null)"
      fi
    fi
  done < <(node -e 'const fs = require("fs"); const a = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); if (!Array.isArray(a)) process.exit(3); for (const x of a) { if (/\.zab$/i.test(x.name)) process.stdout.write(x.id + " " + x.name + "\n") }' "$TMP_DIR/assets.json")
  step "existing .zab assets: $OLD_COUNT (all replaced)"
else
  step "would list the release assets and delete every .zab asset"
fi

# 7. Upload, then download the published asset back and compare.
if [[ $DRY_RUN -eq 1 ]]; then
  step "would upload $NAME ($SIZE bytes, app id $APP_ID) to release $TAG"
  step "POST https://uploads.github.com/repos/$REPO/releases/<id>/assets?name=$NAME (Content-Type: application/zip)"
  step "would then download the asset back and compare sha256 $SHA"
  step "dry run: no build, no network writes, no deletes"
  exit 0
fi

step "upload $NAME to release $RELEASE_ID"
CODE=$(curl -sS -m 600 -X POST -o "$TMP_DIR/upload.json" -w '%{http_code}' \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/zip" \
  -H "Accept: application/vnd.github+json" \
  -H "$API_VERSION_HEADER" \
  --data-binary @"$ZAB" \
  "$UPLOAD_API/repos/$REPO/releases/$RELEASE_ID/assets?name=$NAME" || echo "000")
[[ $CODE == 201 ]] || die "upload failed (HTTP $CODE): $(head -c 400 "$TMP_DIR/upload.json" 2>/dev/null)"
URL=$(json_field "$TMP_DIR/upload.json" 'r.browser_download_url' || true)
[[ -n $URL ]] || die "the uploaded asset has no browser_download_url"
step "verify: download $URL"
curl -sSL -m 600 -o "$TMP_DIR/download.zab" "$URL" || die "downloading the published asset failed"
REMOTE_SIZE=$(wc -c < "$TMP_DIR/download.zab" | tr -d ' ')
REMOTE_SHA=$(sha256sum "$TMP_DIR/download.zab" | cut -d' ' -f1)
[[ $REMOTE_SIZE == "$SIZE" ]] || die "size mismatch: local $SIZE bytes, published $REMOTE_SIZE bytes"
[[ $REMOTE_SHA == "$SHA" ]] || die "sha256 mismatch: local $SHA, published $REMOTE_SHA"
step "published sha256: $REMOTE_SHA (matches local)"

# 8. Exactly one .zab must now be attached.
CODE=$(api_get "/repos/$REPO/releases/$RELEASE_ID/assets" "$TMP_DIR/assets-after.json" || echo "000")
[[ $CODE =~ ^2 ]] || die "listing assets after the upload failed (HTTP $CODE)"
ZAB_COUNT=$(node -e 'const fs = require("fs"); const a = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); process.stdout.write(String(a.filter(function (x) { return /\.zab$/i.test(x.name) }).length))' "$TMP_DIR/assets-after.json" || true)
[[ $ZAB_COUNT == 1 ]] || die "release $TAG should have exactly one .zab asset, found ${ZAB_COUNT:-0}"
step "release $TAG has exactly 1 .zab asset"
printf 'download: %s\n' "$URL"

# 9. Point README.md at the asset that was just verified, then commit and push
# the change. The asset name carries a build timestamp, so the old link would
# stay dead until someone noticed.
if [[ $UPDATE_README -eq 1 ]]; then
  step "readme: point the download link at $NAME"
  node scripts/update-readme.mjs --tag "$TAG" --name "$NAME" --size "$SIZE" || die "updating README.md failed"
  if ! git diff --quiet -- README.md; then
    HEAD_BRANCH=$(git rev-parse --abbrev-ref HEAD)
    if [[ $HEAD_BRANCH == HEAD ]]; then
      step "readme: changed but not committed (detached HEAD)"
    else
      git add README.md
      git commit -q -m "Point the download link at $NAME" || die "committing README.md failed"
      B64=$(printf 'x-access-token:%s' "$TOKEN" | base64 | tr -d '\n')
      GIT_TERMINAL_PROMPT=0 GIT_CONFIG_COUNT=1 \
        GIT_CONFIG_KEY_0='http.https://github.com/.extraheader' \
        GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $B64" \
        git -c credential.helper= push origin "$HEAD_BRANCH" >/dev/null 2>&1 || die "pushing the README.md commit failed"
      step "readme: committed and pushed"
    fi
  else
    step "readme: already points at $NAME"
  fi
fi
