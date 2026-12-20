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

int onde_async_write(struct onde_async_runtime
њќ[ќ[YKZ[ќМ—Э™ЬЫЭ€Z[ќЌЭљ[WЫЩ™њЩ]ЫЫњЭ›ЪY
ќY™™\‹Z[ќМ—Э[™Э€Z[ќЌЭ
њ™\]Y\ЭЪY
HВ€™]\›€]Y]YWЪ[Кќ[ќ[YKУ‘WРTЦSђЧУФХФ’UK™ЬЫЭљ[WЫЩ™њЩ]€
›ЪY
ЉXќY™™\‹[™Э™\]Y\ЭЪY
NВџB‚љ[ќЫ™WШ\Ю[ЧЬЭX›Z]Ш]Ъ
ЭќXЭЫ™WШ\Ю[ЧЬќ[ќ[YH
њќ[ќ[YJHВ€Y€
\ќ[ќ[YH\ќ[ќ[YKOњЪ\™Y
H™]\›€QRS•ђSВ€Z[ќМ—ЭX›\ЪYHЧШ]ЫZXЧЫШYЫЉ	њќ[ќ[YKOњЪ\™YOњЬWЭZ[ЧРUУRPЧРPФURT‘JNВ€Z[ќМ—ЭЫЭ[ќHќ[ќ[YKOњЭYЩYЭZ[HX›\ЪYВ€Y€
XЫЭ[ќ
H™]\›€В€Y€
ЫЭ[ќ€У‘WРTЦSђЧФ’S‘ЧСS•’QTКH™]\›€QSХ‘T‘“ХОВ‚€ЧШ]ЫZXЧЬЭЬ™WЫЉ	њќ[ќ[YKOњЪ\™YOњЬWЭZ[ќ[ќ[YKOњЭYЩYЭZ[ЧРUУRPЧФ‘SPTСJNВ€Y€
Jќ[ќ[YKOШ\Л™›YЬИ	€У‘WРTЦSђЧРРTР•TЦWФУ
JHВ€[ќ\њ›Ь€H]љXЩWЪ[ШЭ
ќ[ќ[YKУ‘WРTЦSђЧТSРХТТPТЛ
NВ€Y€
\њ›ЬЉH™]\›€\њ›ЬЋВ€B€™]\›€
[ќ
XЫЭ[ќВџB‚љ[ќЫ™WШ\Ю[ЧЬЫ
ЭќXЭЫ™WШ\Ю[ЧЬќ[ќ[YH
њќ[ќ[YK€ЭќXЭЫ™WШ\Ю[ЧЬ™\Э[
њ™\Э[ЛZ[ќМ—ЭШ\XЪ]JHВ€Y€
\ќ[ќ[YH\ќ[ќ[YKOњЪ\™Y
Ш\XЪ]H	‰€\™\Э[КJH™]\›€QRS•ђSВ€Y€
XШ\XЪ]JH™]\›€В‚€Z[ќМ—ЭXYHЧШ]ЫZXЧЫШYЫЉ	њќ[ќ[YKOњЪ\™YOЬWЪXYЧРUУRPЧФ‘SVQ
NВ€Z[ќМ—ЭZ[HЧШ]ЫZXЧЫШYЫЉ	њќ[ќ[YKOњЪ\™YOЬWЭZ[ЧРUУRPЧРPФURT‘JNВ€Z[ќМ—ЭЫЫ\]YHВ€[ќ›ЭШЫЫЩ\њ›Ь€HВ‚€Ъ[H
XYOHZ[	‰€ЫЫ\]YШ\XЪ]JHВ€ЭќXЭЫ™WШ\Ю[ЧШЫЫ\][Ы€ЫЫ\][Ы€B€ќ[ќ[YKOњЪ\™YOЬVЫЫ™WШ\Ю[ЧЬљ[™ЧЪ[™^
XY
WNВ€Z[ќМ—Э[™^H
Z[ќМ—Э
XЫЫ\][Ы‹ќ\Щ\—Щ]H	€У‘WРTЦSђЧФ’S‘ЧУPTТОВ€ЭќXЭЫ™WШ\Ю[ЧЬ[™[™И
њ[™[™ИH	њќ[ќ[YKOњ[™[™ЦЪ[™^NВ€Y€
\[™[™ЛOXЭ]™H[™[™ЛOљYOHЫЫ\][Ы‹ќ\Щ\—Щ]JHВ€›ЭШЫЫЩ\њ›Ь€HQT“ХОВ€њ™XZОВ€B‚€Y€
[™[™ЛO›Ь\][Ы€OHУ‘WРTЦSђЧУФФ‘PQ	‰€ЫЫ\][Ы‹њ™\Э[€
HВ€Z[ќЌЭћ]\ИH
Z[ќЌЭ
XЫЫ\][Ы‹њ™\Э[В€Y€
ћ]\И€[™[™ЛO›[™Э
Hћ]\ИH[™[™ЛO›[™ЭВ€ћ]\ЧШЫЬJ[™[™ЛOќY™™\‹€ќ[ќ[YKOњЪ\™YO™]H
И[™[™ЛOќY™™\—ЫЩ™њЩ]
Ъ^™WЭ
Xћ]\КNВ€B‚€™\Э[ЦШЫЫ\]YKљYHЫЫ\][Ы‹ќ\Щ\—Щ]NВ€™\Э[ЦШЫЫ\]YKњ™\Э[HЫЫ\][Ы‹њ™\Э[В€[™[™ЛOXЭ]™HHВ€[™[™ЛOќY™™\€HВ€ќ[ќ[YKOњ[™[™ЧШЫЭ[ќKNВ€ЫЫ\]Y
КОВ€XY
КОВ€B‚€Y€
ЫЫ\]Y
HВ€ЧШ]ЫZXЧЬЭЬ™WЫЉ	њќ[ќ[YKOњЪ\™YOЬWЪXYXYЧРUУRPЧФ‘SPTСJNВ€Y€
Jќ[ќ[YKOШ\Л™›YЬИ	€У‘WРTЦSђЧРРTР•TЦWФУ
JHВ€[ќ\њ›Ь€H]љXЩWЪ[ШЭ
ќ[ќ[YKУ‘WРTЦSђЧТSРХТТPТЛ
NВ€Y€
\њ›ЬЉH™]\›€\њ›ЬЋВ€B€B€™]\›€›ЭШЫЫЩ\њ›Ь€И›ЭШЫЫЩ\њ›Ь€€
[ќ
XЫЫ\]YВџB‚љ[ќЫ™WШ\Ю[ЧШќ\ЮWЬЫ
ЭќXЭЫ™WШ\Ю[ЧЬќ[ќ[YH
њќ[ќ[YK€ЭќXЭЫ™WШ\Ю[ЧЬ™\Э[
њ™\Э[ЛZ[ќМ—ЭШ\XЪ]K€Z[ќМ—ЭЬ[—ШЫЭ[ќ
HВ€Y€
\ќ[ќ[YH\ќ[ќ[YKOњЪ\™Y\™\Э[ИXШ\XЪ]JH™]\›€QRS•ђSВ€›Ь€
Z[ќМ—ЭЬ[€HИЬ[€HЬ[—ШЫЭ[ќИЬ[ЉККHВ€[ќЫЫ\]YHЫ™WШ\Ю[ЧЬЫ
ќ[ќ[YK™\Э[ЛШ\XЪ]JNВ€Y€
ЫЫ\]YOH
H™]\›€ЫЫ\]YВ€ЧШ\ЫWЧИ›Ы][Jњ]\ЩH€ЋЋ€›Y[[ЬћHЉNВ€B€™]\›€ВџB‚љ[ќЫ™WШ\Ю[ЧЭШZ]
ЭќXЭЫ™WШ\Ю[ЧЬќ[ќ[YH
њќ[ќ[YK[ќ[Y[Э]Ы\КHВ€Y€
\ќ[ќ[YHќ[ќ[YKO™]љXЩWЩ™[Y[Э]Ы\ИLJH™]\›€QRS•ђSВ€ЭќXЭЫ™WЬЫ™\ШЬљ\Ь€HВ€™™Hќ[ќ[YKO™]љXЩWЩ™€™]™[ќИHУ‘WФУS‹€њ™]™[ќИH€NВ€Ы™И™\Э[HЫ™WЬЮ\ШШ[КУ‘WФЦTЧФУ
Ы™КI™\ШЬљ\Ь‹K[Y[Э]Ы\КNВ€™]\›€Ю\ШШ[Щ\њ›ЬЉ™\Э[
HИЮ\ШШ[Щ\њ›ЬЉ™\Э[
H€
[ќ
\™\Э[ВџB‚љ[ќЫ™WШ\Ю[ЧШЫЬЩJЭќXЭЫ™WШ\Ю[ЧЬќ[ќ[YH
њќ[ќ[YJHВ€Y€
\ќ[ќ[YHќ[ќ[YKO™]љXЩWЩ™
H™]\›€QRS•ђSВ€Y€
ќ[ќ[YKOњ[™[™ЧШЫЭ[ќ€ќ[ќ[YKOњЭYЩYЭZ[OHЧШ]ЫZXЧЫШYЫЉ	њќ[ќ[YKOњЪ\™YOњЬWЭZ[ЧРUУRPЧРPФURT‘JJB€™]\›€QP•TЦNВ‚€Ы™И[›X\HЫ™WЬЮ\ШШ[ЉУ‘WФЦTЧУUS“PT
Ы™К\ќ[ќ[YKOњЪ\™Y€
Ы™К\ќ[ќ[YKO›X\[™ЧЫ[™Э
NВ€[ќ\њ›Ь€HЮ\ШШ[Щ\њ›ЬЉ[›X\
NВ€Y€
\њ›ЬЉH™]\›€\њ›ЬЋВ€Ы™ИЫЬЩWЬ™\Э[HЫ™WЬЮ\ШШ[КУ‘WФЦTЧРУФСKќ[ќ[YKO™]љXЩWЩ™
NВ€\њ›Ь€HЮ\ШШ[Щ\њ›ЬЉЫЬЩWЬ™\Э[
NВ€ќ[ќ[YKO™]љXЩWЩ™HLNВ€ќ[ќ[YKOњЪ\™YLВ€ќ[ќ[YKO›X\[™ЧЫ[™ЭHВ€™]\›€\њ›ЬЋВџB