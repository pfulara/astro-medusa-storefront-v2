import type { StoreSources } from "../contracts";
import { getStoreSources } from "../factory";
import type { Review, ReviewQuery } from "../types";

export function getReviews(query: ReviewQuery = {}, sources: StoreSources = getStoreSources()): Promise<Review[]> {
  return sources.reviews.listReviews(query);
}
