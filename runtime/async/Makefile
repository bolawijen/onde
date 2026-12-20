CC ?= cc
AR ?= ar
CFLAGS ?= -O2 -g
CFLAGS += -std=gnu11 -Wall -Wextra -Werror -fno-strict-aliasing -ffreestanding -fno-builtin -fno-stack-protector -mno-red-zone
CPPFLAGS += -Iinclude

OBJECTS = runtime.o scheduler.o

.PHONY: all check clean kernel
all: libonde_async.a

libonde_async.a: $(OBJECTS)
	$(AR) rcs $@ $^

runtime.o: runtime.c syscall.h include/onde/async.h include/onde/async_abi.h
	$(CC) $(CPPFLAGS) $(CFLAGS) -c $< -o $@

scheduler.o: scheduler.c include/onde/scheduler.h
	$(CC) $(CPPFLAGS) $(CFLAGS) -c $< -o $@

check: tests/abi_test tests/scheduler_test
	./tests/abi_test
	./tests/scheduler_test

tests/abi_test: tests/abi_test.c include/onde/async_abi.h
	$(CC) $(CPPFLAGS) -O2 -g -std=gnu11 -Wall -Wextra -Werror $< -o $@

tests/scheduler_test: tests/scheduler_test.c scheduler.c include/onde/scheduler.h
	$(CC) $(CPPFLAGS) -O2 -g -std=gnu11 -Wall -Wextra -Werror tests/scheduler_test.c scheduler.c -o $@

kernel:
	$(MAKE) -C ../../kernel/onde_async

clean:
	rm -f $(OBJECTS) libonde_async.a tests/abi_test tests/scheduler_test
