import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  ServiceUnavailableException,
  StreamableFile,
} from '@nestjs/common';
import { ApiProduces, ApiTags } from '@nestjs/swagger';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { Current } from '../access/access';
import { Actor, RuleViolation } from '../appointments/domain';
import { Charts } from './consultations';

@ApiTags('Training PDF')
@Controller('appointments')
export class DocumentsController {
  private busy = false;
  constructor(private readonly charts: Charts) {}
  @Get(':id/documents.pdf')
  @ApiProduces('application/pdf')
  async render(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    const { documents } = await this.charts.read(actor, id);
    if (!documents.length) throw new RuleViolation('missing');
    if (this.busy) throw new ServiceUnavailableException('Printer busy');
    this.busy = true;
    try {
      const bytes = await new Promise<Uint8Array>((resolve, reject) => {
        const worker = new Worker(join(__dirname, 'pdf.worker.js'), {
          workerData: { id, types: documents },
        });
        worker.once('message', resolve);
        worker.once('error', reject);
        worker.once('exit', () => reject(new Error('No PDF')));
      });
      return new StreamableFile(Buffer.from(bytes), {
        type: 'application/pdf',
        disposition: 'attachment; filename="simulation.pdf"',
      });
    } finally {
      this.busy = false;
    }
  }
}
