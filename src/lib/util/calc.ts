// Tiny safe arithmetic evaluator for the exam calculator (+ − × ÷ ^ parentheses, unary minus, %, sqrt).

export function evaluate(expr: string): number {
  const s = expr.replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-").replace(/\s+/g, "");
  let i = 0;
  const peek = () => s[i];
  const eat = (c: string) => {
    if (s[i] === c) {
      i++;
      return true;
    }
    return false;
  };
  function number(): number {
    const m = s.slice(i).match(/^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i);
    if (!m) throw new Error("Syntax error");
    i += m[0].length;
    return parseFloat(m[0]);
  }
  function primary(): number {
    if (eat("(")) {
      const v = expression();
      if (!eat(")")) throw new Error("Missing )");
      return v;
    }
    if (s.startsWith("sqrt(", i)) {
      i += 4;
      return Math.sqrt(primary());
    }
    if (eat("-")) return -primary();
    if (eat("+")) return primary();
    let v = number();
    if (eat("%")) v /= 100;
    return v;
  }
  function power(): number {
    const base = primary();
    if (eat("^")) return Math.pow(base, power());
    return base;
  }
  function term(): number {
    let v = power();
    for (;;) {
      if (eat("*")) v *= power();
      else if (eat("/")) v /= power();
      else return v;
    }
  }
  function expression(): number {
    let v = term();
    for (;;) {
      if (eat("+")) v += term();
      else if (eat("-")) v -= term();
      else return v;
    }
  }
  if (!s) return 0;
  const v = expression();
  if (i !== s.length || peek() !== undefined) throw new Error("Syntax error");
  if (!Number.isFinite(v)) throw new Error("Math error");
  return v;
}

export function formatResult(v: number): string {
  if (Number.isInteger(v)) return String(v);
  return String(parseFloat(v.toPrecision(10)));
}
