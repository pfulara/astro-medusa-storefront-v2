/**
 * Identifiers linking customizer parts that are split apart in the page layout:
 * the viewer (media column, `SneakerCustomizer.astro`) and the controls (panel
 * in the purchase column / bottom sheet, `CustomizerPanel.astro`).
 */
export function customizerControlsId(idPrefix: string): string {
  return `${idPrefix}-customizer-controls`;
}

export function customizerPanelId(idPrefix: string): string {
  return `${idPrefix}-customizer-panel`;
}
