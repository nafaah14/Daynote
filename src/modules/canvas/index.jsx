import { lazy, Suspense, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { PenTool, FileText, Download, Share2, Trash2 } from 'lucide-react';
import { useRepo } from '../../core/db/repo';
import { getFile, sweepFiles, fileUsage, formatBytes } from '../../core/files';
import { Card, EmptyState } from '../../core/ui/components';
import { Tiles, Section, Cards, ItemCard, AddBar, Avatar } from '../../core/ui/kit';
import { PdfPreviewScreen } from '../../core/ui/PdfPreview';
import { DEFAULT_PAGE, PAPERS, QUALITY } from './pages';
import { BOARD_TYPE, PDF_TYPE, PDF_FILE } from './types';
import { dropLocal } from './store';
import { downloadBlob, shareBlob, pdfName } from './share';
import './canvas.css';

/**
 * Canvas — a board to draw on and drop screenshots onto, with page outlines to arrange by,
 * and PDFs made from it at the paper size and quality you pick. Boards keep until deleted;
 * a PDF keeps on its own (deleting the board leaves its PDFs). Pictures, drawings and PDFs
 * are files on the server (core/files), removed once their record has left the trash.
 *
 * The editor (Excalidraw, a few MB) loads only when a board is opened.
 */

// Excalidraw's fonts come from this site (copied at build, see vite.config.js), not a CDN.
if (typeof window !== 'undefined') window.EXCALIDRAW_ASSET_PATH = '/excalidraw/';

const Board = lazy(() => import('./Board'));
const opening = <div className="cv-layer"><div className="cv-loading">Opening…</div></div>;

const dateOf = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');

function BoardCard({ board, onOpen, onDelete }) {
  const n = board.data?.count || 0;
  return (
    <div className="cv-card">
      <button type="button" className="cv-card-open" onClick={onOpen}>
        <span className="cv-card-thumb">
          {board.data?.thumb ? <img src={board.data.thumb} alt="" /> : <PenTool size={26} />}
        </span>
        <span className="cv-card-body">
          <strong>{board.title || 'Untitled board'}</strong>
          <span>{dateOf(board.updatedAt)}{n ? ` · ${n} item${n === 1 ? '' : 's'}` : ' · empty'}</span>
        </span>
      </button>
      <button type="button" className="icon-btn cv-card-del" onClick={onDelete} aria-label={`Delete ${board.title}`} title="Delete board">
        <Trash2 size={15} />
      </button>
    </div>
  );
}

function CanvasScreen() {
  const repo = useRepo();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'pdfs' ? 'pdfs' : 'boards';
  const [draft, setDraft] = useState('');
  const [usage, setUsage] = useState(null);
  const [viewing, setViewing] = useState(null);   // { rec, blob }
  const [err, setErr] = useState('');

  const boards = repo.query({ type: BOARD_TYPE }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const pdfs = repo.query({ type: PDF_TYPE }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  useEffect(() => {
    if (!repo.cloud) return;
    sweepFiles().finally(() => fileUsage().then(setUsage).catch(() => {}));
  }, [repo.cloud]);

  const create = () => {
    const rec = repo.create(BOARD_TYPE, { title: draft.trim() || 'Untitled board', data: { page: DEFAULT_PAGE, count: 0 } });
    setDraft('');
    nav(`/canvas/${rec.id}`);
  };

  const removeBoard = (b) => {
    if (!window.confirm(`Delete "${b.title || 'Untitled board'}"?\n\nIt goes to the Trash for 5 days; after that its drawing and pictures are removed for good. PDFs made from it stay.`)) return;
    repo.softDelete(b.id);
    dropLocal(b.id);
  };

  const removePdf = (p) => {
    if (!window.confirm(`Delete the PDF "${p.title}"?\n\nIt goes to the Trash for 5 days; after that the file is removed for good.`)) return;
    repo.softDelete(p.id);
  };

  const fetchPdf = async (p) => getFile(p.id, PDF_FILE);
  const withPdf = (p, fn) => async () => {
    setErr('');
    try { await fn(await fetchPdf(p)); } catch (e) { setErr(e?.message || 'Could not open the PDF.'); }
  };
  const nameOf = (p) => p.data?.name || pdfName(p.title);

  const tiles = [
    { id: 'boards', label: 'Boards', icon: PenTool, count: boards.length, color: 'var(--accent-canvas)', sticky: true },
    { id: 'pdfs', label: 'PDFs', icon: FileText, count: pdfs.length, color: 'var(--accent-canvas)', sticky: true },
  ];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title serif">Canvas</h1>
          <p className="page-sub">Draw, drop in screenshots, lay them out on pages and make a PDF.</p>
        </div>
      </div>

      <Tiles tiles={tiles} cols={2} value={tab} onChange={(id) => setParams(id === 'pdfs' ? { tab: 'pdfs' } : {}, { replace: true })} />
      {err && <p className="cv-error">{err}</p>}

      {tab === 'boards' ? (
        boards.length ? (
          <Section label="Boards" count={boards.length}>
            <div className="cv-cards">
              {boards.map((b) => (
                <BoardCard key={b.id} board={b} onOpen={() => nav(`/canvas/${b.id}`)} onDelete={() => removeBoard(b)} />
              ))}
            </div>
          </Section>
        ) : (
          <Card>
            <EmptyState icon={PenTool} title="No boards yet"
              body="Name one below and press Enter. Draw on it, paste or add screenshots, and turn it into a PDF." />
          </Card>
        )
      ) : pdfs.length ? (
        <Section label="PDFs" count={pdfs.length}>
          <Cards>
            {pdfs.map((p) => {
              const d = p.data || {};
              const paper = PAPERS[d.paper]?.label || '';
              return (
                <ItemCard key={p.id}
                  lead={<Avatar color="var(--accent-canvas)"><FileText size={15} /></Avatar>}
                  title={p.title}
                  meta={[
                    `${d.pages || 0} page${d.pages === 1 ? '' : 's'}`,
                    paper && `${paper} ${d.orient === 'landscape' ? 'landscape' : 'portrait'}`,
                    QUALITY[d.quality]?.label,
                    d.size ? formatBytes(d.size) : null,
                    dateOf(p.createdAt),
                  ].filter(Boolean).join(' · ')}
                  onOpen={withPdf(p, (blob) => setViewing({ rec: p, blob }))}
                  actions={(
                    <>
                      <button type="button" className="icon-btn" title="Download" aria-label="Download"
                        onClick={withPdf(p, (blob) => downloadBlob(blob, nameOf(p)))}><Download size={15} /></button>
                      <button type="button" className="icon-btn" title="Share" aria-label="Share"
                        onClick={withPdf(p, async (blob) => { if (!(await shareBlob(blob, nameOf(p)))) downloadBlob(blob, nameOf(p)); })}>
                        <Share2 size={15} />
                      </button>
                      <button type="button" className="icon-btn" title="Delete" aria-label="Delete" onClick={() => removePdf(p)}><Trash2 size={15} /></button>
                    </>
                  )}
                />
              );
            })}
          </Cards>
        </Section>
      ) : (
        <Card>
          <EmptyState icon={FileText} title="No PDFs yet" body="Open a board and tap PDF. The ones you make are kept here until you delete them." />
        </Card>
      )}

      {usage && (
        <p className="cv-usage">Stored on the server: {formatBytes(usage.bytes)} in {usage.count} file{usage.count === 1 ? '' : 's'} (drawings, pictures and PDFs)</p>
      )}

      {tab === 'boards' && (
        <AddBar value={draft} onChange={setDraft} onSubmit={create} placeholder="New board — type a name, press Enter"
          accent="var(--accent-canvas)" />
      )}

      {viewing && (
        <PdfPreviewScreen title={viewing.rec.title} blob={viewing.blob} fileName={nameOf(viewing.rec)} onClose={() => setViewing(null)} />
      )}
    </div>
  );
}

export default {
  id: 'canvas',
  title: 'Canvas',
  icon: PenTool,
  accent: 'var(--accent-canvas)',
  tier: 'integrated',
  routes: [
    { path: '/canvas', element: <CanvasScreen /> },
    { path: '/canvas/:boardId', element: <Suspense fallback={opening}><Board /></Suspense> },
  ],
  renderRef: (record) => <span className="ref-chip">{record.title}</span>,
  search: ({ repo }, q) => [
    ...repo.query({ type: BOARD_TYPE }).filter((b) => (b.title || '').toLowerCase().includes(q))
      .map((b) => ({ id: b.id, title: b.title || 'Untitled board', sub: 'Canvas board', to: `/canvas/${b.id}` })),
    ...repo.query({ type: PDF_TYPE }).filter((p) => (p.title || '').toLowerCase().includes(q))
      .map((p) => ({ id: p.id, title: p.title, sub: 'Canvas PDF', to: '/canvas?tab=pdfs' })),
  ],
  quickActions: [{ id: 'new-board', label: 'New board', icon: PenTool, to: '/canvas' }],
};
