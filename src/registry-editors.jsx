import { useEffect } from 'react';
import { useEditors } from './core/ui/editors';
import { renderEditor as todoEditor } from './modules/todo';
import { renderEditor as noteEditor } from './modules/notes/notes';
import { renderEditor as listEditor } from './modules/lists';
import { renderEditor as paymentEditor } from './modules/payments/payments';
import { renderEditor as linkEditor } from './modules/links/links';
import { renderEditor as stockEditor } from './modules/stock/stock';
import { renderEditor as ideaEditor } from './modules/ideas';

/**
 * Wires each module's editor into the shared EditorHost.
 *
 * Kept here, alongside registry.js, rather than in each module, so the set of
 * editable-from-anywhere modules is visible in one place — and so core stays
 * unaware of which modules exist. A module with no meaningful "open by
 * record" editor simply isn't listed.
 */
const EDITORS = {
  todo: todoEditor,
  // Records are found by their type's first word: the two kinds To do shows.
  reminders: todoEditor,
  tasks: todoEditor,
  notes: noteEditor,
  lists: listEditor,
  payments: paymentEditor,
  links: linkEditor,
  stock: stockEditor,
  ideas: ideaEditor,
};

export function ModuleEditors() {
  const { register } = useEditors();
  useEffect(() => {
    const unregs = Object.entries(EDITORS).map(([id, fn]) => register(id, fn));
    return () => unregs.forEach((u) => u());
  }, [register]);
  return null;
}
