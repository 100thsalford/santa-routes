// Campaign seasons: 1 Aug - 31 Jul, named by the starting year (the
// 2026 season runs 1 Aug 2026 - 31 Jul 2027), the same rule the Takings
// tab and QR signs use. Past seasons' route dates, streets and takings stay
// in the database for year-on-year comparison; the public site only ever
// looks at the CURRENT season = the latest season that has any route dates.
// So last season's thank-you total and map stay up until next season's
// first date is entered.
//
// In SQL the same season year is:
//   EXTRACT(YEAR FROM (event_date - INTERVAL '7 months'))
// and "current season only" is:
//   EXTRACT(YEAR FROM (rd.event_date - INTERVAL '7 months')) =
//     (SELECT MAX(EXTRACT(YEAR FROM (event_date - INTERVAL '7 months'))) FROM route_dates)

export function campaignSeasonOf(dateStr) {
  const [y, m] = String(dateStr).split('-').map(Number);
  return m >= 8 ? y : y - 1;
}

// The latest season among these YYYY-MM-DD dates, or null if none.
export function latestSeason(dates) {
  let latest = null;
  for (const d of dates) {
    if (!d) continue;
    const s = campaignSeasonOf(d);
    if (latest === null || s > latest) latest = s;
  }
  return latest;
}

// Rows from the latest season only (getDate picks each row's YYYY-MM-DD).
export function rowsInLatestSeason(rows, getDate) {
  const season = latestSeason(rows.map(getDate));
  return {
    season,
    rows: season === null ? [] : rows.filter((r) => campaignSeasonOf(getDate(r)) === season)
  };
}
