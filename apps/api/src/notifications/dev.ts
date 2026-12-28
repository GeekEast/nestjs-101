import { Inject, Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { SETTINGS, Settings } from '../settings';
import { CheckoutService } from '../care/checkout';
import { workflowMetrics } from '../cloud/telemetry';

// Keep payment reads inside the only process already allowed to see the test key.
// No Stripe credentials, sessions or invoice details enter Temporal history.
@Injectable()
export class DurableWorkflows implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly stop = new AbortController();
  private running?: Promise<void>;

  constructor(
    @Inject(SETTINGS) private readonly config: Settings,
    private readonly db: DataSource,
    private readonly checkout: CheckoutService,
  ) {}

  onApplicationBootstrap() {
    if (!this.config.durable) return;
    workflowMetrics(this.db);
    this.running = import('./worker').then(({ serve }) =>
      serve(this.db, this.stop.signal, 'careflow-dev', {
        reconcile: this.config.stripe?.polling
          ? async () => {
              try {
                await this.checkout.reconcileDue();
              } catch {
                throw Error('Sandbox reconciliation unavailable');
              }
            }
          : undefined,
      }),
    );
  }
  async onModuleDestroy() {
    this.stop.abort();
    await this.running;
  }
}
