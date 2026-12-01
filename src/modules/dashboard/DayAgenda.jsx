import { useState } from 'react';
import { ChevronLeft, ChevronRight, Sunrise } from 'lucide-react';
import { useRepo } from '../../core/db/repo';
import { startOfDay } from '../../core/dates';
import { getAllItemsForDate } from '../../core/dashboardRegistry';
import { AgendaRow } from './AgendaRow';

const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const sameDay = (a, b) => startOfDay(a).getTime() === startOfDay(b).getTime();
/** Sunday of the week `d` is in (weeks start on Sunday, as in the Maldives). */
const weekStart = (d) => addDays(startOfDay(d), -startOfDay(d).getDay());

/**
 * The agenda (v1.4): a week strip — tap a day, arrows move a week, a dot marks days with
 * something on — then that day's items. Same items as before: chronological, then Reminders →
 * Tasks → Lists → Payments as a tiebreak (MODULE_ORDER in dashboardRegistry.js).
 */
export function DayAgenda() {
  const repo = useRepo();
  const [date, setDate] = useState(() => startOfDay(new Date()));
  const items = getAllItemsForDate(date, repo);
  const start = weekStart(date);
  const week = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const today = new Date();
  const open = items.filter((i) => !i.completed).length;

  return (
    <div className="dash-agenda">
      <div className="dash-week-head">
        <span className="dash-week-month">{date.toLocaleDateString([], { month: 'long', year: 'numeric' })}</span>
        <span className="dash-week-nav">
          {!sameDay(date, today) && (
            <button type="button" className="dash-today-btn" onClick={() => setDate(startOfDay(today))}>Today</button>
          )}
          <button type="button" className="icon-btn" aria-label="Previous week" onClick={() => setDate((d) => addDays(d, -7))}>
            <ChevronLeft size={18} />
          </button>
          <button type="button" className="icon-btn" aria-label="Next week" onClick={() => setDate((d) => addDays(d, 7))}>
            <ChevronRight size={18} />
          </button>
        </span>
      </div>

      <div className="dash-week" role="tablist" aria-label="Day">
        {week.map((d) => {
          const has = getAllItemsForDate(d, repo).some((i) => !i.completed);
          const on = sameDay(d, date);
          return (
            <button key={d.toISOString()} type="button" role="tab" aria-selected={on}
              className={`dash-day ${on ? 'is-on' : ''} ${sameDay(d, today) ? 'is-today' : ''}`}
              onClick={() => setDate(startOfDay(d))}>
              <span className="dash-day-name">{d.toLocaleDateString([], { weekday: 'narrow' })}</span>
              <span className="dash-day-num">{d.getDate()}</span>
              <span className={`dash-day-dot ${has ? 'is-on' : ''}`} />
            </button>
          );
        })}
      </div>

      <div className="dash-agenda-title">
        <span>{sameDay(date, today) ? 'Today' : date.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' })}</span>
        <span className="dash-agenda-count">{items.length ? `${open} open · ${items.length}` : ''}</span>
      </div>

      {items.length === 0 ? (
        <div className="dash-empty"><Sunrise size={20} /> Nothing due this day.</div>
      ) : (
        <div className="dash-agenda-list">
          {items.map((item) => <AgendaRow key={item.id} item={item} />)}
        </div>
      )}
    </div>
  );
}
