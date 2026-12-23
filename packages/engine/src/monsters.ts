// M5: Small Monsters — spawning, nearest-player targeting, traits, building/campsite destruction, explicit growth.

import {
  chebyshevDistance,
  coordKey,
  findNextStepToward,
  getNeighbors8,
  hasLineOfSight,
  isTilePassableForMonster
} from './map.js';
import {
  damagePlayer,
  getLivingPlayers,
  isGameEnded,
  nextId,
  pushLog,
  withRng
} from './helpers.js';
import type {
  BiomeId,
  ContentBundle,
  Coord,
  GameLogEntry,
  GameState,
  MonsterInstance,
  PlayerState
} from './types.js';

export function spawnMonster(
  state: GameState,
  monsterId: string,
  position: Coord,
  content: ContentBundle,
  events: GameLogEntry[]
): MonsterInstance | null {
  const def = content.monsters.get(monsterId);
  if (!def) return null;
  const inst: MonsterInstance = {
    id: nextId(state, 'mob'),
    monsterId: def.id,
    name: def.name,
    biome: def.biome,
    position: { ...position },
    health: def.health,
    maxHealth: def.health,
    damageType: def.damageType,
    weakness: def.weakness,
    immunity: def.immunity,
    attack: def.attack,
    range: def.range,
    movement: def.movement,
    trait: def.trait,
    isFallen: false,
    stunnedRounds: 0,
    rootedRounds: 0,
    frozenRounds: 0,
    hidden: def.trait === 'ambush_swamp'
  };
  state.monsters.push(inst);
  pushLog(state, events, 'monster_spawned', `${def.name} emerged at (${position.x}, ${position.y}).`, {
    data: { monsterId: inst.id, defId: def.id, position }
  });
  return inst;
}

/** Spawn one biome-appropriate monster on a newly explored block. */
export function spawnBiomeMonsterOnBlock(
  state: GameState,
  biome: BiomeId,
  candidateCoords: Coord[],
  content: ContentBundle,
  events: GameLogEntry[],
  starterOnly = false
): MonsterInstance | null {
  const biomeMonsters = content.lists.monsters.filter(
    (m) => m.biome === biome && (!starterOnly || m.starter)
  );
  if (biomeMonsters.length === 0) return null;

  const validCoords = candidateCoords.filter((c) => {
    const t = state.tiles[coordKey(c)];
    return t && !t.isCliff && !t.isWall && t.locationId !== 'campsite';
  });
  if (validCoords.length === 0) return null;

  return withRng(state, (rng) => {
    // Earlier rounds favor weaker monsters; later rounds allow stronger biome monsters
    const pool =
      state.round < 4 && !starterOnly
        ? biomeMonsters.filter((m) => m.health <= 5)
        : biomeMonsters;
    const def = rng.pick(pool.length > 0 ? pool : biomeMonsters);
    const pos = rng.pick(validCoords);
    return spawnMonster(state, def.id, pos, content, events);
  });
}

/** Explicit monster growth (ONLY allowed via cards, buildings, or spells — never random rolls). */
export function growMonsterStat(
  state: GameState,
  monster: MonsterInstance,
  delta: { health?: number; attack?: number },
  source: string,
  events: GameLogEntry[]
): void {
  const parts: string[] = [];
  if (delta.health && delta.health > 0) {
    monster.maxHealth += delta.health;
    monster.health += delta.health;
    parts.push(`+${delta.health} HP`);
  }
  if (delta.attack && delta.attack > 0) {
    monster.attack += delta.attack;
    parts.push(`+${delta.attack} ATK`);
  }
  if (parts.length > 0) {
    monster.statChangePopup = parts.join(', ');
    pushLog(state, events, 'monster_stat_change', `${monster.name} grew (${parts.join(', ')}) from ${source}.`, {
      data: { monsterId: monster.id, delta, source }
    });
  }
}

/** Select the nearest targetable living player (respecting stealth). */
export function findNearestTargetPlayer(
  state: GameState,
  from: Coord
): PlayerState | null {
  const candidates = getLivingPlayers(state).filter((p) => p.stealthRounds <= 0);
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const da = chebyshevDistance(from, a.position);
    const db = chebyshevDistance(from, b.position);
    if (da !== db) return da - db;
    // Deterministic tie-break by turn order
    return state.turnOrder.indexOf(a.id) - state.turnOrder.indexOf(b.id);
  });
  return candidates[0];
}

/** Move a single small monster N steps toward its nearest target player. */
export function moveSmallMonsterToward(
  state: GameState,
  monster: MonsterInstance,
  targetPos: Coord,
  steps: number,
  content: ContentBundle,
  events: GameLogEntry[]
): void {
  if (monster.rootedRounds > 0 || monster.frozenRounds > 0 || monster.stunnedRounds > 0) return;

  for (let s = 0; s < steps; s++) {
    if (chebyshevDistance(monster.position, targetPos) <= monster.range) break;

    const prevPos = { ...monster.position };
    const nextStep = findNextStepToward(state, monster.position, targetPos, (tile) =>
      isTilePassableForMonster(tile, monster.trait)
    );

    if (!nextStep) {
      // Check if an adjacent blocking building can be attacked by the monster
      const blockingNeighbor = getNeighbors8(monster.position)
        .map((c) => state.tiles[coordKey(c)])
        .find((t) => t && t.explored && t.building);
      if (blockingNeighbor && blockingNeighbor.building) {
        attackBuildingByMonster(state, monster, blockingNeighbor.key, content, events);
      }
      break;
    }

    monster.position = nextStep;
    if (monster.trait === 'leave_lava') {
      const prevTile = state.tiles[coordKey(prevPos)];
      if (prevTile) {
        prevTile.hasLavaPatch = true;
        prevTile.isDangerous = true;
        prevTile.dangerRevealed = true;
      }
    }
  }
}

export function attackBuildingByMonster(
  state: GameState,
  monster: MonsterInstance,
  tileKey: string,
  content: ContentBundle,
  events: GameLogEntry[]
): void {
  const tile = state.tiles[tileKey];
  if (!tile || !tile.building) return;

  tile.building.health = Math.max(0, tile.building.health - monster.attack);
  pushLog(
    state,
    events,
    'building_damaged',
    `${monster.name} struck ${tile.building.buildingId} at (${tile.x}, ${tile.y}) for ${monster.attack} damage.`,
    { data: { tileKey, monsterId: monster.id, remainingHealth: tile.building.health } }
  );

  // Stage 3 barricade thorns on touch
  if (tile.building.buildingId === 'barricade' && tile.building.stage >= 3) {
    monster.health = Math.max(0, monster.health - 1);
    if (monster.health <= 0) {
      state.monsters = state.monsters.filter((m) => m.id !== monster.id);
      pushLog(state, events, 'monster_defeated', `${monster.name} was slain by Barricade thorns!`, {
        data: { monsterId: monster.id }
      });
    }
  }

  if (tile.building.health <= 0) {
    const destroyedId = tile.building.buildingId;
    tile.building = null;
    tile.hasRubble = true;
    pushLog(
      state,
      events,
      'building_destroyed',
      `${monster.name} destroyed ${destroyedId} at (${tile.x}, ${tile.y}), leaving rubble!`,
      { data: { tileKey, buildingId: destroyedId } }
    );
  }
}

/** Run the small-monster action phase after each player turn (Section 5 & Section 14). */
export function runSmallMonsterPhase(
  state: GameState,
  content: ContentBundle,
  events: GameLogEntry[]
): void {
  if (state.phase === 'ended') return;

  const snapshot = [...state.monsters];
  for (const monster of snapshot) {
    if (isGameEnded(state)) break;
    if (monster.health <= 0) continue;

    if (monster.stunnedRounds > 0 || monster.frozenRounds > 0) {
      continue;
    }

    const target = findNearestTargetPlayer(state, monster.position);
    if (!target) {
      // If no targetable players, monsters march toward campsite (0,0) and can damage it
      const campsiteCoord = { x: 0, y: 0 };
      if (chebyshevDistance(monster.position, campsiteCoord) <= 1 && !state.campsite.destroyed) {
        state.campsite.health = Math.max(0, state.campsite.health - monster.attack);
        pushLog(
          state,
          events,
          'campsite_damaged',
          `${monster.name} attacked the Campsite (${state.campsite.health}/${state.campsite.maxHealth} HP)!`,
          { data: { monsterId: monster.id, health: state.campsite.health } }
        );
        if (state.campsite.health <= 0) {
          state.campsite.destroyed = true;
          state.campsite.upgrades = [];
          pushLog(state, events, 'campsite_destroyed', 'The Campsite has been destroyed by monsters!');
        }
      } else {
        moveSmallMonsterToward(state, monster, campsiteCoord, monster.movement, content, events);
      }
      continue;
    }

    // Move toward nearest player
    moveSmallMonsterToward(state, monster, target.position, monster.movement, content, events);
    if (monster.health <= 0) continue;

    // Attack if within range & LOS
    const dist = chebyshevDistance(monster.position, target.position);
    if (dist <= monster.range && hasLineOfSight(state.tiles, monster.position, target.position)) {
      monster.hidden = false;
      const isMelee = dist <= 1;
      damagePlayer(
        state,
        target,
        monster.attack,
        monster.damageType,
        content,
        events,
        monster.name,
        monster,
        isMelee
      );

      // Apply combat traits if target survived
      if (!target.eliminated) {
        if (monster.trait === 'root') {
          target.rootedTurns = Math.max(target.rootedTurns, 1);
          pushLog(state, events, 'status_applied', `${monster.name} rooted ${target.name} for 1 turn!`, {
            actorId: target.id
          });
        } else if (monster.trait === 'knockback') {
          const dx = Math.sign(target.position.x - monster.position.x);
          const dy = Math.sign(target.position.y - monster.position.y);
          const pushed = { x: target.position.x + dx, y: target.position.y + dy };
          const pushedTile = state.tiles[coordKey(pushed)];
          if (pushedTile && pushedTile.explored && !pushedTile.isCliff && !pushedTile.isWall) {
            target.position = pushed;
            pushLog(state, events, 'knockback', `${monster.name} knocked ${target.name} back to (${pushed.x}, ${pushed.y}).`, {
              actorId: target.id
            });
          }
        }
      }
    }

    // Sunscorched Colossus heat aura deals 1 to adjacent players
    if (monster.trait === 'heat_aura' && monster.health > 0) {
      for (const p of getLivingPlayers(state)) {
        if (chebyshevDistance(monster.position, p.position) <= 1) {
          damagePlayer(state, p, 1, 'fire', content, events, `${monster.name} Heat Aura`, monster, false);
        }
      }
    }
  }
}
