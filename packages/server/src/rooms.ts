/**
 * Room lifecycle: membership, seats, readiness, host succession, room policy
 * and presence. All game-rule decisions are delegated to the rules engine.
 */

import {
  PLAYER_COLORS,
  combinationOf,
  getProfile,
  requireProfile,
  resolveCombination,
  type PlayerColor,
  type SetupMode,
} from '@katan/rules';
import {
  DEFAULT_POLICY,
  type AbandonProposalView,
  type RegenerateProposalView,
  type SuspendProposalView,
  type BotLevel,
  type GameOrderMode,
  type LeaveRoomResult,
  type Notice,
  type PolicyProposalView,
  type RoomMemberView,
  type RoomPolicy,
  type RoomStatus,
  type RoomSummaryView,
  type RoomView,
  type ServerMessage,
  type Visibility,
} from '@katan/protocol';
import type { ServerConfig } from './config.ts';
import { validateNickname, validatePolicy } from './config.ts';
import {
  newId,
  newRoomCode,
  type MemberRow,
  type MembershipRow,
  type Repository,
  type RoomRow,
} from './db.ts';
import {
  absentHumans,
  botLevelOf,
  botsSupported,
  DEFAULT_BOT_LEVEL,
  effectiveConnected,
  effectiveReady,
  humanMembers,
  insertBotSeat,
  isBotMember,
  ORPHAN_BOT_GUEST_AGE_MS,
  parseBotLevel,
  profileBotLevels,
  unsupportedBotLevel,
} from './bot-seats.ts';

/** A ruleset named by its parts instead of a profile id (§5.2). */
export interface RulesetRequest {
  expansions: readonly string[];
  scenario: string | null;
  variants?: readonly string[];
}

/**
 * Resolves the requested ruleset to exactly one enabled registry profile. A
 * profile id is re-validated through its own combination; a ruleset is
 * matched exactly, and when both are given they must name the same profile.
 */
export function resolveRoomProfile(input: {
  profileId?: string;
  ruleset?: RulesetRequest;
  capacity: number;
  setupMode: SetupMode;
}): string {
  const reject = (reason: string): never => {
    throw new ServiceError('E_UNSUPPORTED_COMBINATION', 'error.E_UNSUPPORTED_COMBINATION', {
      reason,
      ...(input.profileId ? { profileId: input.profileId } : {}),
      playerCount: input.capacity,
    });
  };
  if (input.ruleset) {
    const check = resolveCombination({
      expansions: input.ruleset.expansions,
      scenario: input.ruleset.scenario ?? null,
      variants: input.ruleset.variants ?? [],
      playerCount: input.capacity,
      setupMode: input.setupMode,
    });
    if (!check.ok) return reject(check.reason);
    if (input.profileId !== undefined && input.profileId !== check.profile.id) return reject('profile-mismatch');
    return check.profile.id;
  }
  const profile = input.profileId === undefined ? undefined : getProfile(input.profileId);
  if (!profile) return reject('unknown-profile');
  const check = resolveCombination(combinationOf(profile, input.capacity, input.setupMode));
  if (!check.ok) return reject(check.reason);
  if (check.profile.id !== profile.id) return reject('profile-mismatch');
  return profile.id;
}

export class ServiceError extends Error {
  constructor(
    readonly code: string,
    readonly messageId: string,
    readonly params?: Record<string, unknown>,
    readonly status = 400,
  ) {
    super(`${code}: ${messageId}`);
  }
}

/** Rejects any value outside the stable wire enum before it reaches storage. */
function parseOrderMode(value: unknown): GameOrderMode | null {
  return value === 'join' || value === 'random' ? value : null;
}

export interface Connection {
  id: string;
  playerId: string;
  roomId: string | null;
  send(message: ServerMessage): void;
  close(): void;
}

interface RoomRuntime {
  connections: Map<string, Set<Connection>>;
  /** 每個身分在此房目前擁有控制權的連線 id（最新註冊或送出 reclaim 的連線）。 */
  controllingConnections: Map<string, string>;
  hostTransferTimers: Map<string, ReturnType<typeof setTimeout>>;
  /**
   * 每個身分最近一次進入這個房間的世代（HTTP join 或 socket 訂閱）。重啟後 runtime
   * 清空，目前世代視為 0，帶舊世代的 leave 照常生效。
   */
  entryEpochs: Map<string, number>;
}

export interface RoomServiceDeps {
  repo: Repository;
  config: ServerConfig;
  onRoomStarted(room: RoomRow, playerIds: string[]): Promise<string>;
  /** 房間已標記為 playing 之後通知，讓 Bot 排程器開始推進。 */
  onGameStarted?(roomId: string, gameId: string): void;
  /** 真人 socket 註冊到房間之後通知，讓因無人在線而暫停的 Bot 繼續。 */
  onConnectionRegistered?(roomId: string, playerId: string): void;
}

export class RoomService {
  private readonly runtimes = new Map<string, RoomRuntime>();
  private readonly roomLocks = new Map<string, Promise<unknown>>();
  /**
   * 進房世代計數器，以微秒起算（`Date.now() * 1000`，約 1.8e15，低於
   * `Number.MAX_SAFE_INTEGER` 的 9e15，JSON 往返不損失精度）。
   *
   * 同一個 process 內嚴格遞增：每次取 `max(時鐘, 上次 + 1)`，時鐘回調也不會變小。
   * 跨重啟只是盡力而為：新 process 從目前時鐘起算，通常大於舊 process 發出的值，
   * 讓「遲到 leave 跨越重啟、使用者在重啟後重新進入」多半仍判為過期（`stale`）；
   * 但時鐘回調，或舊 process 持續每毫秒超過 1000 次進房而超前時鐘時，不保證。
   * 不持久化：要觸發必須有一個 `/leave` 撐過重啟並在使用者重新進入之後才抵達。
   */
  private entryEpochCounter = Date.now() * 1000;

  constructor(private readonly deps: RoomServiceDeps) {}

  private get repo(): Repository {
    return this.deps.repo;
  }

  /** 在 room lock 內呼叫：記下這個身分剛進入房間，回傳新的世代。 */
  private bumpEntryEpoch(roomId: string, playerId: string): number {
    this.entryEpochCounter = Math.max(Date.now() * 1000, this.entryEpochCounter + 1);
    this.runtime(roomId).entryEpochs.set(playerId, this.entryEpochCounter);
    return this.entryEpochCounter;
  }

  /** 這個身分在該房目前的進房世代；沒有紀錄（例如重啟後）為 0。 */
  entryEpochOf(roomId: string, playerId: string): number {
    return this.runtimes.get(roomId)?.entryEpochs.get(playerId) ?? 0;
  }

  private runtime(roomId: string): RoomRuntime {
    let runtime = this.runtimes.get(roomId);
    if (!runtime) {
      runtime = {
        connections: new Map(),
        controllingConnections: new Map(),
        hostTransferTimers: new Map(),
        entryEpochs: new Map(),
      };
      this.runtimes.set(roomId, runtime);
    }
    return runtime;
  }

  /**
   * Serialises membership, capacity, policy and start transitions for one
   * room. The start transition is a multi-step async operation, so a join or
   * leave that reads the old membership snapshot in the middle of it could
   * otherwise put a member outside the created game (or include an unvalidated
   * one). The lock is not re-entrant: never call a locked public method from
   * inside `fn`.
   */
  private withRoomLock<T>(roomId: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.roomLocks.get(roomId) ?? Promise.resolve();
    const next = previous.then(fn, fn);
    const settled = next.catch(() => undefined);
    this.roomLocks.set(roomId, settled);
    void settled.finally(() => {
      // A newer operation may already have replaced this queue tail.
      if (this.roomLocks.get(roomId) === settled) this.roomLocks.delete(roomId);
    });
    return next;
  }

  // -- queries -------------------------------------------------------------

  async requireRoom(roomId: string): Promise<RoomRow> {
    const room = await this.repo.findRoom(roomId);
    if (!room) throw new ServiceError('E_ROOM_NOT_FOUND', 'error.E_ROOM_NOT_FOUND', { roomId }, 404);
    return room;
  }

  async requireMembership(roomId: string, playerId: string): Promise<MembershipRow> {
    const membership = await this.repo.findMembership(roomId, playerId);
    if (!membership) {
      throw new ServiceError('E_NOT_A_MEMBER', 'error.E_NOT_A_MEMBER', { roomId }, 403);
    }
    return membership;
  }

  policyOf(room: RoomRow): RoomPolicy {
    try {
      return { ...DEFAULT_POLICY, ...(JSON.parse(room.policy_json) as Partial<RoomPolicy>) };
    } catch {
      return { ...DEFAULT_POLICY };
    }
  }

  /** 成員的公開檢視；Bot 的 ready／connected 由種類推導，不讀 DB 旗標。 */
  private memberView(room: RoomRow, member: MemberRow, viewerId: string | null): RoomMemberView {
    const bot = isBotMember(member);
    return {
      playerId: member.player_id,
      nickname: member.nickname ?? 'unknown',
      seat: member.seat,
      color: member.color,
      ready: effectiveReady(member),
      connected: effectiveConnected(member),
      host: member.player_id === room.host_id,
      joinedAt: member.joined_at,
      bot,
      ...(bot ? { botLevel: botLevelOf(member) } : {}),
      self: member.player_id === viewerId,
      withdrawn: !bot && member.withdrawn === 1,
    };
  }

  async view(roomId: string, viewerId: string | null): Promise<RoomView> {
    const room = await this.requireRoom(roomId);
    const memberships = await this.repo.listMembers(roomId);
    const proposal = await this.repo.findOpenProposal(roomId);
    const members: RoomMemberView[] = memberships.map((membership) =>
      this.memberView(room, membership, viewerId),
    );

    let pendingPolicy: PolicyProposalView | null = null;
    if (proposal) {
      const consents = await this.repo.listPolicyConsents(proposal.id);
      pendingPolicy = {
        id: proposal.id,
        baseRevision: proposal.base_revision,
        before: JSON.parse(proposal.before_json) as RoomPolicy,
        after: JSON.parse(proposal.after_json) as RoomPolicy,
        proposedBy: proposal.proposed_by,
        consents,
        createdAt: proposal.created_at,
      };
    }

    let pendingAbandon: AbandonProposalView | null = null;
    if (room.game_id) {
      const abandon = await this.repo.findOpenGameProposal(room.game_id, 'abandon');
      if (abandon) {
        pendingAbandon = {
          id: abandon.id,
          proposedBy: abandon.proposed_by,
          consents: await this.repo.listGameConsents(abandon.id),
          // 缺席或已退出的真人；Bot 不缺席，暫停中的離線也不算（§4.8）。
          absent: absentHumans(memberships, room.status === 'suspended').map((member) => member.player_id),
          createdAt: abandon.created_at,
        };
      }
    }

    // 重新產生版圖提案（New World）只在進行中的對局有意義。
    let pendingRegenerate: RegenerateProposalView | null = null;
    if (room.game_id && room.status === 'playing') {
      const regenerate = await this.repo.findOpenGameProposal(room.game_id, 'regenerate');
      if (regenerate) {
        pendingRegenerate = {
          id: regenerate.id,
          proposedBy: regenerate.proposed_by,
          consents: await this.repo.listGameConsents(regenerate.id),
          createdAt: regenerate.created_at,
        };
      }
    }

    // 全桌暫停提案只在進行中的對局有意義；暫停中則改列出已表示準備繼續的真人（§4.8）。
    let pendingSuspend: SuspendProposalView | null = null;
    let resumeReady: string[] | null = null;
    if (room.game_id && room.status === 'playing') {
      const suspend = await this.repo.findOpenGameProposal(room.game_id, 'suspend');
      if (suspend) {
        pendingSuspend = {
          id: suspend.id,
          proposedBy: suspend.proposed_by,
          consents: await this.repo.listGameConsents(suspend.id),
          createdAt: suspend.created_at,
        };
      }
    } else if (room.game_id && room.status === 'suspended') {
      const humans = new Set(humanMembers(memberships).map((member) => member.player_id));
      resumeReady = (await this.repo.listGameReady(room.game_id))
        .filter((row) => row.ready === 1 && humans.has(row.player_id))
        .map((row) => row.player_id);
    }

    return {
      id: room.id,
      code: room.code,
      visibility: room.visibility as Visibility,
      status: room.status as RoomStatus,
      hostId: room.host_id,
      profileId: room.profile_id,
      setupMode: room.setup_mode as SetupMode,
      orderMode: parseOrderMode(room.order_mode) ?? 'join',
      capacity: room.capacity,
      policy: this.policyOf(room),
      policyRevision: room.policy_revision,
      members,
      gameId: room.game_id,
      createdAt: room.created_at,
      updatedAt: room.updated_at,
      startBlockers: this.startBlockers(room, members),
      pendingPolicy,
      pendingAbandon,
      pendingSuspend,
      pendingRegenerate,
      resumeReady,
      ...(viewerId ? { viewerEntryEpoch: this.entryEpochOf(roomId, viewerId) } : {}),
    };
  }

  private startBlockers(room: RoomRow, members: RoomMemberView[]): Notice[] {
    const blockers: Notice[] = [];
    if (room.status !== 'lobby') return blockers;
    const profile = requireProfile(room.profile_id);
    // A room no longer has to be full: any player count the profile supports
    // may start, up to the room's capacity. Wait only for the profile floor.
    const minimumPlayers = Math.min(...profile.playerCounts);
    if (!profile.playerCounts.includes(room.capacity)) {
      blockers.push({
        messageId: 'blocker.profilePlayerCount',
        params: { profileId: profile.id, playerCount: room.capacity },
      });
    }
    if (members.length > room.capacity) {
      blockers.push({
        messageId: 'blocker.capacity',
        params: { seated: members.length, capacity: room.capacity },
      });
    }
    if (members.length < minimumPlayers) {
      blockers.push({
        messageId: 'blocker.seats',
        params: { seated: members.length, min: minimumPlayers },
      });
    } else if (!profile.playerCounts.includes(members.length)) {
      blockers.push({
        messageId: 'blocker.profilePlayerCount',
        params: { profileId: profile.id, playerCount: members.length },
      });
    }
    // Bots only play the rules they know; a bot seat in any other profile can
    // never start, even if it got there before the profile changed.
    if (members.some((member) => member.bot) && !botsSupported(profile)) {
      blockers.push({ messageId: 'blocker.botsUnsupported', params: { profileId: profile.id } });
    } else {
      // 難度也一樣：hard 只玩基本版，不能留在其他設定檔的房間裡開局。
      const levels = profileBotLevels(profile);
      const level = members.find((member) => member.bot && member.botLevel && !levels.includes(member.botLevel))?.botLevel;
      if (level) blockers.push({ messageId: 'blocker.botLevelUnsupported', params: { profileId: profile.id, level } });
    }
    const notReady = members.filter((member) => !member.ready);
    if (notReady.length > 0) {
      blockers.push({ messageId: 'blocker.notReady', params: { players: notReady.map((m) => m.nickname) } });
    }
    const offline = members.filter((member) => !member.connected);
    if (offline.length > 0) {
      blockers.push({
        messageId: 'blocker.disconnected',
        params: { players: offline.map((m) => m.nickname) },
      });
    }
    if (!members.some((member) => member.playerId === room.host_id)) {
      blockers.push({ messageId: 'blocker.noHost' });
    }
    return blockers;
  }

  async summaries(filter: { playerCount?: number; profileId?: string } = {}): Promise<RoomSummaryView[]> {
    const rooms = await this.repo.listPublicRooms();
    const out: RoomSummaryView[] = [];
    for (const room of rooms) {
      if (filter.profileId && room.profile_id !== filter.profileId) continue;
      if (filter.playerCount && room.capacity !== filter.playerCount) continue;
      const memberships = await this.repo.listMembers(room.id);
      if (memberships.length >= room.capacity && room.status === 'lobby') continue;
      out.push({
        id: room.id,
        code: room.code,
        visibility: room.visibility as Visibility,
        status: room.status as RoomStatus,
        profileId: room.profile_id,
        playerCount: memberships.length,
        botCount: memberships.filter(isBotMember).length,
        capacity: room.capacity,
        // A started room's unused seats are no longer joinable, even when the
        // game began below capacity.
        openSeats: room.status === 'lobby' ? Math.max(0, room.capacity - memberships.length) : 0,
        createdAt: room.created_at,
      });
    }
    return out;
  }

  // -- lifecycle -----------------------------------------------------------

  async createRoom(
    playerId: string,
    input: {
      visibility: Visibility;
      capacity: number;
      profileId?: string;
      ruleset?: RulesetRequest;
      setupMode: SetupMode;
      orderMode: GameOrderMode;
      policy?: Partial<RoomPolicy>;
    },
  ): Promise<RoomView> {
    const profileId = resolveRoomProfile(input);
    const orderMode = parseOrderMode(input.orderMode);
    if (!orderMode) {
      throw new ServiceError('E_INVALID_ORDER_MODE', 'error.E_INVALID_ORDER_MODE', {
        reason: 'orderMode',
      });
    }
    if (input.capacity > this.deps.config.limits.roomCapacityMax) {
      throw new ServiceError('E_ROOM_CAPACITY', 'error.E_ROOM_CAPACITY', {
        max: this.deps.config.limits.roomCapacityMax,
      });
    }
    const policyCheck = validatePolicy(
      input.policy ?? {},
      this.deps.config.policyBounds,
      this.deps.config.defaultPolicy,
    );
    if (!policyCheck.ok) {
      throw new ServiceError('E_INVALID_POLICY', 'error.E_INVALID_POLICY', { reason: policyCheck.reason });
    }
    const now = new Date().toISOString();
    const room: RoomRow = {
      id: newId('room'),
      code: newRoomCode(),
      visibility: input.visibility,
      status: 'lobby',
      host_id: playerId,
      profile_id: profileId,
      setup_mode: input.setupMode,
      order_mode: orderMode,
      capacity: input.capacity,
      policy_json: JSON.stringify(policyCheck.policy),
      policy_revision: 1,
      game_id: null,
      created_at: now,
      updated_at: now,
    };
    await this.repo.insertRoom(room);
    await this.repo.insertMembership({
      room_id: room.id,
      player_id: playerId,
      seat: 0,
      color: PLAYER_COLORS[0]!,
      ready: 0,
      connected: 1,
      withdrawn: 0,
      joined_at: now,
      last_seen_at: now,
      disconnected_at: null,
      connection_id: null,
    });
    return this.view(room.id, playerId);
  }

  /** 未指定時使用預設難度；指定了不合法的值則拒絕。 */
  private requireBotLevel(value: unknown): BotLevel {
    if (value === undefined) return DEFAULT_BOT_LEVEL;
    const level = parseBotLevel(value);
    if (!level) throw new ServiceError('E_INVALID_BOT', 'error.E_INVALID_BOT', { reason: 'level' });
    return level;
  }

  private requireBotsAllowed(profileId: string): void {
    if (!this.deps.config.bots.enabled) {
      throw new ServiceError('E_BOTS_DISABLED', 'error.E_BOTS_DISABLED', {}, 403);
    }
    if (!botsSupported(requireProfile(profileId))) {
      throw new ServiceError('E_INVALID_BOT', 'error.E_INVALID_BOT', { reason: 'profile', profileId });
    }
  }

  /** 房主在開局前加入一個 Bot 席位（SPEC §4.2、§4.9）。 */
  async addBot(playerId: string, roomId: string, level?: unknown, name?: unknown): Promise<RoomView> {
    return this.withRoomLock(roomId, () => this.addBotLocked(playerId, roomId, level, name));
  }

  private async addBotLocked(
    playerId: string,
    roomId: string,
    levelInput: unknown,
    nameInput: unknown,
  ): Promise<RoomView> {
    const room = await this.requireRoom(roomId);
    if (room.host_id !== playerId) {
      throw new ServiceError('E_NOT_HOST', 'error.E_NOT_HOST', {}, 403);
    }
    if (room.status !== 'lobby') {
      throw new ServiceError('E_ROOM_STARTED', 'error.E_ROOM_STARTED', { status: room.status }, 409);
    }
    const level = this.requireBotLevel(levelInput);
    this.requireBotsAllowed(room.profile_id);
    if (!profileBotLevels(requireProfile(room.profile_id)).includes(level)) {
      throw new ServiceError('E_INVALID_BOT', 'error.E_INVALID_BOT', {
        reason: 'profileLevel',
        level,
        profileId: room.profile_id,
      });
    }
    const members = await this.repo.listMembers(roomId);
    if (members.length >= room.capacity) {
      throw new ServiceError('E_ROOM_FULL', 'error.E_ROOM_FULL', { capacity: room.capacity }, 409);
    }
    const name = this.requireBotName(nameInput, members);
    await insertBotSeat(this.repo, roomId, members, level, new Date().toISOString(), name);
    // 座位組成改變，與其他設定變更一樣需要真人重新確認就緒。
    await this.clearReadiness(roomId);
    await this.repo.updateRoom(roomId, { status: room.status });
    this.broadcastRoom(roomId);
    return this.view(roomId, playerId);
  }

  /**
   * 房主可替 Bot 取名；留空沿用名稱池的預設名稱。名稱比照暱稱驗證，且不能
   * 與房內既有席位重複，避免座位與事件紀錄無法分辨。
   */
  private requireBotName(value: unknown, members: readonly MemberRow[]): string | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'string') {
      throw new ServiceError('E_INVALID_NICKNAME', 'error.E_INVALID_NICKNAME', { reason: 'name' });
    }
    if (value.trim().length === 0) return undefined;
    const validated = validateNickname(value, this.deps.config.limits.nicknameMaxLength);
    if (!validated.ok) {
      throw new ServiceError('E_INVALID_NICKNAME', 'error.E_INVALID_NICKNAME', { reason: validated.reason });
    }
    const lowered = validated.nickname.toLowerCase();
    if (members.some((member) => (member.nickname ?? '').toLowerCase() === lowered)) {
      throw new ServiceError(
        'E_BOT_NAME_TAKEN',
        'error.E_BOT_NAME_TAKEN',
        { name: validated.nickname },
        409,
      );
    }
    return validated.nickname;
  }

  /** 房主在開局前移除一個 Bot 席位；真人席位不能用這個方式移除。 */
  async removeBot(playerId: string, roomId: string, botId: string): Promise<RoomView> {
    return this.withRoomLock(roomId, () => this.removeBotLocked(playerId, roomId, botId));
  }

  private async removeBotLocked(playerId: string, roomId: string, botId: string): Promise<RoomView> {
    const room = await this.requireRoom(roomId);
    if (room.host_id !== playerId) {
      throw new ServiceError('E_NOT_HOST', 'error.E_NOT_HOST', {}, 403);
    }
    if (room.status !== 'lobby') {
      throw new ServiceError('E_ROOM_STARTED', 'error.E_ROOM_STARTED', { status: room.status }, 409);
    }
    const target = (await this.repo.listMembers(roomId)).find((member) => member.player_id === botId);
    if (!target || !isBotMember(target)) {
      throw new ServiceError('E_NOT_A_BOT', 'error.E_NOT_A_BOT', { playerId: botId }, 404);
    }
    await this.repo.deleteMembership(roomId, botId);
    await this.repo.deleteBotGuest(botId);
    await this.clearReadiness(roomId);
    await this.repo.updateRoom(roomId, { status: room.status });
    this.broadcastRoom(roomId);
    return this.view(roomId, playerId);
  }

  async joinByCode(playerId: string, code: string): Promise<RoomView> {
    const room = await this.repo.findRoomByCode(code.trim().toUpperCase());
    if (!room) throw new ServiceError('E_ROOM_NOT_FOUND', 'error.E_ROOM_NOT_FOUND', { code }, 404);
    return this.join(playerId, room.id);
  }

  async join(playerId: string, roomId: string): Promise<RoomView> {
    return this.withRoomLock(roomId, () => this.joinLocked(playerId, roomId));
  }

  private async joinLocked(playerId: string, roomId: string): Promise<RoomView> {
    const room = await this.requireRoom(roomId);
    const existing = await this.repo.findMembership(roomId, playerId);
    if (existing) {
      await this.markConnected(roomId, playerId, null);
      // 重新進入也算：先前逾時的 leave 之後才到，要能判出它已過期。
      this.bumpEntryEpoch(roomId, playerId);
      return this.view(roomId, playerId);
    }
    if (room.status !== 'lobby') {
      throw new ServiceError('E_ROOM_CLOSED', 'error.E_ROOM_STARTED', { status: room.status }, 409);
    }
    const memberships = await this.repo.listMemberships(roomId);
    if (memberships.length >= room.capacity) {
      throw new ServiceError('E_ROOM_FULL', 'error.E_ROOM_FULL', { capacity: room.capacity }, 409);
    }
    const takenSeats = new Set(memberships.map((membership) => membership.seat));
    const takenColors = new Set(memberships.map((membership) => membership.color));
    let seat = 0;
    while (takenSeats.has(seat)) seat += 1;
    const color =
      PLAYER_COLORS.find((candidate) => !takenColors.has(candidate)) ?? PLAYER_COLORS[0]!;
    const now = new Date().toISOString();
    await this.repo.insertMembership({
      room_id: roomId,
      player_id: playerId,
      seat,
      color,
      ready: 0,
      connected: 1,
      withdrawn: 0,
      joined_at: now,
      last_seen_at: now,
      disconnected_at: null,
      connection_id: null,
    });
    await this.repo.updateRoom(roomId, { status: room.status });
    this.bumpEntryEpoch(roomId, playerId);
    return this.view(roomId, playerId);
  }

  async leave(playerId: string, roomId: string, entryEpoch?: number): Promise<LeaveRoomResult> {
    return this.withRoomLock(roomId, () => this.leaveLocked(playerId, roomId, entryEpoch));
  }

  private async leaveLocked(playerId: string, roomId: string, entryEpoch?: number): Promise<LeaveRoomResult> {
    const room = await this.requireRoom(roomId);
    const membership = await this.repo.findMembership(roomId, playerId);
    if (!membership) return { left: true, hostTransferredTo: null };

    // 同一身分在這個房間仍有 live 訂閱連線：這是遲到或重複的離開（例如 client 逾時後
    // 才執行的請求，而玩家已經重新進入），或同一人另一個分頁還在房內。不做任何變更。
    // 刻意離開的 client 會先取消訂閱並等 `unsubscribed`，到這裡時已沒有連線。
    // register／unregister 與這裡共用 room lock，檢查之後不會有連線插隊。
    if (this.runtimes.get(roomId)?.connections.has(playerId)) {
      return { left: false, hostTransferredTo: null, reason: 'present' };
    }
    // 沒有連線，但這個身分在請求所依據的世代之後又進入過房間（例如 HTTP join 之後、
    // socket 訂閱之前）：請求已過期。沒帶世代的呼叫者（純 HTTP、舊 client）不受影響。
    if (entryEpoch !== undefined && this.entryEpochOf(roomId, playerId) > entryEpoch) {
      return { left: false, hostTransferredTo: null, reason: 'stale' };
    }

    if (room.status === 'lobby') {
      await this.repo.deleteMembership(roomId, playerId);
      const remaining = await this.repo.listMembers(roomId);
      // 只剩 Bot 的大廳沒有人能開局或管理，與空大廳一樣關閉。
      if (humanMembers(remaining).length === 0) {
        await this.repo.deleteRoom(roomId);
        this.runtimes.delete(roomId);
        return { left: true, hostTransferredTo: null };
      }
      let transferred: string | null = null;
      if (room.host_id === playerId) transferred = await this.transferHostLocked(roomId);
      await this.cancelPendingProposals(roomId);
      this.broadcastRoom(roomId);
      return { left: true, hostTransferredTo: transferred };
    }

    // A seat in a running or saved game is never removed by leaving.
    await this.markDisconnected(roomId, playerId, 'leave');
    await this.clearResumeReady(room, playerId);
    let transferred: string | null = null;
    if (room.host_id === playerId) transferred = await this.transferHostLocked(roomId);
    await this.cancelPendingProposals(roomId);
    this.broadcastRoom(roomId);
    return { left: true, hostTransferredTo: transferred };
  }

  async closeRoom(playerId: string, roomId: string): Promise<{ closed: true }> {
    return this.withRoomLock(roomId, () => this.closeRoomLocked(playerId, roomId));
  }

  private async closeRoomLocked(playerId: string, roomId: string): Promise<{ closed: true }> {
    const room = await this.requireRoom(roomId);
    if (room.host_id !== playerId) {
      throw new ServiceError('E_NOT_HOST', 'error.E_NOT_HOST', {}, 403);
    }
    if (room.status !== 'lobby') {
      throw new ServiceError('E_ROOM_STARTED', 'error.E_ROOM_STARTED', {}, 409);
    }
    await this.repo.deleteRoom(roomId);
    this.runtimes.delete(roomId);
    return { closed: true };
  }

  async setColor(playerId: string, roomId: string, color: string): Promise<RoomView> {
    return this.withRoomLock(roomId, () => this.setColorLocked(playerId, roomId, color));
  }

  private async setColorLocked(playerId: string, roomId: string, color: string): Promise<RoomView> {
    const room = await this.requireRoom(roomId);
    if (room.status !== 'lobby') {
      throw new ServiceError('E_ROOM_STARTED', 'error.E_ROOM_STARTED', {}, 409);
    }
    if (!PLAYER_COLORS.includes(color as PlayerColor)) {
      throw new ServiceError('E_INVALID_COLOR', 'error.E_INVALID_COLOR', { color });
    }
    const memberships = await this.repo.listMemberships(roomId);
    if (memberships.some((member) => member.color === color && member.player_id !== playerId)) {
      throw new ServiceError('E_COLOR_TAKEN', 'error.E_COLOR_TAKEN', { color }, 409);
    }
    await this.repo.updateMembership(roomId, playerId, { color });
    await this.clearReadiness(roomId);
    return this.view(roomId, playerId);
  }

  /**
   * 回來的連線讓它沒參與的結束對局投票失效（§4.6；全桌暫停中與已退出者回來除外，由呼叫端判斷）；
   * 回傳取消了幾筆。全桌暫停提案不受影響：
   * 它要所有真人同意，缺席者正是要回來才能表態，重連若取消它，有人離線時就永遠無法成立（§4.8）。
   */
  async invalidateGameVotes(gameId: string): Promise<number> {
    return this.repo.cancelOpenGameProposalsOfKind(gameId, 'abandon');
  }

  /**
   * 暫停中的對局：「準備繼續」代表人在牌桌上且準備好，離線就收回（§4.8）。否則離線前已準備的人
   * 回來時，全員都已連線又都已準備，卻沒有任何請求會觸發恢復。回傳是否收回了準備。
   */
  private async clearResumeReady(room: RoomRow, playerId: string): Promise<boolean> {
    if (room.status !== 'suspended' || !room.game_id) return false;
    const rows = await this.repo.listGameReady(room.game_id);
    if (!rows.some((row) => row.player_id === playerId && row.ready === 1)) return false;
    await this.repo.setGameReady(room.game_id, playerId, false);
    return true;
  }

  async setReady(playerId: string, roomId: string, ready: boolean): Promise<RoomView> {
    return this.withRoomLock(roomId, () => this.setReadyLocked(playerId, roomId, ready));
  }

  private async setReadyLocked(playerId: string, roomId: string, ready: boolean): Promise<RoomView> {
    const room = await this.requireRoom(roomId);
    if (room.status !== 'lobby') {
      throw new ServiceError('E_ROOM_STARTED', 'error.E_ROOM_STARTED', {}, 409);
    }
    await this.repo.updateMembership(roomId, playerId, { ready: ready ? 1 : 0 });
    this.broadcastRoom(roomId);
    return this.view(roomId, playerId);
  }

  async updateSettings(
    playerId: string,
    roomId: string,
    input: {
      capacity?: number;
      profileId?: string;
      ruleset?: RulesetRequest;
      setupMode?: SetupMode;
      orderMode?: GameOrderMode;
      policy?: Partial<RoomPolicy>;
    },
  ): Promise<RoomView> {
    return this.withRoomLock(roomId, () => this.updateSettingsLocked(playerId, roomId, input));
  }

  private async updateSettingsLocked(
    playerId: string,
    roomId: string,
    input: {
      capacity?: number;
      profileId?: string;
      ruleset?: RulesetRequest;
      setupMode?: SetupMode;
      orderMode?: GameOrderMode;
      policy?: Partial<RoomPolicy>;
    },
  ): Promise<RoomView> {
    const room = await this.requireRoom(roomId);
    if (room.host_id !== playerId) {
      throw new ServiceError('E_NOT_HOST', 'error.E_NOT_HOST', {}, 403);
    }
    if (room.status !== 'lobby') {
      throw new ServiceError('E_ROOM_STARTED', 'error.E_ROOM_STARTED', {}, 409);
    }
    const setupMode = input.setupMode ?? (room.setup_mode as SetupMode);
    const orderMode =
      input.orderMode === undefined
        ? parseOrderMode(room.order_mode)
        : parseOrderMode(input.orderMode);
    if (!orderMode) {
      throw new ServiceError('E_INVALID_ORDER_MODE', 'error.E_INVALID_ORDER_MODE', {
        reason: 'orderMode',
      });
    }
    const capacity = input.capacity ?? room.capacity;
    if (capacity > this.deps.config.limits.roomCapacityMax) {
      throw new ServiceError('E_ROOM_CAPACITY', 'error.E_ROOM_CAPACITY', {
        max: this.deps.config.limits.roomCapacityMax,
      });
    }
    const profileId = resolveRoomProfile({
      ...(input.ruleset ? { ruleset: input.ruleset } : { profileId: input.profileId ?? room.profile_id }),
      ...(input.ruleset && input.profileId !== undefined ? { profileId: input.profileId } : {}),
      capacity,
      setupMode,
    });
    const memberships = await this.repo.listMembers(roomId);
    if (capacity < memberships.length) {
      throw new ServiceError('E_CAPACITY_BELOW_SEATED', 'error.E_CAPACITY_BELOW_SEATED', {
        seated: memberships.length,
      });
    }
    if (memberships.some(isBotMember) && !botsSupported(requireProfile(profileId))) {
      throw new ServiceError('E_INVALID_BOT', 'error.E_INVALID_BOT', { reason: 'profile', profileId });
    }
    const seatedLevel = unsupportedBotLevel(requireProfile(profileId), memberships);
    if (seatedLevel) {
      throw new ServiceError('E_INVALID_BOT', 'error.E_INVALID_BOT', { reason: 'profileLevel', level: seatedLevel, profileId });
    }
    let policy = this.policyOf(room);
    if (input.policy) {
      const check = validatePolicy(input.policy, this.deps.config.policyBounds, policy);
      if (!check.ok) {
        throw new ServiceError('E_INVALID_POLICY', 'error.E_INVALID_POLICY', { reason: check.reason });
      }
      policy = check.policy;
    }
    // Keep every intermediate state valid without a shared DB transaction:
    // compacted seats still fit the old capacity, readiness is cleared before
    // the new settings become visible, and the room lock blocks concurrent
    // joins/starts.
    if (capacity !== room.capacity) await this.compactSeats(roomId);
    await this.clearReadiness(roomId);
    await this.repo.updateRoom(roomId, {
      profile_id: profileId,
      setup_mode: setupMode,
      order_mode: orderMode,
      capacity,
      policy_json: JSON.stringify(policy),
      policy_revision: room.policy_revision + 1,
    });
    this.broadcastRoom(roomId);
    return this.view(roomId, playerId);
  }

  /**
   * Before start the host applies a policy directly; after start the change is
   * a proposal requiring every original seated player's consent (§5.8).
   */
  async setPolicy(playerId: string, roomId: string, policy: Partial<RoomPolicy>): Promise<RoomView> {
    return this.withRoomLock(roomId, () => this.setPolicyLocked(playerId, roomId, policy));
  }

  private async setPolicyLocked(
    playerId: string,
    roomId: string,
    policy: Partial<RoomPolicy>,
  ): Promise<RoomView> {
    const room = await this.requireRoom(roomId);
    if (room.host_id !== playerId) {
      throw new ServiceError('E_NOT_HOST', 'error.E_NOT_HOST', {}, 403);
    }
    const check = validatePolicy(policy, this.deps.config.policyBounds, this.policyOf(room));
    if (!check.ok) {
      throw new ServiceError('E_INVALID_POLICY', 'error.E_INVALID_POLICY', { reason: check.reason });
    }
    if (room.status === 'lobby') {
      await this.repo.updateRoom(roomId, {
        policy_json: JSON.stringify(check.policy),
        policy_revision: room.policy_revision + 1,
      });
      await this.clearReadiness(roomId);
      this.broadcastRoom(roomId);
      return this.view(roomId, playerId);
    }

    await this.repo.cancelOpenProposals(roomId);
    const proposalId = newId('policy');
    await this.repo.insertPolicyProposal({
      id: proposalId,
      room_id: roomId,
      base_revision: room.policy_revision,
      before_json: JSON.stringify(this.policyOf(room)),
      after_json: JSON.stringify(check.policy),
      proposed_by: playerId,
      status: 'open',
      created_at: new Date().toISOString(),
    });
    await this.repo.insertPolicyConsent(proposalId, playerId);
    await this.tryApplyPolicy(roomId, proposalId);
    this.broadcastRoom(roomId);
    return this.view(roomId, playerId);
  }

  async consentPolicy(
    playerId: string,
    roomId: string,
    proposalId: string,
    approve: boolean,
  ): Promise<RoomView> {
    return this.withRoomLock(roomId, () =>
      this.consentPolicyLocked(playerId, roomId, proposalId, approve),
    );
  }

  private async consentPolicyLocked(
    playerId: string,
    roomId: string,
    proposalId: string,
    approve: boolean,
  ): Promise<RoomView> {
    const room = await this.requireRoom(roomId);
    const proposal = await this.repo.findOpenProposal(roomId);
    if (!proposal || proposal.id !== proposalId) {
      throw new ServiceError('E_NO_PROPOSAL', 'error.E_NO_PROPOSAL', { proposalId }, 404);
    }
    await this.requireMembership(roomId, playerId);
    if (!approve) {
      await this.repo.updateProposalStatus(proposalId, 'rejected');
      this.broadcastRoom(roomId);
      return this.view(roomId, playerId);
    }
    await this.repo.insertPolicyConsent(proposalId, playerId);
    await this.tryApplyPolicy(roomId, proposalId);
    void room;
    this.broadcastRoom(roomId);
    return this.view(roomId, playerId);
  }

  /** Applies the proposal once every seated player has consented. */
  private async tryApplyPolicy(roomId: string, proposalId: string): Promise<void> {
    const proposal = await this.repo.findOpenProposal(roomId);
    if (!proposal || proposal.id !== proposalId) return;
    // Bot 席位不投票（SPEC §5.8）。
    const voters = humanMembers(await this.repo.listMembers(roomId));
    const consents = new Set(await this.repo.listPolicyConsents(proposalId));
    const everyone = voters.every((membership) => consents.has(membership.player_id));
    if (!everyone) return;
    const room = await this.requireRoom(roomId);
    if (room.policy_revision !== proposal.base_revision) {
      await this.repo.updateProposalStatus(proposalId, 'cancelled');
      return;
    }
    await this.repo.transaction(async () => {
      await this.repo.updateRoom(roomId, {
        policy_json: proposal.after_json,
        policy_revision: room.policy_revision + 1,
      });
      await this.repo.updateProposalStatus(proposalId, 'applied');
    });
  }

  async cancelPendingProposals(roomId: string): Promise<void> {
    await this.repo.cancelOpenProposals(roomId);
  }

  private async clearReadiness(roomId: string): Promise<void> {
    // Bot 永遠就緒，只清除真人的確認。
    for (const membership of humanMembers(await this.repo.listMembers(roomId))) {
      if (membership.ready === 1) {
        await this.repo.updateMembership(roomId, membership.player_id, { ready: 0 });
      }
    }
  }

  /** Renumbers lobby seats to 0..n-1 while preserving their current order. */
  private async compactSeats(roomId: string): Promise<void> {
    const memberships = (await this.repo.listMemberships(roomId)).sort(
      (a, b) => a.seat - b.seat,
    );
    for (const [seat, membership] of memberships.entries()) {
      if (membership.seat !== seat) {
        await this.repo.updateMembership(roomId, membership.player_id, { seat });
      }
    }
  }

  async start(playerId: string, roomId: string): Promise<{ gameId: string }> {
    return this.withRoomLock(roomId, () => this.startLocked(playerId, roomId));
  }

  private async startLocked(playerId: string, roomId: string): Promise<{ gameId: string }> {
    const room = await this.requireRoom(roomId);
    if (room.host_id !== playerId) {
      throw new ServiceError('E_NOT_HOST', 'error.E_NOT_HOST', {}, 403);
    }
    if (room.status !== 'lobby') {
      throw new ServiceError('E_ROOM_STARTED', 'error.E_ROOM_STARTED', { status: room.status }, 409);
    }
    const memberships = await this.repo.listMembers(roomId);
    const blockers = this.startBlockers(
      room,
      memberships.map((membership) => ({
        ...this.memberView(room, membership, null),
        nickname: membership.player_id,
      })),
    );
    if (blockers.length > 0) {
      throw new ServiceError('E_START_BLOCKED', 'error.E_START_BLOCKED', { blockers }, 409);
    }
    const gameId = await this.deps.onRoomStarted(room, memberships.map((m) => m.player_id));
    await this.repo.updateRoom(roomId, { status: 'playing', game_id: gameId });
    this.broadcastRoom(roomId);
    this.deps.onGameStarted?.(roomId, gameId);
    return { gameId };
  }

  // -- housekeeping --------------------------------------------------------

  /**
   * Removes abandoned pre-game lobbies only. A running, suspended, interrupted
   * or terminal game is never reaped as a stale lobby (§4.8), and a lobby with
   * a live socket is left alone regardless of its age.
   */
  async sweepStaleLobbies(now: Date = new Date()): Promise<string[]> {
    const ttlMs = this.deps.config.limits.roomIdleTtlMinutes * 60_000;
    const removed: string[] = [];
    for (const room of await this.repo.listAllRooms()) {
      if (room.status !== 'lobby') continue;
      // Presence is decided by live sockets, not by the durable flag, so a
      // lobby whose members never opened a socket can still be reclaimed.
      if ((this.runtimes.get(room.id)?.connections.size ?? 0) > 0) continue;
      const memberships = await this.repo.listMemberships(room.id);
      const idleMs = now.getTime() - Date.parse(room.updated_at);
      if (memberships.length > 0 && idleMs <= ttlMs) continue;
      await this.repo.deleteRoom(room.id);
      this.runtimes.delete(room.id);
      removed.push(room.id);
    }
    // 回收已沒有任何席位的 Bot guest（例如房間刪除前的舊資料）。
    await this.repo.deleteOrphanBotGuests(new Date(now.getTime() - ORPHAN_BOT_GUEST_AGE_MS).toISOString());
    return removed;
  }

  // -- presence ------------------------------------------------------------

  /**
   * 連線登記與離開同一把 room lock（`leave` 也在其中），讓「leave 確認沒有連線後、
   * 變更前」不會被新連線插隊。注意鎖不可重入：鎖內的方法不得再呼叫它。
   */
  async registerConnection(connection: Connection): Promise<void> {
    const roomId = connection.roomId;
    if (!roomId) return;
    return this.withRoomLock(roomId, () => this.registerConnectionLocked(connection, roomId));
  }

  /** 通知同房同一玩家的其他 live 連線：控制權已被較新連線或 reclaim 接手（§8.4）。 */
  private notifySupersededLocked(set: Set<Connection>, controllingId: string, roomId: string): void {
    for (const other of set) {
      if (other.id !== controllingId) {
        other.send({ type: 'superseded', payload: { roomId } });
      }
    }
  }

  private async registerConnectionLocked(connection: Connection, roomId: string): Promise<void> {
    // 呼叫端（ws.ts）在鎖外檢查過成員資格；等鎖的期間房間可能已被關閉或成員已離開，
    // 所以在鎖內重新驗證，否則會留下沒人清理的 runtime 連線。
    await this.requireRoom(roomId);
    await this.requireMembership(roomId, connection.playerId);
    const runtime = this.runtime(roomId);
    const set = runtime.connections.get(connection.playerId) ?? new Set<Connection>();
    // 已在此房間登記的既有 socket 重新送出 subscribe（例如大廳開局後 gameId 改變），
    // 不得搶奪目前控制權或把其他分頁標成 superseded；只有新連線或明確 reclaim 才接手控制權。
    const alreadyRegistered = set.has(connection);
    set.add(connection);
    runtime.connections.set(connection.playerId, set);
    if (!alreadyRegistered) {
      runtime.controllingConnections.set(connection.playerId, connection.id);
    }
    this.bumpEntryEpoch(roomId, connection.playerId);
    const timer = runtime.hostTransferTimers.get(connection.playerId);
    if (timer) {
      clearTimeout(timer);
      runtime.hostTransferTimers.delete(connection.playerId);
    }
    await this.markConnected(roomId, connection.playerId, alreadyRegistered ? null : connection.id);
    if (!alreadyRegistered) {
      this.notifySupersededLocked(set, connection.id, roomId);
    }
    // A returning connection invalidates a vote it did not participate in. 必須
    // 先標記為已連線再取消：反過來的話，取消與標記之間成立的新提案仍把這位玩家
    // 當成缺席，之後就不會再被取消。tryApplyAbandon 在提交時重讀 membership 重查資格。
    // 已退出的席位回來不改變缺席條件，因此不取消投票；退出只能明確撤回。全桌暫停時
    // 離線者本來就不算缺席、也仍是投票者，回來同樣不改變任何資格，不取消（§4.8）。
    const room = await this.repo.findRoom(roomId);
    if (room?.game_id && room.status !== 'suspended') {
      const returning = await this.repo.findMembership(roomId, connection.playerId);
      // 是否廣播取決於這次 UPDATE 真的取消了幾筆，而不是事先讀到什麼：先讀後取消
      // 之間若有新提案成立又被取消，其他客戶端仍需要知道它消失了。
      if (returning?.withdrawn !== 1 && (await this.invalidateGameVotes(room.game_id)) > 0) {
        this.broadcastRoom(roomId);
      }
    }
    this.broadcastPresence(roomId);
    this.deps.onConnectionRegistered?.(roomId, connection.playerId);
  }

  /** 由既有或重新連線的 socket 取回該席位在房間的控制權，並通知其餘 live 連線已失效。 */
  async reclaimConnection(connection: Connection): Promise<void> {
    const roomId = connection.roomId;
    if (!roomId) return;
    return this.withRoomLock(roomId, () => this.reclaimConnectionLocked(connection, roomId));
  }

  private async reclaimConnectionLocked(connection: Connection, roomId: string): Promise<void> {
    await this.requireRoom(roomId);
    await this.requireMembership(roomId, connection.playerId);
    const runtime = this.runtime(roomId);
    const existing = runtime.connections.get(connection.playerId);
    if (!existing?.has(connection)) {
      await this.registerConnectionLocked(connection, roomId);
      return;
    }
    runtime.controllingConnections.set(connection.playerId, connection.id);
    await this.markConnected(roomId, connection.playerId, connection.id);
    this.notifySupersededLocked(existing, connection.id, roomId);
  }

  async unregisterConnection(connection: Connection): Promise<void> {
    const roomId = connection.roomId;
    if (!roomId) return;
    return this.withRoomLock(roomId, () => this.unregisterConnectionLocked(connection, roomId));
  }

  private async unregisterConnectionLocked(connection: Connection, roomId: string): Promise<void> {
    const runtime = this.runtimes.get(roomId);
    if (!runtime) return;
    const set = runtime.connections.get(connection.playerId);
    if (set) {
      set.delete(connection);
      if (set.size === 0) runtime.connections.delete(connection.playerId);
    }
    if (runtime.controllingConnections.get(connection.playerId) === connection.id) {
      runtime.controllingConnections.delete(connection.playerId);
    }
    if (runtime.connections.has(connection.playerId)) return;

    const room = await this.repo.findRoom(roomId);
    if (!room) return;
    await this.markDisconnected(roomId, connection.playerId, 'transport');
    const unready = await this.clearResumeReady(room, connection.playerId);
    this.broadcastPresence(roomId);
    // presence 不含 pendingAbandon 與 resumeReady；有 open 提案或收回了準備時推送完整檢視。
    if (unready || (room.game_id && (await this.repo.findOpenGameProposal(room.game_id, 'abandon')))) {
      this.broadcastRoom(roomId);
    }

    // After the grace period an unexpectedly disconnected host loses the role.
    if (room.host_id === connection.playerId && room.status !== 'lobby') {
      const graceMs = this.policyOf(room).disconnectGraceSeconds * 1000;
      const timer = setTimeout(() => {
        void this.expireHostGrace(roomId, connection.playerId).catch(() => undefined);
      }, graceMs);
      timer.unref?.();
      runtime.hostTransferTimers.set(connection.playerId, timer);
    }
  }

  /** 寬限期結束：與連線登記、離開同一把 room lock，鎖內重新檢查才決定要不要移轉。 */
  private async expireHostGrace(roomId: string, playerId: string): Promise<void> {
    return this.withRoomLock(roomId, () => this.expireHostGraceLocked(roomId, playerId));
  }

  private async expireHostGraceLocked(roomId: string, playerId: string): Promise<void> {
    const runtime = this.runtimes.get(roomId);
    runtime?.hostTransferTimers.delete(playerId);
    const room = await this.repo.findRoom(roomId);
    if (!room || room.host_id !== playerId) return;
    // 計時器觸發到取得鎖之間，房主可能已經重連：以鎖內的現況為準。
    if (runtime?.connections.has(playerId)) return;
    const membership = await this.repo.findMembership(roomId, playerId);
    if (membership?.connected === 1) return;
    await this.transferHostLocked(roomId);
    this.broadcastRoom(roomId);
  }

  private async markConnected(roomId: string, playerId: string, connectionId: string | null): Promise<void> {
    const membership = await this.repo.findMembership(roomId, playerId);
    if (!membership) return;
    await this.repo.updateMembership(roomId, playerId, {
      connected: 1,
      disconnected_at: null,
      last_seen_at: new Date().toISOString(),
      ...(connectionId ? { connection_id: connectionId } : {}),
    });
  }

  private async markDisconnected(roomId: string, playerId: string, reason: string): Promise<void> {
    void reason;
    await this.repo.updateMembership(roomId, playerId, {
      connected: 0,
      disconnected_at: new Date().toISOString(),
      last_seen_at: new Date().toISOString(),
      connection_id: null,
    });
  }

  /** Transfers administration to the earliest-joined connected member. */
  async transferHost(roomId: string): Promise<string | null> {
    return this.withRoomLock(roomId, () => this.transferHostLocked(roomId));
  }

  /** 呼叫端必須已持有該房的 room lock（鎖不可重入）。 */
  private async transferHostLocked(roomId: string): Promise<string | null> {
    // Bot 不能成為房主。
    const memberships = humanMembers(await this.repo.listMembers(roomId));
    const candidates = memberships
      .filter((membership) => membership.connected === 1)
      .sort((a, b) => a.joined_at.localeCompare(b.joined_at) || a.seat - b.seat);
    const successor = candidates[0];
    if (!successor) return null;
    await this.repo.updateRoom(roomId, { host_id: successor.player_id });
    await this.cancelPendingProposals(roomId);
    return successor.player_id;
  }

  /** Elects a host when members return and no connected host exists. */
  async ensureHost(roomId: string): Promise<string | null> {
    return this.withRoomLock(roomId, async () => {
      const room = await this.repo.findRoom(roomId);
      if (!room) return null;
      const memberships = await this.repo.listMemberships(roomId);
      const hostPresent = memberships.some((membership) => membership.player_id === room.host_id);
      if (hostPresent) return room.host_id;
      return this.transferHostLocked(roomId);
    });
  }

  controllingConnectionOf(roomId: string, playerId: string): string | null {
    return this.runtimes.get(roomId)?.controllingConnections.get(playerId) ?? null;
  }

  async seatControl(roomId: string, playerId: string, connectionId: string): Promise<boolean> {
    const active = this.controllingConnectionOf(roomId, playerId);
    if (active) return active === connectionId;
    const membership = await this.repo.findMembership(roomId, playerId);
    if (!membership) return false;
    if (!membership.connection_id) {
      await this.repo.updateMembership(roomId, playerId, { connection_id: connectionId });
      return true;
    }
    return membership.connection_id === connectionId;
  }

  async claimSeatControl(roomId: string, playerId: string, connectionId: string): Promise<void> {
    await this.repo.updateMembership(roomId, playerId, { connection_id: connectionId });
  }

  // -- fan-out -------------------------------------------------------------

  broadcastRoom(roomId: string): void {
    const runtime = this.runtimes.get(roomId);
    if (!runtime) return;
    for (const [playerId, set] of runtime.connections) {
      for (const connection of set) {
        void this.view(roomId, playerId)
          .then((view) => connection.send({ type: 'room', payload: view }))
          .catch(() => undefined);
      }
    }
  }

  broadcastPresence(roomId: string): void {
    const runtime = this.runtimes.get(roomId);
    if (!runtime) return;
    for (const [playerId, set] of runtime.connections) {
      void this.view(roomId, playerId)
        .then((view) => {
          const message: ServerMessage = { type: 'presence', payload: { roomId, members: view.members } };
          for (const connection of set) connection.send(message);
        })
        .catch(() => undefined);
    }
  }

  broadcastToRoom(roomId: string, message: ServerMessage, exceptPlayerId?: string): void {
    const runtime = this.runtimes.get(roomId);
    if (!runtime) return;
    for (const [playerId, set] of runtime.connections) {
      if (exceptPlayerId && playerId === exceptPlayerId) continue;
      for (const connection of set) connection.send(message);
    }
  }

  sendTo(playerId: string, message: ServerMessage, roomId?: string): void {
    if (roomId) {
      const runtime = this.runtimes.get(roomId);
      for (const connection of runtime?.connections.get(playerId) ?? []) connection.send(message);
      return;
    }
    for (const runtime of this.runtimes.values()) {
      for (const connection of runtime.connections.get(playerId) ?? []) connection.send(message);
    }
  }

  connectionIdsFor(playerId: string, roomId: string): string[] {
    const runtime = this.runtimes.get(roomId);
    return [...(runtime?.connections.get(playerId) ?? [])].map((connection) => connection.id);
  }

  /** 房內是否有任何 live socket；Bot 沒有 socket，所以這代表有真人在線。 */
  hasLiveConnection(roomId: string): boolean {
    return (this.runtimes.get(roomId)?.connections.size ?? 0) > 0;
  }

  connectionsInRoom(roomId: string): Connection[] {
    const runtime = this.runtimes.get(roomId);
    if (!runtime) return [];
    return [...runtime.connections.values()].flatMap((set) => [...set]);
  }
}
