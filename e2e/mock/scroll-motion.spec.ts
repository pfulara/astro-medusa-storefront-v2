import { expect, test } from "@playwright/test";

/** Scroll-driven motion on the homepage (global.css). */

const ANIMATED = ".reveal, .rise, .rise-letter, .frame-expand, .parallax, .hero-drift, .hero-fade";

test.describe("motion allowed", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  test("every scroll-driven element follows the page scroll", async ({ page }) => {
    await page.goto("/");
    // An `overflow: hidden` ancestor would become the timeline source and freeze the animation.
    const sources = await page.evaluate((selector) =>
      [...document.querySelectorAll(selector)].map((element) => {
        const timeline = element
          .getAnimations()
          .map((animation) => animation.timeline as (AnimationTimeline & { source?: Element | null }) | null)
          .find((candidate) => candidate && "source" in candidate);
        return timeline?.source === document.documentElement ? "page" : `${element.className}: wrong scroller`;
      }),
      ANIMATED,
    );
    expect(sources.length).toBeGreaterThan(10);
    expect(sources.filter((source) => source !== "page")).toEqual([]);
  });

  for (const path of ["/", "/cart"]) {
    test(`the footer wordmark is complete at the end of the page: ${path}`, async ({ page }) => {
      await page.goto(path);
      await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
      const letters = page.locator(".rise-letter");
      expect(await letters.count()).toBeGreaterThan(0);
      await expect
        .poll(() => letters.evaluateAll((all) => all.every((letter) => /^0px( 0px)?$|^0px 0%$/.test(getComputedStyle(letter).translate))))
        .toBe(true);
    });
  }

  test("the parallax image always covers its frame", async ({ page }) => {
    await page.goto("/");
    const images = page.locator(".parallax");
    expect(await images.count()).toBeGreaterThan(0);
    for (const image of await images.all()) {
      const shifts: string[] = [];
      for (const block of ["start", "center", "end"] as const) {
        const state = await image.evaluate(async (element, position) => {
          const frame = element.parentElement!;
          frame.scrollIntoView({ block: position, behavior: "instant" });
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const inner = element.getBoundingClientRect();
          const outer = frame.getBoundingClientRect();
          return { covers: inner.top <= outer.top && inner.bottom >= outer.bottom, shift: getComputedStyle(element).translate };
        }, block);
        expect(state.covers).toBe(true);
        shifts.push(state.shift);
      }
      expect(new Set(shifts).size).toBeGreaterThan(1);
    }
  });
});

test("prefers-reduced-motion: no scroll-driven motion", async ({ page }) => {
  await page.goto("/");
  const running = await page.evaluate(
    (selector) => [...document.querySelectorAll(selector)].filter((e) => e.getAnimations().length > 0).length,
    ANIMATED,
  );
  expect(running).toBe(0);
});
