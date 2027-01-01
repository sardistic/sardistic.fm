// Year in Review: one listening year, measured against the whole history.
//
// Runs on raw scrobbles rather than the dashboard payload because the payload
// keeps only the top ten per year, which cannot answer "who was new this year",
// "who came back" or "what was the longest streak".
const { monthKey, dayKey } = require('./timezone');

const DEFAULT_MINUTES = 3.5;      // same fallback the dashboard payload uses
const COMEBACK_MIN_YEARS = 3;
const COMEBACK_MIN_PLAYS = 15;
const YEAR_SECONDS = 365.25 * 86400;
const PLACEHOLDER_ART = '2a96cbd8b46e442fc41c2b86b821562f';    // Last.fm's grey star

// YouTube scrobbles carry upload-title noise, which splits one song into several
// entries. Only bracketed or trailing noise goes; "(To The Moon)" must survive.
const NOISE = /\b(?:official|oficial|video|audio|visuali[sz]er|lyrics?|explicit|remaster(?:ed)?|hd|4k|360°?)\b/i;

function cleanTitle(raw) {
    const title = String(raw || '')
        .replace(/\s*[([]([^)\]]*)[)\]]/g, (whole, inner) => (NOISE.test(inner) ? '' : whole))
        .replace(/\s+(?:official\s*)?(?:music\s+)?(?:official|video)\s*$/i, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
    return title || String(raw || '').trim();
}

// A label's YouTube channel scrobbles as if it were the artist. Recover the act
// from the title where the title says so, plus the few songs that do not.
const LABEL_CHANNEL = /^hybe labels$/i;
const LABEL_ACTS = [
    [/\bILLIT\b/, 'ILLIT'],
    [/\bKATSEYE\b/, 'KATSEYE'],
    [/\bBTS\b|^Butter$|^MIC Drop\b/, 'BTS'],
    [/^Seven \(feat\. Latto\)/, 'Jung Kook']
];

function cleanArtist(raw, track) {
    const name = String(raw || '').trim();
    if (LABEL_CHANNEL.test(name)) {
        const act = LABEL_ACTS.find(([re]) => re.test(track || ''));
        return act ? act[1] : name;
    }
    return name
        .replace(/^official\s+(?=\S)/i, '')
        .replace(/\s*-\s*topic$/i, '')
        .replace(/vevo$/i, '')
        .trim() || name;
}

const songKey = (title, artist) => {
    const bare = title
        .replace(/\s*[([]?\b(?:feat|ft)\.?\s.*$/i, '')
        .replace(/\s+/g, ' ')
        .trim();
    return `${(bare || title).toLowerCase()}\u0000${artist.toLowerCase()}`;
};

function bump(map, key, make) {
    let entry = map.get(key);
    if (!entry) {
        entry = { plays: 0, ...make() };
        map.set(key, entry);
    }
    entry.plays += 1;
    return entry;
}

const top = (map, n) => [...map.values()].sort((a, b) => b.plays - a.plays).slice(0, n);

function longestStreak(days) {
    let best = { days: 0, from: null, to: null };
    let run = 0;
    let from = null;
    let prev = null;
    [...days].sort().forEach((key) => {
        // Noon UTC keeps the one-day difference exact across DST changes.
        const t = Date.parse(`${key}T12:00:00Z`);
        if (prev !== null && t - prev === 86400000) run += 1;
        else { run = 1; from = key; }
        prev = t;
        if (run > best.days) best = { days: run, from, to: key };
    });
    return best;
}

/**
 * @param {Array} rows      every scrobble, ascending by timestamp
 * @param {number} year
 * @param {Object} durations "track|||artist" -> milliseconds
 * @param {Date} now
 * @returns the review, or null if nothing was played that year
 */
function buildYearReview(rows, year, durations = {}, now = new Date()) {
    const start = new Date(year, 0, 1).getTime() / 1000;
    const end = new Date(year + 1, 0, 1).getTime() / 1000;

    const yearTotals = {};
    const history = new Map();    // artist -> { first, lastBefore, years }
    const artistArt = new Map();
    const artists = new Map();
    const tracks = new Map();
    const albums = new Map();
    const days = new Map();
    const songDays = new Map();
    const months = Array.from({ length: 12 }, () => ({ plays: 0, artists: new Map() }));
    const hours = new Array(24).fill(0);
    const weekdays = new Array(7).fill(0);    // Monday first
    let minutes = 0;
    let total = 0;

    for (const row of rows) {
        const date = new Date(row.timestamp * 1000);
        const rowYear = date.getFullYear();
        yearTotals[rowYear] = (yearTotals[rowYear] || 0) + 1;

        // Later years must not change what a finished year's review says.
        if (row.timestamp >= end) continue;

        const artist = cleanArtist(row.artist, row.track);
        const aKey = artist.toLowerCase();
        const image = row.image_url && !row.image_url.includes(PLACEHOLDER_ART) ? row.image_url : null;
        if (image) artistArt.set(aKey, image);

        let past = history.get(aKey);
        if (!past) {
            past = { first: row.timestamp, lastBefore: null, years: new Set() };
            history.set(aKey, past);
        }
        past.years.add(rowYear);

        if (row.timestamp < start) {
            past.lastBefore = row.timestamp;
            continue;
        }

        total += 1;
        const ms = durations[`${row.track}|||${row.artist}`] || 0;
        minutes += ms > 0 ? ms / 60000 : DEFAULT_MINUTES;

        const month = date.getMonth();
        const day = dayKey(date);
        const title = cleanTitle(row.track);
        const sKey = songKey(title, artist);

        const a = bump(artists, aKey, () => ({
            key: aKey, name: artist, firstThisYear: row.timestamp, months: new Array(12).fill(0)
        }));
        a.months[month] += 1;

        const t = bump(tracks, sKey, () => ({ name: title, artist, aKey, image: null }));
        if (image) t.image = image;

        if (row.album) {
            const al = bump(albums, `${row.album.toLowerCase()}\u0000${aKey}`, () => ({
                name: cleanTitle(row.album), artist, aKey, image: null
            }));
            if (image) al.image = image;
        }

        months[month].plays += 1;
        bump(months[month].artists, aKey, () => ({ name: artist }));
        hours[date.getHours()] += 1;
        weekdays[(date.getDay() + 6) % 7] += 1;

        const d = bump(days, day, () => ({ date: day, artists: new Map() }));
        bump(d.artists, aKey, () => ({ name: artist }));
        bump(songDays, `${day}\u0000${sKey}`, () => ({ date: day, name: title, artist, aKey }));
    }

    if (total === 0) return null;

    const art = (entry) => entry.image || artistArt.get(entry.aKey || entry.key) || null;
    const song = (t) => ({ name: t.name, artist: t.artist, plays: t.plays, image: art(t) });
    const act = (a) => ({ name: a.name, plays: a.plays, months: a.months, image: art(a) });

    const fresh = [...artists.values()]
        .filter((a) => history.get(a.key).lastBefore === null)
        .sort((a, b) => b.plays - a.plays);

    const comeback = [...artists.values()]
        .map((a) => ({ a, last: history.get(a.key).lastBefore }))
        .filter(({ a, last }) => last !== null
            && a.plays >= COMEBACK_MIN_PLAYS
            && a.firstThisYear - last >= COMEBACK_MIN_YEARS * YEAR_SECONDS)
        .sort((x, y) => y.a.plays - x.a.plays)[0];

    const constant = [...artists.values()]
        .map((a) => ({ a, years: history.get(a.key).years.size }))
        .sort((x, y) => y.years - x.years || y.a.plays - x.a.plays)[0];

    const earlier = Object.keys(yearTotals).map(Number).filter((y) => y < year);
    const bigger = earlier.filter((y) => yearTotals[y] > total);
    const biggestDay = top(days, 1)[0];
    const repeat = top(songDays, 1)[0];

    return {
        year,
        complete: now.getTime() / 1000 >= end,
        total,
        minutes: Math.round(minutes),
        previousTotal: yearTotals[year - 1] || 0,
        // Most recent earlier year that beat this one; null means a record.
        lastBiggerYear: bigger.length > 0 ? Math.max(...bigger) : null,
        firstYear: earlier.length > 0 ? Math.min(...earlier) : year,
        uniqueArtists: artists.size,
        uniqueTracks: tracks.size,
        topArtists: top(artists, 5).map(act),
        topTracks: top(tracks, 5).map(song),
        topAlbums: top(albums, 5).map(song),
        months: months.map((m) => {
            const lead = top(m.artists, 1)[0];
            return { plays: m.plays, artist: lead ? lead.name : null, artistPlays: lead ? lead.plays : 0 };
        }),
        hours,
        weekdays,
        newArtists: { count: fresh.length, top: fresh.slice(0, 5).map(act) },
        comeback: comeback
            ? { ...act(comeback.a), lastPlayed: monthKey(new Date(comeback.last * 1000)) }
            : null,
        constant: constant && constant.years > 1
            ? { name: constant.a.name, plays: constant.a.plays, years: constant.years, image: art(constant.a) }
            : null,
        activeDays: days.size,
        streak: longestStreak(days.keys()),
        biggestDay: {
            date: biggestDay.date,
            plays: biggestDay.plays,
            artist: top(biggestDay.artists, 1)[0].name
        },
        repeat: { date: repeat.date, name: repeat.name, artist: repeat.artist, plays: repeat.plays, image: art(repeat) }
    };
}

module.exports = { buildYearReview, cleanTitle, cleanArtist };
