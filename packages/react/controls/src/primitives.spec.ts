/**
 * `./primitives` is the entry a host takes when it wants entifix's look without
 * its machinery — a storefront, a static site. It promises not to ship `effect`
 * (see the comment on `./preferences` in `primitives.ts`), and a theme once
 * broke that promise silently: every page of every such host carried Effect
 * because `ThemeProvider` read the preferences store. This walks the entry's
 * module graph from source and fails on any value import of `effect`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const IMPORT =
  /^\s*(?:import|export)\s+(type\s+)?(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm;

const resolveRelative = (from: string, specifier: string) => {
  const base = resolve(dirname(from), specifier).replace(/\.js$/, '');
  return [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find(path =>
    existsSync(path),
  );
};

/** `module → importer` for every external value import the graph reaches. */
const externalValueImports = (entry: string) => {
  const seen = new Set<string>();
  const external = new Map<string, string>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const [, typeOnly, specifier] of readFileSync(file, 'utf8').matchAll(
      IMPORT,
    )) {
      if (typeOnly || specifier === undefined) continue;
      if (specifier.startsWith('.')) {
        const next = resolveRelative(file, specifier);
        if (next) walk(next);
      } else if (!external.has(specifier)) {
        external.set(specifier, file);
      }
    }
  };
  walk(entry);
  return external;
};

describe('the primitives entry', () => {
  it('reaches no value import of effect', () => {
    const external = externalValueImports(
      join(import.meta.dirname, 'primitives.ts'),
    );
    expect(external.size).toBeGreaterThan(0);
    expect(
      [...external].filter(([specifier]) => /^effect(\/|$)/.test(specifier)),
    ).toEqual([]);
  });

  it('finds an effect import where there is one', () => {
    const external = externalValueImports(
      join(import.meta.dirname, 'preferences/index.ts'),
    );
    expect([...external.keys()]).toContain('effect');
  });
});
