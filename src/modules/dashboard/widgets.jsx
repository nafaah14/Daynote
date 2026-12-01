import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Sun, Moon, Cloud, CloudSun, CloudFog, CloudDrizzle, CloudRain, CloudLightning, Wind, Droplets,
  Quote, Shuffle, Copy, Check, RefreshCw, Trophy,
} from 'lucide-react';
import { useRepo } from '../../core/db/repo';
import { api } from '../../core/db/cloud';
import { useSettings, DEFAULTS } from '../../core/settings/settings';
import { Sheet, OptionRow, Toggle } from '../../core/ui/components';
import { QUOTES, quoteOfDay } from './quotes';

/** Leagues to pick a club from (functions/api LEAGUES); its cups and Europe come along. */
export const LEAGUES = [
  ['eng.1', 'Premier League'], ['esp.1', 'La Liga'], ['ita.1', 'Serie A'], ['ger.1', 'Bundesliga'],
  ['fra.1', 'Ligue 1'], ['ned.1', 'Eredivisie'], ['por.1', 'Primeira Liga'], ['usa.1', 'MLS'], ['ksa.1', 'Saudi Pro League'],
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

function kickoff(iso) {
  const d = new Date(iso);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const day = new Date(d); day.setHours(0, 0, 0, 0);
  const days = Math.round((day - today) / 864e5);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (days === 0) return `Today, ${time}`;
  if (days === 1) return `Tomorrow, ${time}`;
  if (days === -1) return 'Yesterday';
  if (days < 0) return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
  return `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}, ${time}`;
}

const Crest = ({ logo }) => (logo ? <img src={logo} alt="" loading="lazy" width="22" height="22" className="wg-crest" /> : <span className="wg-team-dot" />);

/** One match from your team's side: the opponent, home / away, score or kick-off, W / D / L. */
function TeamMatch({ m, teamId }) {
  const home = String(m.home.id) === String(teamId);
  const us = home ? m.home : m.away;
  const them = home ? m.away : m.home;
  let result = null;
  if (m.state === 'post' && us.score != null && them.score != null) {
    const a = Number(us.score); const b = Number(them.score);
    result = a > b ? 'W' : a < b ? 'L' : 'D';
  }
  return (
    <div className={`wg-tm is-${m.state}`}>
      <Crest logo={them.logo} />
      <div className="wg-tm-main">
        <span className="wg-tm-opp">{home ? 'vs' : 'at'} {them.name}</span>
        <span className="wg-tm-sub">{m.comp} · {m.state === 'in' ? 'Live' : kickoff(m.date)}</span>
      </div>
      {m.state === 'pre' ? null : (
        <span className="wg-tm-score mono">{us.score ?? '–'}–{them.score ?? '–'}</span>
      )}
      {m.state === 'in' && <span className="wg-live"><i /> {m.clock || 'Live'}</span>}
      {result && <span className={`wg-res is-${result}`}>{result}</span>}
    </div>
  );
}

function TeamBlock({ t, saved }) {
  const name = t.team?.name || saved?.name || 'Your team';
  const logo = t.team?.logo || saved?.logo;
  if (t.error) {
    return (
      <div className="wg-teamblock">
        <div className="wg-teamhead"><Crest logo={logo} /><span>{name}</span></div>
        <p className="wg-note">{t.error}</p>
      </div>
    );
  }
  return (
    <div className="wg-teamblock">
      <div className="wg-teamhead"><Crest logo={logo} /><span>{name}</span></div>
      {t.live.map((m) => <TeamMatch key={m.id} m={m} teamId={t.id} />)}
      {t.next.length > 0 && <div className="wg-sublabel">Next</div>}
      {t.next.map((m) => <TeamMatch key={m.id} m={m} teamId={t.id} />)}
      {t.last.length > 0 && <div className="wg-sublabel">Results</div>}
      {t.last.map((m) => <TeamMatch key={m.id} m={m} teamId={t.id} />)}
      {!t.live.length && !t.next.length && !t.last.length && <p className="wg-note">No matches found this season.</p>}
    </div>
  );
}

export function FootballCard({ onCustomize }) {
  const repo = useRepo();
  const [dash] = useDash();
  const teams = (dash.teams || []).slice(0, 3);
  const key = teams.map((t) => `${t.league}:${t.id}`).join(',');
  const [live, setLive] = useState(false);
  const { data, error, reload, loading } = useFeed(`/api/widgets/football?teams=${key}`, live ? 60_000 : 10 * 60_000, repo.cloud && teams.length > 0);
  const anyLive = !!data?.teams?.some((t) => t.live?.length);
  // Every minute while your team is playing, every ten minutes otherwise.
  useEffect(() => setLive(anyLive), [anyLive]);

  const head = (
    <div className="wg-head">
      <span><Trophy size={13} /> Football{anyLive && <span className="wg-live-badge"><i /> Live</span>}</span>
      {teams.length > 0 && repo.cloud && (
        <button type="button" className="wg-icon" onClick={reload} aria-label="Refresh scores" title="Refresh">
          <RefreshCw size={14} className={loading ? 'spin' : ''} />
        </button>
      )}
    </div>
  );

  if (!repo.cloud) return <div className="wg wg-football">{head}<SignInNote what="your team's matches" /></div>;
  if (teams.length === 0) {
    return (
      <div className="wg wg-football">
        {head}
        <p className="wg-note">Pick the team you follow — its live score, next matches and results show here.</p>
        <button type="button" className="wg-pick" onClick={onCustomize}>Choose your team</button>
      </div>
    );
  }
  if (!data) return <div className="wg wg-football">{head}<p className="wg-note">{error || 'Loading…'}</p></div>;

  return (
    <div className="wg wg-football">
      {head}
      <div className="wg-teams">
        {data.teams.map((t) => <TeamBlock key={`${t.league}:${t.id}`} t={t} saved={teams.find((x) => x.id === t.id)} />)}
      </div>
      <div className="wg-foot">
        <span />
        <button type="button" className="wg-link" onClick={onCustomize}>Change team</button>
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

/** Pick up to 3 clubs: choose a league, then tap a club (again to stop following). */
function TeamPicker() {
  const [dash, setDash] = useDash();
  const followed = dash.teams || [];
  const [league, setLeague] = useState(followed[0]?.league || 'eng.1');
  const [list, setList] = useState({ league: null, teams: [], error: null });
  useEffect(() => {
    let alive = true;
    setList({ league, teams: [], error: null, loading: true });
    api(`/api/widgets/teams?league=${league}`)
      .then((d) => alive && setList({ league, teams: d.teams, error: null }))
      .catch((e) => alive && setList({ league, teams: [], error: e.message }));
    return () => { alive = false; };
  }, [league]);

  const isOn = (t) => followed.some((f) => f.id === t.id);
  const toggle = (t) => {
    if (isOn(t)) setDash({ teams: followed.filter((f) => f.id !== t.id) });
    else setDash({ teams: [...followed, { id: t.id, league, name: t.short || t.name, logo: t.logo }].slice(-3) });
  };

  return (
    <>
      {followed.length > 0 && (
        <div className="wg-followed">
          {followed.map((f) => (
            <button key={f.id} type="button" className="kit-chip is-on wg-followed-chip"
              onClick={() => setDash({ teams: followed.filter((x) => x.id !== f.id) })} aria-label={`Stop following ${f.name}`}>
              {f.logo && <img src={f.logo} alt="" width="16" height="16" />} {f.name} ✕
            </button>
          ))}
        </div>
      )}
      <div className="wg-league-picks">
        {LEAGUES.map(([id, name]) => (
          <button key={id} type="button" className={`kit-chip ${league === id ? 'is-on' : ''}`} onClick={() => setLeague(id)}>{name}</button>
        ))}
      </div>
      {list.error ? <p className="wg-note">{list.error}</p>
        : list.loading ? <p className="wg-note">Loading clubs…</p>
          : (
            <div className="wg-club-grid">
              {list.teams.map((t) => (
                <button key={t.id} type="button" className={`wg-club ${isOn(t) ? 'is-on' : ''}`} onClick={() => toggle(t)}>
                  {t.logo ? <img src={t.logo} alt="" loading="lazy" width="28" height="28" /> : <span className="wg-team-dot" />}
                  <span>{t.short || t.name}</span>
                </button>
              ))}
            </div>
          )}
    </>
  );
}

export function CustomizeSheet({ onClose }) {
  const [dash, setDash] = useDash();
  return (
    <Sheet open onClose={onClose} title="Customize Dashboard">
      <div className="ruled">
        <OptionRow title="Weather" hint="Malé, now and the next few days."
          control={<Toggle checked={dash.weather} onChange={(v) => setDash({ weather: v })} label="Weather" />} />
        <OptionRow title="Football" hint="Your team's live score, next matches and results."
          control={<Toggle checked={dash.football} onChange={(v) => setDash({ football: v })} label="Football" />} />
        <OptionRow title="Quote of the day" hint="A different one each day."
          control={<Toggle checked={dash.quote} onChange={(v) => setDash({ quote: v })} label="Quote of the day" />} />
      </div>
      {dash.football && (
        <>
          <div className="settings-subhead eyebrow" style={{ marginTop: 'var(--sp-4)' }}>Your teams (up to 3)</div>
          <TeamPicker />
        </>
      )}
      <p className="settings-note">Matches come from ESPN's public scoreboard (league, domestic cups and Europe) and weather from Open-Meteo, both fetched by Daybook's own server.</p>
    </Sheet>
  );
}
