#ifndef ONDE_ASYNC_H
#define ONDE_ASYNC_H

#include <stddef.h>
#include <stdint.h>
#include "onde/async_abi.h"

#ifdef __cplusplus
extern "C" {
#endif

struct onde_async_pending {
  void *buffer;
  uint64_t id;
  uint32_t length;
  uint32_t buffer_offset;
  uint32_t operation;
  uint32_t fd_slot;
  uint32_t active;
};

struct onde_async_runtime {
  int device_fd;
  uint32_t staged_tail;
  uint32_t pending_count;
  uint64_t registered_mask;
  size_t mapping_length;
  struct onde_async_shared *shared;
  struct onde_async_caps caps;
  struct onde_async_pending pending[ONDE_ASYNC_RING_ENTRIES];
};

struct onde_async_result {
  uint64_t id;
  int64_t result;
};

int onde_async_open(struct onde_async_runtime *runtime, const char *device_path);
int onde_async_register_fd(struct onde_async_runtime *runtime, uint32_t slot, int fd);
int onde_async_unregister_fd(struct onde_async_runtime *runtime, uint32_t slot);
int onde_async_read(struct onde_async_runtime *runtime, uint32_t fd_slot,
                    uint64_t file_offset, void *buffer, uint32_t length,
                    uint64_t *request_id);
int onde_async_write(struct onde_async_runtime *runtime, uint32_t fd_slot,
                     uint64_t file_offset, const void *buffer, uint32_t length,
                     uint64_t *request_id);
int onde_async_submit_batch(struct onde_async_runtime *runtime);
int onde_async_poll(struct onde_async_runtime *runtime,
                    struct onde_async_result *results, uint32_t capacity);
int onde_async_busy_poll(struct onde_async_runtime *runtime,
                         struct onde_async_result *results, uint32_t capacity,
                         uint32_t spin_count);
int onde_async_wait(struct onde_async_runtime *runtime, int timeout_ms);
int onde_async_close(struct onde_async_runtime *runtime);

#ifdef __cplusplus
}
#endif
#endif
