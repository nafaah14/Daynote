import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Sun, Moon, Cloud, CloudSun, CloudFog, CloudDrizzle, CloudRain, CloudLightning, Wind, Droplets,
  Quote, Shuffle, Copy, Check, RefreshCw, Trophy, Star,
} from 'lucide-react';
import { useRepo } from '../../core/db/repo';
import { api } from '../../core/db/cloud';
import { useSettings, DEFAULTS } from '../../core/settings/settings';
import { Sheet, OptionRow, Toggle, Field, Input } from '../../core/ui/components';
import { QUOTES, quoteOfDay } from './quotes';

/** The leagues the server will fetch (functions/api LEAGUES). */
export const LEAGUES = [
  ['eng.1', 'Premier League'], ['uefa.champions', 'Champions League'], ['esp.1', 'La Liga'],
  ['ita.1', 'Serie A'], ['ger.1', 'Bundesliga'], ['fra.1', 'Ligue 1'],
  ['uefa.europa', 'Europa League'], ['eng.fa', 'FA Cup'], ['fifa.world', 'World Cup'],
];

export const useDash = () => {
  const s = useSettings();
  const dash = { ...DEFAULTS.dash, ...(s.dash || {}) };
  const setDash = (patch) => s.set({ dash: { ...dash, ...patch } });
  return [dash, setDash];
};

/** Fetch a widget feed now, on coming back into view, and every `every` ms while on screen. */
function useFeed(path, every, enabled) {
  const [state, setState] = useState({ data: null, error: null, loading: !!enabled });
  const load = useCallback(async () => {
    if (!enabled) return;
    try {
      const data = await api(path);
      setState({ data, error: null, loading: false });
    } catch (e) {
      setState((s) => ({ ...s, error: e.message, loading: false }));
    }
  }, [path, enabled]);
  const everyRef = useRef(every);
  everyRef.current = every;
  useEffect(() => {
    if (!enabled) return undefined;
    load();
    let t;
    const tick = () => { t = setTimeout(async () => { if (document.visibilityState === 'visible') await load(); tick(); }, everyRef.current); };
    tick();
    const onVisible = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', onVisible); };
  }, [load, enabled]);
  return { ...state, reload: load };
}

function SignInNote({ what }) {
  return <p className="wg-note">Sign in (Settings → Security &amp; devices) to see {what}.</p>;
}

/* -------------------------------- weather ------------------------------- */

function weatherLook(code, day = true) {
  if (code === 0) return { label: 'Clear', icon: day ? Sun : Moon };
  if (code <= 2) return { label: 'Partly cloudy', icon: day ? CloudSun : Cloud };
  if (code === 3) return { label: 'Cloudy', icon: Cloud };
  if (code === 45 || code === 48) return { label: 'Fog', icon: CloudFog };
  if (code >= 51 && code <= 57) return { label: 'Drizzle', icon: CloudDrizzle };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return { label: code >= 80 ? 'Showers' : 'Rain', icon: CloudRain };
  if (code >= 95) return { label: 'Thunderstorms', icon: CloudLightning };
  return { label: 'Cloudy', icon: Cloud };
}

export function WeatherCard() {
  const repo = useRepo();
  const { data, error } = useFeed('/api/widgets/weather', 15 * 60_000, repo.cloud);
  if (!repo.cloud) return <div className="wg wg-weather"><div className="wg-head"><span>Weather</span></div><SignInNote what="the weather" /></div>;
  if (!data) return <div className="wg wg-weather is-loading"><div className="wg-head"><span>Weather · Malé</span></div><p className="wg-note">{error || 'Loading…'}</p></div>;
  const now = weatherLook(data.now.code, data.now.day);
  const NowIcon = now.icon;
  return (
    <div className={`wg wg-weather ${data.now.day ? 'is-day' : 'is-night'}`}>
      <div className="wg-head"><span>Weather · {data.place}</span></div>
      <div className="wg-weather-now">
        <NowIcon size={40} strokeWidth={1.6} className="wg-weather-icon" />
        <div>
          <div className="wg-temp">{Math.round(data.now.temp)}°</div>
          <div className="wg-sub">{now.label} · feels {Math.round(data.now.feels)}°</div>
        </div>
      </div>
      <div className="wg-weather-facts">
        <span><Wind size={13} /> {Math.round(data.now.wind)} km/h</span>
        <span><Droplets size={13} /> {data.now.humidity}%</span>
      </div>
      <div className="wg-days">
        {data.days.slice(0, 4).map((d, i) => {
          const L = weatherLook(d.code).icon;
          return (
            <div key={d.date} className="wg-day">
              <span className="wg-day-name">{i === 0 ? 'Today' : new Date(`${d.date}T12:00`).toLocaleDateString([], { weekday: 'short' })}</span>
              <L size={18} strokeWidth={1.8} />
              <span className="wg-day-temp">{Math.round(d.max)}° <em>{Math.round(d.min)}°</em></span>
              {d.rain > 0 && <span className="wg-day-rain">{d.rain}%</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------- football ------------------------------- */

const isMine = (m, team) => {
  if (!team) return false;
  const t = team.toLowerCase();
  return [m.home.name, m.home.abbr, m.away.name, m.away.abbr].some((x) => (x || '').toLowerCase().includes(t));
};

function kickoff(iso) {
  const d = new Date(iso);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const day = new Date(d); day.setHours(0, 0, 0, 0);
  const days = Math.round((day - today) / 864e5);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Tomorrow ${time}`;
  if (days === -1) return 'Yesterday';
  return `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}${days > 0 ? ` ${time}` : ''}`;
}

function MatchRow({ m, team }) {
  const mine = isMine(m, team);
  const side = (t) => (
    <span className={`wg-team ${m.state === 'post' && t.winner ? 'is-winner' : ''}`}>
      {t.logo ? <img src={t.logo} alt="" loading="lazy" width="20" height="20" /> : <span className="wg-team-dot" />}
      <span className="wg-team-name">{t.name}</span>
    </span>
  );
  return (
    <div className={`wg-match is-${m.state} ${mine ? 'is-mine' : ''}`}>
      <div className="wg-match-teams">{side(m.home)}{side(m.away)}</div>
      <div className="wg-match-score">
        {m.state === 'pre' ? (
          <span className="wg-kickoff">{kickoff(m.date)}</span>
        ) : (
          <>
            <span className="mono wg-goals">{m.home.score ?? '–'}</span>
            <span className="mono wg-goals">{m.away.score ?? '–'}</span>
          </>
        )}
      </div>
      <div className="wg-match-state">
        {m.state === 'in' ? <span className="wg-live"><i /> {m.clock || 'Live'}</span>
          : m.state === 'post' ? <span className="wg-ft">{m.detail === 'FT' ? 'FT' : m.detail || 'FT'}</span>
            : mine ? <Star size={13} fill="currentColor" className="wg-mine-star" /> : null}
      </div>
    </div>
  );
}

export function FootballCard({ onCustomize }) {
  const repo = useRepo();
  const [dash] = useDash();
  const leagues = (dash.leagues?.length ? dash.leagues : ['eng.1']).slice(0, 4);
  const [tab, setTab] = useState(null);
  const [more, setMore] = useState(false);
  const path = `/api/widgets/football?leagues=${leagues.join(',')}`;
  // Every minute while a match is live, every ten otherwise.
  const [live, setLive] = useState(false);
  const { data, error, reload, loading } = useFeed(path, live ? 60_000 : 10 * 60_000, repo.cloud);

  const current = data?.leagues?.find((l) => l.id === (tab || leagues[0])) || data?.leagues?.[0];
  const anyLive = !!data?.leagues?.some((l) => l.matches.some((m) => m.state === 'in'));
  useEffect(() => setLive(anyLive), [anyLive]);

  const shown = useMemo(() => {
    if (!current) return [];
    const ms = current.matches;
    const liveNow = ms.filter((m) => m.state === 'in');
    const upcoming = ms.filter((m) => m.state === 'pre');
    const results = ms.filter((m) => m.state === 'post').reverse();
    const mine = (list) => [...list.filter((m) => isMine(m, dash.team)), ...list.filter((m) => !isMine(m, dash.team))];
    return [...mine(liveNow), ...mine(upcoming), ...mine(results)];
  }, [current, dash.team]);

  const head = (
    <div className="wg-head">
      <span><Trophy size={13} /> Football{anyLive && <span className="wg-live-badge"><i /> Live</span>}</span>
      <span className="wg-head-actions">
        <button type="button" className="wg-icon" onClick={reload} aria-label="Refresh scores" title="Refresh">
          <RefreshCw size={14} className={loading ? 'spin' : ''} />
        </button>
      </span>
    </div>
  );

  if (!repo.cloud) return <div className="wg wg-football">{head}<SignInNote what="scores" /></div>;
  if (!data) return <div className="wg wg-football">{head}<p className="wg-note">{error || 'Loading scores…'}</p></div>;

  const limit = more ? 30 : 6;
  return (
    <div className="wg wg-football">
      {head}
      {leagues.length > 1 && (
        <div className="wg-tabs">
          {data.leagues.map((l) => (
            <button key={l.id} type="button" className={`wg-tab ${current?.id === l.id ? 'is-on' : ''}`}
              onClick={() => { setTab(l.id); setMore(false); }}>
              {l.name}{l.matches.some((m) => m.state === 'in') && <i className="wg-tab-live" />}
            </button>
          ))}
        </div>
      )}
      {leagues.length === 1 && <div className="wg-league">{current?.name}</div>}
      {current?.error ? <p className="wg-note">{current.error}</p>
        : shown.length === 0 ? <p className="wg-note">No matches in the next few days.</p>
          : (
            <div className="wg-matches">
              {shown.slice(0, limit).map((m) => <MatchRow key={m.id} m={m} team={dash.team} />)}
            </div>
          )}
      <div className="wg-foot">
        {shown.length > 6 && (
          <button type="button" className="wg-link" onClick={() => setMore((v) => !v)}>
            {more ? 'Show fewer' : `Show all ${shown.length}`}
          </button>
        )}
        <button type="button" className="wg-link" onClick={onCustomize}>Leagues &amp; team</button>
      </div>
    </div>
  );
}

/* --------------------------------- quote -------------------------------- */

export function QuoteCard() {
  const [i, setI] = useState(() => quoteOfDay());
  const [copied, setCopied] = useState(false);
  const [text, who] = QUOTES[i];
  const copy = async () => {
    try { await navigator.clipboard.writeText(`“${text}” — ${who}`); setCopied(true); setTimeout(() => setCopied(false), 1400); } catch { /* blocked */ }
  };
  return (
    <div className="wg wg-quote">
      <Quote size={26} className="wg-quote-mark" />
      <blockquote className="wg-quote-text serif">{text}</blockquote>
      <div className="wg-quote-foot">
        <span className="wg-quote-who">{who}</span>
        <span className="wg-head-actions">
          <button type="button" className="wg-icon" aria-label="Copy quote" onClick={copy}>{copied ? <Check size={15} /> : <Copy size={15} />}</button>
          <button type="button" className="wg-icon" aria-label="Another quote" title="Another"
            onClick={() => setI((x) => (x + 1 + Math.floor(Math.random() * (QUOTES.length - 1))) % QUOTES.length)}>
            <Shuffle size={15} />
          </button>
        </span>
      </div>
    </div>
  );
}

/* ------------------------------ customize ------------------------------- */

export function CustomizeSheet({ onClose }) {
  const [dash, setDash] = useDash();
  const leagues = dash.leagues || [];
  const toggleLeague = (id) => {
    const next = leagues.includes(id) ? leagues.filter((x) => x !== id) : [...leagues, id].slice(-4);
    setDash({ leagues: next.length ? next : ['eng.1'] });
  };
  return (
    <Sheet open onClose={onClose} title="Customize Dashboard">
      <div className="ruled">
        <OptionRow title="Weather" hint="Malé, now and the next few days."
          control={<Toggle checked={dash.weather} onChange={(v) => setDash({ weather: v })} label="Weather" />} />
        <OptionRow title="Football" hint="Live scores, fixtures and results."
          control={<Toggle checked={dash.football} onChange={(v) => setDash({ football: v })} label="Football" />} />
        <OptionRow title="Quote of the day" hint="A different one each day."
          control={<Toggle checked={dash.quote} onChange={(v) => setDash({ quote: v })} label="Quote of the day" />} />
      </div>
      {dash.football && (
        <>
          <div className="settings-subhead eyebrow" style={{ marginTop: 'var(--sp-4)' }}>Leagues (up to 4)</div>
          <div className="wg-league-picks">
            {LEAGUES.map(([id, name]) => (
              <button key={id} type="button" className={`kit-chip ${leagues.includes(id) ? 'is-on' : ''}`} onClick={() => toggleLeague(id)}>{name}</button>
            ))}
          </div>
          <Field label="Your team" hint="Its matches go to the top, with a star. Part of the name is enough.">
            <Input value={dash.team || ''} onChange={(e) => setDash({ team: e.target.value })} placeholder="e.g. Arsenal" />
          </Field>
        </>
      )}
      <p className="settings-note">Scores come from ESPN's public scoreboard and weather from Open-Meteo, both fetched by Daybook's own server.</p>
    </Sheet>
  );
}
