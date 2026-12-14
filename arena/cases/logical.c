#include <stdio.h>

int main(void) {
  int left = 1;
  int right = 2;
  int score = 0;
  if (left < right && right > left) score += 1;
  if (left > right || right > left) score += 2;
  if (score == 3) printf("logical: ok (3)\n");
  return 0;
}
