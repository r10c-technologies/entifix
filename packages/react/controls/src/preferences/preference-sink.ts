'use client';

import { createContext, useContext } from 'react';

/**
 * Where a control copies a choice it already keeps elsewhere — the theme and
 * the density live in a cookie — so a host that also keeps preferences, on a
 * server or in IndexedDB, has them too.
 *
 * A plain callback and no `effect`, because a theme reaches every page of every
 * host, including static sites that store no preferences at all: reading the
 * Effect-returning store here would ship Effect to all of them. The store's
 * provider, `UiPreferencesProvider`, supplies the sink; without one a choice
 * is copied nowhere.
 */
export type PreferenceSink = (key: string, value: unknown) => void;

export const PreferenceSinkContext = createContext<PreferenceSink | null>(null);

/** The sink the nearest `UiPreferencesProvider` supplies, or `null`. */
export const usePreferenceSink = (): PreferenceSink | null =>
  useContext(PreferenceSinkContext);
