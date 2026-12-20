ifneq ($(KERNELRELEASE),)
obj-m += onde_async.o
ccflags-y += -I$(src)/../../runtime/async/include
else
KDIR ?= /lib/modules/$(shell uname -r)/build

.PHONY: all clean
all:
	$(MAKE) -C $(KDIR) M=$(CURDIR) modules

clean:
	$(MAKE) -C $(KDIR) M=$(CURDIR) clean
endif
