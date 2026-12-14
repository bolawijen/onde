#include <stdio.h>

int main(void) {
  long previous = 0;
  long current = 1;
  for (int i = 0; i < 40; i++) {
    long next = previous + current;
    previous = current;
    current = next;
  }
  if (previous == 102334155) printf("fib-iterative: ok (102334155)\n");
  return 0;
}
