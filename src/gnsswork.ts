// A worker that reads and positions GNSS logs: seconds of arithmetic for each,
// which would freeze the map. One job in, one answer out (gnsspool.ts).

import { doJob, type Job } from './gnsslogs';

addEventListener('message', (e: MessageEvent<Job>) => {
  doJob(e.data).then(
    (answer) => postMessage({ answer }),
    (err) => postMessage({ problem: (err as Error).message }),
  );
});
