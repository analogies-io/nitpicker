// What stops a recording from starting, as a decision over plain values (the service worker and the options page
// both use it). Only a click on an extension page can grant the microphone, so the problem names the thing to do in
// words; the service worker shows the message on the toolbar button and the options page.
export const PROBLEM = {
  MIC: 'mic',
  NOT_A_PAGE: 'not-a-page',
};

// What the refusal saw, so a wrong refusal can be diagnosed from the toolbar hover text.
const seen = (url) => (url === undefined || url === null ? 'no tab' : url === '' ? 'a tab without URL' : `${url.split(':')[0]}:`);
export const isPage = (url) => /^(https?|file):/.test(url ?? '');

export function setupProblem({ micGranted, recordVoice = true }) {
  if (recordVoice === false) return null;
  if (!micGranted) return { kind: PROBLEM.MIC, message: 'Recording did not start: grant the microphone or switch to comments-only in Options' };
  return null;
}

export function startProblem({ testMode, micGranted, recordVoice = true, url }) {
  if (!testMode) {
    const problem = setupProblem({ micGranted, recordVoice });
    if (problem) return problem;
  }
  if (!isPage(url)) return { kind: PROBLEM.NOT_A_PAGE, message: `Open the page you want to record, then start (saw ${seen(url)})` };
  return null;
}

export const ALLOWED_MESSAGE = 'Allowed. Switch to the tab you want to record and start again.';
