// Runs transcribe.py in the host venv. The nvidia wheels are namespace packages with no
// __file__, so their lib directories are found by glob and put on LD_LIBRARY_PATH.
// The language comes from lib/language.js; transcribe.py never reads the config.
// COUPLING: the venv (FEEDBACK_RECORDER_VENV, default ~/.venvs/feedback-recorder) and its nvidia wheels are read from the host.
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { AUTO, QUESTION, askOnTerminal, configPath, isLanguageCode, readSavedLanguage, saveLanguage } from './language.js';

// A problem with how the tool was called (bin/process exits 2), as opposed to a failed run (exit 1).
export class UsageError extends Error {}

export const VENV_ENV = 'FEEDBACK_RECORDER_VENV';
export const venvPath = () => process.env[VENV_ENV] || join(homedir(), '.venvs', 'feedback-recorder');

export function nvidiaLibDirs(venv) {
  const dirs = [];
  const lib = join(venv, 'lib');
  if (!existsSync(lib)) return dirs;
  for (const py of readdirSync(lib).filter((d) => d.startsWith('python3'))) {
    const nv = join(lib, py, 'site-packages', 'nvidia');
    if (!existsSync(nv)) continue;
    for (const pkg of readdirSync(nv)) {
      const d = join(nv, pkg, 'lib');
      if (existsSync(d)) dirs.push(d);
    }
  }
  return dirs;
}

function runPython(args) {
  const venv = venvPath();
  const python = join(venv, 'bin', 'python');
  if (!existsSync(python)) throw new Error(`no venv at ${venv} (set ${VENV_ENV}; see README)`);
  const script = new URL('../transcribe.py', import.meta.url).pathname;
  const libs = nvidiaLibDirs(venv).join(':');
  const LD_LIBRARY_PATH = [libs, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');
  return spawnSync(python, [script, ...args], { stdio: 'inherit', env: { ...process.env, LD_LIBRARY_PATH } });
}

export function runTranscribe(audioPath, wordsPath, language) {
  const r = runPython([audioPath, wordsPath, '--language', language]);
  if (r.status !== 0) throw new Error(`transcribe.py failed (exit ${r.status})`);
}

export function runDownload(language) {
  const r = runPython(['--download', '--language', language]);
  if (r.status !== 0) throw new Error(`model download failed for language "${language}" (transcribe.py exit ${r.status})`);
}

// Language order: --language (this run only), the saved one, else ask once on a terminal: answer, download the model,
// save, then transcribe. Without a terminal and without a language it never waits (UsageError).
export async function transcribeWithSetup({ audio, words, explicit, configFile = configPath(), interactive, ask = askOnTerminal }) {
  if (explicit !== undefined && !isLanguageCode(explicit)) {
    throw new UsageError(`--language needs "${AUTO}" or a lowercase code of two or three letters (got "${explicit}")`);
  }
  let language = explicit ?? readSavedLanguage(configFile);
  if (language === null) {
    if (!interactive) {
      throw new UsageError(`no speech language set and no terminal to ask on: run bin/process <bundle> --language <code|${AUTO}> (this run only) or write {"language":"<code>"} to ${configFile}`);
    }
    for (;;) {
      language = await ask(QUESTION);
      if (isLanguageCode(language)) break;
      console.error(`not a Whisper language code: ${JSON.stringify(language)}`);
    }
    runDownload(language);
    saveLanguage(configFile, language);
  }
  runTranscribe(audio, words, language);
}
