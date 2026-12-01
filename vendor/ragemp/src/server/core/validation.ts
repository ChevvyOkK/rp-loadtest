// Type guards for arguments of remote events. Everything a client sends is `unknown` until checked here.

export type Check<T> = (value: unknown) => value is T;

export function str(minLength: number, maxLength: number): Check<string> {
  return (value): value is string =>
    typeof value === 'string' && value.length >= minLength && value.length <= maxLength;
}

export function int(min: number, max: number): Check<number> {
  // Number.isInteger rejects NaN, Infinity, 1.5 and numeric strings like "1".
  return (value): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

export function oneOf<T extends string>(values: readonly T[]): Check<T> {
  return (value): value is T => typeof value === 'string' && (values as readonly string[]).includes(value);
}

// Exact set of keys: unknown extra fields are rejected rather than ignored.
export function obj<T extends object>(shape: { [K in keyof T]-?: Check<T[K]> }): Check<T> {
  const keys = Object.keys(shape) as Array<keyof T & string>;
  return (value): value is T => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const record = value as Record<string, unknown>;
    return (
      Object.keys(record).length === keys.length &&
      keys.every((key) => Object.prototype.hasOwnProperty.call(record, key) && shape[key](record[key]))
    );
  };
}

export type Checks<T extends unknown[]> = { [K in keyof T]: Check<T[K]> };

// Exact length: extra arguments are as suspicious as missing ones.
export function checkArgs<T extends unknown[]>(args: unknown[], checks: Checks<T>): args is T {
  return args.length === checks.length && checks.every((check, i) => check(args[i]));
}

// Structured payloads travel through RAGE MP events as JSON strings. JSON.parse never touches
// prototypes (a "__proto__" key becomes a plain own property), and obj() rejects unknown keys anyway.
export function parseJson<T>(raw: string, check: Check<T>): T | undefined {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  return check(value) ? value : undefined;
}
