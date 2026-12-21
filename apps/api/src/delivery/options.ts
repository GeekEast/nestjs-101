import { ConfigurableModuleBuilder } from '@nestjs/common';
import { Channels } from '@careflow/contracts';

export const { ConfigurableModuleClass, MODULE_OPTIONS_TOKEN } =
  new ConfigurableModuleBuilder<Channels>({ moduleName: 'Delivery' }).build();
