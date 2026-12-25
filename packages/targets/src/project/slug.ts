/** Lowercase, hyphenated form of a name for file and object names. */
export function slugify(text: string): string {
  const slug = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug || 'astrolabe-dungeon';
}
