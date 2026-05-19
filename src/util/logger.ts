type Level = 'debug' | 'info' | 'warn' | 'error';

const LEVELS: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function currentLevel(): number {
  const env = (process.env.LOG_LEVEL ?? 'info').toLowerCase() as Level;
  return LEVELS[env] ?? LEVELS.info;
}

export function log(event: string, fields: Record<string, unknown> = {}, level: Level = 'info'): void {
  if (LEVELS[level] < currentLevel()) return;
  const line = { ts: new Date().toISOString(), level, event, ...fields };
  const out = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  try {
    out(JSON.stringify(line));
  } catch {
    out(`${line.ts} ${level} ${event} <unserializable fields>`);
  }
}
