import { useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { useRepo } from '../../core/db/repo';
import { startOfDay } from '../../core/dates';
import { getAllItemsForDate } from '../../core/dashboardRegistry';
import { PinnedBoard } from './PinnedBoard';
import { DayAgenda } from './DayAgenda';
import { QuickAddFab } from './QuickAddFab';
import { WeatherCard, FootballCard, QuoteCard, CustomizeSheet, useDash } from './widgets';
import './dashboard.css';

function greeting(h) {
  if (h < 5) return 'Good night';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

/** Today at a glance: greeting, date, and a ring for how much of today's agenda is done. */
function Hero({ onCustomize }) {
  const repo = useRepo();
  const now = new Date();
  const today = getAllItemsForDate(startOfDay(now), repo);
  const done = today.filter((i) => i.completed).length;
  const total = today.length;
  const pct = total ? done / total : 0;
  const R = 26;
  const C = 2 * Math.PI * R;
  return (
    <div className="dash-hero">
      <div className="dash-hero-text">
        <div className="dash-hero-hello serif">{greeting(now.getHours())}</div>
        <div className="dash-hero-date">{now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</div>
        <div className="dash-hero-sum">
          {total === 0 ? 'Nothing due today — a clear run.'
            : done === total ? `All ${total} done for today.`
              : `${total - done} of ${total} still to do today.`}
        </div>
      </div>
      <div className="dash-ring" aria-label={`${done} of ${total} done today`}>
        <svg viewBox="0 0 64 64" width="64" height="64">
          <circle cx="32" cy="32" r={R} className="dash-ring-track" />
          <circle cx="32" cy="32" r={R} className="dash-ring-fill"
            strokeDasharray={C} strokeDashoffset={C * (1 - pct)} transform="rotate(-90 32 32)" />
        </svg>
        <span className="dash-ring-num">{total ? `${Math.round(pct * 100)}%` : '—'}</span>
      </div>
      <button type="button" className="dash-customize" onClick={onCustomize} aria-label="Customize Dashboard" title="Customize">
        <SlidersHorizontal size={16} />
      </button>
    </div>
  );
}

export function DashboardScreen() {
  const [customizing, setCustomizing] = useState(false);
  const [dash] = useDash();
  const anyWidget = dash.weather || dash.football || dash.quote;

  return (
    <div className="page dash-page has-fab">
      <Hero onCustomize={() => setCustomizing(true)} />
      <PinnedBoard />
      <DayAgenda />

      {anyWidget && (
        <div className="dash-widgets">
          {dash.weather && <WeatherCard />}
          {dash.quote && <QuoteCard />}
          {dash.football && <FootballCard onCustomize={() => setCustomizing(true)} />}
        </div>
      )}

      <QuickAddFab />
      {customizing && <CustomizeSheet onClose={() => setCustomizing(false)} />}
    </div>
  );
}
