#include "onde/scheduler.h"

#include <errno.h>
#include <stdint.h>

static int deque_push(struct onde_task_deque *deque, struct onde_task *task)
{
  uint64_t bottom = atomic_load_explicit(&deque->bottom, memory_order_relaxed);
  uint64_t top = atomic_load_explicit(&deque->top, memory_order_acquire);
  if (bottom - top >= ONDE_EXECUTOR_DEQUE_CAPACITY)
    return -EAGAIN;
  atomic_store_explicit(&deque->slots[bottom & (ONDE_EXECUTOR_DEQUE_CAPACITY - 1)],
                        task, memory_order_relaxed);
  atomic_thread_fence(memory_order_release);
  atomic_store_explicit(&deque->bottom, bottom + 1, memory_order_relaxed);
  return 0;
}

static struct onde_task *deque_pop(struct onde_task_deque *deque)
{
  uint64_t bottom = atomic_load_explicit(&deque->bottom, memory_order_relaxed);
  if (bottom == 0)
    return NULL;
  bottom--;
  atomic_store_explicit(&deque->bottom, bottom, memory_order_relaxed);
  atomic_thread_fence(memory_order_seq_cst);

  uint64_t top = atomic_load_explicit(&deque->top, memory_order_relaxed);
  if (top > bottom) {
    atomic_store_explicit(&deque->bottom, bottom + 1, memory_order_relaxed);
    return NULL;
  }

  struct onde_task *task = atomic_load_explicit(
    &deque->slots[bottom & (ONDE_EXECUTOR_DEQUE_CAPACITY - 1)], memory_order_relaxed);
  if (top == bottom) {
    if (!atomic_compare_exchange_strong_explicit(&deque->top, &top, top + 1,
          memory_order_seq_cst, memory_order_relaxed))
      task = NULL;
    atomic_store_explicit(&deque->bottom, bottom + 1, memory_order_relaxed);
  }
  return task;
}

static struct onde_task *deque_steal(struct onde_task_deque *deque)
{
  uint64_t top = atomic_load_explicit(&deque->top, memory_order_acquire);
  atomic_thread_fence(memory_order_seq_cst);
  uint64_t bottom = atomic_load_explicit(&deque->bottom, memory_order_acquire);
  if (top >= bottom)
    return NULL;

  struct onde_task *task = atomic_load_explicit(
    &deque->slots[top & (ONDE_EXECUTOR_DEQUE_CAPACITY - 1)], memory_order_relaxed);
  if (!atomic_compare_exchange_strong_explicit(&deque->top, &top, top + 1,
        memory_order_seq_cst, memory_order_relaxed))
    return NULL;
  return task;
}

static int injection_push(struct onde_injection_queue *queue, struct onde_task *task)
{
  uint64_t position = atomic_load_explicit(&queue->enqueue_position, memory_order_relaxed);
  struct onde_injection_cell *cell;

  for (;;) {
    cell = &queue->cells[position & (ONDE_EXECUTOR_INJECTION_CAPACITY - 1)];
    uint64_t sequence = atomic_load_explicit(&cell->sequence, memory_order_acquire);
    intptr_t difference = (intptr_t)sequence - (intptr_t)position;
    if (difference == 0) {
      if (atomic_compare_exchange_weak_explicit(&queue->enqueue_position, &position,
            position + 1, memory_order_relaxed, memory_order_relaxed))
        break;
    } else if (difference < 0) {
      return -EAGAIN;
    } else {
      position = atomic_load_explicit(&queue->enqueue_position, memory_order_relaxed);
    }
  }

  cell->task = task;
  atomic_store_explicit(&cell->sequence, position + 1, memory_order_release);
  return 0;
}

static struct onde_task *injection_pop(struct onde_injection_queue *queue)
{
  uint64_t position = atomic_load_explicit(&queue->dequeue_position, memory_order_relaxed);
  struct onde_injection_cell *cell;

  for (;;) {
    cell = &queue->cells[position & (ONDE_EXECUTOR_INJECTION_CAPACITY - 1)];
    uint64_t sequence = atomic_load_explicit(&cell->sequence, memory_order_acquire);
    intptr_t difference = (intptr_t)sequence - (intptr_t)(position + 1);
    if (difference == 0) {
      if (atomic_compare_exchange_weak_explicit(&queue->dequeue_position, &position,
            position + 1, memory_order_relaxed, memory_order_relaxed))
        break;
    } else if (difference < 0) {
      return NULL;
    } else {
      position = atomic_load_explicit(&queue->enqueue_position, memory_order_relaxed);
    }
  }

  struct onde_task *task = cell->task;
  atomic_store_explicit(&cell->sequence,
                        position + ONDE_EXECUTOR_INJECTION_CAPACITY,
                        memory_order_release);
  return task;
}

int onde_task_park(struct onde_task *task)
{
  if (!task)
    return -EINVAL;
  uint32_t expected = ONDE_TASK_RUNNING;
  return atomic_compare_exchange_strong_explicit(&task->state, &expected, ONDE_TASK_WAITING,
    memory_order_acq_rel, memory_order_acquire) ? 0 : -EALREADY;
}

void onde_task_init(struct onde_task *task, onde_task_resume_fn resume, void *context)
{
  if (!task)
    return;
  task->resume = resume;
  task->context = context;
  task->owner = 0;
  atomic_init(&task->state, ONDE_TASK_NEW);
}

int onde_executor_init(struct onde_executor *executor, uint32_t worker_count)
{
  if (!executor || worker_count == 0 || worker_count > ONDE_EXECUTOR_MAX_WORKERS)
    return -EINVAL;

  executor->worker_count = worker_count;
  for (uint32_t worker = 0; worker < worker_count; worker++) {
    struct onde_task_deque *deque = &executor->workers[worker].ready;
    atomic_init(&deque->top, 0);
    atomic_init(&deque->bottom, 0);
    for (uint32_t index = 0; index < ONDE_EXECUTOR_DEQUE_CAPACITY; index++)
      atomic_init(&deque->slots[index], NULL);
  }

  atomic_init(&executor->injection.enqueue_position, 0);
  atomic_init(&executor->injection.dequeue_position, 0);
  for (uint64_t index = 0; index < ONDE_EXECUTOR_INJECTION_CAPACITY; index++) {
    atomic_init(&executor->injection.cells[index].sequence, index);
    executor->injection.cells[index].task = NULL;
  }
  return 0;
}

int onde_executor_enqueue(struct onde_executor *executor, uint32_t owner,
                          struct onde_task *task)
{
  if (!executor || !task || !task->resume || owner >= executor->worker_count)
    return -EINVAL;

  uint32_t expected = ONDE_TASK_NEW;
  if (!atomic_compare_exchange_strong_explicit(&task->state, &expected, ONDE_TASK_READY,
        memory_order_acq_rel, memory_order_acquire))
    return -EALREADY;
  task->owner = owner;
  int result = injection_push(&executor->injection, task);
  if (result)
    atomic_store_explicit(&task->state, ONDE_TASK_NEW, memory_order_release);
  return result;
}

int onde_executor_wake(struct onde_executor *executor, uint32_t owner,
                       struct onde_task *task)
{
  if (!executor || !task || owner >= executor->worker_count)
    return -EINVAL;

  uint32_t expected = ONDE_TASK_WAITING;
  if (!atomic_compare_exchange_strong_explicit(&task->state, &expected, ONDE_TASK_READY,
        memory_order_acq_rel, memory_order_acquire))
    return -EALREADY;
  task->owner = owner;
  int result = injection_push(&executor->injection, task);
  if (result)
    atomic_store_explicit(&task->state, ONDE_TASK_WAITING, memory_order_release);
  return result;
}

static struct onde_task *executor_take(struct onde_executor *executor, uint32_t worker)
{
  struct onde_task *task = deque_pop(&executor->workers[worker].ready);
  if (task)
    return task;

  for (uint32_t distance = 1; distance < executor->worker_count; distance++) {
    uint32_t victim = (worker + distance) % executor->worker_count;
    task = deque_steal(&executor->workers[victim].ready);
    if (task) {
      task->owner = worker;
      return task;
    }
  }

  task = injection_pop(&executor->injection);
  if (task)
    task->owner = worker;
  return task;
}

int onde_executor_run_one(struct onde_executor *executor, uint32_t worker)
{
  if (!executor || worker >= executor->worker_count)
    return -EINVAL;

  struct onde_task *task = executor_take(executor, worker);
  if (!task)
    return 0;

  uint32_t expected = ONDE_TASK_READY;
  if (!atomic_compare_exchange_strong_explicit(&task->state, &expected, ONDE_TASK_RUNNING,
        memory_order_acq_rel, memory_order_acquire))
    return 0;

  int action = task->resume(task, task->context);
  if (action == ONDE_TASK_DONE) {
    atomic_store_explicit(&task->state, ONDE_TASK_COMPLETE, memory_order_release);
    return 1;
  }
  if (action == ONDE_TASK_WAIT) {
    /* The task may have been woken after onde_task_park() but before this
     * callback returned. Do not overwrite READY or enqueue it a second time. */
    expected = ONDE_TASK_RUNNING;
    atomic_compare_exchange_strong_explicit(&task->state, &expected, ONDE_TASK_WAITING,
      memory_order_acq_rel, memory_order_acquire);
    return 1;
  }
  if (action != ONDE_TASK_YIELD) {
    atomic_store_explicit(&task->state, ONDE_TASK_COMPLETE, memory_order_release);
    return -EINVAL;
  }

  expected = ONDE_TASK_RUNNING;
  if (!atomic_compare_exchange_strong_explicit(&task->state, &expected, ONDE_TASK_READY,
        memory_order_acq_rel, memory_order_acquire)) {
    /* A concurrent completion may already have queued this task. */
    return expected == ONDE_TASK_READY ? 1 : -EALREADY;
  }
  task->owner = worker;
  if (deque_push(&executor->workers[worker].ready, task) != 0 &&
      injection_push(&executor->injection, task) != 0) {
    atomic_store_explicit(&task->state, ONDE_TASK_WAITING, memory_order_release);
    return -EAGAIN;
  }
  return 1;
}
