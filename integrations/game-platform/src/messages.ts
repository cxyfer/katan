import { COMMAND_ERROR_CODES, PROFILES } from '@katan/rules';
import { catalogs } from '@katan/web/hosted';
import type { Locale, Messages } from '@platform/ui-kit';

const katanZhHant = catalogs['zh-Hant'];
const katanEn = catalogs.en;

function buildRulesetMessages(source: Readonly<Record<string, string>>): Messages {
  const out: Messages = {};
  for (const profile of PROFILES) {
    if (!profile.enabled) continue;
    const label = source[`profile.${profile.id}`];
    if (label) out[`katan.ruleset.${profile.id}`] = label;
  }
  return out;
}

function buildErrorMessages(source: Readonly<Record<string, string>>, fallbackBadCmd: string, fallbackIllegal: string): Messages {
  const out: Messages = {
    'katan.err.bad-command': fallbackBadCmd,
    'katan.err.illegal': fallbackIllegal,
  };
  for (const code of COMMAND_ERROR_CODES) {
    out[`katan.err.${code}`] = source[`error.${code}`] ?? fallbackIllegal;
  }
  return out;
}

const zhTwBase: Messages = {
  'katan.name': '卡坦島',
  'katan.tagline': '開拓島嶼、交易資源，打造最繁榮的海岸領地',
  'katan.group.base': '基本版',
  'katan.group.seafarers': '航海家',
  'katan.group.citiesKnights': '城市與騎士',
  'katan.group.seafarersCitiesKnights': '航海家＋城市與騎士',
  'katan.group.tradersBarbarians': '商人與野蠻人',
  'katan.group.explorersPirates': '探險家與海盜',
  'katan.ruleset.base-2025': '基本版（3–4 人）',
  'katan.ruleset.base-paired-2025': '基本版 5–6 人搭檔回合',
  'katan.field.preferredColor': '偏好棋子顏色',
  'katan.field.preferredColor.hint': '開局時依座位順序優先分配偏好顏色；若與其他玩家衝突則自動改配剩餘顏色。',
  'katan.field.preferredColor.red': '紅',
  'katan.field.preferredColor.blue': '藍',
  'katan.field.preferredColor.orange': '橘',
  'katan.field.preferredColor.white': '白',
  'katan.field.preferredColor.green': '綠',
  'katan.field.preferredColor.brown': '棕',
  'katan.stat.victoryPoints': '勝利點數',
  'katan.stat.longestRoad': '最長道路',
  'katan.stat.knightsPlayed': '騎士',
  'katan.option.setupMode': '版圖配置',
  'katan.option.setupMode.variable': '隨機拼接',
  'katan.option.setupMode.fixed': '標準固定',
  'katan.option.setupMode.official': '官方 5–6 人對稱',
  'katan.option.orderMode': '座位順位',
  'katan.option.orderMode.random': '隨機洗牌',
  'katan.option.orderMode.join': '依入房順序',
  'katan.phrase.goodLuck': '祝好運！',
  'katan.phrase.niceTrade': '好交易！',
  'katan.phrase.anybodyLumber': '有人有多餘木材嗎？',
  'katan.phrase.anybodyBrick': '有人有多餘磚塊嗎？',
  'katan.phrase.anybodyWool': '有人有多餘羊毛嗎？',
  'katan.phrase.anybodyGrain': '有人有多餘小麥嗎？',
  'katan.phrase.anybodyOre': '有人有多餘礦石嗎？',
  'katan.phrase.goodGame': '精彩的一局！',
  'katan.outcome.victory': '對局結束，已產生勝利者',
  'katan.outcome.clothExhausted': '部落布匹耗盡，布匹最多的玩家獲勝',
  'katan.outcome.clothShared': '部落布匹耗盡，同分玩家共同獲勝',
  'katan.outcome.wonderComplete': '奇觀建造完成，率先完工者獲勝',
  'katan.outcome.wonderLead': '達到目標分數且奇觀進度領先，取得勝利',
  'katan.outcome.fortressRecaptured': '成功收復海盜堡壘並達目標分數，取得勝利',
  'katan.summary.detail': '目標 {target} 分 · {phase}',
  'katan.summary.phase.setup': '起始設置',
  'katan.summary.phase.preroll': '擲骰前',
  'katan.summary.phase.action': '行動階段',
  'katan.summary.phase.movement': '航行階段',
  'katan.summary.phase.gameOver': '對局結束',
  'katan.summary.winner': '{name} 獲勝（{score} 分）',
  'katan.rules.title': '卡坦島規則重點',
  'katan.rules.goal': '在自己回合達到目標勝利點數（10 分）即獲勝。',
  'katan.rules.setup': '起始設置採順時針、再逆時針各放 1 座村落與 1 條相鄰道路，第 2 座村落可獲得相鄰六角格的起始資源。',
  'katan.rules.turn': '回合流程：擲雙骰產出資源 → 進行玩家／銀行交易與建造（順序不限）→ 結束回合。每回合最多打出一張先前回合買到的發展卡（可在擲骰前打出騎士）。',
  'katan.rules.seven': '擲出 7 點時，手牌超過 7 張的玩家須棄掉一半（無條件捨去）；行動者移動強盜並從相鄰對手抽取 1 張資源。',
  'katan.rules.costs': '建造費用：道路（木＋磚）、村落（木＋磚＋羊＋麥）、升級城市（2 麥＋3 礦）、發展卡（羊＋麥＋礦）。',
  'katan.rules.awards': '特殊獎勵：最長道路（至少 5 條相連）＋2 分；最大軍隊（至少 3 張騎士卡）＋2 分。',
  'katan.rules.paired': '5–6 人搭檔回合：第一位玩家擲骰並行動後，左側第 3 位搭檔可進行一次「不能發起或結算玩家交易」的行動階段（可回應銀行與建造）。',
  'katan.err.E_ALREADY_RESPONDED': '你已針對此提案回覆過相同結果。',
  'katan.err.E_OFFER_CHANGED': '該交易提案已變更或已失效。',
  'katan.err.colorTaken': '該棋子顏色已被其他座位選用。',
};

const enBase: Messages = {
  'katan.name': 'Katan',
  'katan.tagline': 'Settle the island, trade resources, and build the richest realm',
  'katan.group.base': 'Base Game',
  'katan.group.seafarers': 'Seafarers',
  'katan.group.citiesKnights': 'Cities & Knights',
  'katan.group.seafarersCitiesKnights': 'Seafarers + Cities & Knights',
  'katan.group.tradersBarbarians': 'Traders & Barbarians',
  'katan.group.explorersPirates': 'Explorers & Pirates',
  'katan.ruleset.base-2025': 'Base Game (3–4 Players)',
  'katan.ruleset.base-paired-2025': 'Base Game (5–6 Players Paired)',
  'katan.field.preferredColor': 'Preferred Piece Color',
  'katan.field.preferredColor.hint': 'Assigned in seat order at match start; conflicts automatically fall back to a free color.',
  'katan.field.preferredColor.red': 'Red',
  'katan.field.preferredColor.blue': 'Blue',
  'katan.field.preferredColor.orange': 'Orange',
  'katan.field.preferredColor.white': 'White',
  'katan.field.preferredColor.green': 'Green',
  'katan.field.preferredColor.brown': 'Brown',
  'katan.stat.victoryPoints': 'Victory Points',
  'katan.stat.longestRoad': 'Longest Road',
  'katan.stat.knightsPlayed': 'Knights',
  'katan.option.setupMode': 'Board Setup',
  'katan.option.setupMode.variable': 'Variable',
  'katan.option.setupMode.fixed': 'Fixed',
  'katan.option.setupMode.official': 'Official 5–6',
  'katan.option.orderMode': 'Seat Order',
  'katan.option.orderMode.random': 'Random',
  'katan.option.orderMode.join': 'Join Order',
  'katan.phrase.goodLuck': 'Good luck!',
  'katan.phrase.niceTrade': 'Nice trade!',
  'katan.phrase.anybodyLumber': 'Anyone have Lumber?',
  'katan.phrase.anybodyBrick': 'Anyone have Brick?',
  'katan.phrase.anybodyWool': 'Anyone have Wool?',
  'katan.phrase.anybodyGrain': 'Anyone have Grain?',
  'katan.phrase.anybodyOre': 'Anyone have Ore?',
  'katan.phrase.goodGame': 'Good game!',
  'katan.outcome.victory': 'Match complete — victory achieved',
  'katan.outcome.clothExhausted': 'Tribal cloth supply exhausted — victory by most cloth',
  'katan.outcome.clothShared': 'Tribal cloth supply exhausted — shared victory',
  'katan.outcome.wonderComplete': 'Wonder completed — victory achieved',
  'katan.outcome.wonderLead': 'Victory achieved by target score and wonder lead',
  'katan.outcome.fortressRecaptured': 'Pirate fortress recaptured and target score reached — victory achieved',
  'katan.summary.detail': 'Target {target} VP · {phase}',
  'katan.summary.phase.setup': 'Setup',
  'katan.summary.phase.preroll': 'Before Roll',
  'katan.summary.phase.action': 'Action Phase',
  'katan.summary.phase.movement': 'Movement Phase',
  'katan.summary.phase.gameOver': 'Game Over',
  'katan.summary.winner': '{name} wins ({score} VP)',
  'katan.rules.title': 'Katan Rules Overview',
  'katan.rules.goal': 'Reach the victory point target (10 VP) on your turn to win.',
  'katan.rules.setup': 'Each player places 2 settlements and 2 roads in snake order (forward, then reverse), collecting starting resources from the second settlement.',
  'katan.rules.turn': 'On your turn: roll two dice for production, then trade (with players or the bank) and build in any order. You may play at most one previously bought development card per turn (Knights may be played before rolling).',
  'katan.rules.seven': 'On a 7, players with more than 7 cards discard half (rounded down), then the active player moves the robber and steals 1 card from an adjacent opponent.',
  'katan.rules.costs': 'Costs: Road (Lumber + Brick), Settlement (Lumber + Brick + Wool + Grain), City (2 Grain + 3 Ore), Development Card (Wool + Grain + Ore).',
  'katan.rules.awards': 'Special Awards: Longest Road (5+ connected roads) grants +2 VP; Largest Army (3+ Knights played) grants +2 VP.',
  'katan.rules.paired': '5–6 Player Paired Turns: after the active player finishes, their partner (3rd seat to the left) takes a paired action window without initiating or settling domestic trades.',
  'katan.err.E_ALREADY_RESPONDED': 'You have already submitted that response to this offer.',
  'katan.err.E_OFFER_CHANGED': 'That offer was revised or is no longer open.',
  'katan.err.colorTaken': 'That piece color is already taken by another seat.',
};

export const KATAN_MESSAGES: Record<Locale, Messages> = {
  'zh-TW': {
    ...buildRulesetMessages(katanZhHant),
    ...zhTwBase,
    ...buildErrorMessages(katanZhHant, katanZhHant['error.E_INVALID_COMMAND'] ?? '指令格式不正確', '不合法的操作'),
  },
  en: {
    ...buildRulesetMessages(katanEn),
    ...enBase,
    ...buildErrorMessages(katanEn, katanEn['error.E_INVALID_COMMAND'] ?? 'Invalid command', 'Illegal move'),
  },
};
