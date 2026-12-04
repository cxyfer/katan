import { createContext } from 'react';

export const PortalTargetContext = createContext<Element | null>(null);

/**
 * 僅當 `document.fullscreenElement` 屬於目前牌桌實例（含包住或位於 `contextRoot`／`anchor` 內）
 * 時才回傳，避免畫面他處的全螢幕元素劫持另一張牌桌的 portal。
 */
export function ownedFullscreenElement(anchor?: Element | null, contextRoot?: Element | null): Element | null {
  if (typeof document === 'undefined') return null;
  const fs = document.fullscreenElement;
  if (!fs) return null;
  if (contextRoot) return contextRoot.contains(fs) || fs.contains(contextRoot) ? fs : null;
  if (!anchor) return fs;
  return fs.contains(anchor) ? fs : null;
}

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
    ownedFullscreenElement(anchor, contextRoot) ??
    contextRoot ??
    anchor?.closest('.katan-table-root') ??
    document.body
  );
}
