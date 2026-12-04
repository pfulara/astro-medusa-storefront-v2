/**
 * Progressive enhancement of the catalog (/explore, /collections/[handle]).
 *
 * The server remains the source of truth: the script does not filter data, it fetches
 * the HTML of the same page for the new URL and swaps the results region. Thanks to this:
 * - there is no duplicated filter logic in the browser or a separate API,
 * - form controls are not rebuilt (focus stays in place),
 * - the address after the server's canonical redirect lands in history.
 * Without JS the page works through plain GET forms and links.
 */

let initialized = false;

function buildUrlFromForm(form: HTMLFormElement): URL {
  const params = new URLSearchParams(window.location.search);
  const owned = new Set<string>();
  const values: [string, string][] = [];

  for (const element of Array.from(form.elements)) {
    if (
      !(element instanceof HTMLInputElement || element instanceof HTMLSelectElement) ||
      !element.name ||
      element.dataset["carry"] !== undefined
    ) {
      continue;
    }
    // The parameter belongs to the form even when the control is unchecked or disabled.
    owned.add(element.name);
    if (element.disabled) continue;
    if (element instanceof HTMLInputElement && (element.type === "checkbox" || element.type === "radio")) {
      if (element.checked) values.push([element.name, element.value]);
    } else if (element.value.trim() !== "") {
      values.push([element.name, element.value.trim()]);
    }
  }

  for (const name of owned) params.delete(name);
  params.delete("page");
  for (const [name, value] of values) params.append(name, value);

  const url = new URL(form.getAttribute("action") ?? window.location.pathname, window.location.origin);
  url.search = params.toString();
  return url;
}

/** Copies the state of `[data-sync]` elements (by id) from the new document into the current one. */
function syncFrom(doc: Document): void {
  const active = document.activeElement;
  for (const next of Array.from(doc.querySelectorAll<HTMLElement>("[data-sync][id]"))) {
    const current = document.getElementById(next.id);
    if (!current) continue;

    if (current instanceof HTMLInputElement && next instanceof HTMLInputElement) {
      current.disabled = next.disabled;
      if (current.type === "checkbox" || current.type === "radio") current.checked = next.checked;
      // We do not overwrite text the user is editing right now.
      else if (current !== active) current.value = next.value;
    } else if (current instanceof HTMLSelectElement && next instanceof HTMLSelectElement) {
      current.value = next.value;
    } else {
      current.textContent = next.textContent;
    }
  }
}

function renderFetchError(region: HTMLElement, url: URL): void {
  const box = document.createElement("div");
  box.setAttribute("role", "alert");
  box.className = "flex flex-col items-start gap-3 rounded-lg border border-danger bg-surface p-6";
  const title = document.createElement("p");
  title.className = "text-h4";
  title.textContent = "We couldn't update the results.";
  const description = document.createElement("p");
  description.className = "text-body-sm text-fg-muted";
  description.textContent = "Check your connection and try again.";
  const retry = document.createElement("a");
  retry.href = url.pathname + url.search;
  retry.className = "text-body-sm font-semibold underline underline-offset-4";
  retry.textContent = "Try again";
  box.append(title, description, retry);
  region.replaceChildren(box);
}

export function initCatalog(): void {
  if (initialized) return;
  const foundRoot = document.querySelector<HTMLElement>("[data-catalog]");
  const foundRegion = foundRoot?.querySelector<HTMLElement>("[data-catalog-results]");
  const foundStatus = foundRoot?.querySelector<HTMLElement>("[data-catalog-status]");
  if (!foundRoot || !foundRegion || !foundStatus) return;
  initialized = true;
  // Constants with narrowed types — used in the closures below.
  const root: HTMLElement = foundRoot;
  const region: HTMLElement = foundRegion;
  const status: HTMLElement = foundStatus;

  // With JS, filters and sorting apply immediately — the “Apply” buttons are redundant.
  for (const button of Array.from(root.querySelectorAll<HTMLElement>("[data-catalog-nojs]"))) button.hidden = true;

  let controller: AbortController | null = null;
  history.replaceState({ catalog: true }, "", window.location.href);

  async function navigate(url: URL, options: { push: boolean; focusResults?: boolean }): Promise<void> {
    controller?.abort();
    const current = new AbortController();
    controller = current;
    region.setAttribute("aria-busy", "true");

    try {
      const response = await fetch(url, { signal: current.signal, headers: { Accept: "text/html" } });
      const doc = new DOMParser().parseFromString(await response.text(), "text/html");
      const nextRegion = doc.querySelector<HTMLElement>("[data-catalog-results]");
      if (!nextRegion) {
        // A page without a catalog (e.g. backend error, 404) — a full navigation shows the proper state.
        window.location.assign(response.url || url.href);
        return;
      }

      region.replaceChildren(...Array.from(nextRegion.childNodes));
      syncFrom(doc);
      document.title = doc.title;

      const finalUrl = new URL(response.url || url.href);
      if (options.push && finalUrl.href !== window.location.href) {
        history.pushState({ catalog: true }, "", finalUrl);
      } else if (!options.push) {
        history.replaceState({ catalog: true }, "", finalUrl);
      }

      status.textContent = region.querySelector("[data-catalog-summary]")?.textContent?.trim() ?? "";

      if (options.focusResults) {
        const heading = region.querySelector<HTMLElement>("#catalog-results-title");
        const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        root.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
        heading?.focus({ preventScroll: true });
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      console.error("[catalog] Failed to update results", error);
      renderFetchError(region, url);
    } finally {
      if (controller === current) region.removeAttribute("aria-busy");
    }
  }

  root.addEventListener("change", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
    const form = target.form;
    // The search field is committed only on submit (Enter / button).
    if (!form || form.dataset["catalogForm"] === "search") return;
    void navigate(buildUrlFromForm(form), { push: true });
  });

  root.addEventListener("submit", (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || form.dataset["catalogForm"] === undefined) return;
    event.preventDefault();
    void navigate(buildUrlFromForm(form), { push: true });
  });

  root.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    const target = event.target;
    const link = target instanceof Element ? target.closest<HTMLAnchorElement>("a[data-catalog-link]") : null;
    if (!link) return;
    event.preventDefault();
    void navigate(new URL(link.href), { push: true, focusResults: link.dataset["catalogLink"] === "page" });
  });

  window.addEventListener("popstate", () => {
    void navigate(new URL(window.location.href), { push: false });
  });
}
