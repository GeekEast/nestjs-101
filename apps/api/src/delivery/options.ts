import { ConfigurableModuleBuilder } from '@nestjs/common';
export interface RelayOptions {
  batchSize: number;
  pollMs: number;
}

export const { ConfigurableModuleClass, MODULE_OPTIONS_TOKEN } =
  new ConfigurableModuleBuilder<RelayOptions>({ moduleName: 'Delivery' }).build();
