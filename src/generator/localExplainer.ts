import { LanguageId } from '../types';

/**
 * Zero-API-key, offline, instant plain-English step explainer.
 * Gives beginners accurate line-by-line explanations using live variable snapshots
 * even when they have no AI API key, no internet, or hit rate/quota limits.
 */
export function explainStepLocally(
  language: LanguageId,
  lineNum: number,
  lineText: string,
  varsSummary: string
): string {
  const s = lineText.trim();
  const varsPart = varsSummary ? ` Current state: ${varsSummary}.` : '';

  if (!s) {
    return `Line ${lineNum} is blank or structural, so execution moves smoothly to the next statement.${varsPart}`;
  }

  // Function / class definitions
  if (/^def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/.test(s)) {
    const m = s.match(/^def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/)!;
    return `Defines function \`${m[1]}(${m[2]})\` in memory without running its body yet; it will execute whenever called.${varsPart}`;
  }
  if (/^(int|void|double|float|char|bool|long|size_t|struct\s+\w+)\s+([A-Za-z_]\w*)\s*\(/.test(s)) {
    const m = s.match(/([A-Za-z_]\w*)\s*\(([^)]*)\)/)!;
    return `Declares or enters function \`${m[1]}(${m[2]})\` on the call stack, giving it its own local variables.${varsPart}`;
  }
  if (/^function\s+([A-Za-z_]\w*)\s*\(/.test(s)) {
    const m = s.match(/^function\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/)!;
    return `Defines JavaScript function \`${m[1]}(${m[2]})\` so later lines can invoke it.${varsPart}`;
  }

  // Return statements
  if (/^return\b/.test(s)) {
    const expr = s.replace(/^return\s*/, '').replace(/;$/, '');
    return expr
      ? `Evaluates \`${expr}\`, sends that result back to the caller, and removes this function frame from the stack.${varsPart}`
      : `Exits the current function immediately and returns control to the caller.${varsPart}`;
  }

  // Loop / control flow
  if (/^while\s+True\b|^while\s*\(\s*(1|true)\s*\)/.test(s)) {
    return `Starts an intentional infinite loop that keeps repeating until a \`break\` or \`return\` exits it.${varsPart}`;
  }
  if (/^(for|while)\b/.test(s)) {
    return `Checks the loop condition \`${s.replace(/[:{]\s*$/, '')}\` — enters the body if true, or skips past the loop when false.${varsPart}`;
  }
  if (/^(if|elif|else\s+if)\b/.test(s)) {
    return `Evaluates branch condition \`${s.replace(/[:{]\s*$/, '')}\` to decide which code path executes next.${varsPart}`;
  }
  if (/^else\b/.test(s)) {
    return `Runs the fallback \`else\` branch because the previous condition evaluated to false.${varsPart}`;
  }
  if (/^try\b/.test(s)) {
    return `Enters a protected \`try\` block so runtime errors (like invalid number conversion) can be caught safely instead of crashing.`;
  }
  if (/^(except|catch)\b/.test(s)) {
    return `Catches the error raised inside \`try\` so the program can recover cleanly and continue running.${varsPart}`;
  }
  if (/^break\b/.test(s)) {
    return `Immediately exits the enclosing loop and continues at the first line after the loop.${varsPart}`;
  }
  if (/^continue\b/.test(s)) {
    return `Skips the rest of this loop iteration and jumps straight back to the loop header for the next turn.${varsPart}`;
  }

  // Common I/O & library calls
  if (/\binput\s*\(/.test(s)) {
    return `Prompts the user for a line of text via \`input()\`, waits for their entry, and stores it as a string.${varsPart}`;
  }
  if (/\bscanf\s*\(|\bcin\s*>>|\bScanner\b/.test(s)) {
    return `Reads formatted input from stdin into your variable(s) so the program can compute with user-supplied data.${varsPart}`;
  }
  if (/\b(print|printf|puts|fprintf|cout|System\.out\.print|console\.log)\b/.test(s)) {
    return `Formats the given values and writes them to program output (stdout) without changing control flow.${varsPart}`;
  }
  if (/\bfloat\s*\(|\bint\s*\(|\bstr\s*\(/.test(s)) {
    return `Converts a value into the target type (e.g. text → number) and may raise ValueError if the text isn't valid.${varsPart}`;
  }
  if (/\.(split|strip|lower|upper|replace)\s*\(/.test(s)) {
    return `Applies a built-in string helper method to clean, normalize, or break the text into parts for easier parsing.${varsPart}`;
  }
  if (/\bmalloc\s*\(|\bcalloc\s*\(|\brealloc\s*\(/.test(s)) {
    return `Requests dynamic memory on the heap and returns a pointer to the allocated block.${varsPart}`;
  }
  if (/\bfree\s*\(/.test(s)) {
    return `Releases previously allocated heap memory so the program does not leak RAM.${varsPart}`;
  }

  // Dictionary / map / struct / array access
  if (/^[A-Za-z_]\w*\s*=\s*\{/.test(s)) {
    return `Creates a dictionary/mapping structure associating keys with values or callable functions for fast O(1) lookup.${varsPart}`;
  }
  if (/(?<!=)=(?!=)/.test(s)) {
    const lhs = s.split('=')[0].trim();
    const rhs = s.slice(s.indexOf('=') + 1).replace(/;$/, '').trim();
    return `Computes \`${rhs}\` and stores the resulting value into \`${lhs}\`.${varsPart}`;
  }

  return `Executes \`${s.slice(0, 72)}\` in ${language.toUpperCase()} and updates program state accordingly.${varsPart}`;
}
