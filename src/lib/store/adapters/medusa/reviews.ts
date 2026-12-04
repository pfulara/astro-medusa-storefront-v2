import type { ReviewsSource } from "../../contracts";
import type { Review } from "../../types";
import { assertValidPagination } from "../shared/catalog-data";

/**
 * Reviews in `medusa` mode. Medusa has no reviews module, so a store connected
 * to Medusa has no reviews — an empty list is the actual state, not a
 * substitute for an error. Demo reviews are not shown with a real catalog
 * (fictional reviews of real products would be misleading).
 */
export function createMedusaReviewsSource(): ReviewsSource {
  return {
    async listReviews(query = {}): Promise<Review[]> {
      assertValidPagination(query.limit, undefined);
      return [];
    },
  };
}
