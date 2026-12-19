import dashboard from './modules/dashboard';
import reminders from './modules/reminders';
import tasks from './modules/tasks';
import lists from './modules/lists';
import roster from './modules/roster/roster';
import notes from './modules/notes/notes';
import payments from './modules/payments/payments';
import expenses from './modules/expenses';
import finance from './modules/finance';
import stock from './modules/stock/stock';
import links from './modules/links/links';
import orgstructure from './modules/orgstructure/orgstructure';
import overtime from './modules/overtime/overtime';
import sizes from './modules/sizes/sizes';
import personalInfo from './modules/personalInfo';
import converter from './modules/converter';
import timecalc from './modules/timecalc';
import unitreport from './modules/unitReport';
import ideas from './modules/ideas';
import fileOrganizer from './modules/fileOrganizer';
import roomscan from './modules/roomscan';
import workdist from './modules/workDistribution';
import canvas from './modules/canvas';
import trash from './modules/trash';
import hosted from './hosted';

/**
 * The only file you edit to add a capability.
 *
 * THE RULE THAT MAKES THIS LAST:
 *   modules import from core; core never imports from modules;
 *   modules never import each other.
 *
 * Directory looks like an exception — Roster shows directory people — but it
 * isn't. Person identity lives in core/people.js, and both modules talk to
 * that. Neither imports the other, so either could be deleted tomorrow.
 */
export const modules = [dashboard, reminders, tasks, lists, notes, links, payments, expenses, finance, stock, roster, orgstructure, workdist, overtime, sizes, personalInfo, ideas, fileOrganizer, converter, timecalc, unitreport, roomscan, canvas, trash, ...hosted];

export const integrated = modules.filter((m) => m.tier === 'integrated');
export const hostedApps = modules.filter((m) => m.tier === 'hosted');

export const allRoutes = modules.flatMap((m) => m.routes || []);

/**
 * The bottom bar's default before you've customised it. Capped, and defined
 * in exactly one place, because Layout (Settings) and AppShell each need this
 * same fallback and it drifting out of sync between them is exactly how the
 * bar quietly started defaulting to all 7 modules instead of 4 once Notes,
 * Roster and Mandarin joined — nothing enforced the cap on the DEFAULT itself,
 * only on manually adding beyond it.
 */
export const NAV_CAP = 6;
export const defaultNav = integrated.slice(0, NAV_CAP).map((m) => m.id);

/**
 * How the sidebar groups the apps (core/shell/Sidebar.jsx). A module not named here still
 * shows, under "More", so adding a module never hides it. Trash and Settings sit in the
 * sidebar's footer instead.
 */
export const NAV_GROUPS = [
  { id: 'today', label: 'Today', ids: ['dashboard', 'reminders', 'tasks'] },
  { id: 'capture', label: 'Notes & lists', ids: ['notes', 'lists', 'ideas', 'links', 'canvas'] },
  { id: 'money', label: 'Money', ids: ['finance', 'payments', 'expenses', 'stock'] },
  { id: 'work', label: 'Work', ids: ['roster', 'workdist', 'overtime', 'orgstructure', 'unitreport'] },
  { id: 'tools', label: 'Tools', ids: ['converter', 'timecalc', 'sizes', 'roomscan'] },
  { id: 'private', label: 'Private', ids: ['personalInfo'] },
];

const FOOTER = ['trash'];

export function navGroups() {
  const listed = [...integrated, ...hostedApps].filter((m) => !FOOTER.includes(m.id) && m.routes?.length);
  const byId = new Map(listed.map((m) => [m.id, m]));
  const groups = NAV_GROUPS
    .map((g) => ({ id: g.id, label: g.label, modules: g.ids.map((id) => byId.get(id)).filter(Boolean) }))
    .filter((g) => g.modules.length);
  const named = new Set(NAV_GROUPS.flatMap((g) => g.ids));
  const rest = listed.filter((m) => !named.has(m.id));
  return rest.length ? [...groups, { id: 'more', label: 'More', modules: rest }] : groups;
}
