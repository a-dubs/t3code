#!/bin/bash
set -euo pipefail
umask 077

fail() { printf '%s\n' "$*" >&2; exit 1; }

if [[ $# -ne 0 ]]; then
  printf 'Usage: %s\nQuit T3 Code and stop its local server before running from Terminal.\n' "$0"
  [[ $# -eq 1 && $1 == --help ]]
  exit
fi

[[ $(uname -s) == Darwin && $EUID -ne 0 ]] || fail 'Run from Terminal as your normal macOS user.'
command -v vp >/dev/null || fail 'Install Vite+ (vp) first.'
command -v cargo >/dev/null || fail 'Install Rust (cargo) first.'
xcode-select -p >/dev/null 2>&1 || fail 'Install the Xcode Command Line Tools first.'

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
[[ -z $(git status --porcelain --untracked-files=no) ]] || fail 'Commit tracked changes before building.'
if [[ -f .t3/setup-running ]]; then
  read -r setup_pid < .t3/setup-running || true
  if [[ ${setup_pid:-} =~ ^[1-9][0-9]*$ ]] && kill -0 "$setup_pid" 2>/dev/null; then
    fail 'Worktree setup is still running. Retry when it finishes.'
  fi
fi

app='/Applications/T3 Code (Beta).app'
bundle_id='com.t3tools.t3code'
profile="$HOME/Library/Application Support/t3code-v2"
backup_dir="$HOME/Library/Application Support/t3code-personal-installer"
backup="$backup_dir/backup.tar"
artifact_dir="$PWD/release/personal"

plist() { /usr/libexec/PlistBuddy -c "Print :$2" "$1/Contents/Info.plist"; }

[[ -d $app && ! -L $app && -w ${app%/*} ]] || fail "Expected a writable install at $app."
[[ $(plist "$app" CFBundleIdentifier) == "$bundle_id" ]] || fail 'The installed app has an unexpected bundle ID.'
t3_home=$(cd -P -- "${T3CODE_HOME:-$HOME/.t3}" && pwd) || fail 'Could not find the current T3 home.'
[[ -f $t3_home/userdata/statev2.sqlite && -d $profile && ! -L $profile ]] || fail 'Could not find the T3 database and desktop profile.'

# Release tags precede their manifest bumps, including when personal commits sit above the tag.
base=$(git describe --tags --abbrev=0 --match 'v[0-9]*' --exclude '*-*' HEAD)
version=${base#v}
installed_version=$(plist "$app" CFBundleShortVersionString)
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && $installed_version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail 'This installer expects Stable versions.'
if ! awk -v installed="$installed_version" -v build="$version" 'BEGIN {
  split(installed, a, "."); split(build, b, ".")
  for (i = 1; i <= 3; i++) {
    if (b[i]+0 != a[i]+0) exit !(b[i]+0 > a[i]+0)
  }
}'; then
  fail "Installed version $installed_version is newer than build $version. Update the fork base first."
fi

require_stopped() {
  local path running
  running=$(ps -axww -o command= | awk -v prefix="$app/Contents/" 'index($0, prefix) == 1 { print }')
  [[ -z $running ]] || fail 'Quit T3 Code fully (Command-Q) and retry.'
  if launchctl print "gui/$EUID/com.t3tools.t3code.service" >/dev/null 2>&1; then
    fail 'Stop the T3 Code background service with t3 service stop and retry.'
  fi
  for path in "$t3_home/userdata/"{server-owner,statev2,state}.sqlite; do
    if [[ -f $path ]] && lsof -t "$path" >/dev/null 2>&1; then
      fail 'A process still has the T3 database open. Stop the local server and retry.'
    fi
  done
}

require_stopped
mkdir -p -- "$backup_dir" "$artifact_dir"
[[ ! -L $backup_dir && ! -L $backup && ! -d $backup ]] || fail 'The backup destination is not a regular path.'
case "$backup_dir/" in
  "$t3_home/"*) fail 'The backup destination must be outside the T3 home.' ;;
esac
lock_dir="$backup_dir/install.lock"
mkdir -- "$lock_dir" || fail "Another install is running or left its lock at $lock_dir."
build_dir=''
install_dir=''
mount_dir=''
cleanup() {
  local status=$?
  if [[ -n $install_dir && -d $install_dir/previous.app && ! -e $app ]]; then
    if ! mv -- "$install_dir/previous.app" "$app"; then
      printf 'The previous app is at %s/previous.app\n' "$install_dir" >&2
      install_dir=''
      status=1
    fi
  fi
  if [[ -n $mount_dir ]] && ! hdiutil detach "$mount_dir" >/dev/null; then
    printf 'Detach the disk image at %s. The build is at %s.\n' "$mount_dir" "$build_dir" >&2
    build_dir=''
    status=1
  fi
  [[ -z $install_dir ]] || rm -rf -- "$install_dir"
  [[ -z $build_dir ]] || rm -rf -- "$build_dir"
  rm -rf -- "$lock_dir"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

printf 'Backing up T3 Code %s to %s\n' "$installed_version" "$backup"
tar -cf "$lock_dir/backup.tar" -C / "${app#/}" "${t3_home#/}" "${profile#/}"
tar -tf "$lock_dir/backup.tar" >/dev/null
require_stopped
mv -f -- "$lock_dir/backup.tar" "$backup"

build_dir=$(mktemp -d "$artifact_dir/build.XXXXXX")
public_config() { awk -v key="$1" 'index($0, key "=") == 1 { print substr($0, length(key) + 2); exit }' .env.example; }
export T3CODE_RELAY_URL="$(public_config T3CODE_RELAY_URL)"
export T3CODE_CLERK_PUBLISHABLE_KEY="$(public_config T3CODE_CLERK_PUBLISHABLE_KEY)"
export T3CODE_CLERK_JWT_TEMPLATE="$(public_config T3CODE_CLERK_JWT_TEMPLATE)"
export T3CODE_CLERK_CLI_OAUTH_CLIENT_ID="$(public_config T3CODE_CLERK_CLI_OAUTH_CLIENT_ID)"
[[ -n $T3CODE_RELAY_URL && -n $T3CODE_CLERK_PUBLISHABLE_KEY && -n $T3CODE_CLERK_JWT_TEMPLATE && -n $T3CODE_CLERK_CLI_OAUTH_CLIENT_ID ]] || fail 'T3 Connect build settings are missing from .env.example.'

vp i --frozen-lockfile
T3CODE_DESKTOP_UPDATE_REPOSITORY='' GITHUB_REPOSITORY='' \
  T3CODE_DESKTOP_MOCK_UPDATES=false T3CODE_DESKTOP_SKIP_BUILD=false \
  vp run dist:desktop:dmg --build-version "$version" --output-dir "$build_dir"

shopt -s nullglob
dmgs=("$build_dir"/*.dmg)
[[ ${#dmgs[@]} -eq 1 ]] || fail 'Expected exactly one built DMG.'
mkdir -- "$build_dir/mount"
hdiutil attach -readonly -nobrowse -mountpoint "$build_dir/mount" "${dmgs[0]}"
mount_dir="$build_dir/mount"
built_app="$mount_dir/${app##*/}"
[[ $(plist "$built_app" CFBundleIdentifier) == "$bundle_id" && $(plist "$built_app" CFBundleShortVersionString) == "$version" ]] || fail 'The built app has an unexpected identity or version.'
[[ ! -e $built_app/Contents/Resources/app-update.yml ]] || fail 'The built app contains an update feed.'

install_dir=$(mktemp -d "${app%/*}/.t3-personal.XXXXXX")
ditto "$built_app" "$install_dir/new.app"
hdiutil detach "$mount_dir"
mount_dir=''
mv -f -- "${dmgs[0]}" "$artifact_dir/T3-Code-Personal.dmg"

require_stopped
mv -- "$app" "$install_dir/previous.app"
mv -- "$install_dir/new.app" "$app"
printf 'Installed T3 Code %s at %s\nBackup: %s\nDMG: %s/T3-Code-Personal.dmg\n' "$version" "$app" "$backup" "$artifact_dir"
