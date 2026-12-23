// Historical Scoring Database & Persistence Layer for Hollowhearth ("hollowhearth-db").
// Supports:
//   1. Google Cloud Firestore named database (default databaseId: "hollowhearth-db") on Cloud Run
//   2. PostgreSQL / Cloud SQL (when DATABASE_URL or PGHOST is set, database: "hollowhearth-db")
//   3. Local JSON file / in-memory fallback for zero-config local dev & automated tests
//
// Stored domains:
//   - Historical match scoring & redacted replayable seed archive
//   - Explorer career profiles (casual chronicle, no competitive leaderboards)
//   - Bestiary & world discovery codex (biomes, monsters, locations, boss parts encountered)
//   - Live balance & designer telemetry (win rates, character rates, boss part lethality)

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Firestore } from '@google-cloud/firestore';
import { Pool } from 'pg';
import type { GameOutcome, GameState, GameSummary } from '@hollowhearth/engine';

export interface StoredPlayerScore {
  id: string;
  name: string;
  characterId: string;
  isBot: boolean;
  eliminated: boolean;
  wasTraitor: boolean;
  wasWizard: boolean;
  stats: {
    damageDealt: number;
    damageTaken: number;
    buildingsBuilt: number;
    arcsEarned: number;
    cardsPlayed: number;
    itemsUsed: number;
    turnsTaken: number;
  };
}

export interface RedactedReplayEntry {
  round: number;
  type: string;
  message: string;
}

export interface MatchRecord {
  matchId: string;
  seed: string;
  playedAt: string;
  playerCount: number;
  outcome: GameOutcome;
  outcomeReason: string | null;
  roundsPlayed: number;
  hadTraitor: boolean;
  bossName: string;
  bossParts: { head: string; body: string; weapon: string };
  bossSpawned: boolean;
  mvpPlayerName: string | null;
  players: StoredPlayerScore[];
  /** Section 18 safe replay log: never reveals unrevealed boss weakness schedule or private traitor peeks. */
  replayHighlights: RedactedReplayEntry[];
}

export interface ExplorerProfile {
  key: string;
  displayName: string;
  matchesPlayed: number;
  explorersWins: number;
  traitorWins: number;
  mvhAwards: number;
  wizardUnlocks: number;
  totalDamageDealt: number;
  totalDamageTaken: number;
  totalBuildingsBuilt: number;
  totalArcsEarned: number;
  totalCardsPlayed: number;
  totalItemsUsed: number;
  totalTurnsTaken: number;
  bestDamageInMatch: number;
  characterPicks: Record<string, number>;
  favoriteCharacterId: string | null;
  lastPlayedAt: string;
}

export interface BestiaryDiscovery {
  id: string;
  category: 'biome' | 'monster' | 'location' | 'boss_part';
  encounters: number;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface BalanceTelemetry {
  totalMatches: number;
  outcomes: Record<GameOutcome, number>;
  avgRounds: number;
  traitorMatchRate: number;
  characterStats: Array<{
    characterId: string;
    picks: number;
    wins: number;
    winRate: number;
    avgDamage: number;
  }>;
  bossPartStats: Array<{
    partId: string;
    appearances: number;
    explorerWinRate: number;
  }>;
}

interface LocalStoreSnapshot {
  matches: MatchRecord[];
  profiles: Record<string, ExplorerProfile>;
  discoveries: Record<string, BestiaryDiscovery>;
}

export interface DatabaseOptions {
  databaseName?: string;
  /** Force in-memory only (used in unit tests). */
  inMemoryOnly?: boolean;
  localFilePath?: string;
}

function normalizeExplorerKey(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 48) || 'explorer';
}

export function buildMatchRecordFromGame(
  state: GameState,
  summary: GameSummary,
  botPlayerIds: Set<string>
): { match: MatchRecord; discovered: Array<{ id: string; category: BestiaryDiscovery['category'] }> } {
  const nowIso = new Date().toISOString();
  const matchId = `match_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const mvpPlayer = summary.players.find((p) => p.id === summary.mvpPlayerId);

  const players: StoredPlayerScore[] = summary.players.map((p) => ({
    id: p.id,
    name: p.name,
    characterId: p.characterId,
    isBot: botPlayerIds.has(p.id),
    eliminated: p.eliminated,
    wasTraitor: p.wasTraitor,
    wasWizard: p.wasWizard,
    stats: {
      damageDealt: p.stats.damageDealt,
      damageTaken: p.stats.damageTaken,
      buildingsBuilt: p.stats.buildingsBuilt,
      arcsEarned: p.stats.arcsEarned,
      cardsPlayed: p.stats.cardsPlayed,
      itemsUsed: p.stats.itemsUsed,
      turnsTaken: p.stats.turnsTaken
    }
  }));

  // Safe redacted replay highlights (no private peeks, no boss unrevealed future weakness schedule)
  const highlightTypes = new Set([
    'game_started',
    'block_explored',
    'boss_spawned',
    'boss_half_health_shift',
    'boss_defeated',
    'traitor_discovered',
    'wizard_unlocked',
    'ability_unlocked',
    'player_eliminated',
    'building_placed',
    'campsite_upgraded',
    'game_over'
  ]);
  const replayHighlights: RedactedReplayEntry[] = state.log
    .filter((entry) => !entry.privateToPlayerId && highlightTypes.has(entry.type))
    .slice(0, 80)
    .map((entry) => ({
      round: entry.round,
      type: entry.type,
      message: entry.message
    }));

  const match: MatchRecord = {
    matchId,
    seed: state.seed,
    playedAt: nowIso,
    playerCount: summary.players.length,
    outcome: summary.outcome,
    outcomeReason: summary.outcomeReason,
    roundsPlayed: summary.roundsPlayed,
    hadTraitor: state.traitorPresent,
    bossName: state.boss.name,
    bossParts: {
      head: state.boss.headPartId,
      body: state.boss.bodyPartId,
      weapon: state.boss.weaponPartId
    },
    bossSpawned: state.boss.spawned,
    mvpPlayerName: mvpPlayer?.name ?? null,
    players,
    replayHighlights
  };

  // Collect explored biomes, locations, monsters, and boss parts for Bestiary Codex
  const discMap = new Map<string, BestiaryDiscovery['category']>();
  for (const t of Object.values(state.tiles)) {
    if (!t.explored) continue;
    discMap.set(`biome:${t.biome}`, 'biome');
    if (t.locationId) discMap.set(`location:${t.locationId}`, 'location');
  }
  for (const m of state.monsters) {
    if (!m.isFallen) discMap.set(`monster:${m.monsterId}`, 'monster');
  }
  for (const entry of state.log) {
    if (entry.type === 'monster_spawned' && typeof entry.data?.defId === 'string') {
      discMap.set(`monster:${entry.data.defId}`, 'monster');
    }
  }
  if (state.boss.spawned) {
    discMap.set(`boss_part:${state.boss.headPartId}`, 'boss_part');
    discMap.set(`boss_part:${state.boss.bodyPartId}`, 'boss_part');
    discMap.set(`boss_part:${state.boss.weaponPartId}`, 'boss_part');
  }

  const discovered = Array.from(discMap.entries()).map(([composite, category]) => ({
    id: composite.split(':')[1],
    category
  }));

  return { match, discovered };
}

export class HollowhearthDatabase {
  public readonly databaseName: string;
  public backend: 'firestore' | 'postgres' | 'local_json' | 'memory' = 'memory';

  private firestore: Firestore | null = null;
  private pgPool: Pool | null = null;
  private localFilePath: string | null = null;
  private store: LocalStoreSnapshot = { matches: [], profiles: {}, discoveries: {} };
  private initPromise: Promise<void>;

  constructor(options: DatabaseOptions = {}) {
    this.databaseName = options.databaseName ?? process.env.FIRESTORE_DATABASE_ID ?? process.env.PGDATABASE ?? 'hollowhearth-db';
    if (options.inMemoryOnly) {
      this.backend = 'memory';
      this.initPromise = Promise.resolve();
      return;
    }

    this.localFilePath = options.localFilePath ?? path.resolve(process.cwd(), 'data', `${this.databaseName}.json`);
    this.initPromise = this.initialize();
  }

  private async initialize(): Promise<void> {
    // 1. Check for PostgreSQL / Cloud SQL environment variables
    if (process.env.DATABASE_URL || process.env.PGHOST) {
      try {
        this.pgPool = new Pool({
          connectionString: process.env.DATABASE_URL,
          host: process.env.PGHOST,
          port: process.env.PGPORT ? Number(process.env.PGPORT) : 5432,
          user: process.env.PGUSER,
          password: process.env.PGPASSWORD,
          database: process.env.PGDATABASE || this.databaseName
        });
        await this.ensurePostgresSchema();
        this.backend = 'postgres';
        console.log(`[hollowhearth-db] Connected to PostgreSQL database "${this.databaseName}".`);
        return;
      } catch (err) {
        console.warn('[hollowhearth-db] PostgreSQL connection failed, trying Firestore / local fallback:', (err as Error).message);
        this.pgPool = null;
      }
    }

    // 2. Check for Google Cloud Firestore (Cloud Run / GCP ADC)
    const shouldTryFirestore = Boolean(
      process.env.FIRESTORE_DATABASE_ID ||
        process.env.K_SERVICE ||
        process.env.GOOGLE_CLOUD_PROJECT ||
        process.env.GCP_PROJECT
    );
    if (shouldTryFirestore) {
      try {
        const fsClient = new Firestore({
          databaseId: this.databaseName,
          ignoreUndefinedProperties: true
        });
        // Lightweight connectivity probe
        await fsClient.collection('matches').limit(1).get();
        this.firestore = fsClient;
        this.backend = 'firestore';
        console.log(`[hollowhearth-db] Connected to Cloud Firestore database "${this.databaseName}".`);
        return;
      } catch (err) {
        console.warn(`[hollowhearth-db] Firestore "${this.databaseName}" unavailable, falling back to local JSON:`, (err as Error).message);
        this.firestore = null;
      }
    }

    // 3. Local JSON file persistence fallback
    this.backend = 'local_json';
    this.loadLocalJson();
    console.log(`[hollowhearth-db] Using local JSON store at ${this.localFilePath}`);
  }

  private async ensurePostgresSchema(): Promise<void> {
    if (!this.pgPool) return;
    await this.pgPool.query(`
      CREATE TABLE IF NOT EXISTS matches (
        match_id TEXT PRIMARY KEY,
        seed TEXT NOT NULL,
        played_at TIMESTAMPTZ NOT NULL,
        player_count INT NOT NULL,
        outcome TEXT NOT NULL,
        rounds_played INT NOT NULL,
        had_traitor BOOLEAN NOT NULL,
        boss_name TEXT NOT NULL,
        mvp_player_name TEXT,
        payload JSONB NOT NULL
      );
      CREATE TABLE IF NOT EXISTS explorer_profiles (
        explorer_key TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        matches_played INT NOT NULL,
        payload JSONB NOT NULL,
        last_played_at TIMESTAMPTZ NOT NULL
      );
      CREATE TABLE IF NOT EXISTS bestiary_discoveries (
        discovery_key TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        encounters INT NOT NULL,
        first_seen_at TIMESTAMPTZ NOT NULL,
        last_seen_at TIMESTAMPTZ NOT NULL
      );
    `);
  }

  private loadLocalJson(): void {
    if (!this.localFilePath) return;
    try {
      if (fs.existsSync(this.localFilePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.localFilePath, 'utf8'));
        this.store = {
          matches: Array.isArray(parsed.matches) ? parsed.matches : [],
          profiles: parsed.profiles ?? {},
          discoveries: parsed.discoveries ?? {}
        };
      }
    } catch {
      this.store = { matches: [], profiles: {}, discoveries: {} };
    }
  }

  private saveLocalJson(): void {
    if (!this.localFilePath || this.backend !== 'local_json') return;
    try {
      fs.mkdirSync(path.dirname(this.localFilePath), { recursive: true });
      fs.writeFileSync(this.localFilePath, JSON.stringify(this.store, null, 2), 'utf8');
    } catch {
      // ignore disk write issues in read-only containers
    }
  }

  public async ready(): Promise<void> {
    await this.initPromise;
  }

  public async close(): Promise<void> {
    if (this.pgPool) {
      await this.pgPool.end();
      this.pgPool = null;
    }
    if (this.firestore) {
      await this.firestore.terminate();
      this.firestore = null;
    }
  }

  public async recordCompletedMatch(
    state: GameState,
    summary: GameSummary,
    botPlayerIds: Set<string>
  ): Promise<MatchRecord> {
    await this.ready();
    const { match, discovered } = buildMatchRecordFromGame(state, summary, botPlayerIds);

    // 1. Persist match record
    if (this.backend === 'firestore' && this.firestore) {
      await this.firestore.collection('matches').doc(match.matchId).set(match);
    } else if (this.backend === 'postgres' && this.pgPool) {
      await this.pgPool.query(
        `INSERT INTO matches (match_id, seed, played_at, player_count, outcome, rounds_played, had_traitor, boss_name, mvp_player_name, payload)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (match_id) DO NOTHING`,
        [
          match.matchId,
          match.seed,
          match.playedAt,
          match.playerCount,
          match.outcome,
          match.roundsPlayed,
          match.hadTraitor,
          match.bossName,
          match.mvpPlayerName,
          JSON.stringify(match)
        ]
      );
    } else {
      this.store.matches.unshift(match);
      if (this.store.matches.length > 250) this.store.matches.length = 250;
    }

    // 2. Update Explorer Career Profiles (skip bots so human career records stay authentic)
    for (const p of match.players) {
      if (p.isBot) continue;
      await this.upsertExplorerProfile(p, match);
    }

    // 3. Record Bestiary & Hollow Discoveries
    for (const item of discovered) {
      await this.upsertDiscovery(item.id, item.category, match.playedAt);
    }

    this.saveLocalJson();
    return match;
  }

  private async upsertExplorerProfile(p: StoredPlayerScore, match: MatchRecord): Promise<void> {
    const key = normalizeExplorerKey(p.name);
    const existing = await this.getExplorerProfileByKey(key);

    const profile: ExplorerProfile = existing ?? {
      key,
      displayName: p.name,
      matchesPlayed: 0,
      explorersWins: 0,
      traitorWins: 0,
      mvhAwards: 0,
      wizardUnlocks: 0,
      totalDamageDealt: 0,
      totalDamageTaken: 0,
      totalBuildingsBuilt: 0,
      totalArcsEarned: 0,
      totalCardsPlayed: 0,
      totalItemsUsed: 0,
      totalTurnsTaken: 0,
      bestDamageInMatch: 0,
      characterPicks: {},
      favoriteCharacterId: null,
      lastPlayedAt: match.playedAt
    };

    profile.displayName = p.name;
    profile.matchesPlayed += 1;
    if (match.outcome === 'explorers_win' && !p.wasTraitor) profile.explorersWins += 1;
    if (match.outcome === 'traitor_win' && p.wasTraitor) profile.traitorWins += 1;
    if (match.mvpPlayerName === p.name) profile.mvhAwards += 1;
    if (p.wasWizard) profile.wizardUnlocks += 1;
    profile.totalDamageDealt += p.stats.damageDealt;
    profile.totalDamageTaken += p.stats.damageTaken;
    profile.totalBuildingsBuilt += p.stats.buildingsBuilt;
    profile.totalArcsEarned += p.stats.arcsEarned;
    profile.totalCardsPlayed += p.stats.cardsPlayed;
    profile.totalItemsUsed += p.stats.itemsUsed;
    profile.totalTurnsTaken += p.stats.turnsTaken;
    if (p.stats.damageDealt > profile.bestDamageInMatch) {
      profile.bestDamageInMatch = p.stats.damageDealt;
    }
    profile.characterPicks[p.characterId] = (profile.characterPicks[p.characterId] ?? 0) + 1;
    let bestChar: string | null = null;
    let bestCount = -1;
    for (const [cid, cnt] of Object.entries(profile.characterPicks)) {
      if (cnt > bestCount) {
        bestCount = cnt;
        bestChar = cid;
      }
    }
    profile.favoriteCharacterId = bestChar;
    profile.lastPlayedAt = match.playedAt;

    if (this.backend === 'firestore' && this.firestore) {
      await this.firestore.collection('explorer_profiles').doc(key).set(profile);
    } else if (this.backend === 'postgres' && this.pgPool) {
      await this.pgPool.query(
        `INSERT INTO explorer_profiles (explorer_key, display_name, matches_played, payload, last_played_at)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (explorer_key) DO UPDATE SET
           display_name = EXCLUDED.display_name,
           matches_played = EXCLUDED.matches_played,
           payload = EXCLUDED.payload,
           last_played_at = EXCLUDED.last_played_at`,
        [key, profile.displayName, profile.matchesPlayed, JSON.stringify(profile), profile.lastPlayedAt]
      );
    } else {
      this.store.profiles[key] = profile;
    }
  }

  private async upsertDiscovery(
    id: string,
    category: BestiaryDiscovery['category'],
    timestamp: string
  ): Promise<void> {
    const compositeKey = `${category}__${id}`;
    if (this.backend === 'firestore' && this.firestore) {
      const ref = this.firestore.collection('bestiary_discoveries').doc(compositeKey);
      const snap = await ref.get();
      if (snap.exists) {
        const prev = snap.data() as BestiaryDiscovery;
        await ref.set({ ...prev, encounters: (prev.encounters ?? 0) + 1, lastSeenAt: timestamp });
      } else {
        await ref.set({ id, category, encounters: 1, firstSeenAt: timestamp, lastSeenAt: timestamp });
      }
    } else if (this.backend === 'postgres' && this.pgPool) {
      await this.pgPool.query(
        `INSERT INTO bestiary_discoveries (discovery_key, category, encounters, first_seen_at, last_seen_at)
         VALUES ($1,$2,1,$3,$3)
         ON CONFLICT (discovery_key) DO UPDATE SET
           encounters = bestiary_discoveries.encounters + 1,
           last_seen_at = EXCLUDED.last_seen_at`,
        [compositeKey, category, timestamp]
      );
    } else {
      const prev = this.store.discoveries[compositeKey];
      this.store.discoveries[compositeKey] = prev
        ? { ...prev, encounters: prev.encounters + 1, lastSeenAt: timestamp }
        : { id, category, encounters: 1, firstSeenAt: timestamp, lastSeenAt: timestamp };
    }
  }

  public async getRecentMatches(limit = 25): Promise<MatchRecord[]> {
    await this.ready();
    if (this.backend === 'firestore' && this.firestore) {
      const snap = await this.firestore.collection('matches').orderBy('playedAt', 'desc').limit(limit).get();
      return snap.docs.map((d) => d.data() as MatchRecord);
    }
    if (this.backend === 'postgres' && this.pgPool) {
      const res = await this.pgPool.query(
        `SELECT payload FROM matches ORDER BY played_at DESC LIMIT $1`,
        [limit]
      );
      return res.rows.map((r) => r.payload as MatchRecord);
    }
    return this.store.matches.slice(0, limit);
  }

  public async getMatchById(matchId: string): Promise<MatchRecord | null> {
    await this.ready();
    if (this.backend === 'firestore' && this.firestore) {
      const snap = await this.firestore.collection('matches').doc(matchId).get();
      return snap.exists ? (snap.data() as MatchRecord) : null;
    }
    if (this.backend === 'postgres' && this.pgPool) {
      const res = await this.pgPool.query(`SELECT payload FROM matches WHERE match_id = $1`, [matchId]);
      return res.rows[0] ? (res.rows[0].payload as MatchRecord) : null;
    }
    return this.store.matches.find((m) => m.matchId === matchId) ?? null;
  }

  public async getExplorerProfileByKey(key: string): Promise<ExplorerProfile | null> {
    await this.ready();
    const norm = normalizeExplorerKey(key);
    if (this.backend === 'firestore' && this.firestore) {
      const snap = await this.firestore.collection('explorer_profiles').doc(norm).get();
      return snap.exists ? (snap.data() as ExplorerProfile) : null;
    }
    if (this.backend === 'postgres' && this.pgPool) {
      const res = await this.pgPool.query(`SELECT payload FROM explorer_profiles WHERE explorer_key = $1`, [norm]);
      return res.rows[0] ? (res.rows[0].payload as ExplorerProfile) : null;
    }
    return this.store.profiles[norm] ?? null;
  }

  public async getExplorerProfiles(limit = 30): Promise<ExplorerProfile[]> {
    await this.ready();
    if (this.backend === 'firestore' && this.firestore) {
      const snap = await this.firestore
        .collection('explorer_profiles')
        .orderBy('lastPlayedAt', 'desc')
        .limit(limit)
        .get();
      return snap.docs.map((d) => d.data() as ExplorerProfile);
    }
    if (this.backend === 'postgres' && this.pgPool) {
      const res = await this.pgPool.query(
        `SELECT payload FROM explorer_profiles ORDER BY last_played_at DESC LIMIT $1`,
        [limit]
      );
      return res.rows.map((r) => r.payload as ExplorerProfile);
    }
    return Object.values(this.store.profiles)
      .sort((a, b) => b.lastPlayedAt.localeCompare(a.lastPlayedAt))
      .slice(0, limit);
  }

  public async getBestiaryDiscoveries(): Promise<BestiaryDiscovery[]> {
    await this.ready();
    if (this.backend === 'firestore' && this.firestore) {
      const snap = await this.firestore.collection('bestiary_discoveries').get();
      return snap.docs.map((d) => d.data() as BestiaryDiscovery);
    }
    if (this.backend === 'postgres' && this.pgPool) {
      const res = await this.pgPool.query(
        `SELECT discovery_key, category, encounters, first_seen_at, last_seen_at FROM bestiary_discoveries`
      );
      return res.rows.map((r) => ({
        id: String(r.discovery_key).split('__')[1] ?? r.discovery_key,
        category: r.category,
        encounters: Number(r.encounters),
        firstSeenAt: new Date(r.first_seen_at).toISOString(),
        lastSeenAt: new Date(r.last_seen_at).toISOString()
      }));
    }
    return Object.values(this.store.discoveries);
  }

  public async getBalanceTelemetry(): Promise<BalanceTelemetry> {
    const matches = await this.getRecentMatches(200);
    const outcomes: Record<GameOutcome, number> = {
      none: 0,
      explorers_win: 0,
      traitor_win: 0,
      monsters_win: 0
    };
    let totalRounds = 0;
    let traitorCount = 0;

    const charAgg = new Map<string, { picks: number; wins: number; dmg: number }>();
    const bossAgg = new Map<string, { appearances: number; explorerWins: number }>();

    for (const m of matches) {
      outcomes[m.outcome] = (outcomes[m.outcome] ?? 0) + 1;
      totalRounds += m.roundsPlayed;
      if (m.hadTraitor) traitorCount += 1;

      for (const p of m.players) {
        const cur = charAgg.get(p.characterId) ?? { picks: 0, wins: 0, dmg: 0 };
        cur.picks += 1;
        cur.dmg += p.stats.damageDealt;
        if ((m.outcome === 'explorers_win' && !p.wasTraitor) || (m.outcome === 'traitor_win' && p.wasTraitor)) {
          cur.wins += 1;
        }
        charAgg.set(p.characterId, cur);
      }

      for (const partId of [m.bossParts.head, m.bossParts.body, m.bossParts.weapon]) {
        const b = bossAgg.get(partId) ?? { appearances: 0, explorerWins: 0 };
        b.appearances += 1;
        if (m.outcome === 'explorers_win') b.explorerWins += 1;
        bossAgg.set(partId, b);
      }
    }

    const total = matches.length;
    return {
      totalMatches: total,
      outcomes,
      avgRounds: total > 0 ? Number((totalRounds / total).toFixed(1)) : 0,
      traitorMatchRate: total > 0 ? Number(((traitorCount / total) * 100).toFixed(1)) : 0,
      characterStats: Array.from(charAgg.entries()).map(([characterId, s]) => ({
        characterId,
        picks: s.picks,
        wins: s.wins,
        winRate: s.picks > 0 ? Number(((s.wins / s.picks) * 100).toFixed(1)) : 0,
        avgDamage: s.picks > 0 ? Number((s.dmg / s.picks).toFixed(1)) : 0
      })),
      bossPartStats: Array.from(bossAgg.entries()).map(([partId, b]) => ({
        partId,
        appearances: b.appearances,
        explorerWinRate: b.appearances > 0 ? Number(((b.explorerWins / b.appearances) * 100).toFixed(1)) : 0
      }))
    };
  }
}
