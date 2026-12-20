#ifndef ONDE_ASYNC_SYSCALL_H
#define ONDE_ASYNC_SYSCALL_H

#if !defined(__x86_64__)
#error "Onde async runtime currently supports Linux x86-64 only"
#endif

#define ONDE_SYS_CLOSE   3
#define ONDE_SYS_MMAP    9
#define ONDE_SYS_MUNMAP  11
#define ONDE_SYS_IOCTL   16
#define ONDE_SYS_POLL    7
#define ONDE_SYS_OPENAT  257

static inline long onde_syscall6(long number, long a1, long a2, long a3,
                                 long a4, long a5, long a6) {
  register long r10 __asm__("r10") = a4;
  register long r8 __asm__("r8") = a5;
  register long r9 __asm__("r9") = a6;
  long result;
  __asm__ volatile("syscall"
                   : "=a"(result)
                   : "a"(number), "D"(a1), "S"(a2), "d"(a3),
                     "r"(r10), "r"(r8), "r"(r9)
                   : "rcx", "r11", "memory");
  return result;
}

static inline long onde_syscall3(long number, long a1, long a2, long a3) {
  return onde_syscall6(number, a1, a2, a3, 0, 0, 0);
}

static inline long onde_syscall4(long number, long a1, long a2, long a3, long a4) {
  return onde_syscall6(number, a1, a2, a3, a4, 0, 0);
}

static inline long onde_syscall2(long number, long a1, long a2) {
  return onde_syscall6(number, a1, a2, 0, 0, 0, 0);
}

#endif
