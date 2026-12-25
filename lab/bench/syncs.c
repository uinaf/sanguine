// Counts each call that asked the disk to keep data, when it ends. It is loaded in front of the C
// library. With BENCH_SYNC_MS, each of them also takes that much longer, as on a slow disk.
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <stdarg.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdlib.h>
#include <sys/mman.h>
#include <time.h>
#include <unistd.h>

static _Atomic uint64_t *count;
static struct timespec slower;

__attribute__((constructor)) static void open_count(void) {
  const char *path = getenv("BENCH_SYNCS");
  int file = path == NULL ? -1 : open(path, O_RDWR);
  void *page = file < 0 ? MAP_FAILED : mmap(NULL, 8, PROT_READ | PROT_WRITE, MAP_SHARED, file, 0);
  if (page == MAP_FAILED) abort();
  close(file);
  count = page;

  const char *text = getenv("BENCH_SYNC_MS");
  long ms = text == NULL ? 0 : strtol(text, NULL, 10);
  slower = (struct timespec){.tv_sec = ms / 1000, .tv_nsec = ms % 1000 * 1000000};
}

static void slow_down(void) {
  if (slower.tv_sec == 0 && slower.tv_nsec == 0) return;
  struct timespec left = slower;
  while (nanosleep(&left, &left) != 0 && errno == EINTR) continue;
}

static int counted(int result) {
  if (count != NULL) atomic_fetch_add(count, 1);
  return result;
}

#ifdef __APPLE__

int fdatasync(int);

#define REPLACE(mine, real)                                                                  \
  __attribute__((used, section("__DATA,__interpose"))) static const void *const real##_pair[] = \
      {(const void *)mine, (const void *)real}

static int count_fsync(int file) { slow_down(); return counted(fsync(file)); }
static int count_fdatasync(int file) { slow_down(); return counted(fdatasync(file)); }
static void count_sync(void) { slow_down(); sync(); counted(0); }

static int count_fcntl(int file, int command, ...) {
  va_list rest;
  va_start(rest, command);
  void *value = va_arg(rest, void *);
  va_end(rest);
  if (command != F_FULLFSYNC && command != F_BARRIERFSYNC) return fcntl(file, command, value);
  slow_down();
  return counted(fcntl(file, command, value));
}

REPLACE(count_fsync, fsync);
REPLACE(count_fdatasync, fdatasync);
REPLACE(count_sync, sync);
REPLACE(count_fcntl, fcntl);

#else

#include <dlfcn.h>

#define REAL(name) ((__typeof__(&name))dlsym(RTLD_NEXT, #name))

int fsync(int file) { slow_down(); return counted(REAL(fsync)(file)); }
int fdatasync(int file) { slow_down(); return counted(REAL(fdatasync)(file)); }
void sync(void) { slow_down(); REAL(sync)(); counted(0); }
int syncfs(int file) { slow_down(); return counted(REAL(syncfs)(file)); }

#endif
