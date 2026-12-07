/**
 * The mark an **acting session** carries: a session someone opened to act for
 * an organization they are not a member of — an operator's audited crossing
 * into one shop, in the host's words
 * ([ADR 0039](../../../../../docs/adr/0039-an-acting-session-is-marked-and-the-host-decides-what-it-means.md)).
 *
 * It rides the access token beside `activeOrganizationId`, reaches the request
 * principal and the policy subject unchanged, and every request a guard serves
 * is annotated with its `id`. What it **means** is the host's: entifix decides
 * nothing from `mode`, it only carries it to the policy that does.
 */
export interface ActingMark {
  /** The host's record of the act — what an audit reads the request back to. */
  readonly id: string;
  /** The host's vocabulary for what the act may do, e.g. `read` or `act`. */
  readonly mode: string;
  /** When the act ends, as a Unix timestamp in seconds. */
  readonly endsAt: number;
}

/**
 * Narrow an untrusted value — a claim off a verified token is still `unknown`
 * under its index signature — to an {@link ActingMark}, or `undefined`.
 * Anything malformed is no mark at all, never a partial one.
 */
export const actingMarkOf = (value: unknown): ActingMark | undefined => {
  if (typeof value !== 'object' || value === null) return undefined;
  const { id, mode, endsAt } = value as Record<string, unknown>;
  return typeof id === 'string' &&
    id !== '' &&
    typeof mode === 'string' &&
    mode !== '' &&
    typeof endsAt === 'number' &&
    Number.isFinite(endsAt)
    ? { id, mode, endsAt }
    : undefined;
};
