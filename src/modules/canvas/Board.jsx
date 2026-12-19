import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Excalidraw, MainMenu, CaptureUpdateAction, convertToExcalidrawElements, getSceneVersion,
} from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import { ArrowLeft, Grid3x3, FileDown, ImagePlus, CloudOff, Check, LoaderCircle, PenTool } from 'lucide-react';
import { useRepo } from '../../core/db/repo';
import { putFile, pruneFiles } from '../../core/files';
import { Button, Card, EmptyState } from '../../core/ui/components';
import { pageOf, gridLines, pageCells, unionOf } from './pages';
import { elementBoxes, liveElements, thumbnailOf } from './render';
import { loadScene, saveScene, pushLocal, keepPicture, loadPicture } from './store';
import { readPicture, placePictures, blobToDataUrl } from './pictures';
import PrintPreview from './PrintPreview';
import { PenButton, PenPanel, savedPen } from './Pen';
import './canvas.css';
import { useBackTo } from '../../core/backTo';

const SAVE_AFTER_MS = 1200;
const RECORD_EVERY_MS = 15000;   // the record's sceneAt needn't move on every stroke
const RETRY_MS = 30000;

const isDark = () => document.documentElement.dataset.tone === 'dark';
const imageIds = (elements) => [...new Set(liveElements(elements)
  .filter((e) => e.type === 'image' && e.fileId).map((e) => e.fileId))];

/* ------------------------------ page grid ------------------------------ */

/** Page outlines over the drawing, numbered where something would print. Never takes a tap. */
function PageGrid({ api, page, tick }) {
  const st = api.getAppState();
  const z = st.zoom.value;
  const view = { x0: -st.scrollX, y0: -st.scrollY, x1: -st.scrollX + st.width / z, y1: -st.scrollY + st.height / z };
  const { xs, ys } = gridLines(page, view);
  const elements = api.getSceneElements();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const cells = useMemo(() => pageCells(elementBoxes(elements), page, { skipBlank: true }), [getSceneVersion(elements), page]);
  const sx = (x) => (x + st.scrollX) * z;
  const sy = (y) => (y + st.scrollY) * z;
  void tick;
  return (
    <svg className="cv-grid" width={st.width} height={st.height} aria-hidden="true">
      {xs.map((x) => <line key={`x${x}`} x1={sx(x)} x2={sx(x)} y1={0} y2={st.height} />)}
      {ys.map((y) => <line key={`y${y}`} y1={sy(y)} y2={sy(y)} x1={0} x2={st.width} />)}
      {cells.filter((c) => c.x < view.x1 && c.x + c.w > view.x0 && c.y < view.y1 && c.y + c.h > view.y0).map((c) => (
        <text key={c.n} x={sx(c.x) + 8} y={sy(c.y) + 18} className="cv-grid-label">{`Page ${c.n}`}</text>
      ))}
    </svg>
  );
}

/* -------------------------------- editor ------------------------------- */

function Editor({ boardId, initialScene }) {
  const repo = useRepo();
  const nav = useNavigate();
  const record = repo.get(boardId);
  const page = pageOf(record?.data?.page);
  const [api, setApi] = useState(null);
  const [host, setHost] = useState(null);
  const [tick, setTick] = useState(0);
  const [status, setStatus] = useState('saved');   // saved | saving | waiting | error
  const [error, setError] = useState('');
  const [waitingPics, setWaitingPics] = useState(0);
  const [printing, setPrinting] = useState(false);
  const [penOpen, setPenOpen] = useState(false);
  const [title, setTitle] = useState(record?.title || '');
  const wrapRef = useRef(null);
  const fileInput = useRef(null);

  const latest = useRef({ elements: initialScene.elements || [], bg: initialScene.bg || '#ffffff' });
  const versionRef = useRef(getSceneVersion(initialScene.elements || []));
  const openedVersion = useRef(versionRef.current);
  const bgRef = useRef(initialScene.bg || '#ffffff');
  const uploaded = useRef(new Set(imageIds(initialScene.elements)));
  const uploading = useRef(new Set());
  const saveTimer = useRef(null);
  const dirty = useRef(false);
  const pendingAt = useRef(null);
  const recordTimer = useRef(null);
  const frame = useRef(0);

  const patchData = useCallback((fields) => {
    const cur = repo.get(boardId);
    if (cur) repo.update(boardId, { data: { ...cur.data, ...fields } });
  }, [repo, boardId]);

  const flushRecord = useCallback(() => {
    clearTimeout(recordTimer.current);
    recordTimer.current = null;
    if (!pendingAt.current) return;
    patchData({ sceneAt: pendingAt.current, count: liveElements(latest.current.elements).length });
    pendingAt.current = null;
  }, [patchData]);

  const uploaded_ = useCallback((at) => {
    pendingAt.current = at;
    if (!recordTimer.current) recordTimer.current = setTimeout(flushRecord, RECORD_EVERY_MS);
  }, [flushRecord]);

  const save = useCallback(async () => {
    clearTimeout(saveTimer.current);
    if (!dirty.current) return;
    dirty.current = false;
    const { elements, bg } = latest.current;
    setStatus('saving');
    try {
      const at = await saveScene(boardId, liveElements(elements), bg);
      if (at) { uploaded_(at); setStatus(dirty.current ? 'saving' : 'saved'); } else setStatus('waiting');
      setError('');
    } catch (e) {
      setStatus('error');
      setError(e?.message || 'Could not save.');
    }
  }, [boardId, uploaded_]);

  const uploadPicture = useCallback(async (id, file) => {
    uploading.current.add(id);
    setWaitingPics(uploading.current.size);
    try {
      const blob = file.blob || await (await fetch(file.dataURL)).blob();
      await keepPicture(boardId, id, blob);
      await putFile(boardId, id, blob);
      uploaded.current.add(id);
    } catch (e) {
      if (e?.status === 413 || e?.status === 415 || e?.status === 507) { setStatus('error'); setError(e.message); }
    } finally {
      uploading.current.delete(id);
      setWaitingPics(uploading.current.size);
    }
  }, [boardId]);

  const onChange = useCallback((elements, appState, files) => {
    latest.current = { elements, bg: appState.viewBackgroundColor };
    for (const [id, f] of Object.entries(files || {})) {
      if (!uploaded.current.has(id) && !uploading.current.has(id)) uploadPicture(id, f);
    }
    const v = getSceneVersion(elements);
    if (v !== versionRef.current || appState.viewBackgroundColor !== bgRef.current) {
      versionRef.current = v;
      bgRef.current = appState.viewBackgroundColor;
      dirty.current = true;
      setStatus('saving');
      clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(save, SAVE_AFTER_MS);
    }
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => setTick((t) => t + 1));
  }, [save, uploadPicture]);

  // The pictures the drawing uses: this device's copies, else the server's.
  useEffect(() => {
    if (!api) return undefined;
    let off = false;
    (async () => {
      for (const id of imageIds(initialScene.elements)) {
        try {
          const blob = await loadPicture(boardId, id);
          if (off) return;
          api.addFiles([{ id, mimeType: blob.type, dataURL: await blobToDataUrl(blob), created: Date.now() }]);
        } catch { /* shows as a missing picture */ }
      }
    })();
    const unsub = api.onScrollChange(() => {
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => setTick((t) => t + 1));
    });
    setHost(wrapRef.current?.querySelector('.excalidraw') || null);
    return () => { off = true; unsub?.(); };
  }, [api, boardId, initialScene]);

  // A save made offline goes up when the connection is back (and every half minute meanwhile).
  useEffect(() => {
    if (status !== 'waiting') return undefined;
    const retry = async () => {
      const at = await pushLocal(boardId);
      if (at) { uploaded_(at); setStatus('saved'); }
      for (const [id, f] of Object.entries(api?.getFiles() || {})) {
        if (!uploaded.current.has(id) && !uploading.current.has(id)) uploadPicture(id, f);
      }
    };
    const t = setInterval(retry, RETRY_MS);
    window.addEventListener('online', retry);
    return () => { clearInterval(t); window.removeEventListener('online', retry); };
  }, [status, boardId, api, uploaded_, uploadPicture]);

  /** Everything owed on leaving: the last save, the record, a fresh thumbnail, dropped pictures. */
  const finish = useCallback(async () => {
    await save();
    flushRecord();
    const files = api?.getFiles() || {};
    const elements = latest.current.elements;
    if (getSceneVersion(elements) !== openedVersion.current) {
      openedVersion.current = getSceneVersion(elements);
      const thumb = await thumbnailOf(elements, files).catch(() => null);
      patchData({ thumb, count: liveElements(elements).length });
    }
    if (!uploading.current.size) pruneFiles(boardId, imageIds(elements)).catch(() => {});
  }, [api, save, flushRecord, patchData, boardId]);

  useEffect(() => {
    document.documentElement.classList.add('cv-open');
    return () => document.documentElement.classList.remove('cv-open');
  }, []);

  const finishRef = useRef(finish);
  finishRef.current = finish;
  useEffect(() => () => { finishRef.current(); }, []);

  const leave = async () => {
    await finish();
    nav('/canvas');
  };

  const rename = () => {
    const t = title.trim() || 'Untitled board';
    setTitle(t);
    if (t !== record?.title) repo.update(boardId, { title: t });
  };

  // What the preview prints: the drawing as it is now (not re-read on every redraw).
  const openPrint = () => {
    if (!api) return;
    save();
    setPrinting({ elements: liveElements(api.getSceneElements()), files: api.getFiles() });
  };

  const setPage = (next) => patchData({ page: { ...page, ...next } });

  const addPictures = async (fileList) => {
    if (!api || !fileList?.length) return;
    const pics = [];
    for (const f of [...fileList].filter((x) => x.type.startsWith('image/'))) {
      try { pics.push(await readPicture(f)); } catch (e) { setError(e.message); }
    }
    if (!pics.length) return;
    const existing = api.getSceneElementsIncludingDeleted();
    const spots = placePictures(pics, page, unionOf(elementBoxes(existing)));
    api.addFiles(pics.map((p) => ({ id: p.id, mimeType: p.mimeType, dataURL: p.dataURL, created: Date.now() })));
    pics.forEach((p) => { uploadPicture(p.id, p); });
    const added = convertToExcalidrawElements(pics.map((p, i) => ({ type: 'image', fileId: p.id, ...spots[i] })))
      .map((el) => ({ ...el, status: 'saved' }));
    api.updateScene({ elements: [...existing, ...added], captureUpdate: CaptureUpdateAction.IMMEDIATELY });
    api.scrollToContent(added, { fitToViewport: true, viewportZoomFactor: 0.9, animate: true });
  };

  const statusChip = status === 'error'
    ? <span className="cv-status is-error" title={error}>{error || 'Not saved'}</span>
    : status === 'waiting' || waitingPics
      ? <span className="cv-status is-wait"><CloudOff size={13} />{waitingPics ? `${waitingPics} picture${waitingPics > 1 ? 's' : ''} uploading` : 'Saved on this device'}</span>
      : status === 'saving'
        ? <span className="cv-status"><LoaderCircle size={13} className="cv-spin" />Saving</span>
        : <span className="cv-status is-ok"><Check size={13} />Saved</span>;

  return (
    <div className="cv-layer">
      <header className="cv-bar">
        <button type="button" className="icon-btn" onClick={leave} aria-label="Back to boards"><ArrowLeft size={19} /></button>
        <input className="cv-title" value={title} onChange={(e) => setTitle(e.target.value)} onBlur={rename}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} aria-label="Board name" />
        {statusChip}
        <div className="cv-bar-actions">
          <PenButton api={api} tick={tick} open={penOpen} onToggle={() => setPenOpen((o) => !o)} />
          <button type="button" className="cv-btn" onClick={() => fileInput.current?.click()} title="Add pictures — one per page">
            <ImagePlus size={17} /><span>Pictures</span>
          </button>
          <button type="button" className={`cv-btn ${page.grid ? 'is-on' : ''}`} aria-pressed={page.grid}
            onClick={() => setPage({ grid: !page.grid })} title="Show the page outlines">
            <Grid3x3 size={17} /><span>Pages</span>
          </button>
          <button type="button" className="cv-btn is-primary" onClick={openPrint}>
            <FileDown size={17} /><span>PDF</span>
          </button>
        </div>
        <input ref={fileInput} type="file" accept="image/*" multiple hidden
          onChange={(e) => { addPictures(e.target.files); e.target.value = ''; }} />
      </header>

      <div className="cv-stage" ref={wrapRef}>
        <Excalidraw
          excalidrawAPI={setApi}
          initialData={{
            elements: initialScene.elements || [],
            appState: { viewBackgroundColor: initialScene.bg || '#ffffff', theme: isDark() ? 'dark' : 'light', ...savedPen() },
            scrollToContent: true,
          }}
          onChange={onChange}
          theme={isDark() ? 'dark' : 'light'}
          name={title}
          UIOptions={{
            canvasActions: {
              loadScene: false, saveToActiveFile: false, export: false, toggleTheme: false,
              saveAsImage: true, clearCanvas: true, changeViewBackgroundColor: true,
            },
          }}
        >
          <MainMenu>
            <MainMenu.Item icon={<ImagePlus size={16} />} onSelect={() => fileInput.current?.click()}>Add pictures</MainMenu.Item>
            <MainMenu.Item icon={<FileDown size={16} />} onSelect={openPrint}>Make a PDF</MainMenu.Item>
            <MainMenu.Item icon={<Grid3x3 size={16} />} onSelect={() => setPage({ grid: !page.grid })}>
              {page.grid ? 'Hide page outlines' : 'Show page outlines'}
            </MainMenu.Item>
            <MainMenu.Separator />
            <MainMenu.DefaultItems.SaveAsImage />
            <MainMenu.DefaultItems.ChangeCanvasBackground />
            <MainMenu.DefaultItems.ClearCanvas />
            <MainMenu.DefaultItems.Help />
          </MainMenu>
        </Excalidraw>
        {api && host && page.grid && createPortal(<PageGrid api={api} page={page} tick={tick} />, host)}
      </div>

      {penOpen && api && <PenPanel api={api} tick={tick} dark={isDark()} onClose={() => setPenOpen(false)} />}

      {printing && (
        <PrintPreview
          boardId={boardId}
          title={title}
          elements={printing.elements}
          files={printing.files}
          page={page}
          onPage={setPage}
          onClose={() => setPrinting(false)}
        />
      )}
    </div>
  );
}

export default function BoardScreen() {
  const { boardId } = useParams();
  const repo = useRepo();
  const nav = useNavigate();
  const backTo = useBackTo();
  const record = repo.get(boardId);
  const exists = !!record && !record.deletedAt;
  const [loaded, setLoaded] = useState(null);

  useEffect(() => {
    if (!exists) return undefined;
    let off = false;
    loadScene(boardId, repo.get(boardId)).then((r) => { if (!off) setLoaded(r); });
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardId, exists]);

  if (!exists) {
    if (repo.loading) return <div className="cv-layer"><div className="cv-loading">Opening…</div></div>;
    return (
      <div className="page">
        <Card>
          <EmptyState icon={PenTool} title="Board not found" body="It may have been deleted."
            action={<Button variant="outline" size="sm" onClick={() => backTo('/canvas')}>Back to boards</Button>} />
        </Card>
      </div>
    );
  }
  if (!loaded) return <div className="cv-layer"><div className="cv-loading">Opening…</div></div>;
  return <Editor key={boardId} boardId={boardId} initialScene={loaded.scene} />;
}
