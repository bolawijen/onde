#include <stdio.h>

int main(void) {
  double value = 1.5;
  value += 2.25;
  value *= 2;
  value -= 0.5;
  value /= 2;
  if (value != 0.0) printf("float: ok (nonzero)\n");
  return 0;
}
