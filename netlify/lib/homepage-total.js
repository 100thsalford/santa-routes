// Homepage "Total Raised" visibility (admin Takings tab) and season phase.
//
// settings.homepage_total_visibility:
//   'show'            always shown (the default)
//   'hide-in-season'  hidden while the season is on, back as the big
//                     thank-you card once it switches off
//   'hide'            never shown on the homepage
//
// get-site-status.js leaves totalRaised out of its public reply whenever the
// total is hidden, so the figure can't be read from the feed either.

export const TOTAL_VISIBILITY = ['show', 'hide-in-season', 'hide'];
export const TOTAL_VISIBILITY_KEY = 'homepage_total_visibility';

export function normaliseVisibility(value) {
  return TOTAL_VISIBILITY.includes(value) ? value : 'show';
}

// 'none'   no route dates entered
// 'pre'    before the season starts (lead days before the first night)
// 'active' in season
// 'post'   the season has switched off (trail days after the last night)
export function seasonPhase(season, todayDate) {
  if (!season || !season.start || !season.end) return 'none';
  if (todayDate < season.start) return 'pre';
  if (todayDate < season.end) return 'active';
  return 'post';
}

// The December the holding card promises ("We'll be back in December YYYY").
// Before the season: the year of its first night. After it: the next one
// (a season whose last night slips into January still means that December).
export function nextSeasonYear(phase, firstRouteDate, lastRouteDate) {
  if (phase === 'pre' && firstRouteDate) return Number(firstRouteDate.slice(0, 4));
  if (phase === 'post' && lastRouteDate) {
    const year = Number(lastRouteDate.slice(0, 4));
    return Number(lastRouteDate.slice(5, 7)) >= 8 ? year + 1 : year;
  }
  return null;
}

export function totalVisible(visibility, phase) {
  const v = normaliseVisibility(visibility);
  if (v === 'hide') return false;
  if (v === 'hide-in-season') return phase !== 'active';
  return true;
}
