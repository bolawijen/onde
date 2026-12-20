#ifndef ONDE_ASYNC_SCHEDULER_H
#define ONDE_ASYNC_SCHEDULER_H

#include <stdatomic.h>
#include <stddef.h>
#include <stdint.h>

#define ONDE_EXECUTOR_MAX_WORKERS 64u
#define ONDE_EXECUTOR_DEQUE_CAPACITY 256u
#define ONDE_EXECUTOR_INJECTION_CAPACITY 1024u

struct onde_task;
typedef int (*onde_task_resume_fn)(struct onde_task *task, void *context);

enum onde_task_action {
  ONDE_TASK_DONE = 0,
  ONDE_TASK_YIELD = 1,
  ONDE_TASK_WAIT = 2,
};

enum onde_task_state {
  ONDE_TASK_NEW = 0,
  ONDE_TASK_READY = 1,
  ONDE_TASK_RUNNING = 2,
  ONDE_TASK_WAITING = 3,
  ONDE_TASK_COMPLETE = 4,
};

struct onde_task {
  onde_task_resume_fn resume;
  void *context;
  _Atomic uint32_t state;
  uint32_t owner;
};

struct onde_task_deque {
  _Atomic uint64_t top;
  _Atomic uint64_t bottom;
  _Atomic(struct onde_task *) slots[ONDE_EXECUTOR_DEQUE_CAPACITY];
};

struct onde_injection_cell {
  _Atomic uint64_t sequence;
  struct onde_task *task;
};

struct onde_injection_queue {
  _Atomic uint64_t enqueue_position;
  _Atomic uint64_t dequeue_position;
  struct onde_injection_cell cells[ONDE_EXECUTOR_INJECTION_CAPACITY];
};

struct onde_executor_worker {
  struct onde_task_deque ready;
};

struct onde_executor {
  uint32_t worker_count;
  struct onde_executor_worker workers[ONDE_EXECUTOR_MAX_WORKERS];
  struct onde_injection_queue injection;
};

void onde_task_init(struct onde_task *task, onde_task_resume_fn resume, void *context);
/* Call before publishing I/O so an immediate completion cannot race suspension. */
int onde_task_park(struct onde_task *task);
int onde_executor_init(struct onde_executor *executor, uint32_t worker_count);
int onde_executor_enqueue(struct onde_executor *executor, uint32_t owner,
                          struct onde_task *task);
int onde_executor_wake(struct onde_executor *executor, uint32_t owner,
                       struct onde_task *task);
int onde_executor_run_one(struct onde_executor *executor, uint32_t worker);

#endif
