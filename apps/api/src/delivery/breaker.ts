export class CircuitOpen extends Error {}

export class Breaker {
  private failures = 0;
  private retryAt = 0;
  private probing = false;

  constructor(
    private readonly threshold = 3,
    private readonly cooldown = 5000,
    private readonly now = Date.now,
  ) {}

  async run<T>(call: () => Promise<T>): Promise<T> {
    if (this.probing || this.now() < this.retryAt) throw new CircuitOpen();
    const probe = this.failures >= this.threshold;
    if (probe) this.probing = true;
    try {
      const result = await call();
      if (probe || this.failures < this.threshold) this.failures = this.retryAt = 0;
      return result;
    } catch (error) {
      if (probe || ++this.failures === this.threshold) {
        this.retryAt = this.now() + this.cooldown;
      }
      throw error;
    } finally {
      if (probe) this.probing = false;
    }
  }
}
