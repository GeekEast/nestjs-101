import { parentPort, workerData } from 'node:worker_threads';
import { PDFDocument, PDFDict, PDFStream } from 'pdf-lib';

// Run only on scanned content, in a disposable thread with a time and heap budget.
// This is a format check for the synthetic lab, not a content disarm service.
async function inspect(bytes: Buffer, format: string) {
  const sized = (w: number, h: number) => w > 0 && h > 0 && w * h <= 12_000_000;
  if (format === 'pdf') {
    const doc = await PDFDocument.load(bytes, {
      throwOnInvalidObject: true,
      updateMetadata: false,
    });
    const pages = doc.getPageCount();
    if (pages < 1 || pages > 50) return false;
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      const dict = obj instanceof PDFStream ? obj.dict : obj;
      if (
        dict instanceof PDFDict &&
        dict
          .keys()
          .some((key) =>
            [
              'OpenAction',
              'AA',
              'AcroForm',
              'EmbeddedFiles',
              'JS',
              'JavaScript',
              'RichMediaContent',
            ].includes(key.decodeText()),
          )
      )
        return false;
    }
    return true;
  }
  const doc = await PDFDocument.create();
  if (format === 'png' && !sized(bytes.readUInt32BE(16), bytes.readUInt32BE(20))) return false;
  if (format === 'jpg' && !bytes.includes(Buffer.from([255, 218]))) return false;
  const image =
    format === 'png' ? await doc.embedPng(bytes) : await doc.embedJpg(Uint8Array.from(bytes));
  return sized(image.width, image.height);
}
void inspect(Buffer.from(workerData.bytes), workerData.format).then(
  (ok) => parentPort?.postMessage(ok),
  () => parentPort?.postMessage(false),
);
