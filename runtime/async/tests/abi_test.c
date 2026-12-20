#include "onde/async_abi.h"

#include <assert.h>
#include <stdio.h>

int main(void)
{
  assert(sizeof(struct onde_async_request) == 32);
  assert(sizeof(struct onde_async_completion) == 24);
  assert(onde_async_ring_empty(7, 7));
  assert(!onde_async_ring_empty(7, 8));
  assert(onde_async_ring_count(UINT32_MAX - 5u, 4u) == 10);
  assert(onde_async_ring_index(256) == 0);
  assert(onde_async_ring_index(259) == 3);
  assert(!onde_async_ring_full(10, 265));
  assert(onde_async_ring_full(10, 266));
  puts("async ABI tests passed");
  return 0;
}
