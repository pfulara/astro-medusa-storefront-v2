/**
 * Handling of <dialog data-drawer> panels via event delegation on `document`.
 * A single listener instance handles all panels on the page, regardless of
 * how many Drawer components were rendered.
 */

let initialized = false;

function findDrawer(id: string): HTMLDialogElement | null {
  const element = document.getElementById(id);
  return element instanceof HTMLDialogElement && element.hasAttribute("data-drawer") ? element : null;
}

function setTriggersExpanded(id: string, expanded: boolean): void {
  for (const trigger of document.querySelectorAll<HTMLElement>(`[data-drawer-open="${CSS.escape(id)}"]`)) {
    trigger.setAttribute("aria-expanded", String(expanded));
  }
}

export function openDrawer(id: string): void {
  const drawer = findDrawer(id);
  if (!drawer) {
    console.error(`[drawer] Panel with id "${id}" not found.`);
    return;
  }
  if (!drawer.open) {
    drawer.showModal();
    setTriggersExpanded(id, true);
  }
}

export function initDrawers(): void {
  if (initialized) return;
  initialized = true;

  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;

    const opener = target.closest<HTMLElement>("[data-drawer-open]");
    if (opener) {
      const id = opener.dataset["drawerOpen"];
      if (id) openDrawer(id);
      return;
    }

    const closer = target.closest("[data-drawer-close]");
    const drawer = target.closest<HTMLDialogElement>("dialog[data-drawer]");
    if (closer && drawer) {
      drawer.close();
      return;
    }

    // A click on ::backdrop hits the <dialog> directly (the content fills the whole panel).
    if (target instanceof HTMLDialogElement && target.hasAttribute("data-drawer")) {
      target.close();
    }
  });

  // The `close` event does not bubble — a capture-phase listener covers every close (Esc, button, backdrop).
  document.addEventListener(
    "close",
    (event) => {
      const target = event.target;
      if (target instanceof HTMLDialogElement && target.hasAttribute("data-drawer")) {
        setTriggersExpanded(target.id, false);
      }
    },
    true,
  );
}
