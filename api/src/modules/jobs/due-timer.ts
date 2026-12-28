import type { Logger } from '@ismou-workspace/server-kit';

/** The longest a timer can wait. */
const MAX_DELAY_MS = 2 ** 31 - 1;
/** Between two runs, when something stays due. */
const AGAIN_MS = 1000;

export interface DueTimerOptions {
  /** When the next thing is due, `null` when nothing waits. */
  next: () => Date | null;
  run: () => Promise<unknown>;
  logger?: Logger;
}

/** Sleeps until the next thing is due, then runs: nothing waits for the next round of a job. */
export function createDueTimer({ next, run, logger }: DueTimerOptions) {
  let timer: NodeJS.Timeout | undefined;
  let started = false;

  function arm(atLeast = 0) {
    clearTimeout(timer);
    const at = started ? next() : null;
    if (!at) return;
    const wait = Math.min(Math.max(at.getTime() - Date.now(), atLeast), MAX_DELAY_MS);
    timer = setTimeout(fire, wait);
    timer.unref();
  }

  async function fire() {
    try {
      await run();
    } catch (error) {
      logger?.error({ err: error }, 'What was due could not run');
    }
    arm(AGAIN_MS);
  }

  return {
    start() {
      started = true;
      arm();
    },
    /** Something new waits: it may be due sooner. */
    wake: () => arm(),
    stop() {
      started = false;
      clearTimeout(timer);
    },
  };
}
