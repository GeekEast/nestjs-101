import { parentPort, workerData } from 'node:worker_threads';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

async function render({ id, types }: { id: string; types: string[] }) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  for (const type of types) {
    const page = doc.addPage([595, 842]);
    page.drawRectangle({ x: 0, y: 715, width: 595, height: 127, color: rgb(0.06, 0.22, 0.26) });
    page.drawText('CareFlow   /   TRAINING ENVIRONMENT', {
      x: 40,
      y: 775,
      size: 18,
      font,
      color: rgb(1, 1, 1),
    });
    page.drawText('SIMULATION ONLY   -   INVALID FOR CLINICAL USE', {
      x: 40,
      y: 660,
      size: 16,
      font,
      color: rgb(0.7, 0.1, 0.1),
    });
    page.drawText('Workflow event: ' + type, { x: 40, y: 565, size: 20, font });
    page.drawText('Synthetic visit: ' + id, { x: 40, y: 510, size: 13 });
    page.drawText('No medical advice, patient details or authorization included.', {
      x: 40,
      y: 470,
      size: 13,
    });
  }
  const bytes = await doc.save();
  parentPort!.postMessage(bytes);
}
void render(workerData);
