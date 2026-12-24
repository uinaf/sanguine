O=$1; ROUNDS=$2; CC=$3; mkdir -p $O/out
[ -f $O/output1.a ] || NATIVE_CC=$CC node --no-warnings measure/variants.mjs $O native
node --no-warnings measure/inputs.mjs $O/base.wasm $O/in
for v in base all1 all2 input1 entry1 output1; do $CC -O2 -w -DHEADER="\"$O/$v.h\"" measure/native.c $O/$v.a -lm -lpthread -ldl -o $O/$v.exe || exit 1; done
node --no-warnings measure/wasm.mjs $O $O/in $ROUNDS > $O/out/wasm.tsv || exit 1
: > $O/out/native.tsv
for f in $O/in/*.run; do w=$(basename $f .run); for r in $(seq 1 $ROUNDS); do for v in base all1 all2 input1 entry1 output1; do $O/$v.exe $w $O/in/$w.setup $f 2 | tail -1 | sed "s/^\([^	]*\)/native	\1	$v	$r/" >> $O/out/native.tsv; done; done; done
node --no-warnings measure/host.mjs $O/base.wasm $O/in > $O/out/host.txt
