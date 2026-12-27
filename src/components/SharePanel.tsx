import { useEffect, useRef, useState } from 'react';
import { Share2 } from 'lucide-react';
import type { UsePdfDocumentResult } from '../hooks/usePdfDocument';
import type { UseLlmChatResult } from '../hooks/useLlmChat';
import type { LlmSettings } from '../types';
import { cropPdfRegion } from '../lib/pdf/pdfLoader';
import { summarize } from '../lib/shareSummary';
import { fromHash, pack, restore, shareUrl, snapshot, unpack, type Share } from '../lib/share';

const button =
  'rounded-lg border border-stone-300 px-3 py-2 text-sm hover:bg-stone-100 disabled:opacity-40';

export function SharePanel({
  pdf,
  chat,
  settings,
  onImported,
}: {
  pdf: UsePdfDocumentResult;
  chat: UseLlmChatResult;
  settings: LlmSettings;
  onImported: () => void;
}) {
  const [initialHash] = useState(() => (location.hash.startsWith('#rwl=') ? location.hash : ''));
  const dialog = useRef<HTMLDialogElement>(null);
  const [incoming, setIncoming] = useState<Share | null>(null);
  const [link, setLink] = useState('');
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const controller = useRef<AbortController | null>(null);
  const id = pdf.documentId;
  const enabled = chat.ready && !chat.isStreaming && !busy;
  const count = chat.threads.filter((t) => t.documentId === id && t.messages.length).length;
  useEffect(() => {
    if (!initialHash) return;
    let live = true;
    history.replaceState(history.state, '', location.pathname + location.search);
    fromHash(initialHash)
      .then((data) => {
        if (live) setIncoming(data);
      })
      .catch(() => {
        if (live) setError('共有リンクが壊れているか、途中で切れています。');
      })
      .finally(() => {
        if (live) dialog.current?.showModal();
      });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    setLink('');
    setPreview('');
    setNotice('');
    return () => controller.current?.abort();
  }, [id]);
  async function run(job: (signal: AbortSignal) => Promise<void>) {
    const c = new AbortController();
    controller.current = c;
    setBusy('処理中…');
    setError('');
    setNotice('');
    try {
      await job(c.signal);
    } catch (e) {
      if (!c.signal.aborted) setError(e instanceof Error ? e.message : '処理に失敗しました。');
    } finally {
      setBusy('');
      controller.current = null;
    }
  }
  function create(mode: 'link' | 'summary' | 'file') {
    void run(async (signal) => {
      setLink('');
      setPreview('');
      let data = snapshot(id!, chat.threads);
      if (mode === 'file') {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(await pack(data));
        a.download = pdf.fileName.replace(/\.pdf$/i, '') + '.rwl';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
        return;
      }
      if (mode === 'summary') {
        data = await summarize(data, settings, signal, setBusy);
        setPreview(data.threads.map((t) => t.title + '\n' + t.messages[0]!.content).join('\n\n'));
      }
      const url = await shareUrl(location.href, pdf.sourceUrl, data);
      signal.throwIfAborted();
      setLink(url);
    });
  }
  return (
    <>
      <button
        type="button"
        className={button + ' flex items-center gap-1'}
        title="議論を共有・読み込み"
        aria-label="議論を共有・読み込み"
        onClick={() => {
          setLink('');
          setPreview('');
          setError('');
          setNotice('');
          dialog.current?.showModal();
        }}
      >
        <Share2 size={15} />
        <span className="hidden md:inline">共有</span>
        {incoming && '●'}
      </button>
      <dialog
        ref={dialog}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        className="m-auto w-[min(92vw,32rem)] max-h-[85vh] rounded-2xl bg-white p-6 text-sm leading-relaxed text-stone-800 shadow-xl backdrop:bg-black/40"
      >
        <div className="flex flex-col gap-4 whitespace-normal">
          <div className="flex justify-between">
            <h2 className="text-lg font-bold">議論を共有</h2>
            <button disabled={!!busy} onClick={() => dialog.current?.close()}>
              閉じる
            </button>
          </div>
          {incoming ? (
            <>
              <p>
                {incoming.summary ? 'AI要約' : '会話'} {incoming.threads.length}{' '}
                件を受け取りました。取り込むと文書全体の会話には追記し、選択箇所は新しいスレッドとして保存します。信頼できる相手のデータだけを取り込んでください。
              </p>
              <div className="max-h-40 overflow-auto rounded bg-stone-50 p-3">
                {incoming.threads.map((t, i) => (
                  <p key={i}>{t.title}</p>
                ))}
              </div>
              {id !== incoming.pdf && (
                <p>同じPDFを開いてください。いったん閉じても「共有」から取り込めます。</p>
              )}
              <button
                className={button}
                disabled={!enabled || id !== incoming.pdf}
                onClick={() =>
                  run(async () => {
                    const threads = await restore(incoming, id!, pdf.pageCount, (p, r) =>
                      cropPdfRegion(pdf.pdfDoc!, p, r, 0),
                    );
                    await chat.importThreads(threads);
                    setIncoming(null);
                    dialog.current?.close();
                    onImported();
                  })
                }
              >
                このPDFに取り込む
              </button>
              <button disabled={!!busy} onClick={() => setIncoming(null)}>
                取り込まずに戻る
              </button>
            </>
          ) : (
            <>
              <p>
                {id ? pdf.fileName + ' の会話 ' + count + ' 件' : 'まずPDFを開いてください。'}
                　共有するのは全スレッドの会話、選択した原文、ページ番号と座標です。PDF本体は含みません。
              </p>
              <p className="rounded-lg bg-amber-50 p-3 text-xs">
                リンクやファイルを持つ人は内容を読めます。暗号化されず、送信後の取り消しもできません。
                {pdf.sourceUrl
                  ? 'リンクには次のPDFのURLも含まれます。非公開URLや認証情報を含む場合は共有しないでください。'
                  : '受け手にも同じPDFが必要です。'}
                <span className="block break-all">{pdf.sourceUrl}</span>
              </p>
              <fieldset disabled={!enabled || !count} className="grid gap-2">
                <button className={button} onClick={() => create('link')}>
                  全会話のリンクを作成
                </button>
                <button className={button} onClick={() => create('summary')}>
                  ローカルAIで要約してリンクを作成
                </button>
                <small className="break-all">
                  要約モデル　{settings.chatModelId || '未選択'}（{settings.endpointId}）
                </small>
                <button className={button} onClick={() => create('file')}>
                  全会話をファイルに保存（.rwl）
                </button>
              </fieldset>
              {preview && (
                <pre className="max-h-40 overflow-auto whitespace-pre-wrap text-xs">{preview}</pre>
              )}
              {link && (
                <>
                  <textarea
                    readOnly
                    aria-label="共有リンク"
                    value={link}
                    onFocus={(e) => e.target.select()}
                    className="rounded border p-2 text-xs"
                  />
                  <p>{link.length.toLocaleString()} 文字。長いリンクは送信先で切れることがあります。</p>
                  <button
                    className={button}
                    onClick={() =>
                      run(async () => {
                        await navigator.clipboard.writeText(link);
                        setNotice('コピーしました');
                      })
                    }
                  >
                    リンクをコピー
                  </button>
                </>
              )}
              <label className="border-t pt-3">
                受け取ったファイルを読み込む
                <input
                  type="file"
                  accept=".rwl"
                  disabled={!!busy}
                  className="mt-2 block w-full file:rounded file:bg-stone-100 file:p-2"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file)
                      void run(async () => {
                        setIncoming(await unpack(file));
                        setLink('');
                        setPreview('');
                      });
                  }}
                />
              </label>
            </>
          )}
          {busy && (
            <p role="status">
              {busy}{' '}
              {busy.startsWith('要約') && (
                <button onClick={() => controller.current?.abort()}>中止</button>
              )}
            </p>
          )}
          {notice && <p role="status">{notice}</p>}
          {error && (
            <p role="alert" className="text-rose-700">
              {error}
            </p>
          )}
        </div>
      </dialog>
    </>
  );
}
