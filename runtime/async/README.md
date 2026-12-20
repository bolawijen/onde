# Onde asynchronous I/O runtime

This Linux x86-64 subsystem provides a Ring 3 client and a Ring 0 Linux kernel module.

The shared-memory protocol has a 256-entry submission queue and a 256-entry completion queue. Each request owns a 16 KiB data slot. Userspace publishes batches with a release-store to the submission tail; the kernel publishes results with a release-store to the completion tail.

The kernel module exposes /dev/onde_async. It accepts registered file descriptors and dispatches positional read and write operations from its worker. The device is mode 0600. The default mode uses one ioctl kick per batch. Loading the module with busy_poll=1 makes the kernel worker continuously poll the submission ring, eliminating the kick syscall at the cost of a busy kernel thread.

The Ring 3 client uses the x86-64 syscall instruction directly for openat, mmap, ioctl, poll, munmap, and close. Its runtime object has no unresolved external symbols when built with the supplied Makefile. onde_async_busy_poll polls the completion queue with the CPU pause instruction. onde_async_wait uses poll only when the application chooses to sleep.

The executor uses resumable task state machines. Each worker owns a Chase-Lev deque; idle workers steal from other deques. External submissions and completion wakeups enter a bounded lock-free MPMC queue. Call onde_task_park before publishing I/O so an immediate completion cannot race with suspension. The shared I/O ring is single-producer/single-consumer; use one I/O owner and route worker requests or completions through the executor queue.

Build userspace and run the ABI/scheduler tests:
  make -C runtime/async check
  make -C runtime/async

Build the kernel module against the running kernel:
  make -C kernel/onde_async
  sudo insmod kernel/onde_async/onde_async.ko

The kernel module must be built against the target machine's matching kernel headers. The busy-poll mode deliberately consumes CPU while idle and should be benchmarked before enabling.

This increment does not yet lower source-level async/await syntax, create worker threads, implement async open/close, or add timers/network I/O. It is an experimental custom backend, not a demonstrated performance win over io_uring; benchmark identical workloads and queue depths before drawing conclusions.
