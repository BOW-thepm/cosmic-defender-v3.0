/** A fixed amount of something, such as memory, that work has to take a share of before it starts. */
export class Budget {
  readonly total: number;
  private free: number;
  private queue: { amount: number; go: () => void }[] = [];
  private shares = new Map<string, number>();
  constructor(total: number) { this.total = this.free = total; }
  get used() { return this.total - this.free; }

  /** Takes it now or not at all. No one "who" can hold more than a quarter, so one sender can't use up everyone's room. */
  tryTake(amount: number, who?: string): boolean {
    const held = who === undefined ? 0 : this.shares.get(who) ?? 0;
    if (amount > this.free || (who !== undefined && held + amount > this.total / 4)) return false;
    this.free -= amount;
    if (who !== undefined) this.shares.set(who, held + amount);
    return true;
  }
  give(amount: number, who?: string) {
    this.free += amount;
    if (who !== undefined) { const left = (this.shares.get(who) ?? 0) - amount; if (left > 0) this.shares.set(who, left); else this.shares.delete(who); }
    while (this.queue[0] && this.queue[0].amount <= this.free) { const next = this.queue.shift()!; this.free -= next.amount; next.go(); }
  }
  /** Runs work once there is room for it, first come first served. Work bigger than the whole budget runs alone. */
  async run<T>(amount: number, work: () => Promise<T>, waitMs = Infinity): Promise<T> {
    const share = Math.min(amount, this.total);
    if (this.queue.length || share > this.free) {
      await new Promise<void>((ok, fail) => {
        let timer: NodeJS.Timeout | undefined;
        const entry = { amount: share, go: () => { clearTimeout(timer); ok(); } };
        this.queue.push(entry);
        if (Number.isFinite(waitMs)) timer = setTimeout(() => { this.queue.splice(this.queue.indexOf(entry), 1); fail(new Error('No room for this right now')); this.give(0); }, waitMs);
      });
    } else this.free -= share;
    try { return await work(); } finally { this.give(share); }
  }
}
