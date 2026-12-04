import type { StoreSources } from "../contracts";
import { getStoreSources } from "../factory";
import type { HomepageContent, Promotion } from "../types";

/**
 * Merchandising services. Promotions are presentational content only —
 * eligibility and discount amounts are computed by the backend in the cart context (not here).
 */

/** A promotion is active when its status is `active` and `now` falls within the date window (if given). */
export function isPromotionActive(promotion: Promotion, now: Date): boolean {
  if (promotion.status !== "active") return false;
  const time = now.getTime();
  if (promotion.startsAt !== null && time < Date.parse(promotion.startsAt)) return false;
  if (promotion.endsAt !== null && time > Date.parse(promotion.endsAt)) return false;
  return true;
}

export function getHomepageContent(sources: StoreSources = getStoreSources()): Promise<HomepageContent> {
  return sources.merchandising.getHomepageContent();
}

export async function getActivePromotions(
  now: Date = new Date(),
  sources: StoreSources = getStoreSources(),
): Promise<Promotion[]> {
  const promotions = await sources.merchandising.listPromotions();
  return promotions.filter((promotion) => isPromotionActive(promotion, now));
}
