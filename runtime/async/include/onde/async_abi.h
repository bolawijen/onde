#ifndef ONDE_ASYNC_ABI_H
#define ONDE_ASYNC_ABI_H

#ifdef __KERNEL__
#include <linux/types.h>
#include <linux/ioctl.h>
typedef __u8 onde_u8;
typedef __u16 onde_u16;
typedef __u32 onde_u32;
typedef __u64 onde_u64;
typedef __s64 onde_s64;
#else
#include <stdint.h>
#include <sys/ioctl.h>
typedef uint8_t onde_u8;
typedef uint16_t onde_u16;
typedef uint32_t onde_u32;
typedef uint64_t onde_u64;
typedef int64_t onde_s64;
#endif

#define ONDE_ASYNC_ABI_VERSION 1u
#define ONDE_ASYNC_RING_ENTRIES 256u
#define ONDE_ASYNC_RING_MASK (ONDE_ASYNC_RING_ENTRIES - 1u)
#define ONDE_ASYNC_BUFFER_PER_ENTRY (16u * 1024u)
#define ONDE_ASYNC_DATA_BYTES (ONDE_ASYNC_RING_ENTRIES * ONDE_ASYNC_BUFFER_PER_ENTRY)
#define ONDE_ASYNC_REGISTERED_FDS 64u

#define ONDE_ASYNC_OP_READ  1u
#define ONDE_ASYNC_OP_WRITE 2u
#define ONDE_ASYNC_CAP_BUSY_POLL (1u << 0)

struct onde_async_request {
  onde_u32 operation;
  onde_u32 fd_slot;
  onde_u32 buffer_offset;
  onde_u32 length;
  onde_u64 file_offset;
  onde_u64 user_data;
};

struct onde_async_completion {
  onde_u64 user_data;
  onde_s64 result;
  onde_u32 flags;
  onde_u32 reserved;
};

/* Userspace owns sq_tail/cq_head; the kernel owns sq_head/cq_tail. */
struct onde_async_shared {
  onde_u32 abi_version;
  onde_u32 sq_entries;
  onde_u32 cq_entries;
  onde_u32 data_bytes;
  onde_u32 sq_head;
  onde_u32 sq_tail;
  onde_u32 cq_head;
  onde_u32 cq_tail;
  struct onde_async_request sq[ONDE_ASYNC_RING_ENTRIES];
  struct onde_async_completion cq[ONDE_ASYNC_RING_ENTRIES];
  onde_u8 data[ONDE_ASYNC_DATA_BYTES];
};

struct onde_async_fd_registration {
  onde_u32 slot;
  onde_u32 fd;
};

struct onde_async_caps {
  onde_u32 abi_version;
  onde_u32 sq_entries;
  onde_u32 cq_entries;
  onde_u32 data_bytes;
  onde_u32 registered_fds;
  onde_u32 flags;
};

#define ONDE_ASYNC_IOCTL_MAGIC 0xB7
#define ONDE_ASYNC_IOCTL_KICK       _IO(ONDE_ASYNC_IOCTL_MAGIC, 1)
#define ONDE_ASYNC_IOCTL_REGISTER   _IOW(ONDE_ASYNC_IOCTL_MAGIC, 2, struct onde_async_fd_registration)
#define ONDE_ASYNC_IOCTL_UNREGISTER _IOW(ONDE_ASYNC_IOCTL_MAGIC, 3, onde_u32)
#define ONDE_ASYNC_IOCTL_GET_CAPS   _IOR(ONDE_ASYNC_IOCTL_MAGIC, 4, struct onde_async_caps)

static inline onde_u32 onde_async_ring_count(onde_u32 head, onde_u32 tail) {
  return tail - head;
}

static inline onde_u32 onde_async_ring_index(onde_u32 sequence) {
  return sequence & ONDE_ASYNC_RING_MASK;
}

static inline int onde_async_ring_empty(onde_u32 head, onde_u32 tail) {
  return head == tail;
}

static inline int onde_async_ring_full(onde_u32 head, onde_u32 tail) {
  return onde_async_ring_count(head, tail) >= ONDE_ASYNC_RING_ENTRIES;
}

#endif
