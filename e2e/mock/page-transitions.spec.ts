import { expect, test, type Page } from "@playwright/test";

/**
 * Page transitions (PageTransitions.astro): the product card image and the product gallery
 * share one view transition, in both directions, and reduced motion turns it off.
 */

test.use({ contextOptions: { reducedMotion: "no-preference" } });

/** Records, on every page load, which groups the incoming view transition animates. */
async function recordTransitions(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.addEventListener("pagereveal", (event) => {
      const root = document.documentElement;
      root.dataset["transition"] = event.viewTransition ? "pending" : "none";
      void event.viewTransition?.ready.then(
        () => {
          const has = (part: string) =>
            document.getAnimations().some((animation) => {
              const effect = animation.effect;
              return effect instanceof KeyframeEffect && effect.pseudoElement === `::view-transition-${part}(product-media)`;
            });
          // Both snapshots present = the image morphs; a single one would only fade.
          root.dataset["transition"] = has("old") && has("new") ? "morph" : "fade";
        },
        (error: unknown) => (root.dataset["transition"] = `failed: ${String(error)}`),
      );
    });
  });
}

const transition = (page: Page) => page.locator("html");

test("product image morphs from the card to the gallery and back", async ({ page }) => {
  await recordTransitions(page);
  await page.goto("/explore");
  await page.locator("[data-product-card] a").first().click();
  await expect(page).toHaveURL(/\/products\//);
  await expect(transition(page)).toHaveAttribute("data-transition", "morph");

  await page.goBack();
  await expect(page).toHaveURL(/\/explore$/);
  await expect(transition(page)).toHaveAttribute("data-transition", "morph");
});

test("a related product card morphs into the gallery of its page", async ({ page }) => {
  await recordTransitions(page);
  await page.goto("/products/urban-runner");
  await page.locator("[data-product-card] a").first().click();
  await expect(page).not.toHaveURL(/urban-runner/);
  await expect(transition(page)).toHaveAttribute("data-transition", "morph");
});

test("pages without a shared product only fade", async ({ page }) => {
  await recordTransitions(page);
  await page.goto("/explore");
  await page.locator("[data-cart-icon]").first().click();
  await expect(page).toHaveURL(/\/cart$/);
  await expect(transition(page)).toHaveAttribute("data-transition", "fade");
});

test("prefers-reduced-motion: no page transition", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await recordTransitions(page);
  await page.goto("/explore");
  await page.locator("[data-product-card] a").first().click();
  await expect(page).toHaveURL(/\/products\//);
  await expect(transition(page)).toHaveAttribute("data-transition", "none");
});
