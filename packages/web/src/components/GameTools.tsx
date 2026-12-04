import { useCallback, useEffect, useRef, useState } from 'react';
import { useT } from '../i18n/context.tsx';
import { formatNumber } from '../i18n/format.ts';
import type { TableController } from '../state/useTable.ts';
import { ChatPanel } from './ChatPanel.tsx';
import { EventLog } from './EventLog.tsx';
import { ExchangePanel } from './ExchangePanel.tsx';
import { GameIcon } from './GameArt.tsx';
import { HelpPanel } from './HelpPanel.tsx';
import { TradePanel } from './TradePanel.tsx';
import { hasTbPanelContent } from './tb/model.ts';
import { TbPanel } from './tb/TbPanel.tsx';
import { CitiesKnightsPanel } from './CitiesKnightsPanel.tsx';
import { citiesKnightsView } from '../board/citiesKnights.ts';

const TOOLS = [
  { id: 'trade', label: 'drawer.trade', icon: 'trade' },
  { id: 'exchange', label: 'drawer.exchange', icon: 'anchor' },
  { id: 'chat', label: 'drawer.chat', icon: 'chat' },
  { id: 'log', label: 'play.events', icon: 'scroll' },
  { id: 'help', label: 'drawer.help', icon: 'book' },
  // Scenario status and actions; only listed in Traders & Barbarians games.
  { id: 'scenario', label: 'tb.panel.tab', icon: 'crown' },
] as const;
/** Cities & Knights adds its chart and track panel (only in those games). */
const CK_TOOL = { id: 'citiesKnights', label: 'ck.panel.title', icon: 'shield' } as const;
type Tool = (typeof TOOLS)[number]['id'] | typeof CK_TOOL.id;

/** 次要面板保留掛載，開關與切換都不丟失交易表單等區域草稿。 */
export function GameTools({ controller }: { controller: TableController }) {
  const t = useT();
  const [tool, setTool] = useState<Tool | null>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const { dispatch, state } = controller;
  const showScenario = hasTbPanelContent(state.game?.view);
  const tools: readonly { id: Tool; label: string; icon: (typeof TOOLS)[number]['icon'] | typeof CK_TOOL.icon }[] =
    (citiesKnightsView(state.game?.view) ? [CK_TOOL, ...TOOLS] : TOOLS).filter((item) => item.id !== 'scenario' || showScenario);
  const active = tools.find((item) => item.id === tool);
  const effectiveTool = active ? tool : null;
  const chatOpen = effectiveTool === 'chat';
  const openOffers = state.game?.view.offers.filter((offer) => offer.status === 'open').length ?? 0;
  const close = useCallback(() => {
    setTool(null);
    openerRef.current?.focus();
  }, []);

  useEffect(() => {
    // 切換到無「商人與蠻族」面板內容的對局時，重置已開啟的劇本分頁避免留下空面板。
    if (tool === 'scenario' && !showScenario) setTool(null);
  }, [tool, showScenario]);

  useEffect(() => {
    dispatch({ type: 'chat', event: { kind: chatOpen ? 'open' : 'close' } });
    return () => dispatch({ type: 'chat', event: { kind: 'close' } });
  }, [chatOpen, dispatch]);

  useEffect(() => {
    if (effectiveTool === null) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (event.target instanceof Element && event.target.closest('[role="dialog"], dialog')) return;
      event.preventDefault();
      close();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [effectiveTool, close]);

  return (
    <section className="game-tools" aria-label={t('table.tools')} data-open={effectiveTool !== null ? 'true' : 'false'}>
      <nav className="game-tools__tabs" aria-label={t('table.tools')}>
        {tools.map((item, index) => (
          <button
            key={item.id}
            id={`tool-${item.id}`}
            type="button"
            aria-label={t(item.label)}
            title={t(item.label)}
            aria-expanded={effectiveTool === item.id}
            aria-controls={`tool-panel-${item.id}`}
            data-testid={`tool-tab-${item.id}`}
            className={`game-tools__tab${effectiveTool === item.id ? ' game-tools__tab--active' : ''}`}
            onClick={(event) => {
              openerRef.current = event.currentTarget;
              if (effectiveTool === item.id) close();
              else setTool(item.id);
            }}
            onKeyDown={(event) => {
              let next = index;
              if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % tools.length;
              else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index + tools.length - 1) % tools.length;
              else if (event.key === 'Home') next = 0;
              else if (event.key === 'End') next = tools.length - 1;
              else return;
              event.preventDefault();
              const target = tools[next]!;
              event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`#tool-${target.id}`)?.focus();
            }}
          >
            <GameIcon name={item.icon} size={18} />
            <span>{t(item.label)}</span>
            {item.id === 'chat' && state.chat.unread > 0 && <span className="game-tools__unread">{formatNumber(state.locale, state.chat.unread)}</span>}
            {item.id === 'trade' && openOffers > 0 && <span className="game-tools__unread">{formatNumber(state.locale, openOffers)}</span>}
          </button>
        ))}
      </nav>
      <div className="game-tools__surface" hidden={effectiveTool === null} data-tool={effectiveTool ?? undefined}>
        <header className="game-tools__header">
          <h2 className="game-tools__title">{active ? t(active.label) : t('table.tools')}</h2>
          <button type="button" className="button button--ghost game-tools__close" aria-label={t('table.closePanel')} title={t('table.closePanel')} onClick={close} data-testid="tool-close">
            <GameIcon name="close" size={18} />
            <span>{t('table.closePanel')}</span>
          </button>
        </header>
        {tools.map((item) => (
          <section key={item.id} id={`tool-panel-${item.id}`} aria-labelledby={`tool-${item.id}`} hidden={effectiveTool !== item.id} className="game-tools__panel" data-testid={`tool-panel-${item.id}`}>
            {item.id === 'trade' && <TradePanel controller={controller} embedded />}
            {item.id === 'exchange' && <ExchangePanel controller={controller} />}
            {item.id === 'chat' && <ChatPanel controller={controller} />}
            {item.id === 'log' && <EventLog controller={controller} />}
            {item.id === 'help' && <HelpPanel controller={controller} />}
            {item.id === 'scenario' && <TbPanel controller={controller} />}
            {item.id === 'citiesKnights' && <CitiesKnightsPanel controller={controller} />}
          </section>
        ))}
      </div>
    </section>
  );
}
