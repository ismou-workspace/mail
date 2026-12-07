import type { Logger } from '@ismou-workspace/server-kit';

export interface Job {
  name: string;
  everyMs: number;
  run: () => Promise<unknown> | unknown;
}

/**
 * Runs the app's background work every so often: one run of a job at a time, failures logged,
 * stopped with the server.
 */
export function startJobs(jobs: readonly Job[], logger?: Logger): () => void {
  const timers = jobs.map((job) => {
    let running = false;
    const tick = async () => {
      if (running) return;
      running = true;
      try {
        await job.run();
      } catch (error) {
        logger?.error({ err: error, job: job.name }, 'A background job failed');
      } finally {
        running = false;
      }
    };
    const timer = setInterval(tick, job.everyMs);
    timer.unref();
    return timer;
  });
  return () => {
    for (const timer of timers) clearInterval(timer);
  };
}
