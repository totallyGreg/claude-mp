// The Journals plugin config as a vault holds it, cut to the daily and weekly journals (real shape, copied from a real vault).
import { readFileSync } from 'node:fs';
export const CONFIG_PATH = '.obsidian/plugins/journals/data.json';
export const CONFIG = readFileSync(new URL('./fixtures/journals-data.json', import.meta.url), 'utf-8');
export const DAY = (d) => `500 ♽ Cycles/520 🌄 Days/${d.slice(0, 4)}/${d}.md`;
export const WEEK = (w) => `500 ♽ Cycles/530 🗓 Weeks/${w}.md`;
