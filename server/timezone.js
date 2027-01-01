// Every "which day / month / year / hour was this play" question in this server
// is answered with local Date getters. The production container runs in UTC,
// which filed New Year's Eve listening under the following year and shifted
// every hour-of-day statistic. Pin the process to the listener's own timezone.
//
// Must be required before anything constructs a Date. Node resolves zones from
// its bundled ICU data, so this works on Alpine without the tzdata package.
process.env.TZ = process.env.STATS_TZ || 'America/New_York';

const pad = (n) => String(n).padStart(2, '0');

const monthKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const dayKey = (d) => `${monthKey(d)}-${pad(d.getDate())}`;

module.exports = { monthKey, dayKey };
