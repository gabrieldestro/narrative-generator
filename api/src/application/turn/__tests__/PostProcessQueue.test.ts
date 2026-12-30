import { describe, it, expect } from 'vitest';
import { PostProcessQueue } from '../PostProcessQueue.js';

describe('PostProcessQueue', () => {
  it('should enforce per-campaign barrier so turn 2 sees turn 1 post-processing updates', async () => {
    const queue = new PostProcessQueue();
    const timeline: string[] = [];

    let releaseJob!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseJob = resolve;
    });

    queue.enqueue('camp-1', async () => {
      timeline.push('t1-extract-start');
      await gate;
      timeline.push('t1-extract-done');
    });

    expect(queue.isPending('camp-1')).toBe(true);
    expect(queue.isPending('camp-2')).toBe(false);

    // Outra campanha não é bloqueada
    await queue.waitFor('camp-2');
    timeline.push('camp-2-immediate');

    // Turno 2 da mesma campanha aguarda a barreira
    const t2Promise = queue.waitFor('camp-1').then(() => {
      timeline.push('t2-start');
    });

    releaseJob();
    await t2Promise;

    expect(queue.isPending('camp-1')).toBe(false);
    expect(timeline.indexOf('camp-2-immediate')).toBeLessThan(timeline.indexOf('t1-extract-done'));
    expect(timeline.indexOf('t1-extract-start')).toBeLessThan(timeline.indexOf('t1-extract-done'));
    expect(timeline.indexOf('t1-extract-done')).toBeLessThan(timeline.indexOf('t2-start'));
  });

  it('should isolate background failures without poisoning future jobs', async () => {
    const queue = new PostProcessQueue();
    const executed: string[] = [];

    await queue.enqueue('camp-1', async () => {
      executed.push('job-1-fail');
      throw new Error('extractor crashed');
    });

    await queue.enqueue('camp-1', async () => {
      executed.push('job-2-ok');
    });

    expect(executed).toEqual(['job-1-fail', 'job-2-ok']);
    expect(queue.isPending('camp-1')).toBe(false);
  });

  it('should wait for all active campaign jobs in drainAll()', async () => {
    const queue = new PostProcessQueue();
    let completed = 0;

    queue.enqueue('camp-a', async () => {
      await new Promise((r) => setTimeout(r, 15));
      completed++;
    });
    queue.enqueue('camp-b', async () => {
      await new Promise((r) => setTimeout(r, 10));
      completed++;
    });

    await queue.drainAll();
    expect(completed).toBe(2);
    expect(queue.activeCount).toBe(0);
  });
});
