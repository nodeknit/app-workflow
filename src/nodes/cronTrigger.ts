import type { NodeTypeDefinition, TriggerBindingContext } from '../types';

/**
 * The engine's first node of its own: a clock.
 *
 * Everything else in the palette is contributed by a host application, because the engine knows no
 * domain. Time is the exception — "раз в сутки" means the same thing to every host, and a flow that
 * is not started by a fact about the host's data has nothing else to start it. Without this, a
 * whole class of graph (собрать накопившееся, прибраться, отчитаться) simply cannot be expressed.
 *
 * Deliberately **not** a cron expression. Parsing one correctly (ranges, steps, day-of-week
 * against day-of-month, DST) is a dependency, and this package has no runtime dependencies at all;
 * the two shapes below cover what a release or a sweep actually needs, and each is a field a person
 * can read back from the canvas without a reference card. The type keeps the name `trigger.cron`
 * anyway: that is what such a node is called everywhere, and a real expression can be added later
 * as a third, optional field without renaming anything.
 */

/** Timers of currently bound nodes, by `listenerKey`. */
const boundTimers = new Map<string, () => void>();

/** A day, in milliseconds — the ceiling for `everyMinutes` and the period of `dailyAt`. */
const DAY_MS = 24 * 60 * 60 * 1000;

export interface CronSchedule {
  kind: 'interval' | 'daily';
  /** Milliseconds between firings. */
  periodMs: number;
  /** For `daily`: minutes past local midnight. */
  minuteOfDay?: number;
  /**
   * For `daily`: the local days it may fire on, as `Date#getDay()` numbers (0 = воскресенье),
   * ascending. Absent = every day — the only reading a node saved before the field existed has.
   */
  weekdays?: number[];
}

/** Every spelling a person types into «По дням недели», mapped onto `Date#getDay()`. */
const WEEKDAY_NAMES: Record<string, number> = {
  вс: 0, пн: 1, вт: 2, ср: 3, чт: 4, пт: 5, сб: 6,
  sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6,
  // ISO numbering, Monday first, which is how a calendar here is read; 0 is accepted as Sunday too.
  '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 0, '0': 0,
};

/** `"ср"`, `"пн, пт"`, `"wed"`, `"3"` → sorted days; `undefined` for empty, `null` for nonsense. */
function parseWeekdays(raw: unknown): number[] | undefined | null {
  const text = String(raw ?? '').trim().toLowerCase();
  if (!text) return undefined;
  const days = new Set<number>();
  for (const token of text.split(/[\s,;]+/).filter(Boolean)) {
    const day = WEEKDAY_NAMES[token] ?? WEEKDAY_NAMES[token.slice(0, 3)] ?? WEEKDAY_NAMES[token.slice(0, 2)];
    if (day === undefined) return null;
    days.add(day);
  }
  return [...days].sort((a, b) => a - b);
}

/**
 * Reads the two fields into one schedule, or explains why it cannot.
 *
 * Returns `null` for a node nobody has configured yet — a graph is saved half-drawn all the time,
 * and a trigger that throws on bind would take the whole rebind pass down with it (every other
 * flow in the instance included). The binder logs and stays silent instead.
 */
export function parseCronConfig(config: Record<string, unknown>): CronSchedule | null {
  const dailyAt = String(config.dailyAt ?? '').trim();
  const weekdays = parseWeekdays(config.weekdays);
  // Days without a time have no moment to fire at, and an interval cannot honour a weekday without
  // pretending to be a different schedule — so both are "not configured", never a guess.
  if (weekdays === null || (weekdays && !dailyAt)) return null;
  if (dailyAt) {
    const match = /^(\d{1,2}):(\d{2})$/.exec(dailyAt);
    if (!match) return null;
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (hours > 23 || minutes > 59) return null;
    return {
      kind: 'daily',
      periodMs: DAY_MS,
      minuteOfDay: hours * 60 + minutes,
      ...(weekdays && weekdays.length < 7 ? { weekdays } : {}),
    };
  }
  const everyMinutes = Number(config.everyMinutes ?? NaN);
  if (!Number.isFinite(everyMinutes) || everyMinutes < 1) return null;
  // A minute is the floor on purpose: the engine's runs are durable rows, and a node firing every
  // few seconds writes a run table faster than anybody reads it.
  return { kind: 'interval', periodMs: Math.min(Math.floor(everyMinutes), 24 * 60) * 60 * 1000 };
}

/**
 * How long until the next firing, from `now`.
 *
 * `daily` is computed against **local** time — the whole point of "в 03:00" is the operator's own
 * night — and is recomputed after every firing rather than kept as a fixed interval, so a DST shift
 * costs one early or late run instead of drifting an hour forever.
 */
export function msUntilNext(schedule: CronSchedule, now: Date): number {
  if (schedule.kind === 'interval') return schedule.periodMs;
  if (!schedule.weekdays) {
    const target = new Date(now);
    target.setHours(0, 0, 0, 0);
    target.setMinutes(schedule.minuteOfDay ?? 0);
    let delay = target.getTime() - now.getTime();
    while (delay <= 0) delay += DAY_MS;
    return delay;
  }
  // Walk calendar days rather than adding 24h: across a DST change a week is not 7 × 24 hours, and
  // «в среду в 09:00» must stay 09:00 on the wall clock.
  for (let offset = 0; offset <= 7; offset += 1) {
    const target = new Date(now);
    target.setDate(target.getDate() + offset);
    target.setHours(0, 0, 0, 0);
    target.setMinutes(schedule.minuteOfDay ?? 0);
    if (target.getTime() > now.getTime() && schedule.weekdays.includes(target.getDay())) {
      return target.getTime() - now.getTime();
    }
  }
  return 7 * DAY_MS;
}

export const cronTriggerNode: NodeTypeDefinition = {
  type: 'trigger.cron',
  name: 'По расписанию',
  description: 'Запускает флоу через равные промежутки или в заданное время — каждый день или по дням недели',
  category: 'Триггеры',
  kind: 'trigger',
  ports: { inputs: 0, outputs: ['out'] },
  docs: {
    title: 'Триггер по расписанию',
    locale: 'ru',
    keywords: ['cron', 'расписание', 'таймер', 'периодически'],
    body: [
      '## Что делает',
      '',
      'Запускает флоу сам по себе, без события в системе. Нужен там, где поводом является время,',
      'а не факт: собрать накопившееся, прибраться, отчитаться.',
      '',
      '## Как настроить',
      '',
      'Заполните **одно** из двух полей.',
      '',
      '- `Раз в сколько минут` — простой интервал. Минимум 1 минута, максимум сутки.',
      '- `Ежедневно в` — время в формате `ЧЧ:ММ` по времени сервера. Если заполнено, интервал',
      '  игнорируется.',
      '- `По дням недели` — только вместе с «Ежедневно в»: в какие дни срабатывать. Через запятую:',
      '  `ср`, `пн, пт`, `wed`, или номера `1`–`7` (1 = понедельник). Пусто = каждый день.',
      '  «Раз в неделю в среду в 09:00» — это `Ежедневно в: 09:00` и `По дням недели: ср`.',
      '',
      'Пустой или неразборчивый конфиг — это не ошибка сохранения: узел просто не привязывается,',
      'и в лог уходит предупреждение. Так недорисованный граф не роняет привязку остальных.',
      '',
      '## Что приходит на выход',
      '',
      '`msg.payload` = `{ firedAt, schedule }`, где `firedAt` — момент срабатывания в ISO, а',
      '`schedule` — как узел настроен. Задачи и проекта здесь нет: их неоткуда взять, время ничего',
      'о них не знает. Узел, которому нужны данные, должен добыть их сам следующим шагом.',
      '',
      '## О чём помнить',
      '',
      '- Отсчёт начинается заново при каждом перезапуске приложения и при каждом сохранении графа:',
      '  таймер живёт в памяти процесса. Для «раз в сутки в 03:00» это незаметно, для «раз в 6',
      '  часов» — означает, что точка отсчёта плавает.',
      '- Пропущенное срабатывание не навёрстывается. Если процесс лежал в 03:00, запуска в этот',
      '  день не будет — следующий будет завтра.',
      '- Флоу запускается **всегда**, даже если работы нет. Проверку «а есть ли что делать»',
      '  ставьте следующим узлом, а не сюда.',
    ].join('\n'),
  },
  configSchema: {
    type: 'object',
    properties: {
      everyMinutes: {
        type: 'number',
        title: 'Раз в сколько минут',
        description: 'Простой интервал. От 1 минуты до суток. Игнорируется, если заполнено «Ежедневно в»',
      },
      dailyAt: {
        type: 'string',
        title: 'Ежедневно в',
        description: 'Время по часам сервера, в формате ЧЧ:ММ — например 03:30. Имеет приоритет над интервалом',
      },
      weekdays: {
        type: 'string',
        title: 'По дням недели',
        description: 'Только вместе с «Ежедневно в». Через запятую: ср, пн, пт или 1–7 (1 = понедельник). Пусто = каждый день',
      },
    },
  },
  trigger: {
    bind(ctx: TriggerBindingContext): void {
      // Idempotent per listenerKey: the engine can rebind twice concurrently on startup, and two
      // live timers would fire the same flow twice for one tick.
      boundTimers.get(ctx.listenerKey)?.();
      boundTimers.delete(ctx.listenerKey);

      const schedule = parseCronConfig(ctx.config);
      if (!schedule) {
        console.warn(
          `[app-workflow] cron trigger ${ctx.listenerKey} is not configured`
          + ' (fill everyMinutes or dailyAt; weekdays need dailyAt); not bound',
        );
        return;
      }

      let timer: ReturnType<typeof setTimeout> | undefined;
      let stopped = false;
      const arm = () => {
        if (stopped) return;
        timer = setTimeout(() => {
          // Re-arm before firing, not after: `fire` walks the whole graph and may park for hours
          // in an external node, and a schedule that waits for its own flow is a different (and
          // surprising) contract from "раз в сутки".
          arm();
          void ctx
            .fire({ payload: { firedAt: ctx.host.now().toISOString(), schedule } })
            .catch((error) => {
              console.error(`[app-workflow] cron trigger ${ctx.listenerKey} failed to start a run:`, error);
            });
        }, msUntilNext(schedule, ctx.host.now()));
        // Never hold the process open for a timer: a scheduled flow must not be the reason a
        // deploy's old process refuses to exit.
        timer.unref?.();
      };
      arm();

      boundTimers.set(ctx.listenerKey, () => {
        stopped = true;
        if (timer) clearTimeout(timer);
      });
    },
    unbind(ctx: TriggerBindingContext): void {
      boundTimers.get(ctx.listenerKey)?.();
      boundTimers.delete(ctx.listenerKey);
    },
  },
};
