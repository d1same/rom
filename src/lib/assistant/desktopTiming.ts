import { desktopReadiness } from "../tauriApi";

// A change followed by a quiet interval lets the next inspection start early.
// Neither the stamp nor a timeout authorizes input. Every action still needs a fresh target.
export type SettleKind = "website" | "application" | "switch" | "results";
const limits = {
  website: { interval: 100, stable: 300, budget: 2400 },
  application: { interval: 75, stable: 150, budget: 1400 },
  switch: { interval: 55, stable: 55, budget: 350 },
  results: { interval: 60, stable: 120, budget: 550 },
};

const clock = {
  now: () => performance.now(),
  sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  read: desktopReadiness,
};

export async function settleDesktop(
  before: string | null,
  kind: SettleKind,
  cancelled: () => boolean,
  timer = clock,
): Promise<"changed" | "timeout" | "cancelled"> {
  const { interval, stable, budget } = limits[kind];
  const deadline = timer.now() + budget;
  let last: string | null = null;
  let since = 0;
  while (!cancelled()) {
    const remaining = deadline - timer.now();
    if (remaining <= 0) return "timeout";
    await timer.sleep(Math.min(before ? interval : 120, remaining));
    if (cancelled()) break;
    if (!before || timer.now() >= deadline) continue;
    const next = await timer.read();
    if (cancelled()) break;
    if (!next || next === before) {
      last = null;
    } else if (next !== last) {
      last = next;
      since = timer.now();
    } else if (timer.now() - since >= stable) {
      return "changed";
    }
  }
  return "cancelled";
}
