O=$PWD/.cache/s; rm -f $O/7.*; node --no-warnings measure/variants.mjs $O native steps=7 only=$1 2>&1 | head -20
for v in 6.base $(echo 7.$1 | sed 's/,/ 7./g'); do clang -O2 -w -DHEADER="\"$O/$v.h\"" measure/native.c $O/$v.a -o $O/$v.exe; for w in move-400-1 move-400-64; do echo $v $($O/$v.exe $w $O/in/$w.setup $O/in/$w.run 3 | tail -1); done; done
