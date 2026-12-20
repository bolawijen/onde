#define _GNU_SOURCE
#include "onde/async.h"
#include "syscall.h"

#include <errno.h>

#define ONDE_AT_FDCWD (-100)
#define ONDE_O_RDWR  2
#define ONDE_O_CLOEXEC 02000000
#define ONDE_PROT_READ  1
#define ONDE_PROT_WRITE 2
#define ONDE_MAP_SHARED 1
#define ONDE_POLLIN 1

static void bytes_zero(void *destination, size_t length) {
  unsigned char *bytes = destination;
  for (size_t index = 0; index < length; index++) bytes[index] = 0;
}

static void bytes_copy(void *destination, const void *source, size_t length) {
  unsigned char *output = destination;
  const unsigned char *input = source;
  for (size_t index = 0; index < length; index++) output[index] = input[index];
}

struct onde_pollfd {
  int fd;
  short events;
  short revents;
};

static int syscall_error(long result) {
  return result < 0 && result >= -4095 ? (int)result : 0;
}

static size_t page_align(size_t value) {
  const size_t page_size = 4096;
  return (value + page_size - 1) & ~(page_size - 1);
}

static int device_ioctl(struct onde_async_runtime *runtime,
                        unsigned long command, void *argument) {
  long result = onde_syscall3(ONDE_SYS_IOCTL, runtime->device_fd,
                              (long)command, (long)argument);
  return syscall_error(result);
}

int onde_async_open(struct onde_async_runtime *runtime, const char *device_path) {
  if (!runtime || !device_path || !device_path[0]) return -EINVAL;
  bytes_zero(runtime, sizeof(*runtime));
  runtime->device_fd = -1;

  long fd = onde_syscall4(ONDE_SYS_OPENAT, ONDE_AT_FDCWD,
                          (long)device_path, ONDE_O_RDWR | ONDE_O_CLOEXEC, 0);
  int error = syscall_error(fd);
  if (error) return error;
  runtime->device_fd = (int)fd;

  error = device_ioctl(runtime, ONDE_ASYNC_IOCTL_GET_CAPS, &runtime->caps);
  if (error) goto fail_fd;
  if (runtime->caps.abi_version != ONDE_ASYNC_ABI_VERSION ||
      runtime->caps.sq_entries != ONDE_ASYNC_RING_ENTRIES ||
      runtime->caps.cq_entries != ONDE_ASYNC_RING_ENTRIES ||
      runtime->caps.data_bytes != ONDE_ASYNC_DATA_BYTES) {
    error = -EPROTO;
    goto fail_fd;
  }

  runtime->mapping_length = page_align(sizeof(struct onde_async_shared));
  long mapping = onde_syscall6(ONDE_SYS_MMAP, 0,
                               (long)runtime->mapping_length,
                               ONDE_PROT_READ | ONDE_PROT_WRITE,
                               ONDE_MAP_SHARED, runtime->device_fd, 0);
  error = syscall_error(mapping);
  if (error) goto fail_fd;

  runtime->shared = (struct onde_async_shared *)(uintptr_t)mapping;
  if (runtime->shared->abi_version != ONDE_ASYNC_ABI_VERSION ||
      runtime->shared->sq_entries != ONDE_ASYNC_RING_ENTRIES ||
      runtime->shared->cq_entries != ONDE_ASYNC_RING_ENTRIES ||
      runtime->shared->data_bytes != ONDE_ASYNC_DATA_BYTES) {
    error = -EPROTO;
    goto fail_mapping;
  }
  runtime->staged_tail = __atomic_load_n(&runtime->shared->sq_tail, __ATOMIC_ACQUIRE);
  return 0;

fail_mapping:
  onde_syscall2(ONDE_SYS_MUNMAP, (long)runtime->shared,
                (long)runtime->mapping_length);
  runtime->shared = 0;
fail_fd:
  onde_syscall3(ONDE_SYS_CLOSE, runtime->device_fd, 0, 0);
  runtime->device_fd = -1;
  return error;
}

int onde_async_register_fd(struct onde_async_runtime *runtime,
                           uint32_t slot, int fd) {
  if (!runtime || !runtime->shared || fd < 0 ||
      slot >= ONDE_ASYNC_REGISTERED_FDS) return -EINVAL;
  if (runtime->registered_mask & (1ULL << slot)) return -EBUSY;
  struct onde_async_fd_registration registration = {
    .slot = slot,
    .fd = (uint32_t)fd,
  };
  int error = device_ioctl(runtime, ONDE_ASYNC_IOCTL_REGISTER, &registration);
  if (!error) runtime->registered_mask |= 1ULL << slot;
  return error;
}

int onde_async_unregister_fd(struct onde_async_runtime *runtime, uint32_t slot) {
  if (!runtime || !runtime->shared || slot >= ONDE_ASYNC_REGISTERED_FDS)
    return -EINVAL;
  if (!(runtime->registered_mask & (1ULL << slot))) return -EBADF;
  for (uint32_t index = 0; index < ONDE_ASYNC_RING_ENTRIES; index++)
    if (runtime->pending[index].active && runtime->pending[index].fd_slot == slot)
      return -EBUSY;
  int error = device_ioctl(runtime, ONDE_ASYNC_IOCTL_UNREGISTER, &slot);
  if (!error) runtime->registered_mask &= ~(1ULL << slot);
  return error;
}

static int queue_io(struct onde_async_runtime *runtime, uint32_t operation,
                    uint32_t fd_slot, uint64_t file_offset, void *buffer,
                    uint32_t length, uint64_t *request_id) {
  if (!runtime || !runtime->shared || !request_id ||
      fd_slot >= ONDE_ASYNC_REGISTERED_FDS ||
      !(runtime->registered_mask & (1ULL << fd_slot)) ||
      (length && !buffer) || length > ONDE_ASYNC_BUFFER_PER_ENTRY ||
      file_offset > 0x7fffffffffffffffULL) return -EINVAL;

  uint32_t head = __atomic_load_n(&runtime->shared->sq_head, __ATOMIC_ACQUIRE);
  if (onde_async_ring_full(head, runtime->staged_tail)) return -EAGAIN;

  uint32_t sequence = runtime->staged_tail;
  uint32_t index = onde_async_ring_index(sequence);
  struct onde_async_pending *pending = &runtime->pending[index];
  if (pending->active) return -EAGAIN;

  uint32_t buffer_offset = index * ONDE_ASYNC_BUFFER_PER_ENTRY;
  if (operation == ONDE_ASYNC_OP_WRITE && length)
    bytes_copy(runtime->shared->data + buffer_offset, buffer, length);

  struct onde_async_request *request = &runtime->shared->sq[index];
  request->operation = operation;
  request->fd_slot = fd_slot;
  request->buffer_offset = buffer_offset;
  request->length = length;
  request->file_offset = file_offset;
  request->user_data = sequence;

  pending->buffer = buffer;
  pending->id = sequence;
  pending->length = length;
  pending->buffer_offset = buffer_offset;
  pending->operation = operation;
  pending->fd_slot = fd_slot;
  pending->active = 1;
  runtime->pending_count++;
  runtime->staged_tail = sequence + 1;
  *request_id = sequence;
  return 0;
}

int onde_async_read(struct onde_async_runtime *runtime, uint32_t fd_slot,
                    uint64_t file_offset, void *buffer, uint32_t length,
                    uint64_t *request_id) {
  return queue_io(runtime, ONDE_ASYNC_OP_READ, fd_slot, file_offset,
                  buffer, length, request_id);
}

int onde_async_write(struct onde_async_runtime *runtime, uint32_t fd_slot,
                     uint64_t file_offset, const void *buffer, uint32_t length,
                     uint64_t *request_id) {
  return queue_io(runtime, ONDE_ASYNC_OP_WRITE, fd_slot, file_offset,
                  (void *)buffer, length, request_id);
}

int onde_async_submit_batch(struct onde_async_runtime *runtime) {
  if (!runtime || !runtime->shared) return -EINVAL;
  uint32_t published = __atomic_load_n(&runtime->shared->sq_tail, __ATOMIC_ACQUIRE);
  uint32_t count = runtime->staged_tail - published;
  if (!count) return 0;
  if (count > ONDE_ASYNC_RING_ENTRIES) return -EOVERFLOW;

  __atomic_store_n(&runtime->shared->sq_tail, runtime->staged_tail, __ATOMIC_RELEASE);
  if (!(runtime->caps.flags & ONDE_ASYNC_CAP_BUSY_POLL)) {
    int error = device_ioctl(runtime, ONDE_ASYNC_IOCTL_KICK, 0);
    if (error) return error;
  }
  return (int)count;
}

int onde_async_poll(struct onde_async_runtime *runtime,
                    struct onde_async_result *results, uint32_t capacity) {
  if (!runtime || !runtime->shared || (capacity && !results)) return -EINVAL;
  if (!capacity) return 0;

  uint32_t head = __atomic_load_n(&runtime->shared->cq_head, __ATOMIC_RELAXED);
  uint32_t tail = __atomic_load_n(&runtime->shared->cq_tail, __ATOMIC_ACQUIRE);
  uint32_t completed = 0;
  int protocol_error = 0;

  while (head != tail && completed < capacity) {
    struct onde_async_completion completion =
      runtime->shared->cq[onde_async_ring_index(head)];
    uint32_t index = (uint32_t)completion.user_data & ONDE_ASYNC_RING_MASK;
    struct onde_async_pending *pending = &runtime->pending[index];
    if (!pending->active || pending->id != completion.user_data) {
      protocol_error = -EPROTO;
      break;
    }

    if (pending->operation == ONDE_ASYNC_OP_READ && completion.result > 0) {
      uint64_t bytes = (uint64_t)completion.result;
      if (bytes > pending->length) bytes = pending->length;
      bytes_copy(pending->buffer,
                 runtime->shared->data + pending->buffer_offset, (size_t)bytes);
    }

    results[completed].id = completion.user_data;
    results[completed].result = completion.result;
    pending->active = 0;
    pending->buffer = 0;
    runtime->pending_count--;
    completed++;
    head++;
  }

  if (completed) {
    __atomic_store_n(&runtime->shared->cq_head, head, __ATOMIC_RELEASE);
    if (!(runtime->caps.flags & ONDE_ASYNC_CAP_BUSY_POLL)) {
      int error = device_ioctl(runtime, ONDE_ASYNC_IOCTL_KICK, 0);
      if (error) return error;
    }
  }
  return protocol_error ? protocol_error : (int)completed;
}

int onde_async_busy_poll(struct onde_async_runtime *runtime,
                         struct onde_async_result *results, uint32_t capacity,
                         uint32_t spin_count) {
  if (!runtime || !runtime->shared || !results || !capacity) return -EINVAL;
  for (uint32_t spin = 0; spin <= spin_count; spin++) {
    int completed = onde_async_poll(runtime, results, capacity);
    if (completed != 0) return completed;
    __asm__ volatile("pause" ::: "memory");
  }
  return 0;
}

int onde_async_wait(struct onde_async_runtime *runtime, int timeout_ms) {
  if (!runtime || runtime->device_fd < 0 || timeout_ms < -1) return -EINVAL;
  struct onde_pollfd descriptor = {
    .fd = runtime->device_fd,
    .events = ONDE_POLLIN,
    .revents = 0,
  };
  long result = onde_syscall3(ONDE_SYS_POLL, (long)&descriptor, 1, timeout_ms);
  int error = syscall_error(result);
  return error ? error : (int)result;
}

int onde_async_close(struct onde_async_runtime *runtime) {
  if (!runtime || runtime->device_fd < 0) return -EINVAL;
  if (runtime->pending_count ||
      runtime->staged_tail != __atomic_load_n(&runtime->shared->sq_tail, __ATOMIC_ACQUIRE))
    return -EBUSY;

  long unmap = onde_syscall2(ONDE_SYS_MUNMAP, (long)runtime->shared,
                             (long)runtime->mapping_length);
  int error = syscall_error(unmap);
  if (error) return error;
  long close_result = onde_syscall3(ONDE_SYS_CLOSE, runtime->device_fd, 0, 0);
  error = syscall_error(close_result);
  runtime->device_fd = -1;
  runtime->shared = 0;
  runtime->mapping_length = 0;
  return error;
}
