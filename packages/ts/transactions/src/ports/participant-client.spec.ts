import { Timeout, Unavailable } from '@entifix/core';
import { describe, expect, it } from 'vitest';

import { BulkheadFull } from './bulkhead.js';
import { BreakerOpen } from './circuit-breaker.js';
import { neverSent } from './participant-client.js';

describe('neverSent', () => {
  it('holds for a call refused here or one the transport never sent', () => {
    expect(neverSent(new BreakerOpen({ dependency: 'stock' }))).toBe(true);
    expect(neverSent(new BulkheadFull({ dependency: 'stock' }))).toBe(true);
    expect(neverSent(new Unavailable({ sent: false }))).toBe(true);
  });

  it('does not hold for a call that may have arrived', () => {
    expect(neverSent(new Unavailable({}))).toBe(false);
    expect(neverSent(new Timeout({}))).toBe(false);
  });
});
