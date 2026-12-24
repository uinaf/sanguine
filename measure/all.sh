# all.sh <out> <rounds> <clang> [pick]
O=$1; ROUNDS=$2; CC=$3; PICK=$4; mkdir -p $O/out
NATIVE_CC=$CC node --no-warnings measure/variants.mjs $O native only=base,all1,floor0,floor1 $STEPS || exit 1
[ -d $O/in ] || node --no-warnings measure/inputs.mjs $O/0.base.wasm $O/in
V=$(cd $O; ls *.done | sed 's/.done//' | grep "^[${SHOW:-0-9}]" | sort)
for v in $V; do [ -f $O/$v.exe ] || $CC -O2 -w -DHEADER="\"$O/$v.h\"" measure/native.c $O/$v.a -lm -lpthread -ldl -o $O/$v.exe || exit 1; done
node --no-warnings measure/wasm.mjs $O $O/in $ROUNDS _ $PICK > $O/out/wasm.tsv || exit 1
: > $O/out/native.tsv
for f in $O/in/*$PICK*.run; do w=$(basename $f .run); for r in $(seq 1 $ROUNDS); do for v in $V; do $O/$v.exe $w $O/in/$w.setup $f 2 | tail -1 | sed "s/^\([^	]*\)/native	\1	$v	$r/" >> $O/out/native.tsv; done; done; done
