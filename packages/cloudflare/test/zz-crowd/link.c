// link.c <ms one way> <loss up in 1/1000> <loss down> <Mbit/s to each client> <1: never drop a bare ACK> ; with NS=1 the server lives in the network namespace srv, with kernel settings of its own : writes every drop to /tmp/drops.log. a slow link for real TCP, over a TUN device.
// A client dials 10.9.0.2:4700. Each packet is held, maybe dropped, and comes back with both addresses swapped, so it reaches 10.9.0.1:4700.
#include <arpa/inet.h>
#include <fcntl.h>
#include <linux/if.h>
#include <math.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <linux/if_tun.h>
#include <poll.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <time.h>
#include <unistd.h>
static int two; static double burst, from[2][65536], till[2][65536]; typedef struct { int to; double at; unsigned long n; int len; unsigned char *b; } P;
static P heap[1 << 20]; static int size; static unsigned long count, dropped, full, passed; static double freeAt[65536];
static int hub; static double nearer[256]; // FAR="1:16 2:4": pages on other machines, and the round trip to each. Their packets come and go by UDP through hub.ts
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1e3 + t.tv_nsec / 1e6; }
static int before(P *a, P *b) { return a->at < b->at || (a->at == b->at && a->n < b->n); }
static void push(P p) { int i = size++; while (i && before(&p, &heap[(i - 1) / 2])) { heap[i] = heap[(i - 1) / 2]; i = (i - 1) / 2; } heap[i] = p; }
static P pop(void) { P top = heap[0], last = heap[--size]; int i = 0; for (;;) { int c = 2 * i + 1; if (c >= size) break; if (c + 1 < size && before(&heap[c + 1], &heap[c])) c++; if (!before(&heap[c], &last)) break; heap[i] = heap[c]; i = c; } heap[i] = last; return top; }
static double gap(double loss) { return -log(1 - drand48()) * burst * (1000 / loss - 1); }
// BURST=30: the same share of packets is lost, but in gaps of 30 ms for each connection and direction
static int lose(int side, int port, double t, double loss) {
  if (loss <= 0) return 0; if (!burst) return drand48() * 1000 < loss;
  if (till[side][port] == 0) { from[side][port] = t + gap(loss); till[side][port] = from[side][port] + burst; }
  while (t > till[side][port]) { from[side][port] = till[side][port] + gap(loss); till[side][port] = from[side][port] + burst; }
  return t >= from[side][port];
}
int main(int argc, char **argv) {
  double ms = atof(argv[1]), up = atof(argv[2]), down = atof(argv[3]), mbit = atof(argv[4]); int spare = argc > 5 && atoi(argv[5]); FILE *log = fopen("/tmp/drops.log", "w"); unsigned long slow5 = 0; double worst = 0;
  two = getenv("NS") != NULL; burst = getenv("BURST") ? atof(getenv("BURST")) : 0; int fds[2]; int fd = open("/dev/net/tun", O_RDWR | O_NONBLOCK); fds[0] = fds[1] = fd; struct ifreq r; memset(&r, 0, sizeof r); r.ifr_flags = IFF_TUN | IFF_NO_PI; strcpy(r.ifr_name, "slow0");
  if (ioctl(fd, TUNSETIFF, &r)) { perror("tun"); return 1; }
  system("ip addr add 10.9.0.1/24 dev slow0; ip link set slow0 up txqueuelen 10000; ip route add 10.9.0.0/16 dev slow0");
  if (getenv("FAR")) { char *f = strdup(getenv("FAR")); for (char *w = strtok(f, " "); w; w = strtok(0, " ")) { int k; double rtt; if (sscanf(w, "%d:%lf", &k, &rtt) == 2) nearer[k] = rtt / 2; }
    hub = socket(AF_INET, SOCK_DGRAM | SOCK_NONBLOCK, 0); int big = 1 << 26; setsockopt(hub, SOL_SOCKET, SO_RCVBUFFORCE, &big, sizeof big); setsockopt(hub, SOL_SOCKET, SO_SNDBUFFORCE, &big, sizeof big); struct sockaddr_in me = {.sin_family = AF_INET, .sin_port = htons(5000), .sin_addr.s_addr = htonl(INADDR_LOOPBACK)}, it = me; it.sin_port = htons(5001); if (bind(hub, (void *)&me, sizeof me) || connect(hub, (void *)&it, sizeof it)) { perror("hub"); return 1; } } if (two) { fds[1] = open("/dev/net/tun", O_RDWR | O_NONBLOCK); strcpy(r.ifr_name, "slow1"); if (ioctl(fds[1], TUNSETIFF, &r)) { perror("tun1"); return 1; } system("ip netns add srv 2>/dev/null; ip link set slow1 netns srv; ip netns exec srv ip link set lo up; ip netns exec srv ip addr add 10.9.0.2/24 dev slow1; ip netns exec srv ip link set slow1 up txqueuelen 10000"); } srand48(getenv("SEED") ? atoi(getenv("SEED")) : 7); fprintf(stderr, "up\n"); double said = now();
  for (;;) {
    double t = now(); while (size && heap[0].at <= t) { P p = pop(); double over = now() - p.at; if (over > 5) slow5++; if (over > worst) worst = over; if (write(p.to, p.b, p.len) < 0) full++; else passed++; free(p.b); }
    if (t - said > 10000) { said = t; fprintf(stderr, "passed %lu dropped %lu full %lu waiting %d over5ms %lu worst %.1f\n", passed, dropped, full, size, slow5, worst); fflush(log); worst = 0; }
    double wait = size ? heap[0].at - now() : 50; struct pollfd w[3] = {{fds[0], POLLIN, 0}, {two ? fds[1] : hub, POLLIN, 0}}; struct timespec ts = {0, wait > 0 ? (long)(wait * 1e6) % 1000000000 : 0}; ppoll(w, 1 + (two || hub), &ts, 0);
    if (hub) for (int k = 0; k < 512; k++) { unsigned char b[2048]; int len = recv(hub, b, sizeof b, 0); if (len <= 1) break; double a = now(), gone = ms - nearer[b[0]]; if (lose(0, 0, a, up)) { dropped++; continue; } P p = {fd, a + (gone > 0 ? gone : 0), count++, len - 1, malloc(len)}; memcpy(p.b, b + 1, len - 1); if (size < (1 << 20)) push(p); }
    for (int side = 0; side <= two; side++) for (int k = 0; k < 256; k++) { unsigned char b[2048]; int len = read(fds[side], b, sizeof b); if (len <= 0) break; if ((b[0] >> 4) != 4) continue;
      uint32_t s, d; memcpy(&s, b + 12, 4); memcpy(&d, b + 16, 4); int far = hub && b[18] != 0 ? b[18] : 0; if (!two && !far) { memcpy(b + 12, &d, 4); memcpy(b + 16, &s, 4); }
      int h = (b[0] & 15) * 4, sp = b[h] << 8 | b[h + 1], dp = b[h + 2] << 8 | b[h + 3]; double a = now(); int data = len - h - (b[h + 12] >> 4) * 4;
      if (!(spare && data == 0) && lose(dp != 4700, dp == 4700 ? sp : dp, a, dp == 4700 ? up : down)) { dropped++; fprintf(log, "%.3f %d %d %d\n", a, sp, dp, data); continue; }
      if (mbit > 0 && sp == 4700) { double f = freeAt[dp] > a ? freeAt[dp] : a; if (f - a > 200) { full++; continue; } a = freeAt[dp] = f + len * 8 / (mbit * 1000); }
      double gone = far ? ms - nearer[far] : ms; P p = {far ? hub : fds[two ? 1 - side : 0], a + (gone > 0 ? gone : 0), count++, len + (far > 0), malloc(len + 1)}; if (far) p.b[0] = far; memcpy(p.b + (far > 0), b, len); if (size < (1 << 20)) push(p); }
  }
}
