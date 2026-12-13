interface ParagraphDraft {
  key: string;
  original: string;
  text: string;
}

const DRAFT_KEY = 'pressroom:paragraph-draft';

export function recoverParagraphDraft(key: string, original: string): string | undefined {
  try {
    const item = JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? 'null') as ParagraphDraft | null;
    if (item?.key === key && item.original === original && typeof item.text === 'string') return item.text;
  } catch {
    // Session storage can be unavailable in private browsing.
  }
}

export function keepParagraphDraft(key: string, original: string, text: string) {
  try {
    if (original === text) sessionStorage.removeItem(DRAFT_KEY);
    else sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ key, original, text }));
  } catch {
    // The editor can continue and commit through IndexedDB.
  }
}
