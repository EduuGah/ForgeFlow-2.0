import type { DropSetPlan, SetEntry, SetTag } from './types';

/*
 * Drop sets: right after a set, less load and on you go without resting. A
 * drop is a working set tagged 'dropset' (the tag Hevy/Strong imports use)
 * that sits below the set it belongs to. The whole chain counts as one set;
 * volume and reps add up every drop.
 */

export const MAX_DROPS = 4;

export function isDrop(set: { tag?: SetTag }): boolean {
  return set.tag === 'dropset';
}

/** About 20% lighter, in steps the gym has (plates above 20 kg, dumbbells below). */
export function dropWeight(kg: number): number {
  if (!(kg > 0)) return 0;
  const step = kg > 20 ? 2.5 : kg > 5 ? 1 : 0.5;
  const lighter = Math.round((kg * 0.8) / step) * step;
  return Math.max(0, lighter < kg ? lighter : kg - step);
}

/** Where the chain of the set at `index` ends (the index after its last drop). */
export function chainEnd(sets: { tag?: SetTag }[], index: number): number {
  let end = index + 1;
  while (end < sets.length && isDrop(sets[end])) end += 1;
  return end;
}

/**
 * The load at `index` changed from `beforeKg`: the drops below that still
 * carry the suggested load follow it; one typed by hand (or done) stays, and
 * so do the drops under it.
 */
export function followDrops(
  sets: SetEntry[],
  index: number,
  beforeKg: number,
): SetEntry[] {
  const next = [...sets];
  let before = beforeKg;
  let now = sets[index].weightKg;
  for (let i = index + 1; i < chainEnd(sets, index); i += 1) {
    const drop = sets[i];
    if (drop.completed || drop.weightKg !== dropWeight(before)) break;
    before = drop.weightKg;
    now = dropWeight(now);
    next[i] = { ...drop, weightKg: now };
  }
  return next;
}

interface Chain<T> {
  head: T;
  drops: T[];
}

function chainsOf<T extends { tag?: SetTag }>(sets: T[]): Chain<T>[] {
  const chains: Chain<T>[] = [];
  for (const set of sets) {
    const current = chains.at(-1);
    if (isDrop(set) && current) current.drops.push(set);
    else chains.push({ head: set, drops: [] });
  }
  return chains;
}

/** How an exercise's sets read as a drop set plan; null without drops. */
export function dropPlanOf(
  sets: Pick<SetEntry, 'setType' | 'tag'>[],
): DropSetPlan | null {
  const counts = chainsOf(sets)
    .filter((chain) => chain.head.setType === 'working')
    .map((chain) => Math.min(MAX_DROPS, chain.drops.length));
  const most = Math.max(0, ...counts);
  if (most === 0) return null;
  const last = counts.at(-1) || most;
  return counts.length > 1 && counts.every((count) => count > 0)
    ? { drops: last, on: 'all' }
    : { drops: last, on: 'last' };
}

/**
 * The sets with the drops `plan` asks for (null takes them off). Drops
 * already done always stay; `make` builds a new one.
 */
export function applyDropPlan(
  sets: SetEntry[],
  plan: DropSetPlan | null,
  make: (weightKg: number, repetitions: number) => SetEntry,
): SetEntry[] {
  const chains = chainsOf(sets);
  const lastWorking = chains.reduce(
    (last, chain, index) => (chain.head.setType === 'working' ? index : last),
    -1,
  );
  return chains.flatMap(({ head, drops }, index) => {
    const wanted =
      plan &&
      head.setType === 'working' &&
      (plan.on === 'all' || index === lastWorking)
        ? Math.min(MAX_DROPS, plan.drops)
        : 0;
    const done = drops.filter((drop) => drop.completed);
    const open = drops.filter((drop) => !drop.completed);
    const chain = [
      head,
      ...done,
      ...open.slice(0, Math.max(0, wanted - done.length)),
    ];
    while (chain.length - 1 < wanted) {
      const above = chain[chain.length - 1];
      chain.push(make(dropWeight(above.weightKg), above.repetitions));
    }
    return chain;
  });
}

/* ------------------------------------------------------------------ */
/* Choosing it (routine editor and workout)                            */
/* ------------------------------------------------------------------ */

const PLANS: DropSetPlan[] = [
  { on: 'last', drops: 1 },
  { on: 'last', drops: 2 },
  { on: 'last', drops: 3 },
  { on: 'all', drops: 1 },
  { on: 'all', drops: 2 },
];

export function dropPlanKey(plan: DropSetPlan | null | undefined): string {
  return plan ? `${plan.on}:${plan.drops}` : 'none';
}

/** "Última série, 2 drops"; "Sem drop set". */
export function dropPlanLabel(plan: DropSetPlan | null | undefined): string {
  if (!plan) return 'Sem drop set';
  const drops = `${plan.drops} ${plan.drops === 1 ? 'drop' : 'drops'}`;
  return plan.on === 'all'
    ? `Todas as séries, ${drops} em cada`
    : `Última série, ${drops}`;
}

/** The choices offered, plus the current one when it is not among them. */
export function dropPlanChoices(
  current: DropSetPlan | null | undefined,
): { key: string; label: string; plan: DropSetPlan | null }[] {
  const known = PLANS.some(
    (plan) => dropPlanKey(plan) === dropPlanKey(current),
  );
  return [null, ...PLANS, ...(current && !known ? [current] : [])].map(
    (plan) => ({ key: dropPlanKey(plan), label: dropPlanLabel(plan), plan }),
  );
}

/** A plan from a shared routine or a friend's phone; null when it is off. */
export function readDropPlan(value: unknown): DropSetPlan | null {
  if (!value || typeof value !== 'object') return null;
  const { drops, on } = value as { drops?: unknown; on?: unknown };
  if (typeof drops !== 'number' || !(drops >= 1)) return null;
  return {
    drops: Math.min(MAX_DROPS, Math.floor(drops)),
    on: on === 'all' ? 'all' : 'last',
  };
}
