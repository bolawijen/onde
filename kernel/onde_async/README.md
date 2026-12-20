# onde_async kernel module

The module implements the Ring 0 shared-ring filesystem dispatcher. It maps the per-open queue/data region into userspace, keeps registered file references, performs positional reads and writes, and publishes completions.

Build with:
  make -C kernel/onde_async

Load in event-driven mode (default):
  sudo insmod kernel/onde_async/onde_async.ko

Load with continuous submission polling:
  sudo insmod kernel/onde_async/onde_async.ko busy_poll=1

The device node is /dev/onde_async with mode 0600. Busy polling trades one CPU core for avoiding a kick syscall per batch. The VMA holds a reference to its ring context so closing the device descriptor before unmapping cannot free memory still mapped by userspace.
