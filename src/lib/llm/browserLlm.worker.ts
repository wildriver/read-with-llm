/**
 * Dedicated Web Worker running Transformers.js v4 (`@huggingface/transformers`)
 * on WebGPU for both text chat and region VLM (image + text) inference.
 */
import {
  AutoModelForImageTextToText,
  AutoProcessor,
  env,
  InterruptableStoppingCriteria,
  RawImage,
  TextStreamer,
} from '@huggingface/transformers';
import type { PromptContentPart, PromptMessage } from './prompts';

env.allowLocalModels = false;
env.useBrowserCache = true;

type LoadMsg = { type: 'load'; loadId: number; modelId: string };
type GenerateMsg = {
  type: 'generate';
  requestId: number;
  modelId: string;
  messages: PromptMessage[];
  temperature: number;
  maxTokens: number;
  enableThinking?: boolean;
};
type AbortMsg = { type: 'abort'; requestId: number };
type UnloadMsg = { type: 'unload'; requestId: number };
type WorkerInMsg = LoadMsg | GenerateMsg | AbortMsg | UnloadMsg;

type ProcessorLike = {
  tokenizer: ConstructorParameters<typeof TextStreamer>[0];
  apply_chat_template(
    messages: Array<{ role: string; content: string | Array<{ type: 'text'; text: string } | { type: 'image' }> }>,
    options: { tokenize: false; add_generation_prompt: boolean; enable_thinking?: boolean },
  ): string;
  (text: string, images?: RawImage[]): Promise<Record<string, unknown>>;
};

type ModelLike = {
  generate(options: Record<string, unknown>): Promise<unknown>;
  dispose?: () => Promise<void> | void;
};

interface ProgressReport {
  status?: string;
  file?: string;
  name?: string;
  loaded?: number;
  total?: number;
  progress?: number;
}

const EOS_MARKER_RE = /<\|im_end\|>|<\|endoftext\|>|<turn\|>|<eos>|<end_of_turn>|<\|eot_id\|>/g;

let loadedModelId: string | null = null;
let loadedProcessor: ProcessorLike | null = null;
let loadedModel: ModelLike | null = null;
let activeLoadId: number | null = null;
let activeStopping: { requestId: number; criteria: InterruptableStoppingCriteria; aborted: boolean } | null = null;

function post(msg: Record<string, unknown>): void {
  self.postMessage(msg);
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function detectOptimalDtype(): Promise<'q4f16' | 'q4'> {
  try {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features?: { has(name: string): boolean } } | null> } }).gpu;
    if (!gpu) return 'q4';
    const adapter = await gpu.requestAdapter();
    return adapter?.features?.has('shader-f16') ? 'q4f16' : 'q4';
  } catch {
    return 'q4';
  }
}

async function disposeLoaded(): Promise<void> {
  const prevModel = loadedModel;
  loadedModel = null;
  loadedProcessor = null;
  loadedModelId = null;
  if (prevModel && typeof prevModel.dispose === 'function') {
    try {
      await prevModel.dispose();
    } catch {
      /* ignore teardown errors */
    }
  }
}

function makeProgressAggregator(loadId: number, modelId: string, rangeMin: number, rangeMax: number) {
  const files = new Map<string, { loaded: number; total: number }>();
  let lastPost = 0;

  return (report: ProgressReport) => {
    if (activeLoadId !== loadId) return;
    const file = report.file ?? report.name;
    const status = report.status ?? '';

    if (file) {
      const prev = files.get(file) ?? { loaded: 0, total: 0 };
      if (status === 'initiate') {
        if (!files.has(file)) files.set(file, { loaded: 0, total: 0 });
      } else if (status === 'progress' || status === 'download') {
        const total = typeof report.total === 'number' && report.total > 0 ? report.total : prev.total;
        const loaded = typeof report.loaded === 'number' && report.loaded >= 0 ? report.loaded : prev.loaded;
        files.set(file, { loaded: Math.min(loaded, total || loaded), total });
      } else if (status === 'done') {
        const total = typeof report.total === 'number' && report.total > 0 ? report.total : prev.total || prev.loaded;
        files.set(file, { loaded: total, total });
      }
    }

    let sumLoaded = 0;
    let sumTotal = 0;
    for (const f of files.values()) {
      sumLoaded += f.loaded;
      sumTotal += f.total;
    }

    const rawRatio =
      sumTotal > 0
        ? Math.min(1, Math.max(0, sumLoaded / sumTotal))
        : typeof report.progress === 'number' && Number.isFinite(report.progress)
          ? Math.min(1, Math.max(0, report.progress / 100))
          : 0;
    const ratio = rangeMin + rawRatio * (rangeMax - rangeMin);

    const now = performance.now();
    if (status === 'progress' && now - lastPost < 80) return;
    lastPost = now;

    let text = 'モデルを準備しています…';
    if (status === 'ready') {
      text = 'WebGPU シェーダーを初期化しています…';
    } else if (file) {
      const shortName = file.split('/').pop() ?? file;
      if (sumTotal > 0) {
        const mbLoaded = (sumLoaded / (1024 * 1024)).toFixed(0);
        const mbTotal = (sumTotal / (1024 * 1024)).toFixed(0);
        text = `${shortName} (${mbLoaded} / ${mbTotal} MB)`;
      } else {
        text = shortName;
      }
    }

    post({ type: 'progress', loadId, modelId, progress: ratio, text });
  };
}

async function handleLoad(msg: LoadMsg): Promise<void> {
  if (loadedModelId === msg.modelId && loadedModel && loadedProcessor) {
    post({ type: 'loaded', loadId: msg.loadId, modelId: msg.modelId });
    return;
  }

  activeLoadId = msg.loadId;
  await disposeLoaded();

  try {
    const dtype = await detectOptimalDtype();
    if (activeLoadId !== msg.loadId) return;

    const onProcessorProgress = makeProgressAggregator(msg.loadId, msg.modelId, 0, 0.03);
    post({
      type: 'progress',
      loadId: msg.loadId,
      modelId: msg.modelId,
      progress: 0,
      text: `プロセッサを読込中 (${dtype})…`,
    });

    const processor = (await AutoProcessor.from_pretrained(msg.modelId, {
      progress_callback: onProcessorProgress,
    })) as unknown as ProcessorLike;
    if (activeLoadId !== msg.loadId) return;

    const onModelProgress = makeProgressAggregator(msg.loadId, msg.modelId, 0.03, 0.99);
    post({
      type: 'progress',
      loadId: msg.loadId,
      modelId: msg.modelId,
      progress: 0.03,
      text: `モデル本体を読込中 (WebGPU / ${dtype})…`,
    });

    const model = (await AutoModelForImageTextToText.from_pretrained(msg.modelId, {
      device: 'webgpu',
      dtype,
      progress_callback: onModelProgress,
    })) as unknown as ModelLike;
    if (activeLoadId !== msg.loadId) {
      if (typeof model.dispose === 'function') await model.dispose();
      return;
    }

    loadedProcessor = processor;
    loadedModel = model;
    loadedModelId = msg.modelId;
    post({ type: 'loaded', loadId: msg.loadId, modelId: msg.modelId });
  } catch (err) {
    if (activeLoadId !== msg.loadId) return;
    await disposeLoaded();
    post({ type: 'load_error', loadId: msg.loadId, modelId: msg.modelId, message: errorMessage(err) });
  }
}

async function loadImageFromUrl(url: string): Promise<RawImage> {
  const res = await fetch(url);
  const blob = await res.blob();
  return RawImage.fromBlob(blob);
}

async function buildTemplateAndImages(messages: PromptMessage[]): Promise<{
  tplMessages: Array<{ role: string; content: string | Array<{ type: 'text'; text: string } | { type: 'image' }> }>;
  images: RawImage[];
}> {
  const tplMessages: Array<{ role: string; content: string | Array<{ type: 'text'; text: string } | { type: 'image' }> }> = [];
  const images: RawImage[] = [];

  for (const m of messages) {
    if (typeof m.content === 'string') {
      tplMessages.push({ role: m.role, content: m.content });
      continue;
    }
    const parts: Array<{ type: 'text'; text: string } | { type: 'image' }> = [];
    for (const part of m.content as PromptContentPart[]) {
      if (part.type === 'text') {
        parts.push({ type: 'text', text: part.text });
      } else if (part.type === 'image_url') {
        const raw = await loadImageFromUrl(part.image_url.url);
        images.push(raw);
        parts.push({ type: 'image' });
      }
    }
    tplMessages.push({ role: m.role, content: parts });
  }

  return { tplMessages, images };
}

async function handleGenerate(msg: GenerateMsg): Promise<void> {
  if (!loadedModel || !loadedProcessor || loadedModelId !== msg.modelId) {
    post({ type: 'gen_error', requestId: msg.requestId, message: 'Model not loaded' });
    return;
  }

  const stoppingCriteria = new InterruptableStoppingCriteria();
  activeStopping = { requestId: msg.requestId, criteria: stoppingCriteria, aborted: false };
  let emittedTokens = 0;

  try {
    const { tplMessages, images } = await buildTemplateAndImages(msg.messages);
    if (activeStopping?.requestId === msg.requestId && activeStopping.aborted) {
      post({ type: 'gen_aborted', requestId: msg.requestId });
      return;
    }

    const templateOpts: { tokenize: false; add_generation_prompt: boolean; enable_thinking?: boolean } = {
      tokenize: false,
      add_generation_prompt: true,
    };
    if (msg.enableThinking !== undefined) {
      templateOpts.enable_thinking = msg.enableThinking;
    }

    const prompt = loadedProcessor.apply_chat_template(tplMessages, templateOpts);
    const initialInThinking = /<think>\s*$/.test(prompt);
    const inputs = images.length > 0 ? await loadedProcessor(prompt, images) : await loadedProcessor(prompt);

    if (activeStopping?.requestId === msg.requestId && activeStopping.aborted) {
      post({ type: 'gen_aborted', requestId: msg.requestId });
      return;
    }

    post({ type: 'gen_start', requestId: msg.requestId, initialInThinking });

    const streamer = new TextStreamer(loadedProcessor.tokenizer, {
      skip_prompt: true,
      skip_special_tokens: false,
      token_callback_function: () => {
        emittedTokens++;
      },
      callback_function: (text: string) => {
        if (activeStopping?.requestId === msg.requestId && activeStopping.aborted) return;
        const cleaned = text.replace(EOS_MARKER_RE, '');
        if (cleaned) {
          post({ type: 'gen_chunk', requestId: msg.requestId, text: cleaned });
        }
      },
    });

    const useSampling = msg.temperature > 0.05;
    const genOpts: Record<string, unknown> = {
      ...inputs,
      max_new_tokens: msg.maxTokens,
      do_sample: useSampling,
      streamer,
      stopping_criteria: [stoppingCriteria],
    };
    if (useSampling) {
      genOpts.temperature = msg.temperature;
      genOpts.top_p = 0.9;
    }

    await loadedModel.generate(genOpts);

    if (activeStopping?.requestId === msg.requestId && activeStopping.aborted) {
      post({ type: 'gen_aborted', requestId: msg.requestId });
    } else {
      const finishReason = emittedTokens >= msg.maxTokens ? 'length' : 'stop';
      post({ type: 'gen_done', requestId: msg.requestId, finishReason });
    }
  } catch (err) {
    if (activeStopping?.requestId === msg.requestId && activeStopping.aborted) {
      post({ type: 'gen_aborted', requestId: msg.requestId });
    } else {
      post({ type: 'gen_error', requestId: msg.requestId, message: errorMessage(err) });
    }
  } finally {
    if (activeStopping?.requestId === msg.requestId) {
      activeStopping = null;
    }
  }
}

self.onmessage = (event: MessageEvent<WorkerInMsg>) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  switch (msg.type) {
    case 'load':
      void handleLoad(msg);
      break;
    case 'generate':
      void handleGenerate(msg);
      break;
    case 'abort':
      if (activeStopping && activeStopping.requestId === msg.requestId) {
        activeStopping.aborted = true;
        activeStopping.criteria.interrupt();
      }
      break;
    case 'unload':
      activeLoadId = null;
      if (activeStopping) {
        activeStopping.aborted = true;
        activeStopping.criteria.interrupt();
      }
      void disposeLoaded().finally(() => {
        post({ type: 'unloaded', requestId: msg.requestId });
      });
      break;
  }
};
