import { createContext } from 'react';

export const PortalTargetContext = createContext<Element | null>(null);

/**
 * Resolves the DOM container for floating portals (dialogs, tooltips, drag layers,
 * dice and hand-gain overlays).
 *
 * Fullscreen only paints the fullscreen element's subtree. Inside the hosted
 * game-platform shell, `PortalTargetContext` (or the nearest `.katan-table-root`
 * ancestor) confines each table's portals to its own `.katan-table-root` so scoped
 * CSS variables and styles apply without leaking across tables or to the host
 * document. Standalone Katan (without `.katan-table-root`) falls back to `document.body`.
 */
export function resolvePortalTarget(anchor?: Element | null, contextRoot?: Element | null): Element {
  return (
    document.fullscreenElement ??
    contextRoot ??
    anchor?.closest('.katan-table-root') ??
    document.body
  );
}
