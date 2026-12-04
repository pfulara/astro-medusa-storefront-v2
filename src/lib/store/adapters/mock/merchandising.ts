import homepageJson from "@/data/mock/homepage.json";
import promotionsJson from "@/data/mock/promotions.json";
import type { MerchandisingSource } from "../../contracts";
import type {
  HomepageContent,
  HomepageHero,
  HomepageSectionContent,
  Link,
  Promotion,
} from "../../types";
import {
  asObject,
  readArray,
  readEnum,
  readOptionalIsoDate,
  readOptionalInteger,
  readOptionalObject,
  readOptionalString,
  readString,
  readStringArray,
  type JsonObject,
} from "../../validation";
import { readListEnvelope } from "../shared/store-api";
import { clone } from "./utils";

/**
 * Merchandising content in mock mode (`homepage.json`, `promotions.json`).
 * It has no counterpart in the Medusa Store API — eventually a CMS or a custom module will provide it.
 */

export interface MockMerchandisingInput {
  homepage: unknown;
  promotions: unknown;
}

const defaultInput: MockMerchandisingInput = { homepage: homepageJson, promotions: promotionsJson };

const SECTION_TYPES = ["product_collection", "campaign", "editorial"] as const;
const PROMOTION_TYPES = ["announcement", "campaign"] as const;
const PROMOTION_STATUSES = ["active", "inactive"] as const;

/** Link from a pair of fields `<prefix>label` + `<prefix>href`; both or neither. */
function readLinkFields(source: JsonObject, labelKey: string, hrefKey: string, path: string): Link | null {
  const label = readOptionalString(source, labelKey, path);
  const href = readOptionalString(source, hrefKey, path);
  if (label === null && href === null) return null;
  return { label: readString(source, labelKey, path), href: readString(source, hrefKey, path) };
}

function readLinkObject(source: JsonObject, key: string, path: string): Link | null {
  const link = readOptionalObject(source, key, path);
  if (link === null) return null;
  return { label: readString(link, "label", `${path}.${key}`), href: readString(link, "href", `${path}.${key}`) };
}

function parseHero(raw: unknown): HomepageHero {
  const path = "homepage.hero";
  const hero = asObject(raw, path);
  return {
    eyebrow: readOptionalString(hero, "eyebrow", path),
    title: readString(hero, "title", path),
    description: readOptionalString(hero, "description", path),
    imageUrl: readString(hero, "image", path),
    mobileImageUrl: readOptionalString(hero, "mobile_image", path),
    primaryCta: readLinkObject(hero, "primary_cta", path),
    secondaryCta: readLinkObject(hero, "secondary_cta", path),
  };
}

function parseSection(raw: unknown, index: number): HomepageSectionContent {
  const path = `homepage.sections[${index}]`;
  const section = asObject(raw, path);
  const type = readEnum(section, "type", SECTION_TYPES, path);
  const id = readString(section, "id", path);

  switch (type) {
    case "product_collection": {
      const limit = readOptionalInteger(section, "limit", path);
      return {
        type,
        id,
        eyebrow: readOptionalString(section, "eyebrow", path),
        title: readString(section, "title", path),
        description: readOptionalString(section, "description", path),
        collectionId: readString(section, "collection_id", path),
        limit: limit !== null && limit > 0 ? limit : null,
        cta: readLinkFields(section, "cta_label", "cta_href", path),
      };
    }
    case "campaign":
      return { type, id, promotionId: readString(section, "promotion_id", path) };
    case "editorial":
      return {
        type,
        id,
        eyebrow: readOptionalString(section, "eyebrow", path),
        title: readString(section, "title", path),
        description: readOptionalString(section, "description", path),
        imageUrl: readOptionalString(section, "image", path),
        cta: readLinkFields(section, "cta_label", "cta_href", path),
      };
  }
}

function parseHomepage(raw: unknown): HomepageContent {
  const homepage = asObject(raw, "homepage");
  return {
    hero: parseHero(homepage["hero"]),
    announcementPromotionId: readOptionalString(homepage, "announcement_promotion_id", "homepage"),
    sections: readArray(homepage, "sections", "homepage").map(parseSection),
  };
}

function parsePromotion(raw: unknown, index: number): Promotion {
  const path = `promotions[${index}]`;
  const promotion = asObject(raw, path);
  return {
    id: readString(promotion, "id", path),
    handle: readString(promotion, "handle", path),
    type: readEnum(promotion, "type", PROMOTION_TYPES, path),
    status: readEnum(promotion, "status", PROMOTION_STATUSES, path),
    placement: readString(promotion, "placement", path),
    title: readString(promotion, "title", path),
    label: readOptionalString(promotion, "label", path),
    description: readOptionalString(promotion, "description", path),
    code: readOptionalString(promotion, "code", path),
    displayDiscount: readOptionalString(promotion, "display_discount", path),
    displayBadge: readOptionalString(promotion, "display_badge", path),
    imageUrl: readOptionalString(promotion, "image", path),
    cta: readLinkFields(promotion, "cta_label", "cta_href", path),
    productIds: readStringArray(promotion, "product_ids", path),
    startsAt: readOptionalIsoDate(promotion, "starts_at", path),
    endsAt: readOptionalIsoDate(promotion, "ends_at", path),
  };
}

export function createMockMerchandisingSource(input: MockMerchandisingInput = defaultInput): MerchandisingSource {
  let homepage: HomepageContent | null = null;
  let promotions: Promotion[] | null = null;

  return {
    async getHomepageContent(): Promise<HomepageContent> {
      homepage ??= parseHomepage(input.homepage);
      return clone(homepage);
    },
    async listPromotions(): Promise<Promotion[]> {
      promotions ??= readListEnvelope(input.promotions, "promotions", "promotions.json").map(parsePromotion);
      return clone(promotions);
    },
  };
}
