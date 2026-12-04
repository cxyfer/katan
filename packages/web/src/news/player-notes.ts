/**
 * 首頁公告牌的玩家版發布紀錄。
 *
 * 這份紀錄和 GitHub Release 分開維護：Release 說明寫給部署者（映像、遷移、
 * 環境變數），這裡只寫玩家在牌桌上感受得到的變化——新玩法、規則修正、
 * 操作方式與版面改進。部署、內部重構與測試不寫進來。
 *
 * 維護規則（RELEASING.md「Player notes」一節）：
 * - 每個穩定版本一則，最新的放最前面；`version` 不含 `v`。
 * - 每則的標題與每個條目都要同時提供兩種語系，一句話說完一件事。
 * - 根目錄 `package.json` 為穩定版本時，必須已有同版號的紀錄，測試會擋下遺漏。
 * - 下一版的紀錄可以在版號 bump 前先合入；超前的紀錄在公告牌上先隱藏（`notesForVersion`）。
 */

import type { Locale } from '@katan/protocol';

export type LocalizedText = Readonly<Record<Locale, string>>;

export interface PlayerNote {
  /** 穩定版號，例如 `0.4.0`。 */
  version: string;
  /** 發布日期，`YYYY-MM-DD`。 */
  date: string;
  title: LocalizedText;
  items: readonly LocalizedText[];
}

export const PLAYER_NOTES: readonly PlayerNote[] = [
  {
    version: '0.4.8',
    date: '2026-12-04',
    title: {
      'zh-Hant': '官方 5–6 人騎士版圖、回合計時提示與更穩健的擴充電腦對手',
      en: 'Official 5–6 Cities & Knights board, turn clock cues and sharper expansion bots',
    },
    items: [
      {
        'zh-Hant': '5–6 人「城市與騎士」現在提供「官方 5–6 人版圖」開局選項，與原本的搭檔回合規則並行。',
        en: 'Cities & Knights for 5–6 players now offers the official 5–6 board setup alongside classic paired turns.',
      },
      {
        'zh-Hant': '房間設定建議回合計時後，對局進行且未暫停時，狀態列會顯示即時倒數與包含無障礙提示的逾時警示（部分低高度版面在玩家清單收合時僅於狀態列顯示）。',
        en: 'When an advisory turn clock is set, active unpaused tables display a live countdown and an accessible overdue warning in the status strip (shown in the player list too unless collapsed in certain short viewports).',
      },
      {
        'zh-Hant': '「商人與野蠻人」在沒有劇本面板的變體（例如友善強盜）中會隱藏空白的劇本分頁。',
        en: 'Traders & Barbarians variants without a scenario panel, such as Friendly Robber, now hide the empty scenario tab.',
      },
      {
        'zh-Hant': '同一個座位在另一個分頁開啟時，原畫面會顯示接管提示，並提供「在此取回控制權」按鈕讓玩家一鍵接回操作。',
        en: 'When another tab opens your seat, the displaced game screen shows a notice with a one-click “Reclaim control here” button.',
      },
      {
        'zh-Hant': '未設定暱稱前造訪首頁不會提前建立即時連線，待提交暱稱進入首頁後才連線。',
        en: 'Home-screen visits now wait until you submit a nickname before opening a live connection.',
      },
      {
        'zh-Hant': '在世外部落中，簡單與標準電腦對手會規劃最終的拿禮物致勝收官步驟。',
        en: 'Easy and standard computer opponents in The Forgotten Tribe plan final gift moves and purchases to close out a win.',
      },
      {
        'zh-Hant': '在喀坦奇觀中，簡單與標準電腦對手會規劃最後的奇觀建造、盤面建設或路線致勝收官步驟（包含以銀行交易與發展卡完成的多步奪勝）。',
        en: 'Easy and standard computer opponents in The Wonders of Katan plan final wonder, building and route plays—including multi-step turns via bank trades and development cards—to win the game.',
      },
      {
        'zh-Hant': '在喀坦奇觀中，簡單與標準電腦對手會拒絕與只差一層就完成奇觀的對手交易。',
        en: 'Easy and standard computer opponents in The Wonders of Katan refuse trades with rivals one level away from finishing a wonder.',
      },
      {
        'zh-Hant': '在未知海域中，「標準」電腦對手規劃島嶼移船時會保留正用於探索的船線與預計探索邊。',
        en: 'Standard computer opponents in The Fog Islands keep ships on active exploration routes and intended exploration edges intact when planning island ship moves.',
      },
      {
        'zh-Hant': '在布匹產地中，「標準」電腦對手規劃島嶼移船時會保留通往未連上部落的活躍航線。',
        en: 'Standard computer opponents in Cloth for Katan keep active routes toward unconnected tribes intact when planning island ship moves.',
      },
      {
        'zh-Hant': '在喀坦奇觀中，「標準」電腦對手規劃島嶼移船時會保留認領「巨像」所需的五段航線。',
        en: 'Standard computer opponents in The Wonders of Katan keep five-edge routes needed to claim the Grand Monument intact when planning island ship moves.',
      },
      {
        'zh-Hant': '在海盜巢穴中，簡單與標準電腦對手評估為戰船購買發展卡的防禦價值時，會把全部已擁有的戰船與手牌騎士一併計入，以估算降低巡航海盜掠奪的效益。',
        en: 'Easy and standard computer opponents in The Pirate Islands count all owned warships plus held knights when weighing how buying a development card for a warship reduces cruising pirate losses.',
      },
      {
        'zh-Hant': '在海盜巢穴中，當自己的堡壘尚未收復且已有可行船線計畫時，若船線上已無可改裝的船或手中騎士已足夠改裝所有現有船線船隻，簡單與標準電腦對手會優先推進船線計畫而非購買發展卡。',
        en: 'In The Pirate Islands, while their fortress still stands and a ship-line plan is available, easy and standard computer opponents prioritize that line plan over buying development cards when no line ship remains convertible or held knights already cover every convertible ship on the line.',
      },
      {
        'zh-Hant': '在探險家與海盜中，當無法在符合金幣保留條件下直接向銀行買到所缺資源、且距離立即計畫只差一張資源時，「標準」電腦對手會在保留至少一枚過路費金幣的前提下主動以金幣向玩家開價。',
        en: 'Standard computer opponents in Explorers & Pirates offer gold in trades when one resource short of an immediate plan and unable to buy that resource directly from the bank while meeting the gold reserve, keeping at least one coin for tribute.',
      },
      {
        'zh-Hant': '在探險家與海盜中，簡單與標準電腦對手會在港口卸下並轉運移民與船員，讓多艘船能接力前往目標。',
        en: 'Easy and standard computer opponents in Explorers & Pirates unload and transfer settlers and crews at harbours to relay cargo between ships.',
      },
      {
        'zh-Hant': '在探險家與海盜中，簡單與標準電腦對手放置海盜時會優先阻截載貨任務船以及對手的魚場與香料航線。',
        en: 'Easy and standard computer opponents in Explorers & Pirates place the pirate to block loaded mission ships as well as rival fish shoals and spice routes.',
      },
      {
        'zh-Hant': '在探險家與海盜中，「標準」電腦對手派船員登陸海盜巢穴時會將英雄平手優勢納入考量。',
        en: 'Standard computer opponents in Explorers & Pirates factor hero tie-breaks into where they land crews on pirate lairs.',
      },
      {
        'zh-Hant': '在探險家與海盜中，「標準」電腦對手在海盜巢穴或香料農場任務仍缺人手時，會從已攻下的巢穴回收閒置船員。',
        en: 'Standard computer opponents in Explorers & Pirates pick up idle crews from captured lairs when pirate lair or spice farm missions still need crews.',
      },
    ],
  },
  {
    version: '0.4.7',
    date: '2026-12-02',
    title: {
      'zh-Hant': '電腦對手駛向航海家的八個劇本',
      en: 'Computer opponents sail the eight Seafarers scenarios',
    },
    items: [
      {
        'zh-Hant': '四島群島、未知海域、穿越荒漠、世外部落、布匹產地、海盜巢穴、喀坦奇觀與新世界開放「簡單」與「標準」電腦對手入座，3–4 人都可以：海盜巢穴只有固定地圖、新世界只有隨機地圖，其餘六個劇本兩種開局皆適用。「困難」仍只在基本版提供。',
        en: 'Easy and standard computer opponents can now take seats in The Four Islands, The Fog Islands, Through the Desert, The Forgotten Tribe, Cloth for Katan, The Pirate Islands, The Wonders of Katan and New World at 3–4 players. The Pirate Islands is fixed-map only and New World is variable-map only; the other six scenarios take both setups. Hard remains base-game only.',
      },
      {
        'zh-Hant': '在四島群島、穿越荒漠與新世界，它們會出海搶下新島嶼與未探索區域的加分村莊，新世界的港口也由它們自己挑位置；在未知海域，它們會沿迷霧造路造船、翻開新地塊。',
        en: 'In The Four Islands, Through the Desert and New World they sail for the bonus settlements on new islands and unexplored regions, and in New World they pick their own harbour spots; in The Fog Islands they build roads and ships along the fog to reveal new hexes.',
      },
      {
        'zh-Hant': '在世外部落，它們會派船去拿分數標記、發展卡與港口；在布匹產地，它們會造船連向部落換取布匹、移動海盜，偷牌時會挑能湊成自己一對、或拆掉領先者一對的布匹。',
        en: 'In The Forgotten Tribe they send ships for victory point tokens, development cards and harbours; in Cloth for Katan they build ship routes to the tribes for cloth, move the pirate, and when stealing pick cloth that completes their own pair or breaks the leader’s.',
      },
      {
        'zh-Hant': '在海盜巢穴，它們會把船線推向自己的堡壘，累積戰船後才發動進攻，戰船不足時不會把船線接上堡壘；在喀坦奇觀，它們會認領奇觀、蓋層，並在下一層快湊齊時保留所需資源；標準電腦還會把強盜放在接近獲勝的對手身上。',
        en: 'In The Pirate Islands they extend their line toward their fortress and only attack once they have enough warships, holding the line back until then; in The Wonders of Katan they claim a wonder, build its levels, keep the cards for the next level when it is close, and the standard ones also put the robber on an opponent close to winning.',
      },
      {
        'zh-Hant': '新世界由電腦對手先放第一個港口時，它們會多等約 8 秒再放，讓桌上的人先有時間投票重新生成版圖。',
        en: 'When a computer opponent places the first harbour in New World it waits about 8 seconds first, so the table has time to vote for a new map.',
      },
    ],
  },
  {
    version: '0.4.6',
    date: '2026-11-29',
    title: {
      'zh-Hant': '航海家劇本到齊',
      en: 'The rest of the Seafarers scenarios arrive',
    },
    items: [
      {
        'zh-Hant': '航海家新增八個 3–4 人劇本：四島群島、未知海域、穿越荒漠、世外部落、布匹產地、海盜巢穴、喀坦奇觀與新世界，3D 與平面棋盤皆可遊玩；這八個劇本電腦對手還不能入座，大廳會標示人數限制。',
        en: 'Seafarers gains eight scenarios for 3–4 players: The Four Islands, The Fog Islands, Through the Desert, The Forgotten Tribe, Cloth for Katan, The Pirate Islands, The Wonders of Katan and New World, on both the 3D and flat boards; computer opponents cannot take seats in these eight yet, and the lobby shows the player limit.',
      },
      {
        'zh-Hant': '四島群島與穿越荒漠中，你在每座新島嶼或未探索區域蓋的第一個村莊多得 2 分；未知海域中，在迷霧旁造船或鋪路就會翻開新地塊，翻到產資源的陸地還能拿 1 張該地形的資源。',
        en: 'In The Four Islands and Through the Desert your first settlement on each new island or unexplored region is worth 2 extra victory points; in The Fog Islands, building a ship or road beside the fog reveals a new hex, and a producing land hex pays you one of its resource.',
      },
      {
        'zh-Hant': '世外部落中，你的船隻沿途收集分數標記、發展卡與可自行放置的港口；布匹產地開局有三個村莊，靠貿易路線取得布匹換分；喀坦奇觀則要認領一座奇觀並蓋滿四層。',
        en: 'In The Forgotten Tribe your ships collect victory point tokens, development cards and harbours that you place yourself; Cloth for Katan starts you with three settlements and turns cloth from trade routes into points; in The Wonders of Katan you claim a wonder and build its four levels.',
      },
      {
        'zh-Hant': '海盜巢穴中，你要把唯一的船線推向自己的海盜堡壘，用騎士卡把船改成戰船，並撐過隨骰子巡弋的海盜艦隊；收復堡壘且在自己回合有 10 分即獲勝。',
        en: 'In The Pirate Islands you extend a single shipping line toward your pirate fortress, turn ships into warships with knight cards and survive a pirate fleet that cruises with the dice; you win by recapturing your fortress and holding 10 victory points on your own turn.',
      },
      {
        'zh-Hant': '新世界每場隨機生成版圖，由玩家輪流放置港口；四島群島、未知海域、穿越荒漠、世外部落、布匹產地與喀坦奇觀也提供「隨機地圖」開局。',
        en: 'New World generates a random map each game and players take turns placing the harbours; The Four Islands, The Fog Islands, Through the Desert, The Forgotten Tribe, Cloth for Katan and The Wonders of Katan also offer a variable setup.',
      },
      {
        'zh-Hant': '5–6 人基本版新增「官方 5–6 人版圖」開局：對稱版圖、隨機地形、依官方順序排列的數字圓片與固定港口；城市與騎士不適用。',
        en: 'The 5–6 player base game adds an official 5–6 player board setup, with a symmetric map, random terrain, number tokens in the official order and fixed harbours; it is not available in Cities & Knights.',
      },
    ],
  },
  {
    version: '0.4.5',
    date: '2026-11-22',
    title: {
      'zh-Hant': '電腦對手出航探險家與海盜',
      en: 'Computer opponents set sail in Explorers & Pirates',
    },
    items: [
      {
        'zh-Hant': '探險家與海盜開放「簡單」與「標準」電腦對手入座，3–4 人都可以，五個任務（發現陸地！、海盜巢穴、為喀坦捕魚、為喀坦運香料、全部任務）皆適用。「困難」仍只在基本版提供。',
        en: 'Easy and standard computer opponents can now take seats in Explorers & Pirates at 3–4 players, in all five missions (Land Ho!, Pirate Lairs, Fish for Katan, Spices for Katan and all missions). Hard remains base-game only.',
      },
      {
        'zh-Hant': '它們會駕船探索迷霧、載移民到新島建村莊並升級港口，在變動式開局自己挑選港口與航線。',
        en: 'They sail into the fog, carry settlers to new islands, upgrade harbours and choose their own harbour and route in the variable setup.',
      },
      {
        'zh-Hant': '它們也會派船員攻下海盜巢穴、追逐並放置海盜、擲魚並把漁獲送到議會，還會在香料農場駐員、運回香料袋。',
        en: 'They also land crews to capture pirate lairs, chase and place the pirate, roll for fish and deliver hauls to the council, and staff spice farms to bring back spice sacks.',
      },
      {
        'zh-Hant': '電腦對手不會主動提出含金幣的交易；你用金幣向它們開價時，它們會依金幣的市價判斷，並總會留下至少一枚金幣付過路費。',
        en: 'Computer opponents never propose trades involving gold; when you offer them gold they judge it at market value and always keep at least one coin for tribute.',
      },
    ],
  },
  {
    version: '0.4.4',
    date: '2026-11-21',
    title: {
      'zh-Hant': '電腦對手加入商人與野蠻人，並正名為喀坦',
      en: 'Computer opponents join Traders & Barbarians, and we are now Katan',
    },
    items: [
      {
        'zh-Hant': '商人與野蠻人開放「簡單」與「標準」電腦對手入座，3–4 人都可以，友善強盜、港口變體與五個劇本（喀坦漁夫、喀坦河流、商隊、野蠻人來襲、商人與野蠻人）皆適用；它們會捕魚、渡河造橋、運送商隊貨物、抵禦野蠻人，也會賺取金幣與獎勵。「困難」仍只在基本版提供，事件卡劇本仍未開放。',
        en: 'Easy and standard computer opponents can now take seats in Traders & Barbarians at 3–4 players, in the Friendly Robber and Harbors variants and all five scenarios (Fishing on Katan, Rivers of Katan, Merchant Trains, Barbarian Attack, Traders & Barbarians): they fish, bridge rivers, haul caravan goods, hold off the barbarians and earn coins and rewards. Hard remains base-game only, and the Event Cards scenario is still closed.',
      },
      {
        'zh-Hant': '電腦對手與銀行交易時，不再在同一回合內把剛換進來的資源又換出去，或把剛換出去的資源又換回來；城市與騎士的商品兌換也不再出現這種來回交易。',
        en: 'Computer opponents no longer undo their own bank trades within a turn, giving away a card they just took in or taking back one they just gave up; this includes Cities & Knights commodity exchanges.',
      },
      {
        'zh-Hant': '遊戲更名為「喀坦」（Katan），標題、箱盒與劇本名稱一併更新，例如「喀坦漁夫」、「喀坦河流」。',
        en: 'The game is now called Katan: the title, boxes and scenario names are updated, for example Fishing on Katan and Rivers of Katan.',
      },
      {
        'zh-Hant': '更名不影響你的進度：既有的登入身分、偏好設定與進行中的對局都會自動沿用。',
        en: 'The rename does not cost you anything: your existing sign-in, preferences and games in progress carry over automatically.',
      },
    ],
  },
  {
    version: '0.4.3',
    date: '2026-11-15',
    title: {
      'zh-Hant': '電腦對手駛向航海家＋城市與騎士',
      en: 'Computer opponents sail Seafarers + Cities & Knights',
    },
    items: [
      {
        'zh-Hant': '航海家＋城市與騎士開放「簡單」與「標準」電腦對手入座，3–6 人都可以，包含 5–6 人的搭檔回合；它們會造船、到島上建村莊、招募騎士抵禦野蠻人，也會追逐海盜。「困難」仍只在基本版提供。',
        en: 'Easy and standard computer opponents can now take seats in Seafarers + Cities & Knights at 3–6 players, paired turns included: they build ships, settle islands, recruit knights against the barbarians and chase the pirate. Hard remains base-game only.',
      },
      {
        'zh-Hant': '航海家電腦對手會依兩個開局村莊的整體搭配挑選位置，更傾向避開兩個內陸點、或沒有羊毛而造不起船的組合；沒有地方造船時，也會先把道路鋪向海岸。',
        en: 'Seafarers computer opponents now pick their two opening settlements as a pair, so they are less likely to start inland or without the wool that ships need; when there is no spot for a ship they build roads toward the coast first.',
      },
      {
        'zh-Hant': '城市與騎士電腦對手不再投資已經升滿、或已無大都會位置的城市改良項目，會改為專注在還能前進的項目。',
        en: 'Cities & Knights computer opponents stop investing in a city improvement track that is maxed out or has no metropolis site left, and focus on one that can still advance.',
      },
      {
        'zh-Hant': '電腦對手為了減少手牌而與銀行交易時，不再在同一回合內來回交換相同資源。',
        en: 'When computer opponents trade with the bank to shrink an oversized hand, they no longer swap the same resources back and forth in one turn.',
      },
    ],
  },
  {
    version: '0.4.2',
    date: '2026-11-12',
    title: {
      'zh-Hant': '電腦對手加入城市與騎士',
      en: 'Computer opponents join Cities & Knights',
    },
    items: [
      {
        'zh-Hant': '城市與騎士開放「簡單」與「標準」電腦對手入座，3–6 人都可以；它們會招募並啟動騎士抵禦野蠻人、改良城市、交易商品，也會打出進步卡。「困難」仍只在基本版提供，航海家＋城市與騎士也仍只開放真人玩家入座。',
        en: 'Easy and standard computer opponents can now take seats in Cities & Knights at 3–6 players: they recruit and activate knights against the barbarians, improve their cities, trade commodities and play progress cards. Hard remains base-game only, and Seafarers + Cities & Knights still seats human players only.',
      },
      {
        'zh-Hant': '全桌暫停期間，離線不再算作缺席，先回來的玩家無法獨自結束對局；擲骰、建設、交易與城市改良也會停用，直到所有玩家準備好繼續。',
        en: 'While the whole table is paused, being offline no longer counts as being away, so the first player back cannot end the game alone; rolling, building, trading and city improvements stay off until everyone is ready to resume.',
      },
      {
        'zh-Hant': '銀行存量最多只顯示到「2+」，不到 2 張時才顯示確切張數；銀行原本就有 2 張以上的資源，不會因為對手棄牌而改變顯示。',
        en: 'The bank now shows its supply only up to “2+”, with an exact count below two, so an opponent’s discards no longer change what it shows for any resource it already holds two or more of.',
      },
      {
        'zh-Hant': '探險家與海盜：建設提示不再列出實際無法建造的位置；同一條航道上有好幾艘船時會並排顯示，不再疊在一起。',
        en: 'Explorers & Pirates: build hints no longer offer spots you cannot actually build on, and several ships on the same path sit side by side instead of on top of each other.',
      },
    ],
  },
  {
    version: '0.4.1',
    date: '2026-11-07',
    title: {
      'zh-Hant': '電腦對手駛向新海岸',
      en: 'Computer opponents sail for New Shores',
    },
    items: [
      {
        'zh-Hant': '航海家「航向新海岸」開放「簡單」與「標準」電腦對手入座，3–6 人都可以，包含 5–6 人的搭檔回合；它們會造船、到小島蓋村莊，也會在金礦挑選資源。其他擴充（包含航海家＋城市與騎士）仍只開放真人玩家入座。',
        en: 'Easy and standard computer opponents can now take seats in Seafarers — Heading for New Shores at 3–6 players, paired turns included: they build ships, settle islands and pick resources from gold fields. The other expansions, Seafarers + Cities & Knights included, still seat human players only.',
      },
      {
        'zh-Hant': '牌桌上新增「離開」按鈕：只有你和電腦玩家的對局，可以保留之後再回來；房間允許時，也可以直接結束。',
        en: 'A Leave button at the table: a game with only you and computer players can be kept for later or, if the room allows it, ended.',
      },
      {
        'zh-Hant': '有其他玩家的對局可以退出（投降），座位仍會保留。房間允許時，若有人缺席或退出，仍在線的玩家可以提議結束對局，在線玩家全數同意就以無勝者結束。',
        en: 'In a game with other people you can withdraw (resign) and keep your seat. If the room allows it and someone is away or has withdrawn, the players still online can propose ending the game, which ends with no winner once they all agree.',
      },
      {
        'zh-Hant': '建立房間的表單拿掉佈局模式與遊戲順序，兩者都改在大廳的「房間設定」調整。',
        en: 'The create-room form no longer asks for setup mode or game order; set both in the lobby’s Room settings.',
      },
      {
        'zh-Hant': '首頁新增「公告牌」分頁，整理每個版本的更新；還沒看過的公告會在分頁標上「新」。',
        en: 'The home screen has a new Notice board tab listing what changed in each version, marked New until you open it.',
      },
      {
        'zh-Hant': '目標清單與棋盤目標改用相鄰地塊的資源和點數描述，例如「羊毛（6）與礦石（10）之間」，不再使用棋盤上看不到的編號。',
        en: 'Targets are now described by the resources and dice numbers around them, such as “Between Wool (6) and Ore (10)”, instead of map numbers you cannot see on the board.',
      },
      {
        'zh-Hant': '觸控裝置的棋盤工具列拿掉縮放與旋轉按鈕，改用手勢操作；需要按鈕時可以在「顯示」面板找到。',
        en: 'On touch devices the board toolbar leaves zooming and rotating to gestures; the buttons are now in the Display panel.',
      },
      {
        'zh-Hant': '手機上的資源數量固定在畫面底部，點一下就能展開或收起手牌，不再擋住棋盤。',
        en: 'On phones the resource counts sit at the bottom of the screen and open or close your hand with a tap, so they no longer cover the board.',
      },
      {
        'zh-Hant': '探險家與海盜：船不會再開進已有兩艘船、又沒有出路的航道；已經卡在那裡的對局也能結束移動，繼續進行。',
        en: 'Explorers & Pirates: ships no longer sail onto a path that already holds two ships when there is no way on from it, and games already stuck there can end the move and carry on.',
      },
      {
        'zh-Hant': '大廳的遊戲順序選單與目標選擇器不再被裁切或超出畫面，賽後數據的總覽表放不下時會提示可以往右捲動；「旋轉為橫向」提示只在直向手機上出現。',
        en: 'The lobby’s game order menu and the target picker no longer get clipped or run off the screen, the Game statistics overview shows when there is more to scroll, and the “Rotate to landscape” hint only appears on phones held upright.',
      },
      {
        'zh-Hant': '英文介面的載入畫面在只下載一個檔案時，改用單數「1 file」。',
        en: 'The loading screen now says “1 file” instead of “1 files”.',
      },
    ],
  },
  {
    version: '0.4.0',
    date: '2026-11-04',
    title: {
      'zh-Hant': '五套擴充同時登場',
      en: 'Five expansions arrive at once',
    },
    items: [
      {
        'zh-Hant': '建立房間時依序選擇擴充、劇本與人數，牌桌會照你的組合準備好。',
        en: 'When you create a room, pick the expansion, then the scenario, then the player count, and the table is set up for that exact combination.',
      },
      {
        'zh-Hant': '航海家「航向新海岸」：3–6 人，造船出海、海盜封鎖航道、金礦自選資源，小島另有加分，14 分獲勝。',
        en: 'Seafarers — Heading for New Shores: 3–6 players build and sail ships, dodge the pirate, take any resource from gold fields and earn island bonuses on the way to 14 points.',
      },
      {
        'zh-Hant': '城市與騎士：3–6 人，事件骰與野蠻人進攻、騎士、城牆、商品、城市升級、大都市、進展卡與商人，13 分獲勝。',
        en: 'Cities & Knights: 3–6 players face the event die and barbarian attacks with knights, city walls, commodities, city improvements, metropolises, progress cards and the merchant, racing to 13 points.',
      },
      {
        'zh-Hant': '航海家＋城市與騎士：在新海岸地圖上合併兩套規則，騎士可以搭船出航，16 分獲勝。',
        en: 'Seafarers + Cities & Knights: both rule sets on the New Shores maps, with knights travelling by ship, played to 16 points.',
      },
      {
        'zh-Hant': '商人與野蠻人：3–4 人，可加入友善強盜與喀坦港口變體，另有喀坦漁夫、喀坦河流、商隊、野蠻人來襲與商人與野蠻人五個劇本。',
        en: 'Traders & Barbarians: 3–4 players can add the Friendly Robber and Harbors variants or play Fishing on Katan, Rivers of Katan, Merchant Trains, Barbarian Attack and Traders & Barbarians.',
      },
      {
        'zh-Hant': '探險家與海盜：3–4 人，依序挑戰五個任務，未探索的海域會被迷霧覆蓋，要靠船隻揭開。',
        en: 'Explorers & Pirates: 3–4 players work through five missions in order, with fogged sea hexes that only your ships can reveal.',
      },
      {
        'zh-Hant': '道路建設卡只要還有合法位置，就能放滿兩條道路或船；之前存下的對局維持原本規則。',
        en: 'Road Building now grants both roads or ships whenever there is a legal spot; games saved earlier keep their original rules.',
      },
      {
        'zh-Hant': '擲骰演出時棋盤會先維持擲骰前的樣子，不再提前透露結果。',
        en: 'The board holds its pre-roll state during the dice animation, so it no longer spoils the result.',
      },
      {
        'zh-Hant': '新擴充目前只開放真人玩家入座，電腦對手仍可在基本版使用。',
        en: 'The new expansions seat human players only for now; computer opponents remain available in the base game.',
      },
    ],
  },
  {
    version: '0.3.0',
    date: '2026-11-03',
    title: {
      'zh-Hant': '電腦對手加入牌桌',
      en: 'Computer opponents join the table',
    },
    items: [
      {
        'zh-Hant': '房主可以在大廳用「簡單」或「標準」的電腦玩家補滿空位，並替它們命名。',
        en: 'Hosts can fill empty lobby seats with easy or standard computer players and give them names.',
      },
      {
        'zh-Hant': '把發展卡從手牌拖到棋盤上放開就能打出，按 Esc 取消。',
        en: 'Drag a development card from your hand onto the board to play it; press Escape to cancel.',
      },
      {
        'zh-Hant': '道路不能再穿過對手的建築；道路建設與豐收之年在配件或銀行不足時也能順利完成。',
        en: 'Roads no longer pass through an opponent’s building, and Road Building and Year of Plenty finish even when pieces or bank cards run short.',
      },
      {
        'zh-Hant': '新蓋的道路、村莊與城市會從天而降，落在棋盤上。',
        en: 'New roads, settlements and cities drop onto the board from the sky.',
      },
      {
        'zh-Hant': '房主可以沿用進房順序，或每局重新抽出隨機座位順序。',
        en: 'Hosts can keep the join order or draw a fresh random seat order for each game.',
      },
      {
        'zh-Hant': '可以開啟自動拒絕：對方要的資源比你手上多時，交易會自動婉拒。',
        en: 'Turn on auto-decline to refuse offers that ask for more resources than you hold.',
      },
      {
        'zh-Hant': '手機安裝版以橫向開啟，短螢幕上的棋盤可以使用整個高度。',
        en: 'The installed phone app opens in landscape, and short screens give the board their full height.',
      },
      {
        'zh-Hant': '開啟網站時會逐步顯示載入進度，連線較慢時也有提示。',
        en: 'Startup now shows each loading step, with a hint when the connection is slow.',
      },
    ],
  },
  {
    version: '0.2.0',
    date: '2026-11-01',
    title: {
      'zh-Hant': '立體島嶼與全新牌桌',
      en: 'A 3D island and a new table',
    },
    items: [
      {
        'zh-Hant': '島嶼變成可以拖曳旋轉、縮放的立體模型，也保留插畫風格的平面棋盤。',
        en: 'The island is now a 3D model you can drag to orbit and zoom, alongside the illustrated flat board.',
      },
      {
        'zh-Hant': '手牌收成扇形並附上資源統計，分數欄精簡成圖示與獎章。',
        en: 'Your hand fans out with a resource tally, and the score rail condenses into icons and medals.',
      },
      {
        'zh-Hant': '對局結束後會先顯示統計畫面，再回到房間。',
        en: 'A statistics screen sums up each finished game before you return to the room.',
      },
      {
        'zh-Hant': '加入音效與音樂，可以在設定中調整或靜音。',
        en: 'Sound effects and music arrive, with a setting to adjust or mute them.',
      },
      {
        'zh-Hant': '房主可以修改房間人數，未坐滿也能開局；擲出 7 時的棄牌與等待提示更清楚。',
        en: 'Hosts can change room capacity and start short-handed, and the discard and waiting prompts after a seven are clearer.',
      },
      {
        'zh-Hant': '修正銀行資源不足時的發放方式，以及交易與擲骰可能搶先操作的問題。',
        en: 'Fixed resource payouts when the bank runs short, and trade or dice actions that could happen out of turn.',
      },
      {
        'zh-Hant': '橫向螢幕可以完整放下牌桌，對局中不必再捲動頁面。',
        en: 'Landscape screens fit the whole table, so you no longer scroll mid-game.',
      },
    ],
  },
  {
    version: '0.1.0',
    date: '2026-10-27',
    title: {
      'zh-Hant': '喀坦桌遊桌開張',
      en: 'The table opens',
    },
    items: [
      {
        'zh-Hant': '打開瀏覽器就能玩 3–4 人基本版，不必安裝，也不用註冊帳號。',
        en: 'Play the 3–4 player base game in your browser, with no install and no account.',
      },
      {
        'zh-Hant': '私人房間用邀請碼加入，也可以在公開房間列表找空位。',
        en: 'Join private rooms with an invite code, or find an open seat in the public room list.',
      },
      {
        'zh-Hant': '支援交易提案與房間聊天。',
        en: 'Trade offers and room chat are built in.',
      },
      {
        'zh-Hant': '中途離開也能回到未完成的對局。',
        en: 'Leave mid-game and come back to the same table later.',
      },
      {
        'zh-Hant': '手機、平板與電腦都能玩，提供繁體中文與英文。',
        en: 'Play on phones, tablets and desktops, in Traditional Chinese or English.',
      },
    ],
  },
];

function parseStableVersion(version: string): [number, number, number] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** 比較兩個 `X.Y.Z` 版號，回傳正負號；任一方無法解析時回傳 `null`。 */
export function compareStableVersions(a: string, b: string): number | null {
  const [x, y] = [parseStableVersion(a), parseStableVersion(b)];
  if (!x || !y) return null;
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return 0;
}

/**
 * 這個版本的公告牌要顯示的紀錄，新到舊。
 *
 * 下一版的紀錄會在版號 bump 之前先合入，所以紀錄可以超前 `package.json`：
 * 超過目前基礎版號的紀錄先隱藏，`0.5.0-rc.1` 以 `0.5.0` 為準，會顯示即將
 * 發布的那一則。版號無法解析時（例如本機開發的非標準版號）全部顯示。
 */
export function notesForVersion(version: string, notes: readonly PlayerNote[] = PLAYER_NOTES): readonly PlayerNote[] {
  const base = version.replace(/-.*$/, '');
  if (!parseStableVersion(base)) return notes;
  return notes.filter((note) => (compareStableVersions(note.version, base) ?? 1) <= 0);
}

/**
 * 已讀版號取較新者，讓它只往前推。
 *
 * 寫入前要以 storage 的現值當 `stored`：同一個瀏覽器可能另開著新版的分頁，
 * 已先寫入較新的版號，舊分頁記憶體裡的狀態不能拿來覆寫它。
 * 無法解析的舊紀錄讓位給新版號。
 */
export function newerSeenVersion(stored: string | null, version: string): string {
  if (stored === null) return version;
  const order = compareStableVersions(stored, version);
  return order !== null && order > 0 ? stored : version;
}

/**
 * 公告是否比這個瀏覽器看過的版號更新。
 *
 * 已讀版號只往前推：站台回滾到較舊的版本時，看過更新公告的玩家不會再看到
 * 「新」，也不會把已讀版號寫回舊版，重新部署新版時不會再次標示。
 * 讀不到或無法解析的已讀紀錄視為從未看過。
 */
export function isNoteUnread(note: PlayerNote, seen: string | null): boolean {
  if (seen === null) return true;
  const order = compareStableVersions(note.version, seen);
  return order === null || order > 0;
}
