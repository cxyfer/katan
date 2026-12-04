/**
 * Resolves the DOM container for floating portals (dialogs, tooltips, drag layers,
 * dice and hand-gain overlays).
 *
 * Fullscreen only paints the fullscreen element's subtree. Inside the hosted
 * game-platform shell, portals stay within `.katan-table-root` so scoped CSS
 * variables and styles apply without leaking to the host document. Standalone
 * Katan (without `.katan-table-root`) falls back to `document.body`.
 */
export function resolvePortalTarget(anchor?: Element | null): Element {
  return (
    document.fullscreenElement ??
    anchor?.closest('.katan-table-root') ??
    document.querySelector('.katan-table-root') ??
    document.body
  );
}
