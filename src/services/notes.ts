import { dbRequest } from './artifacts';

export interface NoteRecord {
  id: string;
  title: string;
  content: string;
  tags: string[];
  createdAt: number;
  updatedAt: number;
}

const TITLE_LIMIT = 200;
const CONTENT_LIMIT = 100000;
const TAGS_LIMIT = 20;

function normalizeTitle(value: string, content = '') {
  const title = value.replace(/\s+/g, ' ').trim().slice(0, TITLE_LIMIT);
  if (title) return title;
  const line = content.split('\n').map(item => item.trim()).find(Boolean) || '';
  return line.slice(0, TITLE_LIMIT) || 'Untitled note';
}

function normalizeContent(value: string) {
  if (value.length > CONTENT_LIMIT) throw new Error(`Note content exceeds ${CONTENT_LIMIT} characters`);
  return value;
}

function normalizeTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  return [...new Set(tags.filter((tag): tag is string => typeof tag === 'string').map(tag => tag.trim()).filter(Boolean))].slice(0, TAGS_LIMIT);
}

export async function listNotes(query = ''): Promise<NoteRecord[]> {
  const rows = await dbRequest<NoteRecord[]>('notes', 'readonly', store => store.getAll());
  const needle = query.trim().toLowerCase();
  return rows
    .filter(note => !needle || [note.title, note.content, ...note.tags].some(value => value.toLowerCase().includes(needle)))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function readNote(id: string): Promise<NoteRecord> {
  const note = await dbRequest<NoteRecord | undefined>('notes', 'readonly', store => store.get(id));
  if (!note) throw new Error(`Note not found: ${id}`);
  return note;
}

export async function writeNote(input: { id?: string; title?: string; content?: string; tags?: string[] }): Promise<NoteRecord> {
  const existing = input.id ? await readNote(input.id) : undefined;
  const now = Date.now();
  const content = input.content !== undefined ? normalizeContent(input.content) : existing?.content ?? '';
  const title = input.title !== undefined ? normalizeTitle(input.title, content) : existing?.title || normalizeTitle('', content);
  const tags = input.tags !== undefined ? normalizeTags(input.tags) : existing?.tags || [];
  const note: NoteRecord = existing
    ? { ...existing, title, content, tags, updatedAt: now }
    : { id: crypto.randomUUID(), title, content, tags, createdAt: now, updatedAt: now };
  await dbRequest('notes', 'readwrite', store => store.put(note));
  return note;
}

export async function appendNote(id: string, content: string): Promise<NoteRecord> {
  const existing = await readNote(id);
  const addition = normalizeContent(content);
  const combined = existing.content ? `${existing.content}\n${addition}` : addition;
  return writeNote({ id, content: normalizeContent(combined) });
}

export async function deleteNote(id: string): Promise<NoteRecord> {
  const existing = await readNote(id);
  await dbRequest('notes', 'readwrite', store => store.delete(id));
  return existing;
}
