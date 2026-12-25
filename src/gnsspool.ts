// Runs the work on GNSS logs in a few workers at once.

// Inside the page's own file, so a log opens where the signal has gone since the page loaded.
import LogWorker from './gnsswork?worker&inline';
import type { CorsSource } from './cors';
import { inline, type Job, type LogFile, type Run, type SolvedLog, solveLogs } from './gnsslogs';

/** The page keeps a processor for itself, and a phone isn't asked for more than it has. */
const crew = () => Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 2) - 1));

type Waiting = { job: Job; resolve: (answer: never) => void; reject: (e: Error) => void };

function hire(): { run: Run; done: () => void } {
  if (typeof Worker === 'undefined') return { run: inline, done: () => {} };
  const waiting: Waiting[] = [];
  const workers: Worker[] = [];
  const free: Worker[] = [];
  const next = () => {
    while (waiting.length) {
      let worker = free.pop();
      if (!worker) {
        if (workers.length >= crew()) return;
        worker = new LogWorker();
        workers.push(worker);
      }
      const w = worker;
      const { job, resolve, reject } = waiting.shift()!;
      w.onmessage = (e: MessageEvent<{ answer: never; problem?: string }>) => {
        free.push(w);
        if (e.data.problem !== undefined) reject(new Error(e.data.problem));
        else resolve(e.data.answer);
        next();
      };
      w.onerror = (e) => {
        e.preventDefault();
        free.push(w);
        reject(new Error(e.message || "The log couldn't be worked on."));
        next();
      };
      // The file's bytes are handed over rather than copied.
      w.postMessage(job, job.kind === 'read' ? [job.bytes.buffer as ArrayBuffer] : []);
    }
  };
  return {
    run: (job) =>
      new Promise((resolve, reject) => {
        waiting.push({ job, resolve, reject });
        next();
      }),
    done: () => workers.forEach((w) => w.terminate()),
  };
}

/** Read and position a set of logs together, off the page's own thread, with the stations of `cors` where it is given (solveLogs). */
export async function solveTogether(files: LogFile[], step?: (done: number, of: number) => void, cors?: CorsSource, first?: (solved: SolvedLog[]) => void): Promise<SolvedLog[]> {
  const { run, done } = hire();
  try {
    return await solveLogs(files, run, step, cors, first);
  } finally {
    done();
  }
}
