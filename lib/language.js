// The speech language of a transcription: where it is saved, what counts as a valid code, how it is asked for.
// COUPLING: the config file (NITPICKER_CONFIG, else $XDG_CONFIG_HOME/nitpicker/config.json, else ~/.config/nitpicker/config.json)
// is read and written by bin/process and edited or deleted by the user (README, "First run").
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';

export const CONFIG_ENV = 'NITPICKER_CONFIG';
export const AUTO = 'auto';

export function configPath(env = process.env) {
  if (env[CONFIG_ENV]) return env[CONFIG_ENV];
  return join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'nitpicker', 'config.json');
}

// `auto` (Whisper detects per file) or a two or three letter lowercase code. Whisper's own list is checked by
// transcribe.py, the only place that knows it.
export const isLanguageCode = (s) => typeof s === 'string' && /^(auto|[a-z]{2,3})$/.test(s);

export function readSavedLanguage(file) {
  if (!existsSync(file)) return null;
  try {
    const { language } = JSON.parse(readFileSync(file, 'utf8'));
    return isLanguageCode(language) ? language : null;
  } catch {
    return null;
  }
}

export function saveLanguage(file, language) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ language })}\n`);
}

export const QUESTION = 'Language of the speech in your recordings (a Whisper code such as en, de, pl; or "auto" to detect it per recording): ';

// The terminal question, on stderr so that stdout stays clean.
export async function askOnTerminal(question) {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}
