cd /srv/sanguine; ulimit -n 65536; O=${O:-/srv/play}; D=${D:-/srv/lean}; TAPES=$(ls $D/*.tape)
W=/srv/tape-tools/node_modules/.bin/workerd
sum() { node -e 'const l=require("fs").readFileSync(0,"utf8").trim().split("\n").filter(x=>x[0]=="{").map(JSON.parse); const e=l.reduce((s,r)=>s+r.edits,0); console.log(process.argv[1],"edits",e,"tapes",l.length,"wrong",JSON.stringify(l.filter(r=>r.wrong).map(r=>r.wrong).slice(0,2)),"in",process.argv[2]/1000,"s =",Math.round(e/process.argv[2]*1000)+"/s")' "$1" $2; }
all() { name=$1; shift; S=$(date +%s%3N); for t in $TAPES; do "$@" $t > /tmp/r-$(basename $t) 2>&1 & done; wait $(jobs -p | grep -v "^$WD$"); T=$(( $(date +%s%3N) - S )); cat $(for t in $TAPES; do echo /tmp/r-$(basename $t); done) | sum "$name, 4 at once:" $T; }
WD=0; for h in $HOSTS; do case $h in
native) all native $O/native;; node) all node node $O/node.mjs $O/core.wasm;;
workerd) PORTS=""; for i in 1 2 3 4; do p=$((8800+i)); $W serve $O/workerd.capnp --socket-addr http=127.0.0.1:$p > /tmp/w$i 2>&1 & done; sleep 2; S=$(date +%s%3N); i=0; P=""; for t in $TAPES; do i=$((i+1)); node lab/tape/ask-workerd.ts $((8800+i)) $t > /tmp/r-$i 2>&1 & P="$P $!"; done; wait $P; T=$(( $(date +%s%3N) - S )); grep -h -v '^{' /tmp/r-[1-4] | grep -i error | head -3; head -3 /tmp/w1; cat /tmp/r-[1-4] | sum "workerd, 4 at once:" $T; pkill workerd;;
*) node lab/tape/browser.ts $h $O 4 $TAPES 2>&1 | tail -5 | cut -c1-330;; esac; done
