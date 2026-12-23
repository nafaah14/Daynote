import { useEffect } from 'react';
import { widgetFigures } from './figures';
import { WIDGET } from './load';

export { widgetFigures };

const OPENED = new Date().toISOString();

/** Keeps the record up to date while Finance is open: a moment after a change, only when a figure moved. */
export function useWidgetFigures(fin) {
  useEffect(() => {
    const { repo } = fin;
    // Never from a part-read copy: after this session's first sync.
    if (!fin.txns.length || (repo.cloud && (repo.syncing || !(repo.lastSyncedAt > OPENED)))) return undefined;
    const timer = setTimeout(() => {
      const data = widgetFigures(fin);
      const rec = fin.widgetRec;
      if (rec && JSON.stringify(rec.data) === JSON.stringify(data)) return;
      if (rec) repo.update(rec.id, { data });
      else repo.create(WIDGET, { title: 'Finance figures for the home screen', data });
    }, 1500);
    return () => clearTimeout(timer);
  }, [fin]);
}
