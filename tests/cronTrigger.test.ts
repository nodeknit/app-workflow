import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cronTriggerNode, msUntilNext, parseCronConfig } from '../src/nodes/cronTrigger';
import type { TriggerBindingContext, WorkflowHost, WorkflowMsg } from '../src/types';

function host(now: Date): WorkflowHost {
  return {
    checkPermission: async () => true,
    resolveSecret: async () => undefined,
    notify: async () => {},
    now: () => now,
  };
}

function bindingContext(config: Record<string, unknown>, now: Date, fired: WorkflowMsg[]): TriggerBindingContext {
  return {
    listenerKey: 'flow:spec-1:cron',
    specId: 'spec-1',
    nodeId: 'cron',
    config,
    eventBus: { on: () => () => {}, emit: () => {} } as unknown as TriggerBindingContext['eventBus'],
    host: host(now),
    fire: async (msg) => {
      fired.push(msg);
    },
  };
}

describe('parseCronConfig', () => {
  it('reads a plain interval', () => {
    expect(parseCronConfig({ everyMinutes: 15 })).toEqual({ kind: 'interval', periodMs: 15 * 60_000 });
  });

  it('reads a daily time as minutes past local midnight', () => {
    expect(parseCronConfig({ dailyAt: '03:30' })).toMatchObject({ kind: 'daily', minuteOfDay: 3 * 60 + 30 });
  });

  it('lets the daily time win over an interval, as the field descriptions promise', () => {
    expect(parseCronConfig({ everyMinutes: 5, dailyAt: '07:00' })?.kind).toBe('daily');
  });

  it('caps an interval at a day and floors it at a minute', () => {
    expect(parseCronConfig({ everyMinutes: 10_000 })?.periodMs).toBe(24 * 60 * 60_000);
    expect(parseCronConfig({ everyMinutes: 0.5 })).toBeNull();
  });

  it('returns null for a config nobody has filled in yet, instead of throwing', () => {
    // A half-drawn graph is saved all the time, and a binder that throws takes the whole rebind
    // pass down with it — every other flow in the instance included.
    expect(parseCronConfig({})).toBeNull();
    expect(parseCronConfig({ dailyAt: 'полночь' })).toBeNull();
    expect(parseCronConfig({ dailyAt: '25:00' })).toBeNull();
    expect(parseCronConfig({ dailyAt: '03:70' })).toBeNull();
  });
});

describe('msUntilNext', () => {
  it('waits one period for an interval', () => {
    const schedule = { kind: 'interval' as const, periodMs: 60_000 };
    expect(msUntilNext(schedule, new Date('2026-08-30T12:00:00'))).toBe(60_000);
  });

  it('waits until today’s time when it is still ahead', () => {
    const schedule = parseCronConfig({ dailyAt: '03:00' })!;
    const now = new Date(2026, 7, 30, 1, 0, 0);
    expect(msUntilNext(schedule, now)).toBe(2 * 60 * 60_000);
  });

  it('rolls over to tomorrow when the time has passed', () => {
    const schedule = parseCronConfig({ dailyAt: '03:00' })!;
    const now = new Date(2026, 7, 30, 4, 0, 0);
    expect(msUntilNext(schedule, now)).toBe(23 * 60 * 60_000);
  });
});

describe('weekdays', () => {
  it('a node saved before the field existed reads exactly as before', () => {
    expect(parseCronConfig({ dailyAt: '09:00' })).toEqual({ kind: 'daily', periodMs: 24 * 60 * 60_000, minuteOfDay: 540 });
    expect(parseCronConfig({ dailyAt: '09:00', weekdays: '' })).toEqual(parseCronConfig({ dailyAt: '09:00' }));
  });

  it('reads Russian, English and ISO numbers alike; all seven days is every day', () => {
    expect(parseCronConfig({ dailyAt: '09:00', weekdays: 'ср' })?.weekdays).toEqual([3]);
    expect(parseCronConfig({ dailyAt: '09:00', weekdays: 'Пн, пт' })?.weekdays).toEqual([1, 5]);
    expect(parseCronConfig({ dailyAt: '09:00', weekdays: 'wednesday' })?.weekdays).toEqual([3]);
    expect(parseCronConfig({ dailyAt: '09:00', weekdays: '7 3' })?.weekdays).toEqual([0, 3]);
    expect(parseCronConfig({ dailyAt: '09:00', weekdays: '1,2,3,4,5,6,7' })?.weekdays).toBeUndefined();
  });

  it('refuses days without a time and words it cannot read, instead of guessing', () => {
    expect(parseCronConfig({ everyMinutes: 60, weekdays: 'ср' })).toBeNull();
    expect(parseCronConfig({ dailyAt: '09:00', weekdays: 'среда, завтра' })).toBeNull();
  });

  it('waits for the next Wednesday, and for today when the time is still ahead', () => {
    const wed = parseCronConfig({ dailyAt: '09:00', weekdays: 'ср' })!;
    // 2026-11-16 is a Monday.
    expect(msUntilNext(wed, new Date(2026, 10, 16, 11, 0))).toBe((2 * 24 - 2) * 60 * 60_000);
    expect(msUntilNext(wed, new Date(2026, 10, 18, 8, 0))).toBe(60 * 60_000);
    // Just past the moment on a Wednesday: a whole week, not zero and not a day.
    expect(msUntilNext(wed, new Date(2026, 10, 18, 9, 0))).toBe(7 * 24 * 60 * 60_000);
  });
});

describe('cron trigger binding', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cronTriggerNode.trigger!.unbind(bindingContext({}, new Date(), []));
    vi.useRealTimers();
  });

  it('fires on every period without waiting for the run it started', async () => {
    const fired: WorkflowMsg[] = [];
    const ctx = bindingContext({ everyMinutes: 1 }, new Date(), fired);
    cronTriggerNode.trigger!.bind(ctx);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(fired).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fired).toHaveLength(2);
    expect(fired[0].payload).toMatchObject({ schedule: { kind: 'interval' } });
  });

  it('binds twice without firing twice — the engine can rebind concurrently on startup', async () => {
    const fired: WorkflowMsg[] = [];
    const config = { everyMinutes: 1 };
    cronTriggerNode.trigger!.bind(bindingContext(config, new Date(), fired));
    cronTriggerNode.trigger!.bind(bindingContext(config, new Date(), fired));

    await vi.advanceTimersByTimeAsync(60_000);
    expect(fired).toHaveLength(1);
  });

  it('stops firing once unbound', async () => {
    const fired: WorkflowMsg[] = [];
    const ctx = bindingContext({ everyMinutes: 1 }, new Date(), fired);
    cronTriggerNode.trigger!.bind(ctx);
    cronTriggerNode.trigger!.unbind(ctx);

    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(fired).toHaveLength(0);
  });

  it('does not bind an unconfigured node, and says so once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fired: WorkflowMsg[] = [];
    cronTriggerNode.trigger!.bind(bindingContext({}, new Date(), fired));

    await vi.advanceTimersByTimeAsync(24 * 60 * 60_000);
    expect(fired).toHaveLength(0);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
