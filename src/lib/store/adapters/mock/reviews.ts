import reviewsJson from "@/data/mock/reviews.json";
import type { ReviewsSource } from "../../contracts";
import { StoreError } from "../../errors";
import type { Review, ReviewQuery } from "../../types";
import { asObject, readInteger, readOptionalIsoDate, readOptionalString, readString } from "../../validation";
import { readListEnvelope } from "../shared/store-api";
import { assertValidPagination, clone } from "./utils";

/** Reviews in mock mode. Medusa has no native reviews module. */

function parseReview(raw: unknown, index: number): Review {
  const path = `reviews[${index}]`;
  const review = asObject(raw, path);
  const rating = readInteger(review, "rating", path);
  if (rating < 1 || rating > 5) {
    throw new StoreError("invalid_data", `Invalid data at "${path}.rating": expected integer 1–5, received ${rating}`);
  }
  const createdAt = readOptionalIsoDate(review, "created_at", path);
  if (createdAt === null) {
    throw new StoreError("invalid_data", `Invalid data at "${path}.created_at": expected ISO 8601 date`);
  }
  return {
    id: readString(review, "id", path),
    productId: readString(review, "product_id", path),
    author: readString(review, "author", path),
    rating,
    title: readOptionalString(review, "title", path),
    content: readString(review, "content", path),
    createdAt,
  };
}

export function createMockReviewsSource(input: unknown = reviewsJson): ReviewsSource {
  let cache: Review[] | null = null;

  return {
    async listReviews(query: ReviewQuery = {}): Promise<Review[]> {
      assertValidPagination(query.limit, undefined);
      cache ??= readListEnvelope(input, "reviews", "reviews.json")
        .map(parseReview)
        // Deterministic order: newest first.
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

      const filtered = query.productId ? cache.filter((review) => review.productId === query.productId) : cache;
      return clone(query.limit === undefined ? filtered : filtered.slice(0, query.limit));
    },
  };
}
