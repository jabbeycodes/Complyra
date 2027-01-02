import { metrics, type Requirement } from '../../domain';
import { CONSENT_ITEM_CATEGORY, type ConsentScoreInput } from './consentCompliance';

/**
 * Whether every input to a scored pool is in hand. "loading": the
 * consent register (which counts in the score) has not arrived yet.
 * "error": it failed to load. Either way the pool is incomplete and no
 * figure from it may be shown as the score (T43).
 */
export type PoolLoadState = 'ready' | 'loading' | 'error';

export function poolLoadState(consent: ConsentScoreInput): PoolLoadState {
  if (consent.kind !== 'unknown') return 'ready';
  return consent.reason === 'error' ? 'error' : 'loading';
}

/**
 * One scored population, described as what it actually holds. A
 * requirement register is not an agency readiness score, and no rows is
 * not a pass. Consent currency counts in compliance scores (founder
 * decision, 2026-11-02), so when scored consent items are in the pool
 * the population is a combined requirement-and-consent population and
 * says so — in its explanation, its scope name, its count noun, and its
 * clear status. A requirements-only pool keeps the register-only
 * wording.
 *
 * Honest load (T43): while an input is still loading (`load`
 * "loading") or failed ("error"), the pool is partial. The population
 * then carries NO figures — counts are zero, `assessed` and `final` are
 * false, the score text and status say Loading / Unavailable — so no
 * surface can render a partial number as the score. Pending-review items
 * count in the denominator (Phase 7, see domain `metrics`); `basis`
 * states the arithmetic in plain words.
 */
export function requirementPopulation(items: Requirement[], available = true, load: PoolLoadState = 'ready') {
  const complete = load === 'ready';
  const counts = available && complete
    ? metrics(items)
    : { score: 0, total: 0, done: 0, overdue: 0, dueSoon: 0, review: 0 };
  const assessed = available && complete && counts.total > 0;
  const includesConsents = complete && items.some((item) => item.category === CONSENT_ITEM_CATEGORY);
  const itemNoun = includesConsents ? 'requirements and consents' : 'requirements';
  return {
    ...counts,
    assessed,
    /** True only when every input is loaded and readable. */
    final: available && complete,
    load,
    includesConsents,
    scopeName: includesConsents ? 'Requirements and consents' : 'Requirement register',
    itemNoun,
    scoreText: !available
      ? 'Not assessed'
      : load === 'loading'
        ? 'Loading…'
        : load === 'error'
          ? 'Unavailable'
          : assessed ? `${counts.score}%` : 'Not assessed',
    status: !available
      ? 'Unavailable'
      : load === 'loading'
        ? 'Loading'
        : load === 'error'
          ? 'Unavailable'
          : !counts.total
            ? 'Not assessed'
            : counts.overdue
              ? 'Needs attention'
              : includesConsents
                ? 'No overdue requirements or consents'
                : 'No overdue requirements',
    /**
     * The score's arithmetic in plain words, so the percent can be checked
     * against the counts beside it: "3 of 29 requirements and consents
     * complete (10%). 4 waiting for review count as not yet complete."
     */
    basis: assessed
      ? `${counts.done} of ${counts.total} ${itemNoun} complete (${counts.score}%).${
          counts.review
            ? ` ${counts.review} waiting for review ${counts.review === 1 ? 'counts' : 'count'} as not yet complete.`
            : ''
        }`
      : '',
    explanation: !available
      ? "Individuals' requirement records (house compliance) are outside your current access, so no house score is shown here. This is not a compliance result — your own readiness requirements are under My compliance."
      : load === 'loading'
        ? 'Consent records are still loading. The score appears once requirements and consents are both in, so it is never shown from part of the records.'
        : load === 'error'
          ? 'Consent records could not be loaded, so this score cannot be shown. Reload the page to try again. This is not a compliance result.'
          : !counts.total
            ? 'No active requirement records in this scope. This does not assess consents, monthly checks, staff binders, or DMH readiness.'
            : includesConsents
              ? 'Requirements and consents in this scope, scored together, including items waiting for review. Monthly checks, staff binders, and DMH readiness have separate populations.'
              : 'Requirement register only, including items waiting for review. Consents, monthly checks, staff binders, and DMH readiness have separate populations.',
  };
}
