/** The user's imported documents, kept on the device. Each remembers where the reader left off. */
export interface LibDoc { id: string; title: string; text: string; pos: number; addedAt: number }
export const LIB_LIMITS = { docs: 20, docChars: 400_000, totalChars: 1_500_000 };

export function sanitizeLibrary(raw: unknown): LibDoc[] {
  if (!Array.isArray(raw)) return [];
  const out: LibDoc[] = [];
  let total = 0;
  for (const d of raw.slice(0, LIB_LIMITS.docs)) {
    const o = d as Record<string, unknown> | null;
    if (!o || typeof o.id !== 'string' || typeof o.title !== 'string' || typeof o.text !== 'string') continue;
    const text = o.text.slice(0, LIB_LIMITS.docChars);
    if (total + text.length > LIB_LIMITS.totalChars) break;
    total += text.length;
    out.push({ id: o.id.slice(0, 40), title: o.title.slice(0, 80), text, pos: Math.min(text.length, Math.max(0, Math.round(Number(o.pos) || 0))), addedAt: Number(o.addedAt) || 0 });
  }
  return out;
}

export function addDoc(docs: LibDoc[], title: string, text: string, now: number): { docs: LibDoc[]; error?: string; id?: string } {
  const t = text.slice(0, LIB_LIMITS.docChars);
  if (docs.length >= LIB_LIMITS.docs) return { docs, error: `Your library is full (${LIB_LIMITS.docs} documents). Remove one first.` };
  if (docs.reduce((s, d) => s + d.text.length, 0) + t.length > LIB_LIMITS.totalChars) return { docs, error: 'Your library is out of space. Remove a document first.' };
  const id = `doc${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  return { docs: [...docs, { id, title: title || 'Untitled', text: t, pos: 0, addedAt: now }], id };
}
export const advanceDoc = (docs: LibDoc[], id: string, pos: number): LibDoc[] => docs.map((d) => (d.id === id ? { ...d, pos: Math.min(d.text.length, Math.max(0, pos)) } : d));
export const removeDoc = (docs: LibDoc[], id: string): LibDoc[] => docs.filter((d) => d.id !== id);
