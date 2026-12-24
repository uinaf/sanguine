#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include HEADER
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1e3 + t.tv_nsec / 1e6; }
static unsigned char *whole(const char *p, size_t *n) { FILE *f = fopen(p, "rb"); if (!f) { perror(p); exit(1); } fseek(f, 0, SEEK_END); *n = ftell(f); rewind(f); unsigned char *b = malloc(*n + 1); if (fread(b, 1, *n, f) != *n) exit(1); fclose(f); return b; }
static unsigned long long hash = 14695981039346656037ull; static unsigned char *out; static size_t room;
static double give(unsigned long long c, unsigned char *in, unsigned n) { double t = now(); unsigned m = sanguine_step(c, in, n); double d = now() - t; if (m > room) { room = m * 2; out = realloc(out, room); } sanguine_output(c, out, m); for (unsigned i = 0; i < m; i++) hash = (hash ^ out[i]) * 1099511628211ull; return d; }
int main(int argc, char **argv) { /* name setup run loops */
  size_t sn, rn; unsigned char *s = whole(argv[2], &sn), *r = whole(argv[3], &rn); int loops = argc > 4 ? atoi(argv[4]) : 1; out = malloc(room = 1 << 20); double a = 0, b = 0;
  for (int k = 0; k <= loops; k++) { hash = 14695981039346656037ull; unsigned long long c = sanguine_open(); a = b = 0; unsigned n; for (size_t at = 0; at < sn; at += 4 + n) { memcpy(&n, s + at, 4); give(c, s + at + 4, n); }
    int odd = 0; for (size_t at = 0; at < rn; at += 4 + n) { memcpy(&n, r + at, 4); double d = give(c, r + at + 4, n); if (odd) b += d; else a += d; odd = !odd; }
    if (k) printf("%s\t%.3f\t%.3f\t%llx\n", argv[1], a, b, hash); }
}
