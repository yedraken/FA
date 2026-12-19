/**
 * Shallow copy of `obj` with the given keys removed. Replaces the
 * `const { key: _unused, ...rest } = obj` idiom, which trips the unused-variable lint rule.
 */
export function withoutKey<T extends object, K extends keyof T>(obj: T, ...keys: K[]): Omit<T, K> {
  const copy: Partial<T> = { ...obj };
  for (const key of keys) delete copy[key];
  return copy as Omit<T, K>;
}
