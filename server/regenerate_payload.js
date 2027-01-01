const { monthKey } = require('./timezone');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');
const { resolveGenres, GENRE_LIST } = require('./genres');

const isRailway = fs.existsSync('/data');
const DB_PATH = process.env.DB_PATH || (isRailway ? '/data/analytics.db' : path.resolve(__dirname, 'analytics.db'));
const PAYLOAD_PATH = isRailway ? '/data/dashboard_payload.json' : path.resolve(__dirname, '../src/data/dashboard_payload.json');
const DURATIONS_PATH = path.resolve(__dirname, 'track_durations.json'); // New source


/*
 * Audiobook detection.
 *
 * Audiobooks scrobble exactly like albums, so the only signal is that their
 * tracks read like chapters. Tuned against the full 9,912-album library: it
 * flags one album (J.R.R. Tolkien — The Lord of the Rings, whose tracks are
 * named "1. The Ring Sets Out. Strider") and leaves every long music album
 * alone — Ghosts I-IV, The Color Spectrum, Trilogy, RARITIES all score 0.
 *
 * The exclusion matters: "Bird Box (Abridged) [Original Score]" is a Trent
 * Reznor film score, not a book, and would otherwise match on "(Abridged)".
 */
const BOOK_EXPLICIT = /\((?:un)?abridged\)|\baudiobook\b/i;
const BOOK_EXCLUDE = /\b(?:score|soundtrack|ost)\b/i;
const BOOK_CHAPTER = new RegExp(
    [
        String.raw`^\s*\d+\s*[.)\-]\s+\S`,          // "1. The Ring Sets Out…"
        String.raw`\bchapter\b`,
        String.raw`\bpart\s+\d+\b`,
        String.raw`^(?:prologue|epilogue|preface|foreword|afterword)\b`,
        String.raw`\btrack\s+\d+\b`
    ].join('|'),
    'i'
);
const BOOK_MIN_TRACKS = 10;
const BOOK_MIN_RATIO = 0.6;

function looksLikeAudiobook(albumName, trackNames) {
    const album = albumName || '';
    if (BOOK_EXCLUDE.test(album)) return false;
    if (BOOK_EXPLICIT.test(album)) return true;
    if (trackNames.some((n) => BOOK_EXPLICIT.test(n || ''))) return true;
    if (trackNames.length < BOOK_MIN_TRACKS) return false;

    const hits = trackNames.filter((n) => BOOK_CHAPTER.test(n || '')).length;
    return hits / trackNames.length >= BOOK_MIN_RATIO;
}

/* Flags each album, then calls the artist a book author only when those
   albums hold most of their plays — so a musician with one spoken-word
   release is not relabelled wholesale. */
function detectBooks(stat) {
    const albums = {};
    let bookPlays = 0;
    let totalPlays = 0;

    Object.entries(stat.albums || {}).forEach(([albName, albData]) => {
        const names = Object.values(albData.tracks || {}).map((t) => t.name);
        const isBook = looksLikeAudiobook(albName, names);
        albums[albName] = isBook;
        totalPlays += albData.count || 0;
        if (isBook) bookPlays += albData.count || 0;
    });

    return { albums, artistIsBook: totalPlays > 0 && bookPlays / totalPlays > 0.5 };
}

async function generatePayload(dbInstance = null) {
    let localDb = false;
    const database = dbInstance || new sqlite3.Database(DB_PATH);
    if (!dbInstance) localDb = true;

    try {
        console.log('Reading all scrobbles from DB...');

        // Helper to query promise
        const queryAll = (sql) => new Promise((resolve, reject) => {
            database.all(sql, [], (err, rows) => {
                if (err) reject(err);
                else resolve(rows);
            });
        });

        const scrobbles = await queryAll("SELECT * FROM scrobbles ORDER BY timestamp ASC");
        console.log(`Loaded ${scrobbles.length} scrobbles. Processing...`);

        // Load Duration Cache
        let durationCache = {};
        if (fs.existsSync(DURATIONS_PATH)) {
            try {
                durationCache = JSON.parse(fs.readFileSync(DURATIONS_PATH, 'utf8'));
            } catch (e) {
                console.error('Failed to load duration cache:', e);
            }
        }

        const meta = {
            total_scrobbles: scrobbles.length,
            unique_artists: 0, // calc later
            first_scrobble: scrobbles[0]?.timestamp,
            last_scrobble: scrobbles[scrobbles.length - 1]?.timestamp,
            update_time: new Date().toISOString(),
            // Hours, days and months below are in this zone. Payloads written before
            // this field existed are in UTC.
            timezone: process.env.TZ
        };

        const timeline = {}; // YYYY-MM-DD -> count
        const historyMap = {}; // YYYY-MM -> { count, minutes, albums: {}, tracks: {}, img: null }
        const yearsMap = {}; // YYYY -> { count, minutes, albums: {}, tracks: {}, artists: {}, months: [0]*12, days: [0]*7 }

        // Force initialize current year ensuring it appears even if empty
        const currentYear = new Date().getFullYear().toString();
        yearsMap[currentYear] = {
            count: 0,
            minutes: 0,
            albums: {},
            tracks: {},
            artists: {},
            months: Array(12).fill(0),
            days: Array(7).fill(0),
            hours: Array(24).fill(0)
        };

        const dailyStats = {}; // YYYY-MM-DD -> { tracks: {}, albums: {} }
        const artistStats = {}; // Name -> { count, minutes, years: {}, apples: {}, tod: [0,0,0,0], first: ts, albums: {} }

        const artistSet = new Set();

        const formatDate = (ts) => {
            const d = new Date(ts * 1000);
            const yyyy = d.getFullYear();
            const mm = String(d.getMonth() + 1).padStart(2, '0');
            const dd = String(d.getDate()).padStart(2, '0');
            const hh = d.getHours();
            return { yyyy, mm, dd, hh, keyDay: `${yyyy}-${mm}-${dd}`, keyMonth: `${yyyy}-${mm}` };
        };

        const globalAlbumImages = {}; // key -> url
        const globalArtistImages = {}; // artist -> url

        for (const s of scrobbles) {
            const { yyyy, mm, hh, keyDay, keyMonth } = formatDate(s.timestamp);

            // Populate Global Image Cache
            if (s.image_url) {
                // Prioritize preserving existing cache (or overwrite? overwrite ensures latest/freshest)
                // Actually, ensure we don't save broken/placeholder URLs if we can avoid it.
                // But generally s.image_url is from Last.fm so use it.
                const gAlbKey = `${s.album}|||${s.artist}`;
                globalAlbumImages[gAlbKey] = s.image_url;
                globalArtistImages[s.artist] = s.image_url;
            }

            // Timeline
            timeline[keyDay] = (timeline[keyDay] || 0) + 1;

            // Monthly History (Aggregate first, transform later)
            if (!historyMap[keyMonth]) historyMap[keyMonth] = { count: 0, minutes: 0, albums: {}, tracks: {}, imgs: [] };
            historyMap[keyMonth].count++;
            // Albums in Month
            const albKey = `${s.album}|||${s.artist}`;
            if (!historyMap[keyMonth].albums[albKey]) historyMap[keyMonth].albums[albKey] = { count: 0, name: s.album, artist: s.artist, url: s.image_url };
            historyMap[keyMonth].albums[albKey].count++;
            if (s.image_url) historyMap[keyMonth].albums[albKey].url = s.image_url; // Update if found
            // Tracks in Month
            const trkKey = `${s.track}|||${s.artist}`;
            if (!historyMap[keyMonth].tracks[trkKey]) historyMap[keyMonth].tracks[trkKey] = { count: 0, name: s.track, artist: s.artist, url: s.image_url };
            historyMap[keyMonth].tracks[trkKey].count++;
            if (s.image_url) {
                historyMap[keyMonth].tracks[trkKey].url = s.image_url;
                historyMap[keyMonth].imgs.push(s.image_url);
            }

            // Annual Stats
            const yearKey = String(yyyy);
            if (!yearsMap[yearKey]) yearsMap[yearKey] = {
                count: 0,
                minutes: 0,
                albums: {},
                tracks: {},
                artists: {},
                months: Array(12).fill(0),
                days: Array(7).fill(0),
                hours: Array(24).fill(0)
            };
            yearsMap[yearKey].count++;

            // Month Counts (0-11)
            yearsMap[yearKey].months[parseInt(mm) - 1]++;

            // Day of Week Counts (0=Sun, 6=Sat) -> Convert to Mon=0, Sun=6? 
            // Check YearDetail logic: dayNames[i] maps to days[i]. dayNames = ["Mon", "Tue"...]
            // JS getDay(): 0=Sun, 1=Mon...
            // So we need to map JS 1->0, 2->1 ... 0->6.
            const jsDay = new Date(s.timestamp * 1000).getDay();
            const yearDetailDayIndex = jsDay === 0 ? 6 : jsDay - 1;
            yearsMap[yearKey].days[yearDetailDayIndex]++;

            // Hourly Counts
            yearsMap[yearKey].hours[parseInt(hh)]++;

            // Daily Stats
            if (!dailyStats[keyDay]) {
                dailyStats[keyDay] = { count: 0, minutes: 0, tracks: {}, albums: {} };
            }
            dailyStats[keyDay].count++;

            // Track per day (Use strict key to distinguish same track name by different artist)
            const dayTrkKey = `${s.track}:::${s.artist}`;
            if (!dailyStats[keyDay].tracks[dayTrkKey]) {
                dailyStats[keyDay].tracks[dayTrkKey] = { count: 0, name: s.track, artist: s.artist, album: s.album, img: s.image_url };
            }
            dailyStats[keyDay].tracks[dayTrkKey].count++;

            // Album per day
            if (s.album) {
                const dayAlbKey = `${s.album}:::${s.artist}`;
                if (!dailyStats[keyDay].albums[dayAlbKey]) {
                    dailyStats[keyDay].albums[dayAlbKey] = { count: 0, name: s.album, artist: s.artist, img: s.image_url };
                }
                dailyStats[keyDay].albums[dayAlbKey].count++;
            }



            // Top entities per Year
            if (!yearsMap[yearKey].albums[albKey]) yearsMap[yearKey].albums[albKey] = { count: 0, name: s.album, artist: s.artist, url: s.image_url };
            yearsMap[yearKey].albums[albKey].count++;
            if (s.image_url) yearsMap[yearKey].albums[albKey].url = s.image_url; // Update Cache

            if (!yearsMap[yearKey].tracks[trkKey]) yearsMap[yearKey].tracks[trkKey] = { count: 0, name: s.track, artist: s.artist, url: s.image_url };
            yearsMap[yearKey].tracks[trkKey].count++;
            if (s.image_url) yearsMap[yearKey].tracks[trkKey].url = s.image_url;

            if (!yearsMap[yearKey].artists[s.artist]) yearsMap[yearKey].artists[s.artist] = { count: 0, name: s.artist };
            yearsMap[yearKey].artists[s.artist].count++;

            // Calculate Duration (Shared)
            const durKey = `${s.track}|||${s.artist}`;
            const ms = durationCache[durKey] || 0;
            // Fallback to 3.5m (210000ms) if 0
            const realMinutes = (ms > 0 ? ms : 210000) / 1000 / 60;

            // Aggregate Minutes
            historyMap[keyMonth].minutes += realMinutes;
            yearsMap[yearKey].minutes += realMinutes;
            if (dailyStats[keyDay]) dailyStats[keyDay].minutes += realMinutes;

            // Artist Stats
            artistSet.add(s.artist);
            if (!artistStats[s.artist]) {
                artistStats[s.artist] = {
                    t: 0, // total
                    m: 0, // minutes
                    y: {}, // years { 2023: 10 }
                    tod: [0, 0, 0, 0], // Morning, Afternoon, Evening, Night
                    fs: s.timestamp, // first scrobble
                    albums: {}, // { "Album": { count, url, tracks: { "Trk": {count, verified} } } }
                    tags: [], // placeholder
                    img: [] // collect images
                };
            }
            const as = artistStats[s.artist];
            as.t++;
            as.m += realMinutes;
            as.y[yearKey] = (as.y[yearKey] || 0) + 1;

            // Time of Day
            // Time of Day
            // Morning 5-11, Afternoon 12-16, Evening 17-21, Night 22-4
            if (hh >= 5 && hh <= 11) as.tod[0]++;
            else if (hh >= 12 && hh <= 16) as.tod[1]++;
            else if (hh >= 17 && hh <= 21) as.tod[2]++;
            else as.tod[3]++;

            // Artist Albums & Tracks
            if (s.album) {
                if (!as.albums[s.album]) as.albums[s.album] = { count: 0, url: s.image_url, tracks: {} };
                as.albums[s.album].count++;
                if (s.image_url) as.albums[s.album].url = s.image_url;

                // Tracks within album
                if (!as.albums[s.album].tracks[s.track]) as.albums[s.album].tracks[s.track] = { count: 0, name: s.track, verified: true };
                as.albums[s.album].tracks[s.track].count++;
            }

            if (s.image_url && as.img.length < 5 && !as.img.includes(s.image_url)) {
                as.img.push(s.image_url);
            }
        }

        meta.unique_artists = artistSet.size;

        // Finalize History Array
        const history = Object.keys(historyMap).sort().map(date => {
            const d = historyMap[date];
            const getTop5 = (obj) => Object.values(obj).sort((a, b) => b.count - a.count).slice(0, 5)
                .map(item => {
                    // Backfill images from global cache if missing
                    if (!item.url) {
                        const gAlbKey = `${item.name}|||${item.artist}`;
                        if (globalAlbumImages[gAlbKey]) item.url = globalAlbumImages[gAlbKey];
                        else if (globalArtistImages[item.artist]) item.url = globalArtistImages[item.artist]; // Fallback to artist
                    }
                    return item;
                });

            return {
                date,
                scrobbles: d.count,
                minutes: Math.round(d.minutes), // Use aggregated real minutes
                top_albums: getTop5(d.albums),
                top_tracks: getTop5(d.tracks),
                img: d.imgs.length > 0 ? d.imgs[0] : (globalArtistImages[getTop5(d.albums)?.[0]?.artist] || null) // Fallback for month cover
            };
        });

        // Finalize Years Object
        const years = {};
        Object.keys(yearsMap).forEach(y => {
            const d = yearsMap[y];
            const getTop = (obj, limit) => Object.values(obj).sort((a, b) => b.count - a.count).slice(0, limit);
            years[y] = {
                year: parseInt(y),
                total: d.count,
                minutes: Math.round(d.minutes), // Use aggregated real minutes
                months: d.months,
                days: d.days,
                hours: d.hours,
                top_albums: getTop(d.albums, 10),
                top_tracks: getTop(d.tracks, 10),
                top_artists: getTop(d.artists, 10)
            };
        });

        // Finalize Calendar (Daily Data)
        const calendar = {};
        Object.keys(dailyStats).forEach(day => {
            const dayData = dailyStats[day];
            let topTrack = null;
            let maxTC = -1;
            Object.values(dayData.tracks).forEach(t => {
                if (t.count > maxTC) {
                    maxTC = t.count;
                    topTrack = t;
                }
            });
            let topAlbum = null;
            let maxAC = -1;
            Object.values(dayData.albums).forEach(a => {
                if (a.count > maxAC) {
                    maxAC = a.count;
                    topAlbum = a;
                }
            });
            if (topTrack) {
                calendar[day] = {
                    date: day,
                    scrobbles: dayData.count,
                    minutes: Math.round(dayData.minutes), // Daily specific minutes
                    top_track: topTrack ? { name: topTrack.name, artist: topTrack.artist, count: topTrack.count, img: topTrack.img } : null,
                    top_album: topAlbum ? { name: topAlbum.name, artist: topAlbum.artist, count: topAlbum.count, img: topAlbum.img } : null
                };
            }
        });

        /* Genre over time.
           There is no per-artist-per-month data in the payload and there never
           should be — it would be enormous. Instead the breakdown is collapsed
           here, where the raw rows are already in memory, into one small
           structure: plays per canonical genre per month. Roughly 200 months by
           ten genres, which costs nothing to ship. */
        const genreRanked = Object.entries(artistStats).sort(([, a], [, b]) => b.t - a.t);
        const genreArtists = genreRanked.slice(0, 600).map(([name]) => name);

        console.log(`Resolving genres for ${genreArtists.length} artists...`);
        let artistGenre = {};
        try {
            artistGenre = await resolveGenres(genreArtists, process.env.LASTFM_API_KEY, {
                onProgress: (done, total) => console.log(`  tags ${done}/${total}`)
            });
        } catch (e) {
            console.error('Genre resolution failed, continuing without it:', e.message);
        }

        const genreMonths = {};        // YYYY-MM -> [counts aligned to GENRE_LIST]
        let genreClassified = 0;
        let genreUnknown = 0;
        scrobbles.forEach((s2) => {
            const g = artistGenre[s2.artist];
            if (!g) { genreUnknown++; return; }
            genreClassified++;
            const month = monthKey(new Date(s2.timestamp * 1000));
            const row = genreMonths[month] || (genreMonths[month] = new Array(GENRE_LIST.length).fill(0));
            row[GENRE_LIST.indexOf(g)] += 1;
        });
        console.log(`Genre coverage: ${genreClassified} of ${genreClassified + genreUnknown} scrobbles`);

        const genres = {
            list: GENRE_LIST,
            months: genreMonths,
            coverage: genreClassified + genreUnknown > 0
                ? Math.round((genreClassified / (genreClassified + genreUnknown)) * 100)
                : 0
        };

        // Finalize Artists Object (Filter top 500 to save space)
        const artists = {};
        const ranked = Object.entries(artistStats).sort(([, a], [, b]) => b.t - a.t);
        const books = new Map(ranked.map(([name, stat]) => [name, detectBooks(stat)]));

        // A book is listened to once, not on repeat, so audiobooks sit far below
        // the music in play count and the top-300 cut drops them entirely — which
        // is why the "Highlight Books" filter had nothing to match. Keep every
        // book author on top of the top 300.
        const selected = ranked.slice(0, 300);
        const carried = new Set(selected.map(([name]) => name));
        ranked.slice(300).forEach((entry) => {
            if (books.get(entry[0]).artistIsBook && !carried.has(entry[0])) {
                selected.push(entry);
                carried.add(entry[0]);
            }
        });

        selected.forEach(([name, stat]) => {
            const flags = books.get(name);

            // Transform albums tracks object to array
            const transformedAlbums = {};
            Object.entries(stat.albums).forEach(([albName, albData]) => {
                transformedAlbums[albName] = {
                    ...albData,
                    is_book: flags.albums[albName] || false,
                    tracks: Object.values(albData.tracks).sort((a, b) => b.count - a.count)
                };
            });

            artists[name] = {
                ...stat,
                albums: transformedAlbums,
                is_book: flags.artistIsBook,
                genre: artistGenre[name] || null,
                // Ensure img is valid
                img: stat.img.length > 0 ? stat.img : null
            };
        });

        const payload = {
            meta,
            timeline,
            calendar,
            history,
            years,
            artists,
            genres
        };

        return payload;

    } catch (err) {
        console.error('Error generating payload:', err);
        throw err;
    } finally {
        if (localDb) database.close();
    }
}

// Allow running as standalone script
if (require.main === module) {
    (async () => {
        try {
            const payload = await generatePayload();
            fs.writeFileSync(PAYLOAD_PATH, JSON.stringify(payload));
            const sizeMB = (fs.statSync(PAYLOAD_PATH).size / 1024 / 1024).toFixed(2);
            console.log(`Payload written to ${PAYLOAD_PATH} (${sizeMB} MB)`);
        } catch (e) {
            console.error(e);
        }
    })();
}

module.exports = { generatePayload };
