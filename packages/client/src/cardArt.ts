// Card art manifest mapping every Hollowhearth card (28/28) to its bespoke asset under /assets/cards/.

const PAINTED_JPG_CARDS = new Set([
  'basic_strike',
  'shield_bash',
  'natures_grace',
  'thornbark_strike',
  'quick_step',
  'iron_stance',
  'hunters_mark'
]);

export function getCardArtPath(cardId: string): string {
  if (PAINTED_JPG_CARDS.has(cardId)) {
    return `/assets/cards/${cardId}.jpg`;
  }
  return `/assets/cards/${cardId}.svg`;
}
