#include "onde/scheduler.h"

#include <assert.h>
#include <errno.h>
#include <stdio.h>

struct task_state {
  unsigned calls;
  unsigned wait_on;
};

static int resume_task(struct onde_task *task, void *context)
{
  struct task_state *state = context;
  (void)task;
  state->calls++;
  if (state->calls == state->wait_on)
    return ONDE_TASK_WAIT;
  if (state->calls < 3)
    return ONDE_TASK_YIELD;
  return ONDE_TASK_DONE;
}

static void test_yield_wait_and_wake(void)
{
  struct onde_executor executor;
  struct onde_task task;
  struct task_state state = { .calls = 0, .wait_on = 2 };

  assert(onde_executor_init(&executor, 2) == 0);
  onde_task_init(&task, resume_task, &state);
  assert(onde_executor_enqueue(&executor, 0, &task) == 0);
  assert(onde_executor_run_one(&executor, 0) == 1);
  assert(state.calls == 1);
  assert(atomic_load(&task.state) == ONDE_TASK_READY);
  assert(onde_executor_run_one(&executor, 1) == 1);
  assert(state.calls == 2);
  assert(atomic_load(&task.state) == ONDE_TASK_WAITING);
  assert(onde_executor_run_one(&executor, 0) == 0);
  assert(onde_executor_wake(&executor, 1, &task) == 0);
  assert(onde_executor_run_one(&executor, 1) == 1);
  assert(state.calls == 3);
  assert(atomic_load(&task.state) == ONDE_TASK_COMPLETE);
}

struct wake_race_context {
  struct onde_executor *executor;
  unsigned calls;
};

static int resume_wake_race(struct onde_task *task, void *context)
{
  struct wake_race_context *state = context;
  state->calls++;
  if (state->calls == 1) {
    assert(onde_task_park(task) == 0);
    assert(onde_executor_wake(state->executor, 1, task) == 0);
    return ONDE_TASK_WAIT;
  }
  return ONDE_TASK_DONE;
}

static void test_completion_before_suspend_returns(void)
{
  struct onde_executor executor;
  struct onde_task task;
  struct wake_race_context state = { .executor = &executor, .calls = 0 };

  assert(onde_executor_init(&executor, 2) == 0);
  onde_task_init(&task, resume_wake_race, &state);
  assert(onde_executor_enqueue(&executor, 0, &task) == 0);
  assert(onde_executor_run_one(&executor, 0) == 1);
  assert(atomic_load(&task.state) == ONDE_TASK_READY);
  assert(onde_executor_run_one(&executor, 1) == 1);
  assert(state.calls == 2);
  assert(atomic_load(&task.state) == ONDE_TASK_COMPLETE);
}

static void test_invalid_executor_and_duplicate_enqueue(void)
{
  struct onde_executor executor;
  struct onde_task task;
  struct task_state state = { .calls = 0, .wait_on = 99 };

  assert(onde_executor_init(&executor, 0) == -EINVAL);
  assert(onde_executor_init(&executor, 1) == 0);
  onde_task_init(&task, resume_task, &state);
  assert(onde_executor_enqueue(&executor, 0, &task) == 0);
  assert(onde_executor_enqueue(&executor, 0, &task) == -EALREADY);
}

int main(void)
{
  test_yield_wait_and_wake();
  test_completion_before_suspend_returns();
  test_invalid_executor_and_duplicate_enqueue();
  puts("scheduler tests passed");
  return 0;
}
