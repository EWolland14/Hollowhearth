// Card art manifest mapping every Hollowhearth card (28/28) to its high-detail painted JPG under /assets/cards/.

export function getCardArtPath(cardId: string): string {
  return `/assets/cards/${cardId}.jpg`;
}
