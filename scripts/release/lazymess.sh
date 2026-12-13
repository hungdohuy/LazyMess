#!/usr/bin/env bash
# LazyMess release helper (macOS, Apple silicon).
#
#   scripts/release/lazymess.sh patch|minor|major [options]
#       Bump the version, run the checks, build LazyMess.app, make the DMG and
#       the signed update files (.app.tar.gz, .sig, latest.json), commit
#       "Release LazyMess X.Y.Z", tag vX.Y.Z, push to main and publish the
#       GitHub release with your notes.
#
#   scripts/release/lazymess.sh push "commit message" [options]
#       For repo-only changes (docs, README, scripts, themes source...): commit
#       everything, run the checks and push to main. No version bump, no build,
#       no release.
#
# Options:
#   --notes FILE    Release notes (Markdown). Without it, a draft is made from
#                   the commits since the last tag and opened in $EDITOR.
#   --skip-checks   Skip cargo fmt/clippy/test and `bun run check`.
#   --install       After a release, install the new build into /Applications.
#   --dry-run       Release: build everything but don't commit, tag, push or
#                   publish; version files are put back afterwards.
#                   Push: show what would be committed, then stop.
#   -h, --help      Show this help.
#
# Needs: bun (~/.proto/bin), cargo, gh (signed in), python3, hdiutil.
# Updater key: $LAZYMESS_SIGNING_DIR (default ~/.config/lazymess-signing) with
# lazymess.key and password.txt. It is only read locally, never uploaded.

set -euo pipefail

REPO="hungdohuy/LazyMess"
SIGNING_DIR="${LAZYMESS_SIGNING_DIR:-$HOME/.config/lazymess-signing}"
export PATH="$HOME/.proto/bin:$HOME/.cargo/bin:$PATH"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

say() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }
usage() { sed -n '2,29p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }

MODE="${1:-}"
[ -n "$MODE" ] || usage 1
shift
MESSAGE=""
if [ "$MODE" = "push" ]; then
  MESSAGE="${1:-}"
  [ -n "$MESSAGE" ] && [ "${MESSAGE#--}" = "$MESSAGE" ] || die 'push needs a commit message: lazymess.sh push "Update README"'
  shift
fi

NOTES=""; SKIP_CHECKS=0; INSTALL=0; DRY=0
while [ $# -gt 0 ]; do
  case "$1" in
    --notes) NOTES="${2:-}"; [ -f "$NOTES" ] || die "notes file not found: $NOTES"; shift 2 ;;
    --skip-checks) SKIP_CHECKS=1; shift ;;
    --install) INSTALL=1; shift ;;
    --dry-run) DRY=1; shift ;;
    -h|--help) usage 0 ;;
    *) die "unknown option: $1" ;;
  esac
done

case "$MODE" in patch|minor|major|push) ;; -h|--help) usage 0 ;; *) usage 1 ;; esac

for tool in bun cargo gh git python3; do
  command -v "$tool" >/dev/null || die "$tool is not installed or not on PATH"
done

BRANCH="$(git rev-parse --abbrev-ref HEAD)"

# HEAD must contain origin/main, so pushing it to main is a fast-forward.
sync_check() {
  say "Fetching origin"
  git fetch -q origin
  git merge-base --is-ancestor origin/main HEAD \
    || die "origin/main has commits this branch lacks. Run: git pull --rebase origin main"
}

run_checks() {
  [ "$SKIP_CHECKS" = 1 ] && { say "Skipping checks"; return; }
  say "Running checks (Rust)"
  (cd src-tauri \
    && cargo fmt --check \
    && cargo clippy --all-targets -- -D warnings \
    && cargo test --lib -- --skip theme_catalog::tests::the_catalog_index_matches_its_files)
  # The skipped test only wants theme preview PNGs that aren't made yet.
  say "Running checks (bun run check)"
  bun run check
  git diff --quiet -- src-tauri/inject dist/settings.js dist/settings-early.js \
    || say "Note: bun run check regenerated bundles; they are included in the commit"
}

push_main() {
  say "Pushing to main"
  git push -q origin HEAD:main
  if [ "$BRANCH" != "main" ] && [ "$BRANCH" != "HEAD" ]; then
    git push -q origin "$BRANCH" || true
  fi
}

# ---------------------------------------------------------------- push mode
if [ "$MODE" = "push" ]; then
  if [ -z "$(git status --porcelain)" ]; then
    say "Nothing to commit"
  else
    git status --short
    [ "$DRY" = 1 ] && { say "Dry run: nothing committed"; exit 0; }
  fi
  sync_check
  run_checks
  if [ -n "$(git status --porcelain)" ]; then
    git add -A
    git commit -q -m "$MESSAGE"
    say "Committed: $(git log --oneline -1)"
  fi
  [ "$DRY" = 1 ] && { say "Dry run: not pushed"; exit 0; }
  push_main
  say "Done: https://github.com/$REPO/commits/main"
  exit 0
fi

# ------------------------------------------------------------- release mode
[ -f "$SIGNING_DIR/lazymess.key" ] && [ -f "$SIGNING_DIR/password.txt" ] \
  || die "updater key not found in $SIGNING_DIR (lazymess.key, password.txt)"
command -v hdiutil >/dev/null || die "hdiutil missing (macOS only)"
gh auth status >/dev/null 2>&1 || die "gh is not signed in: gh auth login"

CURRENT="$(python3 -c 'import json;print(json.load(open("src-tauri/tauri.conf.json"))["version"])')"
NEW="$(python3 - "$CURRENT" "$MODE" <<'PY'
import sys
major, minor, patch = (int(x) for x in sys.argv[1].split("."))
kind = sys.argv[2]
if kind == "major": major, minor, patch = major + 1, 0, 0
elif kind == "minor": minor, patch = minor + 1, 0
else: patch += 1
print(f"{major}.{minor}.{patch}")
PY
)"
TAG="v$NEW"
LAST_TAG="$(git describe --tags --abbrev=0 --match 'v*' 2>/dev/null || true)"

git rev-parse -q --verify "refs/tags/$TAG" >/dev/null && die "tag $TAG already exists"
gh release view "$TAG" -R "$REPO" >/dev/null 2>&1 && die "release $TAG already exists on GitHub"

say "Releasing LazyMess $CURRENT -> $NEW ($MODE)"
[ "$DRY" = 1 ] && say "Dry run: nothing will be committed, pushed or published"
[ "$DRY" = 1 ] || sync_check

OUT="$ROOT/src-tauri/target/lazymess-release/$NEW"
rm -rf "$OUT"; mkdir -p "$OUT"
VERSION_FILES=(package.json src-tauri/tauri.conf.json src-tauri/Cargo.toml src-tauri/Cargo.lock README.md)

# A dry run puts the version files back as they were, uncommitted edits included.
BACKUP="$OUT/version-files"
mkdir -p "$BACKUP"
for f in "${VERSION_FILES[@]}"; do mkdir -p "$BACKUP/$(dirname "$f")"; cp "$f" "$BACKUP/$f"; done
restore_versions() {
  for f in "${VERSION_FILES[@]}"; do cp "$BACKUP/$f" "$f"; done
  rm -rf "$BACKUP"
}
if [ "$DRY" = 1 ]; then trap restore_versions EXIT; fi

say "Bumping version files"
python3 - "$CURRENT" "$NEW" <<'PY'
import re, sys
old, new = sys.argv[1], sys.argv[2]
def sub(path, pattern, repl, count=1):
    text = open(path).read()
    out, n = re.subn(pattern, repl, text, count=count, flags=re.M)
    if n == 0:
        sys.exit(f"could not update the version in {path}")
    open(path, "w").write(out)
sub("package.json", r'^(  "version": )"[^"]+"', rf'\g<1>"{new}"')
sub("src-tauri/tauri.conf.json", r'^(  "version": )"[^"]+"', rf'\g<1>"{new}"')
sub("src-tauri/Cargo.toml", r'^(version = )"[^"]+"', rf'\g<1>"{new}"')
sub("src-tauri/Cargo.lock", r'(name = "lazymess"\nversion = )"[^"]+"', rf'\g<1>"{new}"')
# README download button: any vX.Y.Z / LazyMess_X.Y.Z_ link.
readme = open("README.md").read()
readme = re.sub(r"releases/download/v\d+\.\d+\.\d+/LazyMess_\d+\.\d+\.\d+_",
                f"releases/download/v{new}/LazyMess_{new}_", readme)
open("README.md", "w").write(readme)
PY

run_checks

# ---- release notes
if [ -z "$NOTES" ]; then
  NOTES="$OUT/notes.md"
  {
    echo "LazyMess $NEW: <one-line summary>"
    echo
    echo "## What's New"
    echo
    echo "- "
    echo
    echo "## Bug Fixes"
    echo
    echo "- "
    echo
    echo "## Internal"
    echo
    echo "- "
    echo
    echo "## Install"
    echo
    echo "Download **LazyMess_${NEW}_aarch64.dmg** (Apple silicon), open it and drag LazyMess to Applications. The build isn't notarized; if macOS blocks it, run:"
    echo
    echo '```'
    echo "xattr -dr com.apple.quarantine /Applications/LazyMess.app"
    echo '```'
    echo
    echo "On an earlier version, Settings → Check for updates installs $NEW."
    echo
    echo "<!-- Commits since ${LAST_TAG:-the start} (delete this block):"
    git log --no-merges --pretty='- %s' "${LAST_TAG:+$LAST_TAG..}HEAD" | sed 's/-->/—>/g'
    echo "-->"
  } > "$NOTES"
  say "Opening release notes in ${EDITOR:-nano}: save and close to continue"
  "${EDITOR:-nano}" "$NOTES"
fi
# Drop HTML comments and empty "- " bullets / sections left from the template.
python3 - "$NOTES" "$OUT/notes.final.md" <<'PY'
import re, sys
text = open(sys.argv[1]).read()
text = re.sub(r"<!--.*?-->", "", text, flags=re.S)
text = re.sub(r"^- *$\n?", "", text, flags=re.M)
text = re.sub(r"^## [^\n]+\n\s*(?=## |\Z)", "", text, flags=re.M)
text = re.sub(r"\n{3,}", "\n\n", text).strip() + "\n"
open(sys.argv[2], "w").write(text)
PY
grep -q '[[:alnum:]]' "$OUT/notes.final.md" || die "release notes are empty"
grep -q '<one-line summary>' "$OUT/notes.final.md" && die "fill in the summary line of the release notes"
SUMMARY="$(awk 'NF{print; exit}' "$OUT/notes.final.md")"

# ---- build
# A release build carries no debug or inspection code. Clear anything that
# could switch it on from the environment; build.rs refuses the rest.
unset RUSTFLAGS CARGO_BUILD_RUSTFLAGS CARGO_ENCODED_RUSTFLAGS RUSTDOCFLAGS \
  CARGO_PROFILE_RELEASE_DEBUG_ASSERTIONS CARGO_PROFILE_RELEASE_OVERFLOW_CHECKS \
  CARGO_PROFILE_RELEASE_DEBUG CARGO_FEATURES TAURI_CLI_FEATURES 2>/dev/null || true
say "Building LazyMess.app $NEW"
TAURI_SIGNING_PRIVATE_KEY="$(cat "$SIGNING_DIR/lazymess.key")" \
TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$(cat "$SIGNING_DIR/password.txt")" \
  ./node_modules/.bin/tauri build --bundles app --config '{"bundle":{"createUpdaterArtifacts":false}}'
APP="src-tauri/target/release/bundle/macos/LazyMess.app"
BUILT="$(defaults read "$ROOT/$APP/Contents/Info" CFBundleShortVersionString)"
[ "$BUILT" = "$NEW" ] || die "built app reports version $BUILT, expected $NEW"
# The debug probes and the inspection plugin exist only in debug builds with
# the mcp feature; refuse to ship a binary that carries any of them.
if strings -a "$ROOT/$APP/Contents/MacOS/lazymess" \
  | grep -qE '__chatpane_mcp_|tauri_plugin_mcp|tauri-mcp\.sock|LazyMess \(debug\)|debug-install-lock'; then
  die "the built app contains debug or inspection code; it can't be released"
fi

DMG="LazyMess_${NEW}_aarch64.dmg"
ARCHIVE="LazyMess_${NEW}_aarch64.app.tar.gz"
say "Making $DMG"
STAGE="$OUT/stage"; mkdir -p "$STAGE"
ditto "$APP" "$STAGE/LazyMess.app"
ln -s /Applications "$STAGE/Applications"
# Tauri's own DMG step times out driving Finder; a plain image works.
hdiutil create -quiet -volname LazyMess -srcfolder "$STAGE" -format UDZO -fs HFS+ "$OUT/$DMG"
rm -rf "$STAGE"

say "Signing the update archive"
tar -czf "$OUT/$ARCHIVE" -C "$(dirname "$APP")" LazyMess.app
TAURI_SIGNING_PRIVATE_KEY="$(cat "$SIGNING_DIR/lazymess.key")" \
TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$(cat "$SIGNING_DIR/password.txt")" \
  ./node_modules/.bin/tauri signer sign "$OUT/$ARCHIVE" >/dev/null 2>&1
[ -s "$OUT/$ARCHIVE.sig" ] || die "signing the update archive failed"

python3 - "$OUT" "$NEW" "$REPO" "$ARCHIVE" "$SUMMARY" <<'PY'
import datetime, json, sys
out, version, repo, archive, notes = sys.argv[1:]
platform = {
    "url": f"https://github.com/{repo}/releases/download/v{version}/{archive}",
    "signature": open(f"{out}/{archive}.sig").read().strip(),
}
json.dump({
    "version": version,
    "notes": notes,
    "pub_date": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "platforms": {"darwin-aarch64": platform, "darwin-aarch64-app": platform},
}, open(f"{out}/latest.json", "w"), indent=2)
PY

if [ "$DRY" = 1 ]; then
  say "Dry run done. Files in $OUT:"
  ls -1 "$OUT"
  exit 0
fi

rm -rf "$BACKUP"

# ---- commit, tag, push, publish
say "Committing and tagging $TAG"
git add -A
git commit -q -m "Release LazyMess $NEW"
git tag "$TAG"
push_main
git push -q origin "$TAG"

say "Publishing the GitHub release"
gh release create "$TAG" -R "$REPO" --title "LazyMess $NEW" --notes-file "$OUT/notes.final.md" --latest \
  "$OUT/$DMG" "$OUT/$ARCHIVE" "$OUT/$ARCHIVE.sig" "$OUT/latest.json"

FEED="$(curl -fsSL "https://github.com/$REPO/releases/latest/download/latest.json" || true)"
case "$FEED" in *"\"version\": \"$NEW\""*) say "Update feed now offers $NEW" ;;
  *) say "Warning: the update feed doesn't show $NEW yet; check the release assets" ;; esac

if [ "$INSTALL" = 1 ]; then
  say "Installing into /Applications"
  osascript -e 'tell application id "app.lazymess.LazyMess" to quit' >/dev/null 2>&1 || true
  for _ in $(seq 1 30); do pgrep -x lazymess >/dev/null || break; sleep 0.5; done
  ditto "$APP" /Applications/LazyMess.app
  xattr -dr com.apple.quarantine /Applications/LazyMess.app
  open -a /Applications/LazyMess.app || { sleep 3; open -a /Applications/LazyMess.app; }
fi

say "Released: https://github.com/$REPO/releases/tag/$TAG"
