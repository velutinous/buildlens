#!/usr/bin/env bash
# Reproduces the published demo measurements (docs/demo/).
#   examples/run-demo.sh <work-dir> <output-dir> [runs]
# Needs Node 22+, git and network access for npm (webpack is installed into
# the demo repository and each temporary worktree).
set -euo pipefail
WORK=${1:?work dir}; OUT=${2:?output dir}; RUNS=${3:-7}
HERE=$(cd "$(dirname "$0")/.." && pwd)
BL="node $HERE/bin/buildlens.js"
rm -rf "$WORK"; mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
node "$HERE/examples/make-demo-repo.mjs" "$WORK" > /dev/null
cd "$WORK"
WORK=$(pwd)
git log --reverse --format='%h %s' > "$OUT/history.txt"
mapfile -t C < <(git log --reverse --format=%H)
cmp() { # name base head
  $BL compare "$2" "$3" --runs "$RUNS" --warmup 1 --out "$OUT/$1" -q > "$OUT/$1.txt"
}
cmp 1-barrel-slowdown   "${C[1]}" "${C[2]}"
cmp 2-loader-slowdown   "${C[4]}" "${C[5]}"
cmp 3-barrel-fix        "${C[5]}" "${C[6]}"
cmp 4-loader-fix        "${C[6]}" "${C[7]}"
cmp 5-end-to-end        "${C[0]}" "${C[7]}"
$BL compare "${C[1]}" "${C[2]}" --runs "$RUNS" --warmup 1 --kind warm --out "$OUT/6-warm" -q > "$OUT/6-warm.txt"
$BL bisect --good "${C[0]}" --bad "${C[4]}" --allow-bisect --runs 5 --warmup 1 --out "$OUT/7-bisect" > "$OUT/7-bisect.txt" 2>/dev/null
$BL doctor > "$OUT/doctor.txt" || true
# keep machine-specific paths out of the published text
sed -i -e "s#$OUT#docs/demo#g" -e "s#$WORK#<demo repo>#g" "$OUT"/*.txt
echo "done: $OUT"
