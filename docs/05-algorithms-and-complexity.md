# Chapter 5 — How Time & Space Complexity Are Taught

Instead of memorizing Big-O labels blindly, CFlow Studio **measures real operations and bytes while your program runs** and derives the answer step by step.

---

## 1. What Big-O Means in Plain English

- **Time Complexity (`T(n)`):** *How fast does the number of steps grow when the input size `n` gets bigger?*
- **Space Complexity (`S(n)`):** *How fast does the peak memory (bytes on stack + heap) grow when `n` gets bigger?*

| Big-O | Name | Everyday Example | When `n` Doubles |
| :--- | :--- | :--- | :--- |
| **`O(1)`** | Constant | Swapping two numbers with pointers | Same work |
| **`O(log n)`** | Logarithmic | Binary Search (cuts list in half each step) | Just +1 step |
| **`O(n)`** | Linear | Iterative Fibonacci, Factorial, Linear Search | ~2× work |
| **`O(n²)`** | Quadratic | Bubble Sort (nested loops) | ~4× work |
| **`O(2ⁿ)`** | Exponential | Recursive Fibonacci (2 calls per call) | Explodes rapidly! |

---

## 2. Worked Example: Iterative Fibonacci

```c
#include <stdio.h>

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
```

- **Time Complexity — `O(n)`:**
  - Setup (`n, a, b, next, i`) runs once (constant).
  - The single `for` loop executes `n` times, doing fixed arithmetic, print, and assignment work each time.
  - Dropping constants (`c₁·n + c₂` → `n`) gives **`O(n)` Linear Time**.
- **Space Complexity — `O(1)`:**
  - Five `int` variables × `4 bytes` = **`20 bytes` total**.
  - On every loop iteration, those **exact same 20 bytes are reused**. Even if `n = 1,000,000`, memory stays **`20 bytes`** → **`O(1)` Constant Space**.

---

## 3. Worked Example: Recursive Fibonacci

```c
int fib(int k) {
    if (k <= 1) return k;
    return fib(k - 1) + fib(k - 2);
}
```

- **Time Complexity — `O(2ⁿ)`:**
  - Every non-base call splits into **two** new calls (`fib(k-1)` and `fib(k-2)`), forming a branching **Call Tree**.
  - Even for small `n`, many sub-problems are recomputed over and over.
  - Operations roughly double every time `n` grows by 1 → **`O(2ⁿ)` Exponential Time**.
- **Space Complexity — `O(n)`:**
  - Waiting calls stay stacked on the **Call Stack** until their children return.
  - The tallest branch is depth `n`, so peak stack memory grows linearly with `n` → **`O(n)` Auxiliary Space**.

---

## 4. Side-by-Side Compare Mode

Open **Menu → Compare Iterative vs Recursive** to watch both algorithms run together with:
- Dual flowcharts / Call Tree view,
- Live `Ops`, `Stack Bytes`, and `Call Depth` counters side by side,
- An **overlaid measured growth curve** proving visually why `O(n)` stays nearly flat while `O(2ⁿ)` shoots upward!
