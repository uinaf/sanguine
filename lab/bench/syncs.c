// Counts each call that asks the disk to keep data. It is loaded in front of the C library.
#define _GNU_SOURCE
#include <fcntl.h>
#include <stdarg.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdlib.h>
#include <sys/mman.h>
#include <unistd.h>

static _Atomic uint64_t *count;

__attribute__((constructor)) static void open_count(void) {
  const char *path = getenv("BENCH_SYNCS");
  int file = path == NULL ? -1 : open(path, O_RDWR);
  void *page = file < 0 ? MAP_FAILED : mmap(NULL, 8, PROT_READ | PROT_WRITE, MAP_SHARED, file, 0);
  if (page == MAP_FAILED) abort();
  close(file);
  count = page;
}

static void add(void) {
  if (count != NULL) atomic_fetch_add(count, 1);
}

#ifdef __APPLE__

int fdatasync(int);

#define REPLACE(mine, real)                                                                  \
  __attribute__((used, section("__DATA,__interpose"))) static const void *const real##_pair[] = \
      {(const void *)mine, (const void *)real}

static int count_fsync(int file) { add(); return fsync(file); }
static int count_fdatasync(int file) { add(); return fdatasync(file); }
static void count_sync(void) { add(); sync(); }

static int count_fcntl(int file, int command, ...) {
  va_list rest;
  va_start(rest, command);
  void *value = va_arg(rest, void *);
  va_end(rest);
  if (command == F_FULLFSYNC || command == F_BARRIERFSYNC) add();
  return fcntl(file, command, value);
}

REPLACE(count_fsync, fsync);
REPLACE(count_fdatasync, fdatasync);
REPLACE(count_sync, sync);
REPLACE(count_fcntl, fcntl);

#else

#include <dlfcn.h>

#define REAL(name) ((__typeof__(&name))dlsym(RTLD_NEXT, #name))

int fsync(int file) { add(); return REAL(fsync)(file); }
int fdatasync(int file) { add(); return REAL(fdatasync)(file); }
void sync(void) { add(); REAL(sync)(); }
int syncfs(int file) { add(); return REAL(syncfs)(file); }

#endif
