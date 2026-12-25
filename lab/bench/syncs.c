// Counts each call that asks the disk to keep data. It is loaded in front of the C library.
// With BENCH_SYNC_MS, each of them takes that much longer, as on a slow disk. With BENCH_DISK, that
// folder gets a copy of each file as its last finished sync left it: what a power cut would leave.
// A file that is open only to write gets none, and `sync` and `syncfs` make none.
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <stdarg.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

static _Atomic uint64_t *count;
static struct timespec slower;
static const char *disk;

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
  disk = getenv("BENCH_DISK");
}

static void add(void) {
  if (count != NULL) atomic_fetch_add(count, 1);
  if (slower.tv_sec == 0 && slower.tv_nsec == 0) return;
  struct timespec left = slower;
  while (nanosleep(&left, &left) != 0 && errno == EINTR) continue;
}

static void find_path(int file, char path[PATH_MAX]) {
#ifdef __APPLE__
  if (fcntl(file, F_GETPATH, path) == -1) abort();
#else
  char link[64];
  snprintf(link, sizeof link, "/proc/self/fd/%d", file);
  ssize_t size = readlink(link, path, PATH_MAX - 1);
  if (size < 0) abort();
  path[size] = 0;
#endif
}

// It reads through the same descriptor. To open the file again would drop the locks of SQLite.
static int keep(int file, int result) {
  struct stat about;
  if (disk == NULL || result == -1) return result;
  if ((fcntl(file, F_GETFL) & O_ACCMODE) == O_WRONLY) return result;
  if (fstat(file, &about) != 0) abort();
  if (!S_ISREG(about.st_mode)) return result;

  char path[PATH_MAX], next[PATH_MAX], last[PATH_MAX], bytes[65536];
  find_path(file, path);
  const char *name = strrchr(path, '/');
  if (name == NULL) abort();
  if (snprintf(last, sizeof last, "%s%s", disk, name) >= PATH_MAX) abort();
  if (snprintf(next, sizeof next, "%s%s.next", disk, name) >= PATH_MAX) abort();

  int copy = open(next, O_WRONLY | O_CREAT | O_TRUNC, 0600);
  if (copy < 0) abort();
  off_t at = 0;
  for (ssize_t size; (size = pread(file, bytes, sizeof bytes, at)) != 0; at += size)
    if (size < 0 || write(copy, bytes, size) != size) abort();
  if (close(copy) != 0 || rename(next, last) != 0) abort();
  return result;
}

#ifdef __APPLE__

int fdatasync(int);

#define REPLACE(mine, real)                                                                  \
  __attribute__((used, section("__DATA,__interpose"))) static const void *const real##_pair[] = \
      {(const void *)mine, (const void *)real}

static int count_fsync(int file) { add(); return keep(file, fsync(file)); }
static int count_fdatasync(int file) { add(); return keep(file, fdatasync(file)); }
static void count_sync(void) { add(); sync(); }

static int count_fcntl(int file, int command, ...) {
  va_list rest;
  va_start(rest, command);
  void *value = va_arg(rest, void *);
  va_end(rest);
  if (command != F_FULLFSYNC && command != F_BARRIERFSYNC) return fcntl(file, command, value);
  add();
  return keep(file, fcntl(file, command, value));
}

REPLACE(count_fsync, fsync);
REPLACE(count_fdatasync, fdatasync);
REPLACE(count_sync, sync);
REPLACE(count_fcntl, fcntl);

#else

#include <dlfcn.h>

#define REAL(name) ((__typeof__(&name))dlsym(RTLD_NEXT, #name))

int fsync(int file) { add(); return keep(file, REAL(fsync)(file)); }
int fdatasync(int file) { add(); return keep(file, REAL(fdatasync)(file)); }
void sync(void) { add(); REAL(sync)(); }
int syncfs(int file) { add(); return REAL(syncfs)(file); }

#endif
