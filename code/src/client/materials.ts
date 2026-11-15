export function materialPaths(context: string): string[] {
  return [...new Set(context.split('\n').filter((line) => line.startsWith('文件：')).map((line) => line.slice(3).trim()).filter(Boolean))];
}

export function materialNotes(context: string): string {
  return context.split('\n').filter((line) => !line.startsWith('文件：')).join('\n').trim();
}

export function materialContext(paths: readonly string[], notes: string): string {
  return [...new Set(paths)].map((path) => `文件：${path}`).concat(notes.trim() ? [notes.trim()] : []).join('\n');
}
