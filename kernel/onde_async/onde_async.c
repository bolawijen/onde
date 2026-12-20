// SPDX-License-Identifier: GPL-2.0
#include <linux/capability.h>
#include <linux/cred.h>
#include <linux/limits.h>
#include <linux/processor.h>
#include <linux/smp.h>
#include <linux/errno.h>
#include <linux/fs.h>
#include <linux/fdtable.h>
#include <linux/file.h>
#include <linux/mm.h>
#include <linux/kthread.h>
#include <linux/miscdevice.h>
#include <linux/module.h>
#include <linux/mutex.h>
#include <linux/poll.h>
#include <linux/refcount.h>
#include <linux/sched.h>
#include <linux/slab.h>
#include <linux/uaccess.h>
#include <linux/vmalloc.h>
#include <linux/wait.h>

#include "../../runtime/async/include/onde/async_abi.h"

#define DEVICE_NAME "onde_async"

static bool busy_poll;
module_param(busy_poll, bool, 0444);
MODULE_PARM_DESC(busy_poll,
  "Continuously poll the shared submission ring; trades a CPU core for syscall-free kicks");

struct onde_async_device {
  struct onde_async_shared *shared;
  size_t mapping_size;
  struct file *registered[ONDE_ASYNC_REGISTERED_FDS];
  struct mutex files_lock;
  wait_queue_head_t work_wait;
  wait_queue_head_t completion_wait;
  struct task_struct *worker;
  refcount_t references;
};

static bool onde_has_work(struct onde_async_device *device)
{
  onde_u32 sq_head = smp_load_acquire(&device->shared->sq_head);
  onde_u32 sq_tail = smp_load_acquire(&device->shared->sq_tail);
  onde_u32 cq_head = smp_load_acquire(&device->shared->cq_head);
  onde_u32 cq_tail = READ_ONCE(device->shared->cq_tail);

  return sq_head != sq_tail &&
    onde_async_ring_count(cq_head, cq_tail) < ONDE_ASYNC_RING_ENTRIES;
}

static struct file *onde_get_registered_file(struct onde_async_device *device,
                                             onde_u32 slot)
{
  struct file *file = NULL;

  if (slot >= ONDE_ASYNC_REGISTERED_FDS)
    return NULL;
  mutex_lock(&device->files_lock);
  file = device->registered[slot];
  if (file)
    get_file(file);
  mutex_unlock(&device->files_lock);
  return file;
}

static onde_s64 onde_run_request(struct onde_async_device *device,
                                 const struct onde_async_request *request)
{
  struct file *file;
  loff_t position;
  void *buffer;
  ssize_t result;
  const struct cred *old_credentials;

  if (request->length > ONDE_ASYNC_BUFFER_PER_ENTRY ||
      request->buffer_offset > ONDE_ASYNC_DATA_BYTES ||
      request->length > ONDE_ASYNC_DATA_BYTES - request->buffer_offset ||
      request->file_offset > S64_MAX)
    return -EINVAL;

  file = onde_get_registered_file(device, request->fd_slot);
  if (!file)
    return -EBADF;

  position = (loff_t)request->file_offset;
  buffer = device->shared->data + request->buffer_offset;
  old_credentials = override_creds(file->f_cred);

  switch (request->operation) {
  case ONDE_ASYNC_OP_READ:
    if (!(file->f_mode & FMODE_READ))
      result = -EBADF;
    else
      result = kernel_read(file, buffer, request->length, &position);
    break;
  case ONDE_ASYNC_OP_WRITE:
    if (!(file->f_mode & FMODE_WRITE))
      result = -EBADF;
    else
      result = kernel_write(file, buffer, request->length, &position);
    break;
  default:
    result = -EINVAL;
    break;
  }

  revert_creds(old_credentials);
  fput(file);
  return (onde_s64)result;
}

static bool onde_process_one(struct onde_async_device *device)
{
  struct onde_async_shared *shared = device->shared;
  onde_u32 sq_head = READ_ONCE(shared->sq_head);
  onde_u32 sq_tail = smp_load_acquire(&shared->sq_tail);
  onde_u32 cq_head = smp_load_acquire(&shared->cq_head);
  onde_u32 cq_tail = READ_ONCE(shared->cq_tail);
  struct onde_async_request request;
  struct onde_async_completion *completion;

  if (sq_head == sq_tail ||
      onde_async_ring_count(cq_head, cq_tail) >= ONDE_ASYNC_RING_ENTRIES)
    return false;

  request = shared->sq[onde_async_ring_index(sq_head)];
  completion = &shared->cq[onde_async_ring_index(cq_tail)];
  completion->user_data = request.user_data;
  completion->result = onde_run_request(device, &request);
  completion->flags = 0;
  completion->reserved = 0;

  /* Publish the completion before releasing the consumed SQ slot. */
  smp_store_release(&shared->cq_tail, cq_tail + 1);
  smp_store_release(&shared->sq_head, sq_head + 1);
  wake_up_interruptible_poll(&device->completion_wait, EPOLLIN | EPOLLRDNORM);
  return true;
}

static int onde_worker(void *argument)
{
  struct onde_async_device *device = argument;

  while (!kthread_should_stop()) {
    bool did_work = false;

    while (!kthread_should_stop() && onde_process_one(device))
      did_work = true;

    if (kthread_should_stop())
      break;
    if (busy_poll) {
      if (!did_work)
        cpu_relax();
      cond_resched();
      continue;
    }

    wait_event_interruptible(device->work_wait,
      kthread_should_stop() || onde_has_work(device));
  }
  return 0;
}

static int onde_open(struct inode *inode, struct file *file)
{
  struct onde_async_device *device;

  device = kzalloc(sizeof(*device), GFP_KERNEL);
  if (!device)
    return -ENOMEM;

  device->mapping_size = PAGE_ALIGN(sizeof(*device->shared));
  device->shared = vmalloc_user(device->mapping_size);
  if (!device->shared) {
    kfree(device);
    return -ENOMEM;
  }

  refcount_set(&device->references, 1);
  device->shared->abi_version = ONDE_ASYNC_ABI_VERSION;
  device->shared->sq_entries = ONDE_ASYNC_RING_ENTRIES;
  device->shared->cq_entries = ONDE_ASYNC_RING_ENTRIES;
  device->shared->data_bytes = ONDE_ASYNC_DATA_BYTES;
  mutex_init(&device->files_lock);
  init_waitqueue_head(&device->work_wait);
  init_waitqueue_head(&device->completion_wait);

  device->worker = kthread_run(onde_worker, device, "onde-async/%d", task_pid_nr(current));
  if (IS_ERR(device->worker)) {
    int error = PTR_ERR(device->worker);
    vfree(device->shared);
    kfree(device);
    return error;
  }

  file->private_data = device;
  return 0;
}

static int onde_release(struct inode *inode, struct file *file)
{
  struct onde_async_device *device = file->private_data;
  unsigned int index;

  if (!device)
    return 0;
  kthread_stop(device->worker);

  mutex_lock(&device->files_lock);
  for (index = 0; index < ONDE_ASYNC_REGISTERED_FDS; index++) {
    struct file *registered = device->registered[index];
    device->registered[index] = NULL;
    if (registered)
      fput(registered);
  }
  mutex_unlock(&device->files_lock);

  file->private_data = NULL;
  if (refcount_dec_and_test(&device->references)) {
    vfree(device->shared);
    kfree(device);
  }
  return 0;
}

static void onde_vma_open(struct vm_area_struct *vma)
{
  struct onde_async_device *device = vma->vm_private_data;
  refcount_inc(&device->references);
}

static void onde_vma_close(struct vm_area_struct *vma)
{
  struct onde_async_device *device = vma->vm_private_data;
  if (refcount_dec_and_test(&device->references)) {
    vfree(device->shared);
    kfree(device);
  }
}

static const struct vm_operations_struct onde_vm_operations = {
  .open = onde_vma_open,
  .close = onde_vma_close,
};

static int onde_mmap(struct file *file, struct vm_area_struct *vma)
{
  struct onde_async_device *device = file->private_data;
  size_t length = vma->vm_end - vma->vm_start;

  int result;

  if (!device || vma->vm_pgoff != 0 || length != device->mapping_size ||
      !(vma->vm_flags & VM_SHARED))
    return -EINVAL;
  result = remap_vmalloc_range(vma, device->shared, 0);
  if (result)
    return result;
  vma->vm_ops = &onde_vm_operations;
  vma->vm_private_data = device;
  onde_vma_open(vma);
  return 0;
}

static long onde_ioctl(struct file *file, unsigned int command, unsigned long argument)
{
  struct onde_async_device *device = file->private_data;
  void __user *user_argument = (void __user *)argument;

  if (!device)
    return -EBADF;

  switch (command) {
  case ONDE_ASYNC_IOCTL_KICK:
    wake_up_interruptible(&device->work_wait);
    return 0;

  case ONDE_ASYNC_IOCTL_GET_CAPS: {
    struct onde_async_caps caps = {
      .abi_version = ONDE_ASYNC_ABI_VERSION,
      .sq_entries = ONDE_ASYNC_RING_ENTRIES,
      .cq_entries = ONDE_ASYNC_RING_ENTRIES,
      .data_bytes = ONDE_ASYNC_DATA_BYTES,
      .registered_fds = ONDE_ASYNC_REGISTERED_FDS,
      .flags = busy_poll ? ONDE_ASYNC_CAP_BUSY_POLL : 0,
    };
    return copy_to_user(user_argument, &caps, sizeof(caps)) ? -EFAULT : 0;
  }

  case ONDE_ASYNC_IOCTL_REGISTER: {
    struct onde_async_fd_registration registration;
    struct file *registered;
    int result = 0;

    if (copy_from_user(&registration, user_argument, sizeof(registration)))
      return -EFAULT;
    if (registration.slot >= ONDE_ASYNC_REGISTERED_FDS)
      return -EINVAL;
    registered = fget(registration.fd);
    if (!registered)
      return -EBADF;

    mutex_lock(&device->files_lock);
    if (device->registered[registration.slot])
      result = -EBUSY;
    else
      device->registered[registration.slot] = registered;
    mutex_unlock(&device->files_lock);
    if (result)
      fput(registered);
    return result;
  }

  case ONDE_ASYNC_IOCTL_UNREGISTER: {
    onde_u32 slot;
    struct file *registered;

    if (copy_from_user(&slot, user_argument, sizeof(slot)))
      return -EFAULT;
    if (slot >= ONDE_ASYNC_REGISTERED_FDS)
      return -EINVAL;
    mutex_lock(&device->files_lock);
    registered = device->registered[slot];
    device->registered[slot] = NULL;
    mutex_unlock(&device->files_lock);
    if (!registered)
      return -ENOENT;
    fput(registered);
    return 0;
  }

  default:
    return -ENOTTY;
  }
}

static __poll_t onde_poll(struct file *file, poll_table *wait)
{
  struct onde_async_device *device = file->private_data;
  __poll_t mask = 0;
  onde_u32 head;
  onde_u32 tail;

  if (!device)
    return EPOLLERR;
  poll_wait(file, &device->completion_wait, wait);
  head = smp_load_acquire(&device->shared->cq_head);
  tail = smp_load_acquire(&device->shared->cq_tail);
  if (head != tail)
    mask |= EPOLLIN | EPOLLRDNORM;
  return mask;
}

static const struct file_operations onde_file_operations = {
  .owner = THIS_MODULE,
  .open = onde_open,
  .release = onde_release,
  .mmap = onde_mmap,
  .unlocked_ioctl = onde_ioctl,
  .poll = onde_poll,
};

static struct miscdevice onde_misc_device = {
  .minor = MISC_DYNAMIC_MINOR,
  .name = DEVICE_NAME,
  .fops = &onde_file_operations,
  .mode = 0600,
};

static int __init onde_async_init(void)
{
  return misc_register(&onde_misc_device);
}

static void __exit onde_async_exit(void)
{
  misc_deregister(&onde_misc_device);
}

module_init(onde_async_init);
module_exit(onde_async_exit);
MODULE_DESCRIPTION("Onde shared-ring asynchronous filesystem backend");
MODULE_AUTHOR("Onde contributors");
MODULE_LICENSE("GPL");
