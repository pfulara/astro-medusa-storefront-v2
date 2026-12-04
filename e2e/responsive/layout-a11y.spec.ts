import { expect, test, type Page } from "@playwright/test";

/**
 * Responsiveness and basic accessibility (stage 12, §5) in mock mode.
 * Automated checks: no horizontal overflow, a single h1, landmarks,
 * image alt, field labels, visible focus. Token contrast is
 * verified by a script in stage 02 (README → Design system).
 */

const VIEWPORTS = [
  { name: "mobile-360", width: 360, height: 780 },
  { name: "mobile-390", width: 390, height: 844 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "desktop-1280", width: 1280, height: 800 },
  { name: "desktop-1536", width: 1536, height: 900 },
] as const;

const PAGES = ["/", "/explore", "/collections/new-arrivals", "/products/urban-runner", "/products/care-kit", "/cart", "/checkout", "/no-such-page"];

async function horizontalOverflow(page: Page): Promise<{ scrollWidth: number; clientWidth: number; offenders: string[] }> {
  return page.evaluate(() => {
    const root = document.documentElement;
    const offenders: string[] = [];
    if (root.scrollWidth > root.clientWidth) {
      for (const element of document.body.querySelectorAll<HTMLElement>("*")) {
        const rect = element.getBoundingClientRect();
        if (rect.width > 0 && rect.right > root.clientWidth + 1 && getComputedStyle(element).position !== "fixed") {
          offenders.push(`${element.tagName.toLowerCase()}.${element.className.toString().slice(0, 60)}`);
        }
        if (offenders.length >= 5) break;
      }
    }
    return { scrollWidth: root.scrollWidth, clientWidth: root.clientWidth, offenders };
  });
}

for (const viewport of VIEWPORTS) {
  test.describe(viewport.name, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    for (const path of PAGES) {
      test(`${path} — no horizontal overflow`, async ({ page }) => {
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        const result = await horizontalOverflow(page);
        expect(result.scrollWidth, JSON.stringify(result.offenders)).toBeLessThanOrEqual(result.clientWidth);
      });
    }
  });
}

test.describe("semantics and accessibility", () => {
  for (const path of PAGES) {
    test(`${path} — h1, landmarks, alt, labels`, async ({ page }) => {
      await page.goto(path);
      await page.waitForLoadState("networkidle");

      await expect(page.locator("h1")).toHaveCount(1);
      await expect(page.locator("header").first()).toBeVisible();
      await expect(page.locator("main")).toHaveCount(1);
      await expect(page.locator("footer").first()).toBeVisible();
      expect(await page.locator("html").getAttribute("lang")).toBeTruthy();

      // Every <img> has an alt attribute (empty is allowed for decorative images).
      const missingAlt = await page.locator("img:not([alt])").count();
      expect(missingAlt).toBe(0);

      // Every visible form control has an accessible name.
      const unlabeled = await page.evaluate(() => {
        const controls = document.querySelectorAll<HTMLElement>("input:not([type=hidden]), select, textarea");
        return [...controls]
          .filter((control) => control.getClientRects().length > 0 || control.classList.contains("sr-only"))
          .filter((control) => {
            const id = control.id;
            const hasLabel = id !== "" && document.querySelector(`label[for="${CSS.escape(id)}"]`) !== null;
            return !hasLabel && !control.closest("label") && !control.getAttribute("aria-label") && !control.getAttribute("aria-labelledby");
          })
          .map((control) => control.outerHTML.slice(0, 120));
      });
      expect(unlabeled).toEqual([]);

      // Headings without downward level jumps (e.g. h2 → h4).
      const skips = await page.evaluate(() => {
        const levels = [...document.querySelectorAll("main h1, main h2, main h3, main h4, main h5, main h6")]
          .filter((heading) => heading.getClientRects().length > 0 || heading.classList.contains("sr-only"))
          .map((heading) => Number(heading.tagName[1]));
        const problems: string[] = [];
        for (let index = 1; index < levels.length; index += 1) {
          const previous = levels[index - 1] ?? 1;
          const current = levels[index] ?? 1;
          if (current > previous + 1) problems.push(`h${previous} → h${current}`);
        }
        return problems;
      });
      expect(skips).toEqual([]);
    });
  }

  test("keyboard: the skip link is the first focus and is visible", async ({ page }) => {
    await page.goto("/");
    await page.keyboard.press("Tab");
    const focused = page.locator(":focus");
    await expect(focused).toHaveText(/skip to content/i);
    await expect(focused).toBeVisible();
    const outline = await focused.evaluate((element) => getComputedStyle(element).outlineStyle);
    expect(outline).not.toBe("none");
  });

  test("keyboard: interactive elements have a visible focus", async ({ page }) => {
    await page.goto("/products/urban-runner");
    const missingFocus: string[] = [];
    for (let step = 0; step < 25; step += 1) {
      await page.keyboard.press("Tab");
      const info = await page.evaluate(() => {
        const element = document.activeElement as HTMLElement | null;
        if (!element || element === document.body) return null;
        // Focus may be drawn on the element itself, on the label of a hidden (sr-only) input,
        // or on an ancestor (e.g. product card: `has-focus-visible` on <article>).
        const candidates: Element[] = [element];
        if (element.matches(".sr-only") && element.nextElementSibling) candidates.push(element.nextElementSibling);
        let ancestor = element.parentElement;
        for (let depth = 0; ancestor && depth < 4; depth += 1, ancestor = ancestor.parentElement) candidates.push(ancestor);
        // A shadow counts only on the element itself — ancestors (e.g. cards) may have a permanent shadow.
        const visible =
          getComputedStyle(element).boxShadow !== "none" ||
          candidates.some((candidate) => getComputedStyle(candidate).outlineStyle !== "none");
        return { label: `${element.tagName.toLowerCase()} ${element.textContent?.trim().slice(0, 30) ?? ""}`, visible };
      });
      if (info && !info.visible) missingFocus.push(info.label);
    }
    expect(missingFocus).toEqual([]);
  });

  test("prefers-reduced-motion: no CSS transition animations", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    const animated = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("*")]
        .filter((element) => {
          const style = getComputedStyle(element);
          const duration = Math.max(...style.animationDuration.split(",").map((value) => parseFloat(value) || 0));
          return style.animationName !== "none" && duration > 0.01;
        })
        .map((element) => element.tagName.toLowerCase()),
    );
    expect(animated).toEqual([]);
  });
});
