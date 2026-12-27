import type { Share } from './share';
import type { LlmSettings } from '../types';
import { streamChat } from './llm/client';

export async function summarize(
  data: Share,
  settings: Pick<LlmSettings, 'endpointId' | 'chatModelId' | 'explainStyle'>,
  signal: AbortSignal,
  progress: (s: string) => void,
) {
  if (!settings.chatModelId) throw Error('先に設定でモデルを選択してください。');
  data = structuredClone(data);
  data.summary = true;
  for (const [i, t] of data.threads.entries()) {
    const lines = t.messages
      .map((m) => (m.role === 'user' ? '質問' : '回答') + '：' + m.content)
      .join('\n');
    const chunks = lines.match(/[\s\S]{1,1400}/gu) ?? [];
    const parts: string[] = [];
    for (const [j, text] of chunks.entries()) {
      signal.throwIfAborted();
      progress(
        '要約中 ' +
          (i + 1) +
          ' / ' +
          data.threads.length +
          ' 件（' +
          (j + 1) +
          ' / ' +
          chunks.length +
          '）',
      );
      let result = '';
      for await (const e of streamChat(
        {
          endpointId: settings.endpointId,
          modelId: settings.chatModelId,
          scope: { kind: 'document' },
          history: [],
          temperature: 0.2,
          maxTokens: 2048,
          explainStyle: settings.explainStyle,
          purpose: 'share-summary',
          userPrompt: text,
          retrieval: { modeUsed: 'bm25', citations: [] },
        },
        signal,
      )) {
        if (e.type === 'done' && e.finishReason === 'length')
          throw Error('生成上限で要約が途切れました。別のモデルかファイル共有をお試しください。');
        if (e.type === 'content') result += e.text;
        if (e.type === 'error') throw Error(e.message);
      }
      signal.throwIfAborted();
      if (!result.trim()) throw Error('要約を取得できませんでした。モデルの設定を確認してください。');
      parts.push(result.trim());
    }
    t.messages = [{ role: 'assistant', content: '【AI要約】\n' + parts.join('\n'), status: 'done' }];
  }
  return data;
}
