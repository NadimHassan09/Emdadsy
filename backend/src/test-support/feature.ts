import * as path from 'node:path';

/**
 * Test helper for test-first work: loads a module (path relative to src/) inside a test, so a
 * feature that does not exist yet fails only that test, with a clear "MISSING FEATURE" message
 * instead of crashing the whole test file.
 */
export class MissingFeatureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MissingFeatureError';
  }
}

export function feature<T = Record<string, any>>(modulePathFromSrc: string, ...requiredExports: string[]): T {
  const abs = path.join(__dirname, '..', modulePathFromSrc);
  let mod: Record<string, unknown>;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = require(abs);
  } catch (err) {
    const e = err as { code?: string; message?: string };
    if (e?.code === 'MODULE_NOT_FOUND' && String(e.message).includes(path.basename(modulePathFromSrc))) {
      throw new MissingFeatureError(`MISSING FEATURE: module src/${modulePathFromSrc} does not exist yet`);
    }
    throw err;
  }
  for (const name of requiredExports) {
    if (!(name in mod)) {
      throw new MissingFeatureError(`MISSING FEATURE: src/${modulePathFromSrc} has no export "${name}"`);
    }
  }
  return mod as T;
}

/** Fails with MISSING FEATURE when an existing object lacks a method the new behaviour needs. */
export function method<T extends object>(target: T, name: string): (...args: any[]) => any {
  const fn = (target as Record<string, unknown>)[name];
  if (typeof fn !== 'function') {
    throw new MissingFeatureError(`MISSING FEATURE: ${target.constructor?.name ?? 'object'}.${name}() does not exist yet`);
  }
  return (fn as (...args: any[]) => any).bind(target);
}
