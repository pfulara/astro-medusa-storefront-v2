/**
 * Progressive enhancement of the product gallery (ProductGallery.astro).
 * Without JS the gallery works through native scrolling and thumbnail anchors — the script
 * only adds navigation, a counter and keyboard handling.
 */

function scrollBehavior(): ScrollBehavior {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
}

function initGallery(root: HTMLElement): void {
  const viewport = root.querySelector<HTMLElement>("[data-gallery-viewport]");
  if (!viewport) return;
  const slides = Array.from(viewport.children).filter((node): node is HTMLElement => node instanceof HTMLElement);
  const thumbs = Array.from(root.querySelectorAll<HTMLAnchorElement>("[data-gallery-thumb]"));
  const prev = root.querySelector<HTMLButtonElement>("[data-gallery-prev]");
  const next = root.querySelector<HTMLButtonElement>("[data-gallery-next]");
  const counter = root.querySelector<HTMLElement>("[data-gallery-counter]");

  // An image the browser failed to load reveals the placeholder underneath.
  for (const image of root.querySelectorAll<HTMLImageElement>("[data-gallery-image]")) {
    const hide = () => {
      image.hidden = true;
    };
    if (image.complete && image.naturalWidth === 0) hide();
    else image.addEventListener("error", hide, { once: true });
  }

  if (slides.length < 2) return;

  let current = 0;

  function render(index: number): void {
    current = index;
    thumbs.forEach((thumb, thumbIndex) => {
      if (thumbIndex === index) thumb.setAttribute("aria-current", "true");
      else thumb.removeAttribute("aria-current");
    });
    if (counter) counter.textContent = `${index + 1} / ${slides.length}`;
  }

  function goTo(index: number): void {
    const target = Math.max(0, Math.min(slides.length - 1, index));
    if (!viewport) return;
    // Slides are viewport-wide, so the position follows from the index (regardless of offsetParent).
    viewport.scrollTo({ left: target * viewport.clientWidth, behavior: scrollBehavior() });
    render(target);
  }

  // The active slide follows from the scroll position (swipe, trackpad, anchors).
  let frame = 0;
  viewport.addEventListener(
    "scroll",
    () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const width = viewport.clientWidth || 1;
        const index = Math.round(viewport.scrollLeft / width);
        if (index !== current) render(Math.max(0, Math.min(slides.length - 1, index)));
      });
    },
    { passive: true },
  );

  // The buttons loop the gallery instead of getting disabled — a disabled button would lose focus.
  prev?.addEventListener("click", () => goTo((current - 1 + slides.length) % slides.length));
  next?.addEventListener("click", () => goTo((current + 1) % slides.length));

  viewport.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft") goTo(current - 1);
    else if (event.key === "ArrowRight") goTo(current + 1);
    else if (event.key === "Home") goTo(0);
    else if (event.key === "End") goTo(slides.length - 1);
    else return;
    event.preventDefault();
  });

  thumbs.forEach((thumb, index) => {
    thumb.addEventListener("click", (event) => {
      // Without scrolling the whole page to the anchor — we scroll only the gallery.
      event.preventDefault();
      goTo(index);
    });
    thumb.addEventListener("keydown", (event) => {
      const keys: Record<string, number> = {
        ArrowLeft: index - 1,
        ArrowUp: index - 1,
        ArrowRight: index + 1,
        ArrowDown: index + 1,
        Home: 0,
        End: thumbs.length - 1,
      };
      const target = keys[event.key];
      if (target === undefined) return;
      event.preventDefault();
      const clamped = Math.max(0, Math.min(thumbs.length - 1, target));
      thumbs[clamped]?.focus();
      goTo(clamped);
    });
  });

  for (const control of [prev, next, counter]) if (control) control.hidden = false;
  render(0);
}

export function initGalleries(): void {
  for (const root of document.querySelectorAll<HTMLElement>("[data-gallery]:not([data-gallery-ready])")) {
    root.dataset["galleryReady"] = "";
    initGallery(root);
  }
}
