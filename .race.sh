set -uo pipefail
export PATH=/opt/node/bin:$PATH
cd /srv/a/blood
b="node ../tools/pinned.ts blood"
cold() { rm -rf .blood ../.cache/blood dist; }
round() { # mode i
  local fail=0; cold
  case $1 in
    parallel) (($b check && $b lint) >/tmp/o1 2>&1) & p1=$!; ($b test --engine vm >/tmp/o2 2>&1) & p2=$!; ($b build placeholder.add --emit cdylib --target wasm32-unknown-unknown -o dist/p.wasm >/tmp/o3 2>&1) & p3=$!
      wait $p1 || fail=1; wait $p2 || fail=1; wait $p3 || fail=1 ;;
    check-test) ($b check >/tmp/o1 2>&1) & p1=$!; ($b test --engine vm >/tmp/o2 2>&1) & p2=$!; : >/tmp/o3; wait $p1 || fail=1; wait $p2 || fail=1 ;;
    build-test) : >/tmp/o1; ($b build placeholder.add --emit cdylib --target wasm32-unknown-unknown -o dist/p.wasm >/tmp/o3 2>&1) & p3=$!; ($b test --engine vm >/tmp/o2 2>&1) & p2=$!; wait $p3 || fail=1; wait $p2 || fail=1 ;;
    build-check) : >/tmp/o2; ($b build placeholder.add --emit cdylib --target wasm32-unknown-unknown -o dist/p.wasm >/tmp/o3 2>&1) & p3=$!; ($b check >/tmp/o1 2>&1) & p2=$!; wait $p3 || fail=1; wait $p2 || fail=1 ;;
    warm-parallel) $b check >/dev/null 2>&1; ($b check >/tmp/o1 2>&1) & p1=$!; ($b test --engine vm >/tmp/o2 2>&1) & p2=$!; ($b build placeholder.add --emit cdylib --target wasm32-unknown-unknown -o dist/p.wasm >/tmp/o3 2>&1) & p3=$!
      wait $p1 || fail=1; wait $p2 || fail=1; wait $p3 || fail=1 ;;
    stores) (BLOOD_DB=.blood/s1 $b check >/tmp/o1 2>&1) & p1=$!; (BLOOD_DB=.blood/s2 $b test --engine vm >/tmp/o2 2>&1) & p2=$!; (BLOOD_DB=.blood/s3 $b build placeholder.add --emit cdylib --target wasm32-unknown-unknown -o dist/p.wasm >/tmp/o3 2>&1) & p3=$!
      wait $p1 || fail=1; wait $p2 || fail=1; wait $p3 || fail=1 ;;
    ordered) ($b check && $b lint) >/tmp/o1 2>&1 || fail=1; $b build placeholder.add --emit cdylib --target wasm32-unknown-unknown -o dist/p.wasm >/tmp/o3 2>&1 || fail=1; $b test --engine vm >/tmp/o2 2>&1 || fail=1 ;;
  esac
  return $fail
}
n=$1; shift
for mode in "$@"; do
  bad=0; : > /tmp/reasons; s=$(date +%s%N)
  for i in $(seq $n); do round $mode || { bad=$((bad+1)); grep -hE 'refused|error|superseded' /tmp/o1 /tmp/o2 /tmp/o3 | grep -v '^listed' | cut -c1-160 >> /tmp/reasons; }; done
  echo "$mode: $bad of $n failed, $(( ($(date +%s%N)-s)/1000000/n )) ms per round"; sort /tmp/reasons | uniq -c | sort -rn | head -5
done
