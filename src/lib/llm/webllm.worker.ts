/**
 * Module Web Worker hosting the WebLLM engine (WebGPU inference off the main
 * thread). Created from `webllm.ts` via
 * `new Worker(new URL('./webllm.worker.ts', import.meta.url), { type: 'module' })`.
 */
import { WebWorkerMLCEngineHandler } from '@mlc-ai/web-llm';

const handler = new WebWorkerMLCEngineHandler();

self.onmessage = (event: MessageEvent) => {
  handler.onmessage(event);
};
