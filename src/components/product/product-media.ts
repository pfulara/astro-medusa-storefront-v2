import { FALLBACK_EVENT, mountModelViewer, unmountModelViewer } from "@/components/three/model-viewer";

/**
 * Photos | 3D toggle (ProductMedia.astro) — the ARIA tabs pattern with manual
 * activation via arrow keys. The 3D view is mounted when entering the tab,
 * and released when returning to photos and when leaving the page (`pagehide`),
 * so as not to hold a WebGL context and GPU memory when the model is not visible.
 *
 * “Customize” buttons (`[data-customizer-open]` — next to the color option or under
 * “Add to bag”) open the 3D view and the customizer panel (`CustomizerPanel.astro`):
 * on desktop in place of the product info in the purchase column, on mobile as a
 * bottom sheet. Without a customizer the buttons stay hidden. The panel is closed by
 * “Done”, Esc, returning to photos and a viewer error; focus returns to the button.
 */

type MediaView = "photos" | "3d";

function initProductMediaRoot(root: HTMLElement): void {
  const tablist = root.querySelector<HTMLElement>("[data-media-tablist]");
  const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>("[data-media-tab]"));
  const viewer = root.querySelector<HTMLElement>("[data-model-viewer]");
  if (!tablist || tabs.length !== 2 || !viewer) return;

  let selected: MediaView = "photos";

  function panelFor(tab: HTMLButtonElement): HTMLElement | null {
    const id = tab.getAttribute("aria-controls");
    return id ? document.getElementById(id) : null;
  }

  const panel = document.querySelector<HTMLElement>("[data-customizer-panel]");
  const page = root.closest<HTMLElement>("[data-pdp]");
  let opener: HTMLElement | null = null;

  function closePanel(restoreFocus: boolean): void {
    if (!panel || panel.hidden) return;
    panel.hidden = true;
    if (page) delete page.dataset["customizing"];
    if (restoreFocus) opener?.focus();
    opener = null;
  }

  function select(view: MediaView, focus = false): void {
    selected = view;
    if (view === "photos") closePanel(false);
    for (const tab of tabs) {
      const active = tab.dataset["mediaTab"] === view;
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      const panel = panelFor(tab);
      if (panel) panel.hidden = !active;
      if (active && focus) tab.focus();
    }
    if (!viewer) return;
    if (view === "3d") void mountModelViewer(viewer);
    else unmountModelViewer(viewer);
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => {
      const view = tab.dataset["mediaTab"] === "3d" ? "3d" : "photos";
      if (view !== selected) select(view);
    });
    tab.addEventListener("keydown", (event) => {
      const targets: Record<string, number> = {
        ArrowLeft: (index - 1 + tabs.length) % tabs.length,
        ArrowRight: (index + 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      };
      const target = targets[event.key];
      if (target === undefined) return;
      event.preventDefault();
      const view = tabs[target]?.dataset["mediaTab"] === "3d" ? "3d" : "photos";
      select(view, true);
    });
  });

  // Viewer error → back to photos with focus on the tab (focus does not get lost in a hidden panel).
  root.addEventListener(FALLBACK_EVENT, () => select("photos", true));

  const customizerHeading = panel?.querySelector<HTMLElement>("[data-customizer-heading]") ?? null;
  if (panel && customizerHeading && root.querySelector("[data-sneaker-customizer]")) {
    const openPanel = (trigger: HTMLElement): void => {
      opener = trigger;
      select("3d");
      panel.hidden = false;
      if (page) page.dataset["customizing"] = "";
      revealViewer();
      customizerHeading.focus({ preventScroll: true });
    };
    for (const button of document.querySelectorAll<HTMLElement>("[data-customizer-open]")) {
      button.hidden = false;
      button.addEventListener("click", () => openPanel(button));
    }
    panel.querySelector("[data-customizer-close]")?.addEventListener("click", () => closePanel(true));
    panel.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      closePanel(true);
    });
  }

  /** Viewer in frame: below the header (mobile — above the panel sheet); on desktop only when not visible. */
  function revealViewer(): void {
    if (!viewer) return;
    const headerHeight = document.querySelector("header")?.getBoundingClientRect().height ?? 0;
    const rect = viewer.getBoundingClientRect();
    const sheet = panel !== null && getComputedStyle(panel).position === "fixed";
    const visible = rect.top >= headerHeight && rect.bottom <= window.innerHeight;
    if (!sheet && visible) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: window.scrollY + rect.top - headerHeight - 8, behavior: reduced ? "auto" : "smooth" });
  }

  // Leaving the page releases resources; returning from bfcache restores the viewer if it was open.
  window.addEventListener("pagehide", () => unmountModelViewer(viewer));
  window.addEventListener("pageshow", (event) => {
    if (event.persisted && selected === "3d") void mountModelViewer(viewer);
  });

  tablist.hidden = false;
}

export function initProductMedia(): void {
  for (const root of document.querySelectorAll<HTMLElement>("[data-product-media]:not([data-product-media-ready])")) {
    root.dataset["productMediaReady"] = "";
    initProductMediaRoot(root);
  }
}
