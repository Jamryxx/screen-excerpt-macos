#!/bin/bash
set -euo pipefail

source_dir="$(cd -- "$(dirname -- "$0")" && pwd -P)"
output_dir="${1:-$source_dir/build}"
mkdir -p -- "$output_dir"
output_dir="$(cd -- "$output_dir" && pwd -P)"

staging_dir="$(mktemp -d "${TMPDIR:-/tmp}/screen-excerpt-build.XXXXXXXX")"
trap 'rm -rf -- "$staging_dir"' EXIT
app_name='屏幕摘录.app'
app="$staging_dir/$app_name"
cat "$source_dir/Vision.js" "$source_dir/Records.js" "$source_dir/App.js" > "$staging_dir/main.js"
/usr/bin/osacompile -l JavaScript -s -o "$app" "$staging_dir/main.js"

plist="$app/Contents/Info.plist"
/usr/libexec/PlistBuddy -c 'Add :CFBundleIdentifier string local.screenexcerpt.macos' "$plist"
/usr/libexec/PlistBuddy -c 'Add :CFBundleDisplayName string 屏幕摘录' "$plist"
/usr/libexec/PlistBuddy -c 'Add :CFBundleShortVersionString string 1.4.0' "$plist"
/usr/libexec/PlistBuddy -c 'Add :CFBundleVersion string 6' "$plist"
/usr/libexec/PlistBuddy -c 'Add :LSUIElement bool true' "$plist"
/usr/libexec/PlistBuddy -c 'Add :LSMultipleInstancesProhibited bool true' "$plist"
/usr/libexec/PlistBuddy -c 'Add :LSMinimumSystemVersion string 14.0' "$plist"
/usr/libexec/PlistBuddy -c 'Set :CFBundleDevelopmentRegion zh-Hans' "$plist"
for key in LSRequiresCarbon LSMinimumSystemVersionByArchitecture NSAppleEventsUsageDescription NSAppleMusicUsageDescription \
  NSCalendarsUsageDescription NSCameraUsageDescription NSContactsUsageDescription NSHomeKitUsageDescription \
  NSMicrophoneUsageDescription NSPhotoLibraryUsageDescription NSRemindersUsageDescription NSSiriUsageDescription \
  NSSystemAdministrationUsageDescription; do
  /usr/libexec/PlistBuddy -c "Delete :$key" "$plist" 2>/dev/null || true
done

iconset="$staging_dir/ScreenExcerpt.iconset"
mkdir "$iconset"
/usr/bin/osascript -l JavaScript "$source_dir/Icon.js" "$iconset"
/usr/bin/iconutil -c icns "$iconset" -o "$app/Contents/Resources/applet.icns"
/usr/bin/codesign --force --sign - "$app"
/usr/bin/codesign --verify --deep --strict "$app"

if [[ -e "$output_dir/$app_name" ]]; then
  printf '请为新构建指定空目录。现有应用保留在 %s\n' "$output_dir/$app_name" >&2
  exit 1
fi
mv -- "$app" "$output_dir/$app_name"
printf '%s\n' "$output_dir/$app_name"
