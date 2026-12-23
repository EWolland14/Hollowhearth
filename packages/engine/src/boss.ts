// M5: Boss — procedural construction from Head/Body/Weapon parts, spawning, movement, abilities, healing, weakness shift, overview.

import { blockOrigin, chebyshevDistance, coordKey, findNextStepToward, isTilePassableForMonster } from './map.js';
import {
  checkWinConditions,
  computePlayerAttackDamage,
  damagePlayer,
  getLivingPlayers,
  isGameEnded,
  pushLog,
  withRng
} from './helpers.js';
import type { SeededRng } from './rng.js';
import type {
  BossState,
  ContentBundle,
  Coord,
  DamageType,
  GameLogEntry,
  GameState,
  PlayerState
} from './types.js';

const ALL_DAMAGE_TYPES: DamageType[] = ['blade', 'blunt', 'pierce', 'fire', 'frost', 'arcane', 'nature'];

export function buildBoss(content: ContentBundle, rng: SeededRng): BossState {
  const heads = content.lists.bossParts.filter((p) => p.slot === 'head');
  const bodies = content.lists.bossParts.filter((p) => p.slot === 'body');
  const weapons = content.lists.bossParts.filter((p) => p.slot === 'weapon');

  const head = rng.pick(heads);
  const body = rng.pick(bodies);
  const weapon = rng.pick(weapons);

  const rawHealth =
    content.config.game.bossBaseHealth +
    head.healthModifier +
    body.healthModifier +
    weapon.healthModifier;
  const maxHealth = Math.max(
    content.config.game.bossMinHealth,
    Math.min(content.config.game.bossMaxHealth, rawHealth)
  );

  // Assemble 3 distinct abilities drawn from the 3 parts' ability pools (fallback to full pool)
  const poolSet = new Set<string>([...head.abilityPool, ...body.abilityPool, ...weapon.abilityPool]);
  const poolArr = rng.shuffle(Array.from(poolSet));
  for (const ab of rng.shuffle(content.lists.bossAbilities.map((a) => a.id))) {
    if (poolArr.length >= 3) break;
    if (!poolArr.includes(ab)) poolArr.push(ab);
  }
  const abilityIds = poolArr.slice(0, 3);

  const initialWeakness = head.weakness;
  const shiftedCandidates = [body.weakness, weapon.weakness, ...ALL_DAMAGE_TYPES].filter(
    (w) => w !== initialWeakness
  );
  const shiftedWeakness = shiftedCandidates[0] ?? 'arcane';

  const name = `The ${head.name.split(' ')[0]} ${body.name.split(' ')[1] ?? 'Titan'}`;
  const bio = `A towering horror forged of ${head.name}, ${body.name}, and wielding the ${weapon.name}.`;
  const journalHints = [
    `Explorer's Note I: "${head.bioHint}"`,
    `Explorer's Note II: "${body.bioHint}"`,
    `Explorer's Note III: "When bloodied to half strength, its shell cracks and its vulnerability shifts..."`
  ];

  return {
    spawned: false,
    spawnedOnRound: null,
    defeated: false,
    position: null,
    headPartId: head.id,
    bodyPartId: body.id,
    weaponPartId: weapon.id,
    name,
    health: maxHealth,
    maxHealth,
    weakness: initialWeakness,
    shiftedWeakness,
    halfHealthTransformed: false,
    abilityIds,
    unlockedAbilityCount: 0,
    nextAbilityIndex: 0,
    soulDrainUnlocked: false,
    bio,
    journalHints,
    plannedNextMove: null
  };
}

export function spawnBoss(
  state: GameState,
  content: ContentBundle,
  events: GameLogEntry[],
  reason: string
): boolean {
  if (state.boss.spawned || state.boss.defeated) return false;
  const center: Coord = {
    x: state.bossTerritoryBlock.blockX,
    y: state.bossTerritoryBlock.blockY
  };
  const centerTile = state.tiles[coordKey(center)];
  if (centerTile) {
    centerTile.explored = true;
    centerTile.isCliff = false;
    centerTile.isWall = false;
  }

  state.boss.spawned = true;
  state.boss.spawnedOnRound = state.round;
  state.boss.position = center;
  unlockNextBossAbility(state, content, events, 'Boss Spawn');
  computeBossPlannedMove(state);

  pushLog(
    state,
    events,
    'boss_spawned',
    `${state.boss.name} has awakened at (${center.x}, ${center.y})! (${reason})`,
    {
      data: {
        bossName: state.boss.name,
        position: center,
        health: state.boss.health,
        maxHealth: state.boss.maxHealth,
        weakness: state.boss.weakness
      }
    }
  );
  return true;
}

export function unlockNextBossAbility(
  state: GameState,
  content: ContentBundle,
  events: GameLogEntry[],
  trigger: string
): void {
  if (state.boss.unlockedAbilityCount >= state.boss.abilityIds.length) return;
  const abilityId = state.boss.abilityIds[state.boss.unlockedAbilityCount];
  state.boss.unlockedAbilityCount += 1;
  if (abilityId === 'soul_drain') {
    state.boss.soulDrainUnlocked = true;
  }
  const abDef = content.bossAbilities.get(abilityId);
  pushLog(
    state,
    events,
    'boss_ability_unlocked',
    `${state.boss.name} unlocked ${abDef?.name ?? abilityId} (${trigger})!`,
    { data: { abilityId, abilityName: abDef?.name, trigger } }
  );
}

/** Determine the densest cluster of living players so boss moves toward the biggest group. */
export function findDensestPlayerGroupTarget(state: GameState): Coord | null {
  const living = getLivingPlayers(state);
  if (living.length === 0) return null;
  let bestPlayer = living[0];
  let bestScore = -1;
  for (const p of living) {
    const nearbyCount = living.filter((other) => chebyshevDistance(p.position, other.position) <= 2).length;
    if (nearbyCount > bestScore) {
      bestScore = nearbyCount;
      bestPlayer = p;
    }
  }
  return { ...bestPlayer.position };
}

export function computeBossPlannedMove(state: GameState): Coord | null {
  if (!state.boss.spawned || !state.boss.position || state.boss.defeated) {
    state.boss.plannedNextMove = null;
    return null;
  }
  const groupTarget = findDensestPlayerGroupTarget(state);
  if (!groupTarget) {
    state.boss.plannedNextMove = null;
    return null;
  }
  const step = findNextStepToward(
    state,
    state.boss.position,
    groupTarget,
    (tile) => Boolean(tile && !tile.isCliff && !tile.isWall),
    true
  );
  state.boss.plannedNextMove = step ?? { ...state.boss.position };
  return state.boss.plannedNextMove;
}

export function damageBoss(
  state: GameState,
  attacker: PlayerState | null,
  baseDamage: number,
  damageType: DamageType,
  content: ContentBundle,
  events: GameLogEntry[],
  source: string
): number {
  if (!state.boss.spawned || state.boss.defeated) return 0;

  const calc = attacker
    ? computePlayerAttackDamage(
        state,
        attacker,
        baseDamage,
        damageType,
        state.boss.weakness,
        undefined,
        true,
        content
      )
    : {
        total: baseDamage + (state.boss.weakness === damageType ? 1 : 0),
        effectiveType: damageType,
        weaknessHit: state.boss.weakness === damageType,
        immune: false
      };

  state.boss.health = Math.max(0, state.boss.health - calc.total);
  if (attacker) {
    attacker.stats.damageDealt += calc.total;
  }

  const attackStyle =
    source === 'Stone Strike'
      ? 'stone_strike'
      : ['fire', 'frost', 'arcane', 'nature'].includes(calc.effectiveType)
        ? 'magic'
        : calc.effectiveType === 'pierce' || (attacker && state.boss.position && Math.max(Math.abs(attacker.position.x - state.boss.position.x), Math.abs(attacker.position.y - state.boss.position.y)) >= 2)
          ? 'ranged'
          : 'melee';

  pushLog(
    state,
    events,
    'boss_damaged',
    `${attacker ? attacker.name : source} dealt ${calc.total} ${calc.effectiveType} damage to ${state.boss.name}${calc.weaknessHit ? ' (WEAKNESS!)' : ''} (${state.boss.health}/${state.boss.maxHealth} HP).`,
    {
      actorId: attacker?.id,
      data: {
        fromPos: attacker ? { ...attacker.position } : null,
        toPos: state.boss.position ? { ...state.boss.position } : null,
        attackStyle,
        source,
        damage: calc.total,
        damageType: calc.effectiveType,
        weaknessHit: calc.weaknessHit,
        health: state.boss.health,
        maxHealth: state.boss.maxHealth
      }
    }
  );

  // Half-health transformation & weakness shift (triggers exactly once)
  if (!state.boss.halfHealthTransformed && state.boss.health > 0 && state.boss.health <= Math.floor(state.boss.maxHealth / 2)) {
    state.boss.halfHealthTransformed = true;
    const oldWeakness = state.boss.weakness;
    state.boss.weakness = state.boss.shiftedWeakness;
    pushLog(
      state,
      events,
      'boss_half_health_shift',
      `${state.boss.name} transformed at half health! Its weakness shifted from ${oldWeakness} to ${state.boss.weakness}!`,
      {
        data: {
          oldWeakness,
          newWeakness: state.boss.weakness,
          health: state.boss.health
        }
      }
    );
    unlockNextBossAbility(state, content, events, 'Half Health Transformation');
  }

  // Boss death -> immediate Explorer victory
  if (state.boss.health <= 0) {
    state.boss.defeated = true;
    pushLog(state, events, 'boss_defeated', `${state.boss.name} has been slain!`, {
      actorId: attacker?.id
    });
    checkWinConditions(state, content, events);
  }

  return calc.total;
}

/** Run boss round-end phase: round 14 ability unlock, movement, ability cast, Soul Drain healing. */
export function runBossRoundEnd(
  state: GameState,
  content: ContentBundle,
  events: GameLogEntry[]
): void {
  if (state.phase === 'ended' || !state.boss.spawned || state.boss.defeated || !state.boss.position) {
    return;
  }

  // Ability 2 unlock at round 14 (default)
  if (state.round === content.config.game.bossAbility2Round && state.boss.unlockedAbilityCount < 2) {
    unlockNextBossAbility(state, content, events, `Round ${state.round}`);
  }

  // Move toward densest player group (boss stomps across fog and reveals its tile)
  const moveTarget = state.boss.plannedNextMove ?? computeBossPlannedMove(state);
  if (moveTarget) {
    state.boss.position = { ...moveTarget };
    const bossTile = state.tiles[coordKey(moveTarget)];
    if (bossTile) bossTile.explored = true;
    pushLog(
      state,
      events,
      'boss_moved',
      `${state.boss.name} stomped to (${moveTarget.x}, ${moveTarget.y}).`,
      { data: { position: moveTarget } }
    );
    // Crushing stomp: any explorer standing directly under the Boss takes 2 Blunt damage
    for (const p of getLivingPlayers(state)) {
      if (p.position.x === moveTarget.x && p.position.y === moveTarget.y) {
        damagePlayer(state, p, 2, 'blunt', content, events, `${state.boss.name} (Crushing Stomp)`);
      }
    }
  }

  // Use one unlocked ability in rotation
  if (state.boss.unlockedAbilityCount > 0) {
    const idx = state.boss.nextAbilityIndex % state.boss.unlockedAbilityCount;
    state.boss.nextAbilityIndex += 1;
    const abilityId = state.boss.abilityIds[idx];
    const ability = content.bossAbilities.get(abilityId);
    if (ability) {
      executeBossAbility(state, ability.id, content, events);
    }
  }

  if (isGameEnded(state)) return;

  // Between-round healing once Soul Drain is unlocked (Section 15)
  if (state.boss.soulDrainUnlocked && state.boss.health < state.boss.maxHealth) {
    const heal = Math.min(
      content.config.game.bossSoulDrainHealPerRound,
      state.boss.maxHealth - state.boss.health
    );
    if (heal > 0) {
      state.boss.health += heal;
      pushLog(
        state,
        events,
        'boss_healed',
        `${state.boss.name} drained ambient souls and restored ${heal} health (${state.boss.health}/${state.boss.maxHealth} HP).`,
        { data: { heal, health: state.boss.health } }
      );
    }
  }

  // Compute next planned move (visible only to Corin with Eagle Sight or Lookout stage 3)
  computeBossPlannedMove(state);
}

function executeBossAbility(
  state: GameState,
  abilityId: string,
  content: ContentBundle,
  events: GameLogEntry[]
): void {
  const ab = content.bossAbilities.get(abilityId);
  if (!ab || !state.boss.position) return;

  const bossPos = state.boss.position;
  const living = getLivingPlayers(state);
  if (living.length === 0) return;

  pushLog(state, events, 'boss_ability_cast', `${state.boss.name} unleashed ${ab.name}!`, {
    data: { abilityId: ab.id, abilityName: ab.name }
  });

  switch (ab.kind) {
    case 'aoe_adjacent':
    case 'aoe_range': {
      const range = ab.range ?? 1;
      const inRange = living.filter((p) => chebyshevDistance(bossPos, p.position) <= range);
      if (inRange.length > 0) {
        for (const p of inRange) {
          damagePlayer(state, p, ab.amount, ab.damageType, content, events, `${state.boss.name} (${ab.name})`);
        }
      } else {
        // Fallback: hit nearest player with a shockwave of 1 if everyone is far so boss remains threatening
        const nearest = [...living].sort(
          (a, b) => chebyshevDistance(bossPos, a.position) - chebyshevDistance(bossPos, b.position)
        )[0];
        if (nearest && chebyshevDistance(bossPos, nearest.position) <= range + 1) {
          damagePlayer(state, nearest, Math.max(1, ab.amount - 1), ab.damageType, content, events, `${state.boss.name} (${ab.name})`);
        }
      }
      break;
    }
    case 'skip_turn': {
      const nearest = [...living].sort(
        (a, b) => chebyshevDistance(bossPos, a.position) - chebyshevDistance(bossPos, b.position)
      )[0];
      if (nearest) {
        nearest.skipNextTurn = true;
        pushLog(state, events, 'status_applied', `${nearest.name} was stunned by ${ab.name} and will skip their next turn!`, {
          actorId: nearest.id
        });
      }
      break;
    }
    case 'random_tiles': {
      const explored = Object.values(state.tiles).filter((t) => t.explored && !t.isCliff && !t.isWall);
      const chosen = withRng(state, (rng) => rng.shuffle(explored).slice(0, ab.tileCount ?? 3));
      for (const tile of chosen) {
        for (const p of living) {
          if (p.position.x === tile.x && p.position.y === tile.y) {
            damagePlayer(state, p, ab.amount, ab.damageType, content, events, `${state.boss.name} (${ab.name})`);
          }
        }
      }
      break;
    }
    case 'damage_and_freeze': {
      const nearest = [...living].sort(
        (a, b) => chebyshevDistance(bossPos, a.position) - chebyshevDistance(bossPos, b.position)
      )[0];
      if (nearest) {
        damagePlayer(state, nearest, ab.amount, ab.damageType, content, events, `${state.boss.name} (${ab.name})`);
        if (!nearest.eliminated) {
          nearest.frozenTurns = Math.max(nearest.frozenTurns, 1);
          pushLog(state, events, 'status_applied', `${nearest.name} is frozen for 1 turn!`, {
            actorId: nearest.id
          });
        }
      }
      break;
    }
    case 'drain': {
      const nearest = [...living].sort(
        (a, b) => chebyshevDistance(bossPos, a.position) - chebyshevDistance(bossPos, b.position)
      )[0];
      if (nearest) {
        damagePlayer(state, nearest, ab.amount, ab.damageType, content, events, `${state.boss.name} (${ab.name})`);
        const heal = Math.min(ab.healAmount ?? 5, state.boss.maxHealth - state.boss.health);
        if (heal > 0) {
          state.boss.health += heal;
          pushLog(state, events, 'boss_healed', `${state.boss.name} restored ${heal} health from Soul Drain!`, {
            data: { heal, health: state.boss.health }
          });
        }
      }
      break;
    }
  }
}

export function buildHunterOverview(state: GameState, content: ContentBundle) {
  const unlockedAbilities = state.boss.abilityIds
    .slice(0, state.boss.unlockedAbilityCount)
    .map((id) => {
      const def = content.bossAbilities.get(id);
      return {
        id,
        name: def?.name ?? id,
        description: def?.description ?? ''
      };
    });
  return {
    name: state.boss.name,
    bio: state.boss.bio,
    health: state.boss.health,
    maxHealth: state.boss.maxHealth,
    spawned: state.boss.spawned,
    halfHealthTransformed: state.boss.halfHealthTransformed,
    weakness: state.boss.weakness,
    unlockedAbilities,
    totalAbilities: state.boss.abilityIds.length,
    journalHints: state.boss.journalHints
  };
}
