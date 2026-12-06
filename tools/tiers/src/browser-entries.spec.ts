import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  BROWSER_ENTRIES,
  CLIENT_BARRELS,
  LEAN_ENTRIES,
} from './browser-entries.js';
import { readManifest, REPO_ROOT } from './manifests.js';
import { SOURCE_CONDITION } from './packaging.js';
import { PACKAGES } from './registry.js';

/**
 * Every static `import`/`export … from`, with its clause. A dynamic `import()`
 * is not matched: it is loaded on demand, never in the first load.
 */
const IMPORT =
  /^\s*(?:import|export)\s+(type\s+)?(?:([^'"]*?)\s*from\s+)?['"]([^'"]+)['"]/gm;

/** `{ type A, type B }`: every specifier type-only, so swc erases the line. */
const typeOnlyClause = (clause: string | undefined) => {
  const braces = clause?.trim().match(/^\{([^}]*)\}$/s);
  if (braces?.[1] === undefined) return false;
  const names = braces[1]
    .split(',')
    .map(name => name.trim())
    .filter(name => name.length > 0);
  return names.length > 0 && names.every(name => name.startsWith('type '));
};

const sourceCandidates = (base: string) => [
  `${base}.ts`,
  `${base}.tsx`,
  join(base, 'index.ts'),
  join(base, 'index.tsx'),
];

const resolveRelative = (from: string, specifier: string) =>
  sourceCandidates(resolve(dirname(from), specifier).replace(/\.js$/, '')).find(
    path => existsSync(path),
  );

/** An `@entifix/*` specifier, resolved through its manifest's source condition. */
const resolvePackage = (specifier: string): string | undefined => {
  const declaration = PACKAGES.find(
    ({ name }) => specifier === name || specifier.startsWith(`${name}/`),
  );
  if (declaration === undefined) return undefined;
  const subpath = `.${specifier.slice(declaration.name.length)}`;
  const target = (
    readManifest(declaration.dir).exports?.[subpath] as
      Record<string, string> | undefined
  )?.[SOURCE_CONDITION];
  return target === undefined
    ? undefined
    : join(REPO_ROOT, declaration.dir, target);
};

const EFFECT = /^(effect|@effect\/[^/]+)(\/|$)/;

/** The import chain to each value import matching `stop` an entry reaches. */
const chainsTo = (
  entry: string,
  stop: (specifier: string) => boolean,
): string[][] => {
  const parent = new Map<string, string | undefined>([[entry, undefined]]);
  const chains: string[][] = [];
  const chainTo = (file: string) => {
    const chain: string[] = [];
    for (let at: string | undefined = file; at; at = parent.get(at))
      chain.unshift(at.replace(`${REPO_ROOT}/`, ''));
    return chain;
  };
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.shift() as string;
    for (const [, typeOnly, clause, specifier] of readFileSync(
      file,
      'utf8',
    ).matchAll(IMPORT)) {
      if (typeOnly || specifier === undefined || typeOnlyClause(clause))
        continue;
      if (stop(specifier)) {
        chains.push([...chainTo(file), specifier]);
        continue;
      }
      const next = specifier.startsWith('.')
        ? resolveRelative(file, specifier)
        : resolvePackage(specifier);
      if (next !== undefined && !parent.has(next)) {
        parent.set(next, file);
        queue.push(next);
      }
    }
  }
  return chains;
};

const effectChains = (entry: string) =>
  chainsTo(entry, specifier => EFFECT.test(specifier));

const barrelChains = (entry: string) =>
  chainsTo(entry, specifier => CLIENT_BARRELS.includes(specifier));

const entryFile = (name: string, subpath: string) => {
  const file = resolvePackage(
    subpath === '.' ? name : `${name}${subpath.slice(1)}`,
  );
  if (file === undefined)
    throw new Error(
      `${name} exports no '${subpath}' under ${SOURCE_CONDITION}`,
    );
  return file;
};

describe('browser entries (ADR 0038)', () => {
  it.each(BROWSER_ENTRIES)(
    '$name $subpath is exported and reaches no effect',
    ({ name, subpath }) => {
      // The first chain is enough to name the import to cut.
      expect(effectChains(entryFile(name, subpath)).slice(0, 1)).toEqual([]);
    },
  );

  it.each(LEAN_ENTRIES)(
    '$name $subpath imports no client barrel’s root',
    ({ name, subpath }) => {
      expect(barrelChains(entryFile(name, subpath)).slice(0, 1)).toEqual([]);
    },
  );

  it('finds a client barrel where one is imported: the next-shell root', () => {
    expect(
      barrelChains(entryFile('@entifix/next-shell', '.')).length,
    ).toBeGreaterThan(0);
  });

  it('finds effect where it is: the core root reaches it', () => {
    expect(
      effectChains(entryFile('@entifix/core', '.')).length,
    ).toBeGreaterThan(0);
  });

  it('erases an all-type clause and keeps a mixed one', () => {
    expect(typeOnlyClause('{ type A, type B }')).toBe(true);
    expect(typeOnlyClause('{ type A, b }')).toBe(false);
    expect(typeOnlyClause('* as all')).toBe(false);
    expect(typeOnlyClause(undefined)).toBe(false);
  });
});
