// Shared pure engine helpers: logging, RNG sync, combat, elimination, unlocks, and win conditions.

import { SeededRng } from './rng.js';
import { chebyshevDistance, coordKey, revealDangerousTilesInRange, sameCoord } from './map.js';
import type {
  CardInstance,
  ContentBundle,
  Coord,
  DamageType,
  GameLogEntry,
  GameState,
  ItemInstance,
  MonsterInstance,
  PlayerState
} from './types.js';

export function isGameEnded(state: GameState): boolean {
  return state.phase === 'ended';
}

export function nextId(state: GameState, prefix: string): string {
  const id = `${prefix}_${state.nextEntityId}`;
  state.nextEntityId += 1;
  return id;
}

export function withRng<T>(state: GameState, fn: (rng: SeededRng) => T): T {
  const rng = new SeededRng(state.rngState);
  const result = fn(rng);
  state.rngState = rng.state;
  return result;
}

export function pushLog(
  state: GameState,
  events: GameLogEntry[],
  type: string,
  message: string,
  extra?: { actorId?: string; data?: Record<string, unknown>; privateToPlayerId?: string }
): GameLogEntry {
  const entry: GameLogEntry = {
    seq: state.log.length + 1,
    round: state.round,
    type,
    message,
    actorId: extra?.actorId,
    data: extra?.data,
    privateToPlayerId: extra?.privateToPlayerId
  };
  state.log.push(entry);
  events.push(entry);
  return entry;
}

export function getActivePlayer(state: GameState): PlayerState {
  const id = state.turnOrder[state.activeTurnIndex];
  return state.players[id];
}

export function getLivingPlayers(state: GameState): PlayerState[] {
  return state.turnOrder
    .map((id) => state.players[id])
    .filter((p) => p && !p.eliminated);
}

export function getPlayerHandLimit(state: GameState, player: PlayerState, content: ContentBundle): number {
  let limit = content.config.game.handLimit;
  const tile = state.tiles[coordKey(player.position)];
  if (tile?.building && tile.building.buildingId === 'stilt_hut') {
    const def = content.buildings.get('stilt_hut');
    const stageDef = def?.stages.find((s) => s.stage === tile.building!.stage);
    if (stageDef?.amount) limit += stageDef.amount;
  }
  return limit;
}

export function getPlayerItemLimit(player: PlayerState, content: ContentBundle): number {
  return content.config.game.itemCarryLimit + player.bonusItemSlots;
}

export function addArcs(
  state: GameState,
  player: PlayerState,
  amount: number,
  events: GameLogEntry[],
  reason?: string
): void {
  if (amount <= 0) return;
  player.arcs += amount;
  player.stats.arcsEarned += amount;
  if (reason) {
    pushLog(state, events, 'arcs_gained', `${player.name} gained ${amount} arc(s) (${reason}).`, {
      actorId: player.id,
      data: { amount, total: player.arcs }
    });
  }
}

export function addMagic(player: PlayerState, amount: number): number {
  if (amount <= 0) return 0;
  const before = player.magic;
  player.magic = Math.min(player.maxMagic, player.magic + amount);
  return player.magic - before;
}

export function healPlayer(
  state: GameState,
  healer: PlayerState | null,
  target: PlayerState,
  amount: number,
  content: ContentBundle,
  events: GameLogEntry[],
  source: string
): number {
  if (target.eliminated || amount <= 0) return 0;
  const before = target.health;
  target.health = Math.min(target.maxHealth, target.health + amount);
  const healed = target.health - before;
  if (healed > 0) {
    if (healer) {
      healer.stats.healingDone += healed;
      checkCharacterUnlock(state, healer, content, events);
    }
    pushLog(state, events, 'heal', `${target.name} restored ${healed} health (${source}).`, {
      actorId: healer?.id ?? target.id,
      data: { targetId: target.id, amount: healed, health: target.health }
    });
  }
  return healed;
}

export function getForgePitBonus(state: GameState, pos: Coord, content: ContentBundle): number {
  let best = 0;
  for (const tile of Object.values(state.tiles)) {
    if (tile.building?.buildingId === 'forge_pit' && chebyshevDistance(pos, tile) <= 1) {
      const def = content.buildings.get('forge_pit');
      const stageDef = def?.stages.find((s) => s.stage === tile.building!.stage);
      if (stageDef?.amount && stageDef.amount > best) best = stageDef.amount;
    }
  }
  return best;
}

export function computePlayerAttackDamage(
  state: GameState,
  attacker: PlayerState,
  baseDamage: number,
  damageType: DamageType,
  targetWeakness: DamageType | null,
  targetImmunity: DamageType | undefined,
  isBossTarget: boolean,
  content: ContentBundle
): { total: number; effectiveType: DamageType; weaknessHit: boolean; immune: boolean } {
  const effectiveType = attacker.nextAttackTypeOverride ?? damageType;
  attacker.nextAttackTypeOverride = null;

  if (targetImmunity && effectiveType === targetImmunity) {
    return { total: 0, effectiveType, weaknessHit: false, immune: true };
  }

  let total = baseDamage;
  let weaknessHit = false;

  // Weakness bonus (+1)
  if (targetWeakness && effectiveType === targetWeakness) {
    total += 1;
    weaknessHit = true;
  }

  // Passive item bonuses (Whetstone, Prayer Wraps, Frost Charm)
  for (const inst of attacker.items) {
    const def = content.items.get(inst.itemId);
    if (!def || def.effect.kind !== 'passive_bonus_damage') continue;
    const bonusType = def.effect.damageType as DamageType;
    const bonusAmount = (def.effect.amount as number) ?? 0;
    const matchOnly = Boolean(def.effect.matchTypeOnly);
    if (!matchOnly || bonusType === effectiveType) {
      total += bonusAmount;
      if (!matchOnly && targetWeakness && bonusType === targetWeakness && !weaknessHit) {
        total += 1;
        weaknessHit = true;
      }
    }
  }

  // Gideon reserve active ability (if enabled in future)
  const charDef = content.characters.get(attacker.characterId);
  if (
    isBossTarget &&
    charDef?.activeAbility.effect === 'bonus_boss_blade_damage' &&
    effectiveType === 'physical'
  ) {
    total += charDef.activeAbility.amount ?? 1;
  }

  // Adjacent Forge Pit fire bonus
  const forgeBonus = getForgePitBonus(state, attacker.position, content);
  if (forgeBonus > 0) {
    if (targetImmunity !== 'fire') {
      total += forgeBonus;
      if (targetWeakness === 'fire' && !weaknessHit) {
        total += 1;
        weaknessHit = true;
      }
    }
  }

  return { total, effectiveType, weaknessHit, immune: false };
}

export function damageMonster(
  state: GameState,
  attacker: PlayerState | null,
  monster: MonsterInstance,
  baseDamage: number,
  damageType: DamageType,
  content: ContentBundle,
  events: GameLogEntry[],
  source: string
): number {
  const calc = attacker
    ? computePlayerAttackDamage(
        state,
        attacker,
        baseDamage,
        damageType,
        monster.weakness,
        monster.immunity,
        false,
        content
      )
    : {
        total: monster.immunity === damageType ? 0 : baseDamage + (monster.weakness === damageType ? 1 : 0),
        effectiveType: damageType,
        weaknessHit: monster.weakness === damageType,
        immune: monster.immunity === damageType
      };

  if (calc.immune) {
    pushLog(state, events, 'combat_immune', `${monster.name} is immune to ${calc.effectiveType}!`, {
      actorId: attacker?.id,
      data: {
        monsterId: monster.id,
        fromPos: attacker ? { ...attacker.position } : null,
        toPos: { ...monster.position },
        damageType: calc.effectiveType,
        blocked: true
      }
    });
    return 0;
  }

  const attackStyle =
    source === 'Stone Strike'
      ? 'stone_strike'
      : ['fire', 'arcane'].includes(calc.effectiveType)
        ? 'magic'
        : attacker && Math.max(Math.abs(attacker.position.x - monster.position.x), Math.abs(attacker.position.y - monster.position.y)) >= 2
          ? 'ranged'
          : 'melee';

  monster.health = Math.max(0, monster.health - calc.total);
  monster.hidden = false;
  if (attacker) {
    attacker.stats.damageDealt += calc.total;
    checkCharacterUnlock(state, attacker, content, events);
  }
  pushLog(
    state,
    events,
    'combat_damage',
    `${attacker ? attacker.name : source} dealt ${calc.total} ${calc.effectiveType} damage to ${monster.name}${calc.weaknessHit ? ' (WEAKNESS!)' : ''}.`,
    {
      actorId: attacker?.id,
      data: {
        targetMonsterId: monster.id,
        fromPos: attacker ? { ...attacker.position } : null,
        toPos: { ...monster.position },
        attackStyle,
        source,
        damage: calc.total,
        damageType: calc.effectiveType,
        weaknessHit: calc.weaknessHit,
        remainingHealth: monster.health
      }
    }
  );

  if (monster.health <= 0) {
    state.monsters = state.monsters.filter((m) => m.id !== monster.id);
    pushLog(state, events, 'monster_defeated', `${monster.name} was defeated!`, {
      actorId: attacker?.id,
      data: { monsterId: monster.id, monsterName: monster.name }
    });
    // TODO(TBD): Confirm whether defeated monsters drop arcs. Default is 0 in content/config.json.
    if (attacker && content.config.game.tbdMonsterArcDrop > 0) {
      addArcs(state, attacker, content.config.game.tbdMonsterArcDrop, events, `defeating ${monster.name}`);
    }
  }
  return calc.total;
}

export function damagePlayer(
  state: GameState,
  target: PlayerState,
  rawAmount: number,
  damageType: DamageType,
  content: ContentBundle,
  events: GameLogEntry[],
  sourceName: string,
  attackerMonster?: MonsterInstance,
  isMelee = false
): number {
  if (target.eliminated || rawAmount <= 0) return 0;

  // Mirror Veil redirection
  if (target.mirrorVeilTargetMonsterId) {
    const redirected = state.monsters.find((m) => m.id === target.mirrorVeilTargetMonsterId);
    target.mirrorVeilTargetMonsterId = null;
    if (redirected) {
      pushLog(
        state,
        events,
        'mirror_veil_trigger',
        `Mirror Veil redirected ${sourceName}'s attack on ${target.name} to ${redirected.name}!`,
        { actorId: target.id, data: { targetId: target.id, redirectedMonsterId: redirected.id } }
      );
      damageMonster(state, null, redirected, rawAmount, damageType, content, events, 'Mirror Veil');
      return 0;
    }
  }

  let remaining = rawAmount;

  // Aldric's Sanctified Guard: once per round, when an adjacent ally takes damage, Aldric takes 2 instead.
  for (const ally of getLivingPlayers(state)) {
    if (ally.id === target.id || ally.isTraitor && ally.traitorRevealed) continue;
    const allyChar = content.characters.get(ally.characterId);
    if (
      allyChar?.activeAbility.effect === 'redirect_adjacent_ally_damage' &&
      !ally.sanctifiedGuardUsedThisRound &&
      chebyshevDistance(ally.position, target.position) <= 1
    ) {
      const absorb = Math.min(remaining, allyChar.activeAbility.amount ?? 2);
      if (absorb > 0) {
        ally.sanctifiedGuardUsedThisRound = true;
        remaining -= absorb;
        pushLog(
          state,
          events,
          'sanctified_guard',
          `${ally.name} used Sanctified Guard to absorb ${absorb} damage meant for ${target.name}.`,
          { actorId: ally.id, data: { absorbed: absorb, protectedId: target.id } }
        );
        // Apply absorbed damage directly to Aldric (without re-triggering Sanctified Guard)
        applyDirectHealthLoss(state, ally, absorb, damageType, content, events, `${sourceName} (Sanctified Guard)`);
        break;
      }
    }
  }

  // Defense bonus (e.g., Frostward)
  if (target.defenseBonus > 0 && remaining > 0) {
    const reduced = Math.min(remaining, target.defenseBonus);
    remaining -= reduced;
  }

  // Dorvan's Iron Body: first damage each round reduced by 1
  const targetChar = content.characters.get(target.characterId);
  if (
    targetChar?.activeAbility.effect === 'reduce_first_damage_per_round' &&
    !target.ironBodyUsedThisRound &&
    remaining > 0
  ) {
    target.ironBodyUsedThisRound = true;
    const reduction = targetChar.activeAbility.amount ?? 1;
    remaining = Math.max(0, remaining - reduction);
    pushLog(state, events, 'iron_body', `${target.name}'s Iron Body reduced incoming damage by ${reduction}.`, {
      actorId: target.id
    });
  }

  const dealt = applyDirectHealthLoss(state, target, remaining, damageType, content, events, sourceName);

  // Seraphine's Riposte counter-attack on melee attacks
  if (isMelee && target.riposteActive && !target.eliminated && attackerMonster && attackerMonster.health > 0) {
    target.riposteActive = false;
    const riposteDmg = targetChar?.signatureAction.amount ?? 2;
    pushLog(state, events, 'riposte_trigger', `${target.name} countered ${attackerMonster.name} with Riposte!`, {
      actorId: target.id,
      data: { monsterId: attackerMonster.id }
    });
    damageMonster(state, target, attackerMonster, riposteDmg, 'physical', content, events, 'Riposte');
  }

  return dealt;
}

function applyDirectHealthLoss(
  state: GameState,
  target: PlayerState,
  amount: number,
  damageType: DamageType,
  content: ContentBundle,
  events: GameLogEntry[],
  sourceName: string
): number {
  if (target.eliminated || amount <= 0) return 0;

  // Dorvan's Unbroken unlock: survive a fatal hit at 1 HP once per game
  const charDef = content.characters.get(target.characterId);
  if (
    target.health - amount <= 0 &&
    target.unlockedAbility &&
    charDef?.unlock.effect.kind === 'survive_fatal_once' &&
    target.unlockUsedCount < (charDef.unlock.effect.usesPerGame ?? 1)
  ) {
    target.unlockUsedCount += 1;
    const actualLoss = Math.max(0, target.health - 1);
    target.health = 1;
    target.stats.damageTaken += actualLoss;
    pushLog(
      state,
      events,
      'unbroken_trigger',
      `${target.name}'s Unbroken triggered! Survived a fatal hit from ${sourceName} at 1 health!`,
      { actorId: target.id }
    );
    return actualLoss;
  }

  target.health = Math.max(0, target.health - amount);
  target.stats.damageTaken += amount;
  pushLog(
    state,
    events,
    'player_damage',
    `${target.name} took ${amount} ${damageType} damage from ${sourceName} (${target.health}/${target.maxHealth} HP).`,
    {
      actorId: target.id,
      data: { damage: amount, damageType, health: target.health, maxHealth: target.maxHealth, sourceName }
    }
  );
  checkCharacterUnlock(state, target, content, events);

  if (target.health <= 0) {
    eliminatePlayer(state, target, content, events);
  }
  return amount;
}

export function eliminatePlayer(
  state: GameState,
  player: PlayerState,
  content: ContentBundle,
  events: GameLogEntry[]
): void {
  if (player.eliminated) return;
  player.eliminated = true;
  player.health = 0;

  // Drop items onto current tile for others to pick up as 1 action
  const tile = state.tiles[coordKey(player.position)];
  if (tile && player.items.length > 0) {
    for (const item of player.items) {
      tile.droppedItems.push({
        instanceId: item.instanceId,
        itemId: item.itemId,
        usesRemaining: item.usesRemaining
      });
    }
  }
  // Eliminated players keep no items, cards, or arcs
  player.items = [];
  player.hand = [];
  player.deck = [];
  player.discard = [];
  player.arcs = 0;

  // Spawn uncontrollable Fallen small monster (2 HP, 1 attack) on their tile
  const fallen: MonsterInstance = {
    id: nextId(state, 'fallen'),
    monsterId: 'fallen',
    name: `Fallen ${player.name}`,
    biome: tile?.biome ?? 'campsite',
    position: { ...player.position },
    health: content.config.game.fallenMonsterHealth,
    maxHealth: content.config.game.fallenMonsterHealth,
    damageType: 'physical',
    weakness: 'fire',
    attack: content.config.game.fallenMonsterAttack,
    range: 1,
    movement: 1,
    trait: 'fallen',
    isFallen: true,
    fallenPlayerId: player.id,
    stunnedRounds: 0,
    rootedRounds: 0,
    frozenRounds: 0,
    hidden: false
  };
  state.monsters.push(fallen);

  pushLog(
    state,
    events,
    'player_eliminated',
    `${player.name} was eliminated and rose as a Fallen monster!`,
    {
      actorId: player.id,
      data: { playerId: player.id, fallenId: fallen.id, position: player.position }
    }
  );

  checkWinConditions(state, content, events);
}

/** Check and immediately end game if any Section 17 win condition is met. */
export function checkWinConditions(
  state: GameState,
  content: ContentBundle,
  events: GameLogEntry[]
): boolean {
  if (state.phase === 'ended') return true;

  // 1. Boss dies -> Explorers win immediately (even if traitor is alive)
  if (state.boss.defeated) {
    state.phase = 'ended';
    state.outcome = 'explorers_win';
    state.outcomeReason = 'The boss has been slain! The explorers claim victory.';
    pushLog(state, events, 'game_over', state.outcomeReason, {
      data: { outcome: state.outcome }
    });
    return true;
  }

  const living = getLivingPlayers(state);
  const livingExplorers = living.filter((p) => !p.isTraitor);
  const livingTraitor = living.find((p) => p.isTraitor);

  // 2. All non-monster characters eliminated while boss lives -> Monsters win
  if (living.length === 0) {
    state.phase = 'ended';
    state.outcome = 'monsters_win';
    state.outcomeReason = 'All explorers have fallen while the Hollow boss still lives.';
    pushLog(state, events, 'game_over', state.outcomeReason, {
      data: { outcome: state.outcome }
    });
    return true;
  }

  // 3. Traitor wins if all other explorers are eliminated and traitor survives
  // TODO(TBD): Clarify boss-alive traitor win condition (Open Decision #5). Default controlled by config.
  if (livingTraitor && livingExplorers.length === 0 && content.config.game.tbdTraitorWinsIfBossAliveAndExplorersDead) {
    state.phase = 'ended';
    state.outcome = 'traitor_win';
    state.outcomeReason = `${livingTraitor.name} (the Traitor) eliminated all other explorers!`;
    pushLog(state, events, 'game_over', state.outcomeReason, {
      data: { outcome: state.outcome, traitorId: livingTraitor.id }
    });
    return true;
  }

  return false;
}

/** Check character unlock condition and trigger unlock notification once. */
export function checkCharacterUnlock(
  state: GameState,
  player: PlayerState,
  content: ContentBundle,
  events: GameLogEntry[]
): boolean {
  if (player.unlockedAbility || player.eliminated) return false;
  const charDef = content.characters.get(player.characterId);
  if (!charDef || charDef.unlock.effect.kind === 'none') return false;

  const { kind, threshold } = charDef.unlock.condition;
  let value = 0;
  switch (kind) {
    case 'damage_absorbed_or_taken':
      value = player.stats.damageTaken;
      break;
    case 'tiles_explored':
      value = player.stats.tilesExplored;
      break;
    case 'damage_dealt':
      value = player.stats.damageDealt;
      break;
    case 'rounds_survived':
      value = state.round;
      break;
    case 'healing_done':
      value = player.stats.healingDone;
      break;
    case 'ranged_attacks_made':
      value = player.stats.rangedAttacksMade;
      break;
    default:
      return false;
  }

  player.unlockProgress = value;
  if (value >= threshold) {
    player.unlockedAbility = true;
    pushLog(
      state,
      events,
      'ability_unlocked',
      `${player.name} unlocked ${charDef.unlock.name}: ${charDef.unlock.description}`,
      {
        actorId: player.id,
        data: { unlockId: charDef.unlock.id, unlockName: charDef.unlock.name }
      }
    );
    return true;
  }
  return false;
}

/** Priority 0 Wizard unlock: a single visit to the Scriptorium unlocks the Wizard role (no item combo required). */
export function checkWizardUnlock(
  state: GameState,
  player: PlayerState,
  content: ContentBundle,
  events: GameLogEntry[]
): boolean {
  if (player.isWizard || player.eliminated) return false;
  if (player.visitedScriptorium) {
    player.isWizard = true;
    // Grant the 3 launch spells (cost Arcs only) into player's deck
    for (const spell of content.lists.spells) {
      player.deck.push({
        instanceId: nextId(state, 'spellcard'),
        cardId: spell.cardId,
        kind: 'spell',
        reusable: true
      });
    }
    withRng(state, (rng) => {
      player.deck = rng.shuffle(player.deck);
    });
    pushLog(
      state,
      events,
      'wizard_unlocked',
      `${player.name} unlocked the Wizard role at the Scriptorium and added 3 spells!`,
      { actorId: player.id, data: { playerId: player.id } }
    );
    return true;
  }
  return false;
}

export function drawCardsForPlayer(
  state: GameState,
  player: PlayerState,
  count: number,
  content: ContentBundle,
  events: GameLogEntry[]
): CardInstance[] {
  const drawn: CardInstance[] = [];
  const limit = getPlayerHandLimit(state, player, content);
  for (let i = 0; i < count; i++) {
    if (player.deck.length === 0 && player.discard.length > 0) {
      withRng(state, (rng) => {
        player.deck = rng.shuffle(player.discard);
      });
      player.discard = [];
    }
    if (player.deck.length === 0) break;
    const card = player.deck.shift()!;
    if (player.hand.length >= limit) {
      // Priority 0: If hand is full (6), drawn card is discarded and player sees "Hand full."
      player.discard.push(card);
      pushLog(state, events, 'hand_full', 'Hand full.', {
        actorId: player.id,
        privateToPlayerId: player.id,
        data: { discardedCardId: card.cardId }
      });
      continue;
    }
    player.hand.push(card);
    drawn.push(card);
  }
  if (drawn.length > 0) {
    pushLog(state, events, 'cards_drawn', `${player.name} drew ${drawn.length} card(s).`, {
      actorId: player.id,
      data: { count: drawn.length }
    });
  }
  return drawn;
}

export function grantItemToPlayer(
  state: GameState,
  player: PlayerState,
  itemId: string,
  content: ContentBundle,
  events: GameLogEntry[],
  source: string
): ItemInstance | null {
  const def = content.items.get(itemId);
  if (!def) return null;
  const limit = getPlayerItemLimit(player, content);
  const inst: ItemInstance = {
    instanceId: nextId(state, 'item'),
    itemId,
    usesRemaining: def.uses,
    usedThisRound: false
  };
  if (player.items.length >= limit) {
    // Drop on current tile if inventory is full
    const tile = state.tiles[coordKey(player.position)];
    if (tile) {
      tile.droppedItems.push({
        instanceId: inst.instanceId,
        itemId: inst.itemId,
        usesRemaining: inst.usesRemaining
      });
    }
    pushLog(
      state,
      events,
      'item_dropped_full',
      `${player.name}'s pack was full; ${def.name} dropped on their tile.`,
      { actorId: player.id, data: { itemId } }
    );
    return null;
  }
  player.items.push(inst);
  pushLog(state, events, 'item_gained', `${player.name} received ${def.name} (${source}).`, {
    actorId: player.id,
    data: { itemId, instanceId: inst.instanceId }
  });
  checkWizardUnlock(state, player, content, events);
  return inst;
}

export function applyPassiveTileRevealItems(
  state: GameState,
  player: PlayerState,
  content: ContentBundle
): void {
  for (const item of player.items) {
    const def = content.items.get(item.itemId);
    if (def?.effect.kind === 'passive_reveal_dangerous') {
      const range = (def.effect.range as number) ?? 3;
      revealDangerousTilesInRange(state, player.position, range);
    }
  }
}

export function isOnSameTile(a: PlayerState, b: PlayerState): boolean {
  return sameCoord(a.position, b.position);
}
