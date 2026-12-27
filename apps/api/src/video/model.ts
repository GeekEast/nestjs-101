// Build-time only. No inference process needs network access to a model registry.
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const base =
  'https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-en-20M-2023-02-17/resolve/d42f2d9f7ca24806fb667456a18a9f1b60f70d16/';
// SHA256SUMS format, including the model's vocabulary.
const checksums = `3810755ce7c3ab26b42a8bcf39d191308fa27fb0f53358823ba46141d03b7eb3  encoder-epoch-99-avg-1.int8.onnx
21e2a2acd961b3ac72f55be2f10f1a285e1b0b0ba010d7c0b6eab141411b163c  decoder-epoch-99-avg-1.int8.onnx
e085d73b593cf9b0707f370dbd656d58327d3fe36d80d849202ef81df02cb01e  joiner-epoch-99-avg-1.int8.onnx
49e3c2646595fd907228b3c6787069658f67b17377c60aeb8619c4551b2316fb  tokens.txt`;
async function install(dir: string) {
  await mkdir(dir, { recursive: true });
  for (const line of checksums.split('\n')) {
    const [expected, file] = line.trim().split(/\s+/);
    for (let i = 0; ; i++) {
      try {
        const res = await fetch(base + file, { signal: AbortSignal.timeout(90000) });
        if (!res.ok) throw Error('Model download failed ' + res.status);
        const bytes = Buffer.from(await res.arrayBuffer());
        if (createHash('sha256').update(bytes).digest('hex') !== expected)
          throw Error('Model integrity check failed');
        await writeFile(join(dir, file), bytes);
        break;
      } catch (error) {
        if (i >= 2) throw error;
      }
    }
  }
}
void install(process.argv[2]);
