import { LanguageId } from '../types';

export interface MultiSample {
  id: string;
  title: string;
  expectedTime: string;
  expectedSpace: string;
  teachingSummary: string;
  keywords: string[];
  code: Record<LanguageId, string>;
}

export const MULTI_SAMPLES: MultiSample[] = [
  {
    id: 'fibonacci-iterative',
    title: 'Fibonacci Series (Iterative)',
    expectedTime: 'O(n)',
    expectedSpace: 'O(1)',
    teachingSummary:
      'Uses one loop and fixed variables. Time grows linearly with n — O(n) — while extra memory stays constant — O(1).',
    keywords: ['fibonacci', 'fabonacci', 'fibonaci', 'fib', 'series'],
    code: {
      c: `#include <stdio.h>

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
      cpp: `#include <iostream>
using namespace std;

int main() {
    int n = 6;
    int a = 0, b = 1, next;
    for (int i = 0; i < n; i++) {
        cout << a << " ";
        next = a + b;
        a = b;
        b = next;
    }
    return 0;
}
`,
      java: `public class Main {
    public static void main(String[] args) {
        int n = 6;
        int a = 0, b = 1, next;
        for (int i = 0; i < n; i++) {
            System.out.print(a + " ");
            next = a + b;
            a = b;
            b = next;
        }
    }
}
`,
      javascript: `function main() {
    let n = 6;
    let a = 0, b = 1, next = 0;
    for (let i = 0; i < n; i++) {
        console.log(a);
        next = a + b;
        a = b;
        b = next;
    }
}

main();
`,
      python: `n = 6
a = 0
b = 1
for i in range(n):
    print(a)
    next_val = a + b
    a = b
    b = next_val
`,
    },
  },
  {
    id: 'fibonacci-recursive',
    title: 'Fibonacci Series (Recursive)',
    expectedTime: 'O(2ⁿ)',
    expectedSpace: 'O(n)',
    teachingSummary:
      'Each call spawns TWO more calls, creating an exponential call tree — O(2ⁿ) time and O(n) call-stack space.',
    keywords: ['fibonacci recursive', 'recursive fibonacci', 'fib recursion'],
    code: {
      c: `#include <stdio.h>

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
      cpp: `#include <iostream>
using namespace std;

int fib(int k) {
    if (k <= 1) {
        return k;
    }
    return fib(k - 1) + fib(k - 2);
}

int main() {
    int n = 5;
    int ans = fib(n);
    cout << "fib(" << n << ") = " << ans << endl;
    return 0;
}
`,
      java: `public class Main {
    static int fib(int k) {
        if (k <= 1) {
            return k;
        }
        return fib(k - 1) + fib(k - 2);
    }

    public static void main(String[] args) {
        int n = 5;
        int ans = fib(n);
        System.out.println("fib(" + n + ") = " + ans);
    }
}
`,
      javascript: `function fib(k) {
    if (k <= 1) {
        return k;
    }
    return fib(k - 1) + fib(k - 2);
}

function main() {
    let n = 5;
    let ans = fib(n);
    console.log("fib(" + n + ") =", ans);
}

main();
`,
      python: `def fib(k):
    if k <= 1:
        return k
    return fib(k - 1) + fib(k - 2)

n = 5
ans = fib(n)
print("fib(", n, ") =", ans)
`,
    },
  },
  {
    id: 'factorial',
    title: 'Factorial of a Number',
    expectedTime: 'O(n)',
    expectedSpace: 'O(1)',
    teachingSummary:
      'Multiplies result by 1..n in one loop — linear O(n) time and constant O(1) space.',
    keywords: ['factorial', 'fact', 'n!'],
    code: {
      c: `#include <stdio.h>

int main() {
    int n = 5;
    int fact = 1;
    for (int i = 1; i <= n; i++) {
        fact = fact * i;
    }
    printf("Factorial = %d\\n", fact);
    return 0;
}
`,
      cpp: `#include <iostream>
using namespace std;

int main() {
    int n = 5;
    int fact = 1;
    for (int i = 1; i <= n; i++) {
        fact = fact * i;
    }
    cout << "Factorial = " << fact << endl;
    return 0;
}
`,
      java: `public class Main {
    public static void main(String[] args) {
        int n = 5;
        int fact = 1;
        for (int i = 1; i <= n; i++) {
            fact = fact * i;
        }
        System.out.println("Factorial = " + fact);
    }
}
`,
      javascript: `function main() {
    let n = 5;
    let fact = 1;
    for (let i = 1; i <= n; i++) {
        fact = fact * i;
    }
    console.log("Factorial =", fact);
}

main();
`,
      python: `n = 5
fact = 1
for i in range(1, n + 1):
    fact = fact * i
print("Factorial =", fact)
`,
    },
  },
  {
    id: 'bubble-sort',
    title: 'Bubble Sort',
    expectedTime: 'O(n²)',
    expectedSpace: 'O(1)',
    teachingSummary:
      'Two nested loops compare adjacent elements and swap when out of order — O(n²) time, O(1) space.',
    keywords: ['bubble sort', 'sort', 'sorting', 'bubble'],
    code: {
      c: `#include <stdio.h>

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
      cpp: `#include <iostream>
using namespace std;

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
        cout << arr[i] << " ";
    }
    return 0;
}
`,
      java: `public class Main {
    public static void main(String[] args) {
        int[] arr = {5, 1, 4, 2, 8};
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
            System.out.print(arr[i] + " ");
        }
    }
}
`,
      javascript: `function main() {
    let arr = [5, 1, 4, 2, 8];
    let n = 5;
    for (let i = 0; i < n - 1; i++) {
        for (let j = 0; j < n - i - 1; j++) {
            if (arr[j] > arr[j + 1]) {
                let tmp = arr[j];
                arr[j] = arr[j + 1];
                arr[j + 1] = tmp;
            }
        }
    }
    for (let i = 0; i < n; i++) {
        console.log(arr[i]);
    }
}

main();
`,
      python: `arr = [5, 1, 4, 2, 8]
n = 5
for i in range(n - 1):
    for j in range(n - i - 1):
        if arr[j] > arr[j + 1]:
            tmp = arr[j]
            arr[j] = arr[j + 1]
            arr[j + 1] = tmp
print(arr)
`,
    },
  },
];

export function getSampleCode(problemId: string | undefined, language: LanguageId): string {
  const found = MULTI_SAMPLES.find((s) => s.id === problemId) ?? MULTI_SAMPLES[0];
  return found.code[language] ?? found.code.c;
}
