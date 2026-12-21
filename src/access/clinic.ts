import { Inject, Injectable, Scope } from '@nestjs/common';
import {
  ContextId,
  ContextIdFactory,
  ContextIdStrategy,
  HostComponentInfo,
  REQUEST,
} from '@nestjs/core';
import type { Request } from 'express';
import type { Clinic } from '../appointments/domain';

// Only two preallocated keys. Never key a durable subtree by an arbitrary header.
export class ClinicContexts implements ContextIdStrategy<Request> {
  private readonly ids = { north: ContextIdFactory.create(), south: ContextIdFactory.create() };
  attach(id: ContextId, req: Request) {
    const clinic = req.header('x-clinic') === 'south' ? 'south' : 'north';
    return {
      resolve: (host: HostComponentInfo) => (host.isTreeDurable ? this.ids[clinic] : id),
      payload: { clinic },
    };
  }
}

@Injectable({ scope: Scope.REQUEST, durable: true })
export class ClinicPolicy {
  readonly cents: number;
  constructor(@Inject(REQUEST) context: { clinic: Clinic }) {
    this.cents = context.clinic === 'south' ? 6500 : 8000;
  }
}
