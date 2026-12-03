#!/usr/bin/env bash
# Copies the parts of the taste-skill design kit (MIT, github.com/Leonxlnx/taste-skill) that the
# app loads into public/assets, unchanged: the skill's gate compares them byte for byte.
#   bash scripts/sync-kit.sh [skill dir]
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
kit="${1:-$here/../.claude/skills/design-taste-frontend}/assets"
out="$here/public/assets"
[ -f "$kit/system.css" ] || { echo "no kit at $kit" >&2; exit 1; }
files=(
  system.css system.js
  ui/base.css ui/cards.css ui/ui.js
  motion/motion.css motion/motion.js
  backgrounds/backgrounds.css backgrounds/backgrounds.js
  layout/layout.css layout/layout.js
  icons/icon.css
  diagrams/diagram.css diagrams/diagram.js diagrams/mount.js diagrams/presets.json
  moments/moments.js moments/lib.js
  moments/word-highlight/moment.js moments/word-highlight/moment.css moments/word-highlight/meta.json
)
for f in "${files[@]}"; do
  mkdir -p "$out/$(dirname "$f")"
  cp "$kit/$f" "$out/$f"
done
echo "copied ${#files[@]} kit files to public/assets"
