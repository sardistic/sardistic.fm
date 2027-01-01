import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Link2, Play, X } from 'lucide-react';
import { downloadReviewCard, reviewPath } from '../review';
import './YearReview.css';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'];

const n = (value) => Number(value || 0).toLocaleString();
const plays = (value) => `${n(value)} ${value === 1 ? 'play' : 'plays'}`;
const maxIndex = (list) => list.reduce((best, value, i) => (value > list[best] ? i : best), 0);

const longDate = (key) => new Date(`${key}T00:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
const monthYear = (key) => new Date(`${key}-01T00:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
const hourName = (h) => (h === 0 ? 'midnight' : h === 12 ? 'noon' : h > 12 ? `${h - 12} PM` : `${h} AM`);

const Art = ({ src, className = '' }) => (
  <span className={`yr-art ${className}`}>
    {src && <img src={src} alt="" loading="eager" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
  </span>
);

/* Sized by its longest word so a name is never broken across lines. */
const BigName = ({ children }) => (
  <h2 className="yr-big" style={{ '--len': Math.max(...children.split(/\s+/).map((w) => w.length), 6) }}>{children}</h2>
);

const Ranked = ({ rows }) => (
  <ol className="yr-list">
    {rows.map((row, i) => (
      <li key={`${row.name}-${row.artist || ''}`}>
        <span className="yr-rank">{i + 1}</span>
        <Art src={row.image} />
        <span className="yr-row-text">
          <strong>{row.name}</strong>
          {row.artist && <span>{row.artist}</span>}
        </span>
        <span className="yr-count">{n(row.plays)}</span>
      </li>
    ))}
  </ol>
);

const Columns = ({ values, labels, describe }) => {
  const max = Math.max(...values, 1);
  const best = maxIndex(values);
  return (
    <div className="yr-columns" role="img" aria-label={describe}>
      {values.map((value, i) => (
        <div key={i} className={i === best ? 'is-peak' : ''}>
          <i style={{ height: `${Math.max((value / max) * 100, 0.6)}%` }} />
          <span>{labels[i]}</span>
        </div>
      ))}
    </div>
  );
};

/* Genre counts come from the dashboard payload, which already has them by month. */
function genreShares(genres, year) {
  if (!genres?.list || !genres.months) return [];
  const totals = genres.list.map((name) => ({ name, plays: 0 }));
  Object.entries(genres.months).forEach(([month, counts]) => {
    if (month.startsWith(`${year}-`)) counts.forEach((count, i) => { if (totals[i]) totals[i].plays += count; });
  });
  const sum = totals.reduce((acc, g) => acc + g.plays, 0);
  if (sum === 0) return [];
  return totals
    .map((g) => ({ ...g, share: Math.round((g.plays / sum) * 100) }))
    .filter((g) => g.share > 0)
    .sort((a, b) => b.plays - a.plays)
    .slice(0, 7);
}

function verdict(r) {
  if (r.year === r.firstYear) return 'The first year on record.';
  if (r.lastBiggerYear === null) return 'The biggest year on record.';
  if (r.lastBiggerYear < r.year - 1) return `The biggest year since ${r.lastBiggerYear}.`;
  const drop = Math.round((1 - r.total / r.previousTotal) * 100);
  return drop > 0 ? `${drop}% quieter than ${r.year - 1}.` : `Level with ${r.year - 1}.`;
}

function buildCards(r, genres) {
  const cards = [];
  const add = (id, ink, body) => cards.push({ id, ink, body });
  const days = r.minutes / 1440;
  const lead = r.topArtists[0];

  add('opening', 'yellow', (
    <div className="yr-split">
      <div>
        <p className="yr-year">{r.year}</p>
        <h2>{plays(r.total)}. {verdict(r)}</h2>
        <p>
          About {days >= 2 ? `${Math.round(days)} days` : `${Math.round(r.minutes / 60)} hours`} of music
          from {n(r.uniqueArtists)} artists and {n(r.uniqueTracks)} songs
          {r.complete ? '.' : ', and the year isn’t over yet.'}
        </p>
      </div>
      <Art src={r.topAlbums[0]?.image || lead.image} className="yr-hero" />
    </div>
  ));

  const peakMonth = maxIndex(r.months.map((m) => m.plays));
  add('months', 'paper', (
    <div>
      <h2>{MONTHS[peakMonth]} was the loudest month</h2>
      <Columns
        values={r.months.map((m) => m.plays)}
        labels={MONTHS.map((m) => m.slice(0, 1))}
        describe={MONTHS.map((m, i) => `${m} ${n(r.months[i].plays)}`).join(', ')}
      />
      <ul className="yr-months">
        {r.months.map((m, i) => m.artist && (
          <li key={MONTHS[i]}><span>{MONTHS[i].slice(0, 3)}</span><strong>{m.artist}</strong></li>
        ))}
      </ul>
    </div>
  ));

  const shares = genreShares(genres, r.year);
  if (shares.length > 1) {
    add('genres', 'mint', (
      <div>
        <h2>Mostly {shares[0].name}, with plenty of {shares[1].name}</h2>
        <ul className="yr-bars">
          {shares.map((g) => (
            <li key={g.name}>
              <span>{g.name}</span>
              <i style={{ width: `${(g.share / shares[0].share) * 100}%` }} />
              <b>{g.share}%</b>
            </li>
          ))}
        </ul>
        <p className="yr-note">Share of plays by artists whose genre is known.</p>
      </div>
    ));
  }

  const leadPeak = maxIndex(lead.months);
  add('artist', 'pink', (
    <div className="yr-split">
      <div>
        <p>Artist of the year</p>
        <BigName>{lead.name}</BigName>
        <p>{plays(lead.plays)}, peaking in {MONTHS[leadPeak]} with {n(lead.months[leadPeak])}.</p>
      </div>
      <Art src={lead.image} className="yr-hero" />
    </div>
  ));

  add('artists', 'paper', <div><h2>Top artists</h2><Ranked rows={r.topArtists} /></div>);
  add('songs', 'yellow', <div><h2>Top songs</h2><Ranked rows={r.topTracks} /></div>);
  if (r.topAlbums.length > 2) {
    add('albums', 'violet', <div><h2>Top albums</h2><Ranked rows={r.topAlbums} /></div>);
  }

  if (r.newArtists.top.length > 2 && r.year !== r.firstYear) {
    add('new', 'mint', (
      <div>
        <h2>{n(r.newArtists.count)} artists heard for the first time</h2>
        <p>The ones that stuck:</p>
        <Ranked rows={r.newArtists.top} />
      </div>
    ));
  }

  const peakHour = maxIndex(r.hours);
  const late = r.hours.slice(0, 5).reduce((a, b) => a + b, 0);
  add('clock', 'night', (
    <div>
      <h2>Prime time was {hourName(peakHour)}</h2>
      <Columns
        values={r.hours}
        labels={r.hours.map((_, h) => (h % 6 === 0 ? hourName(h).replace('midnight', '12 AM').replace('noon', '12 PM') : ''))}
        describe={`Plays by hour, highest at ${hourName(peakHour)}`}
      />
      <p>
        {Math.round((late / r.total) * 100)}% of plays came between midnight and 5 AM.
        {' '}{WEEKDAYS[maxIndex(r.weekdays)]} were the busiest day of the week.
      </p>
    </div>
  ));

  add('habits', 'pink', (
    <div>
      <h2>{r.streak.days > 1 ? `${n(r.streak.days)} days in a row` : `Music on ${n(r.activeDays)} days`}</h2>
      <dl className="yr-facts">
        {r.streak.days > 1 && (
          <div><dt>Longest streak</dt><dd>{longDate(r.streak.from)} to {longDate(r.streak.to)}</dd></div>
        )}
        <div><dt>Days with music</dt><dd>{n(r.activeDays)}</dd></div>
        <div><dt>Biggest day</dt><dd>{longDate(r.biggestDay.date)}: {plays(r.biggestDay.plays)}, mostly {r.biggestDay.artist}</dd></div>
        {r.repeat.plays > 4 && (
          <div><dt>Most repeated in a day</dt><dd>{r.repeat.name} by {r.repeat.artist}, {n(r.repeat.plays)} times on {longDate(r.repeat.date)}</dd></div>
        )}
      </dl>
    </div>
  ));

  if (r.constant && r.constant.years > 2) {
    add('constant', 'paper', (
      <div className="yr-split">
        <div>
          <BigName>{r.constant.name}</BigName>
          <p>
            {r.constant.years === r.year - r.firstYear + 1
              ? `Played every single year since ${r.firstYear}.`
              : `Played in ${r.constant.years} different years since ${r.firstYear}.`}
            {' '}In {r.year}: {plays(r.constant.plays)}.
          </p>
          {r.comeback && (
            <p>
              <strong>Comeback of the year: {r.comeback.name}.</strong> Not played since {monthYear(r.comeback.lastPlayed)},
              then {plays(r.comeback.plays)}.
            </p>
          )}
        </div>
        <Art src={r.constant.image} className="yr-hero" />
      </div>
    ));
  }

  return cards;
}

export default function YearReview({ year, serverUrl, genres, onClose, onPlay }) {
  const [state, setState] = useState({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [index, setIndex] = useState(0);
  const [notice, setNotice] = useState('');
  const dialogRef = useRef(null);
  const touchX = useRef(null);

  useEffect(() => {
    const abort = new AbortController();
    setState({ status: 'loading' });
    setIndex(0);
    fetch(`${serverUrl}/api/year-review/${year}`, { signal: abort.signal })
      .then(async (res) => {
        if (res.status === 404 || res.status === 400) { setState({ status: 'empty' }); return; }
        if (!res.ok) throw new Error(`Year review returned ${res.status}`);
        setState({ status: 'ready', review: await res.json() });
      })
      .catch((err) => {
        if (err.name === 'AbortError') return;
        console.error('Failed to load year review:', err);
        setState({ status: 'error' });
      });
    return () => abort.abort();
  }, [year, serverUrl, attempt]);

  const review = state.review;
  const cards = useMemo(() => (review ? buildCards(review, genres) : []), [review, genres]);
  const last = cards.length;     // the closing card sits after the built ones
  const go = useCallback((step) => {
    setNotice('');
    setIndex((i) => Math.min(Math.max(i + step, 0), last));
  }, [last]);

  // The page behind must not scroll, and focus returns to whatever opened this.
  useEffect(() => {
    const opener = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialogRef.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      opener?.focus?.();
    };
  }, []);

  const onKeyDown = (e) => {
    if (e.key === 'Escape') onClose();
    else if (e.key === 'ArrowRight' || e.key === 'PageDown') go(1);
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') go(-1);
    else if (e.key === 'Tab') {
      const stops = [...dialogRef.current.querySelectorAll('button:not(:disabled)')];
      const first = stops[0];
      const end = stops[stops.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
        e.preventDefault();
        end?.focus();
      } else if (!e.shiftKey && document.activeElement === end) {
        e.preventDefault();
        first?.focus();
      }
    }
  };

  const onTouchEnd = (e) => {
    if (touchX.current === null) return;
    const moved = e.changedTouches[0].clientX - touchX.current;
    touchX.current = null;
    if (Math.abs(moved) > 50) go(moved < 0 ? 1 : -1);
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${reviewPath(year)}`);
      setNotice('Link copied');
    } catch {
      setNotice('Couldn’t copy. The link is in the address bar.');
    }
  };

  const saveCard = async () => {
    setNotice('Drawing the card…');
    try {
      await downloadReviewCard(review);
      setNotice('Card saved');
    } catch (err) {
      console.error('Failed to draw review card:', err);
      setNotice('Couldn’t save the card');
    }
  };

  const card = cards[index];
  const ink = state.status !== 'ready' ? 'paper' : card ? card.ink : 'yellow';

  return (
    <div
      ref={dialogRef}
      className={`yr yr-${ink}`}
      role="dialog"
      aria-modal="true"
      aria-label={`${year} in review`}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onTouchStart={(e) => { touchX.current = e.touches[0].clientX; }}
      onTouchEnd={onTouchEnd}
    >
      <header className="yr-top">
        <span>{year} in review</span>
        <button type="button" onClick={onClose} aria-label="Close"><X size={22} /></button>
      </header>

      <div className="yr-stage" aria-live="polite">
        {state.status === 'loading' && <div className="yr-card"><h2>Going back through {year}…</h2></div>}
        {state.status === 'empty' && <div className="yr-card"><h2>Nothing was played in {year}</h2></div>}
        {state.status === 'error' && (
          <div className="yr-card">
            <h2>The review didn’t load</h2>
            <div className="yr-actions"><button type="button" onClick={() => setAttempt((a) => a + 1)}>Try again</button></div>
          </div>
        )}
        {card && <div className="yr-card" key={card.id}>{card.body}</div>}
        {state.status === 'ready' && !card && (
          <div className="yr-card" key="closing">
            <div>
              <h2 className="yr-big">That was {year}</h2>
              <div className="yr-summary">
                <div><h3>Artists</h3><ol>{review.topArtists.map((a) => <li key={a.name}>{a.name}</li>)}</ol></div>
                <div><h3>Songs</h3><ol>{review.topTracks.map((t) => <li key={`${t.name}${t.artist}`}>{t.name}</li>)}</ol></div>
              </div>
              <div className="yr-actions">
                <button type="button" onClick={() => onPlay(review.topTracks)}><Play size={18} /> Play the top songs</button>
                <button type="button" onClick={saveCard}><Download size={18} /> Save card</button>
                <button type="button" onClick={copyLink}><Link2 size={18} /> Copy link</button>
              </div>
              <p className="yr-note" role="status">{notice}</p>
            </div>
          </div>
        )}
      </div>

      {state.status === 'ready' && (
        <footer className="yr-nav">
          <button type="button" onClick={() => go(-1)} disabled={index === 0} aria-label="Previous"><ChevronLeft size={26} /></button>
          <span>{index + 1} of {last + 1}</span>
          <button type="button" onClick={() => go(1)} disabled={index === last} aria-label="Next"><ChevronRight size={26} /></button>
        </footer>
      )}
    </div>
  );
}
