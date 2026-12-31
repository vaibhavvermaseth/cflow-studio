import { ProblemEntry } from '../types';

export const PROBLEM_BANK: ProblemEntry[] = [
  {
    id: 'fibonacci-iterative',
    title: 'Fibonacci Series (Iterative)',
    category: 'loops',
    difficulty: 'Beginner',
    promptExamples: [
      'write a program to print fabonacci',
      'fibonacci series in c',
      'print n terms of fibonacci',
    ],
    keywords: ['fibonacci', 'fabonacci', 'fibonaci', 'fib', 'series'],
    defaultStdin: '',
    expectedTime: 'O(n)',
    expectedSpace: 'O(1)',
    comparePairId: 'fibonacci-recursive',
    teachingSummary:
      'Uses one loop and only 5 fixed int variables (20 bytes). Time grows linearly with n — O(n) — while memory never grows — O(1).',
    code: `#include <stdio.h>

int main() {
    int n = 6;
    int a = 0, b = 1, next;
    for (int i = 0; i < n; i++) {
        printf("%d ", a);
        next = a + b;
        a = b;
        b = next;
    }
    return 0;
}
`,
  },
  {
    id: 'fibonacci-recursive',
    title: 'Fibonacci Series (Recursive)',
    category: 'recursion',
    difficulty: 'Intermediate',
    promptExamples: [
      'fibonacci using recursion',
      'recursive fibonacci in c',
    ],
    keywords: ['fibonacci recursive', 'recursive fibonacci', 'fib recursion', 'fabonacci recursive'],
    defaultStdin: '',
    expectedTime: 'O(2ⁿ)',
    expectedSpace: 'O(n)',
    comparePairId: 'fibonacci-iterative',
    teachingSummary:
      'Each call to fib(n) spawns TWO more calls (fib(n-1) and fib(n-2)), creating an exploding binary call tree of O(2ⁿ) time and O(n) call-stack space.',
    code: `#include <stdio.h>

int fib(int k) {
    if (k <= 1) {
        return k;
    }
    return fib(k - 1) + fib(k - 2);
}

int main() {
    int n = 5;
    int ans = fib(n);
    printf("fib(%d) = %d\\n", n, ans);
    return 0;
}
`,
  },
  {
    id: 'factorial',
    title: 'Factorial of a Number',
    category: 'math',
    difficulty: 'Beginner',
    promptExamples: ['factorial of a number', 'find factorial in c'],
    keywords: ['factorial', 'fact', 'n!'],
    defaultStdin: '',
    expectedTime: 'O(n)',
    expectedSpace: 'O(1)',
    teachingSummary:
      'Multiplies result by every integer from 1 to n in a single loop — O(n) time, O(1) extra space.',
    code: `#include <stdio.h>

int main() {
    int n = 5;
    int fact = 1;
    for (int i = 1; i <= n; i++) {
        fact = fact * i;
    }
    printf("Factorial of %d = %d\\n", n, fact);
    return 0;
}
`,
  },
  {
    id: 'factorial-recursive',
    title: 'Factorial (Recursive)',
    category: 'recursion',
    difficulty: 'Beginner',
    promptExamples: ['factorial using recursion', 'recursive factorial'],
    keywords: ['factorial recursive', 'recursive factorial'],
    defaultStdin: '',
    expectedTime: 'O(n)',
    expectedSpace: 'O(n)',
    comparePairId: 'factorial',
    teachingSummary:
      'Single self-call per step gives linear recursion: O(n) time, and O(n) space because n frames wait on the call stack.',
    code: `#include <stdio.h>

int fact(int k) {
    if (k <= 1) {
        return 1;
    }
    return k * fact(k - 1);
}

int main() {
    int n = 5;
    int ans = fact(n);
    printf("fact(%d) = %d\\n", n, ans);
    return 0;
}
`,
  },
  {
    id: 'prime-check',
    title: 'Check Prime Number',
    category: 'math',
    difficulty: 'Beginner',
    promptExamples: ['check if a number is prime', 'prime number program in c'],
    keywords: ['prime', 'primality'],
    defaultStdin: '',
    expectedTime: 'O(n)',
    expectedSpace: 'O(1)',
    teachingSummary:
      'Tests divisibility from 2 up to n/2 with early break on first factor. Worst case is O(n) time, O(1) space.',
    code: `#include <stdio.h>

int main() {
    int n = 17;
    int isPrime = 1;
    if (n <= 1) {
        isPrime = 0;
    } else {
        for (int i = 2; i * i <= n; i++) {
            if (n % i == 0) {
                isPrime = 0;
                break;
            }
        }
    }
    if (isPrime) {
        printf("%d is Prime\\n", n);
    } else {
        printf("%d is Not Prime\\n", n);
    }
    return 0;
}
`,
  },
  {
    id: 'palindrome-number',
    title: 'Palindrome Number Check',
    category: 'math',
    difficulty: 'Beginner',
    promptExamples: ['check palindrome number', 'reverse and palindrome'],
    keywords: ['palindrome', 'palindrom'],
    defaultStdin: '',
    expectedTime: 'O(log n)',
    expectedSpace: 'O(1)',
    teachingSummary:
      'Extracts one decimal digit per loop step by dividing n by 10 — runs in log₁₀(n) steps with constant memory.',
    code: `#include <stdio.h>

int main() {
    int num = 12321;
    int original = num;
    int rev = 0;
    while (num > 0) {
        int digit = num % 10;
        rev = rev * 10 + digit;
        num /= 10;
    }
    if (original == rev) {
        printf("%d is a Palindrome\\n", original);
    } else {
        printf("%d is Not a Palindrome\\n", original);
    }
    return 0;
}
`,
  },
  {
    id: 'array-sum-max',
    title: 'Sum & Maximum of Array',
    category: 'arrays',
    difficulty: 'Beginner',
    promptExamples: ['find sum and max of array', 'largest element in array'],
    keywords: ['array sum', 'sum of array', 'max', 'largest', 'array'],
    defaultStdin: '',
    expectedTime: 'O(n)',
    expectedSpace: 'O(1)',
    teachingSummary:
      'Scans every element once in a single loop — O(n) time, O(1) extra auxiliary space beyond the input array.',
    code: `#include <stdio.h>

int main() {
    int arr[6] = {12, 7, 25, 4, 19, 10};
    int n = 6;
    int sum = 0;
    int maxVal = arr[0];
    for (int i = 0; i < n; i++) {
        sum += arr[i];
        if (arr[i] > maxVal) {
            maxVal = arr[i];
        }
    }
    printf("Sum = %d, Max = %d\\n", sum, maxVal);
    return 0;
}
`,
  },
  {
    id: 'linear-search',
    title: 'Linear Search',
    category: 'searching',
    difficulty: 'Beginner',
    promptExamples: ['linear search in c', 'search element in array'],
    keywords: ['linear search', 'sequential search', 'search'],
    defaultStdin: '',
    expectedTime: 'O(n)',
    expectedSpace: 'O(1)',
    teachingSummary:
      'Checks elements one by one until target matches or array ends. O(n) worst-case time, O(1) space.',
    code: `#include <stdio.h>

int main() {
    int arr[6] = {4, 15, 8, 23, 42, 16};
    int n = 6;
    int target = 23;
    int found = -1;
    for (int i = 0; i < n; i++) {
        if (arr[i] == target) {
            found = i;
            break;
        }
    }
    printf("Index = %d\\n", found);
    return 0;
}
`,
  },
  {
    id: 'binary-search',
    title: 'Binary Search',
    category: 'searching',
    difficulty: 'Intermediate',
    promptExamples: ['binary search in c', 'binary search sorted array'],
    keywords: ['binary search', 'bsearch'],
    defaultStdin: '',
    expectedTime: 'O(log n)',
    expectedSpace: 'O(1)',
    teachingSummary:
      'Halves the search window on every iteration using low, mid, and high — O(log n) time and O(1) space!',
    code: `#include <stdio.h>

int main() {
    int arr[7] = {3, 8, 12, 19, 25, 31, 44};
    int n = 7;
    int target = 25;
    int low = 0, high = n - 1;
    int found = -1;
    while (low <= high) {
        int mid = (low + high) / 2;
        if (arr[mid] == target) {
            found = mid;
            break;
        } else if (arr[mid] < target) {
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }
    printf("Found at index %d\\n", found);
    return 0;
}
`,
  },
  {
    id: 'bubble-sort',
    title: 'Bubble Sort',
    category: 'sorting',
    difficulty: 'Intermediate',
    promptExamples: ['bubble sort in c', 'sort an array using bubble sort'],
    keywords: ['bubble sort', 'sort', 'sorting', 'bubble'],
    defaultStdin: '',
    expectedTime: 'O(n²)',
    expectedSpace: 'O(1)',
    teachingSummary:
      'Two nested loops compare adjacent elements and swap when out of order — O(n²) quadratic time, O(1) in-place space.',
    code: `#include <stdio.h>

int main() {
    int arr[5] = {5, 1, 4, 2, 8};
    int n = 5;
    for (int i = 0; i < n - 1; i++) {
        for (int j = 0; j < n - i - 1; j++) {
            if (arr[j] > arr[j + 1]) {
                int tmp = arr[j];
                arr[j] = arr[j + 1];
                arr[j + 1] = tmp;
            }
        }
    }
    for (int i = 0; i < n; i++) {
        printf("%d ", arr[i]);
    }
    return 0;
}
`,
  },
  {
    id: 'swap-pointers',
    title: 'Swap Two Numbers (Pointers)',
    category: 'pointers',
    difficulty: 'Beginner',
    promptExamples: ['swap two numbers using pointers', 'pointer swap in c'],
    keywords: ['swap', 'pointer', 'pointers', 'call by reference'],
    defaultStdin: '',
    expectedTime: 'O(1)',
    expectedSpace: 'O(1)',
    teachingSummary:
      'Passes memory addresses (&x, &y) so swap() modifies caller variables directly in constant O(1) time and O(1) space.',
    code: `#include <stdio.h>

void swap(int *a, int *b) {
    int temp = *a;
    *a = *b;
    *b = temp;
}

int main() {
    int x = 10, y = 25;
    printf("Before: x=%d, y=%d\\n", x, y);
    swap(&x, &y);
    printf("After:  x=%d, y=%d\\n", x, y);
    return 0;
}
`,
  },
];

export function findProblemById(id: string): ProblemEntry | undefined {
  return PROBLEM_BANK.find((p) => p.id === id);
}

/** Simple fuzzy offline matcher (handles typos like "fabonacci" or "fibonaci") */
export function matchOfflineProblem(query: string): ProblemEntry | null {
  const q = query.toLowerCase().trim();
  if (!q) return null;

  // Prefer recursive match explicitly when user mentions "recurs"
  const wantsRecursive = /recurs/.test(q);
  if (wantsRecursive && /fib|fab/.test(q)) return findProblemById('fibonacci-recursive') ?? null;
  if (wantsRecursive && /fact/.test(q)) return findProblemById('factorial-recursive') ?? null;

  let best: { entry: ProblemEntry; score: number } | null = null;
  for (const entry of PROBLEM_BANK) {
    let score = 0;
    for (const kw of entry.keywords) {
      if (q.includes(kw)) {
        score += kw.length * 2 + 5;
      }
    }
    if (q.includes(entry.id.replace('-', ' '))) score += 20;
    if (q.includes(entry.title.toLowerCase())) score += 20;
    if (entry.id.includes('recursive') && !wantsRecursive) score -= 8;
    if (score > 0 && (!best || score > best.score)) {
      best = { entry, score };
    }
  }
  return best && best.score >= 8 ? best.entry : null;
}
