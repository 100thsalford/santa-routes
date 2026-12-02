// Global state
let routesData = [];
let currentTab = 'street';
let selectedStreet = '';

// Cached result of /.netlify/functions/get-site-status -- the single
// source of truth for "is the season live / are sightings active right
// now", replacing the old scattered hardcoded date/time checks. Kept
// fresh via a periodic refresh so time-window based UI (like the report
// button) still updates correctly for a page left open across a window
// boundary (e.g. 10pm cutoff).
let siteStatus = null;
let siteStatusFetchedAt = 0;
let siteStatusTimer = null;

async function refreshSiteStatus() {
    siteStatusFetchedAt = Date.now();
    try {
        const params = new URLSearchParams(window.location.search);
        const asOf = params.get('asOf');
        let url = '/.netlify/functions/get-site-status';
        if (asOf) {
            url += '?asOf=' + encodeURIComponent(asOf);
        }
        const response = await fetch(url);
        siteStatus = await response.json();
    } catch (error) {
        console.error('Error fetching site status:', error);
    }
    updateTrackSantaButton();
    // Lets other scripts (e.g. poll.js) use the same status without
    // fetching it again.
    try {
        document.dispatchEvent(new CustomEvent('ss:site-status', { detail: siteStatus }));
    } catch (e) { /* very old browser */ }
}

// The 60s refresh only runs while the tab is visible -- a page left open in
// a background tab (or a locked phone) makes no calls. Coming back to it
// refreshes straight away if the last check is over a minute old, so the
// button and sightings window are just as up to date as before.
function startSiteStatusPolling() {
    function start() {
        if (!siteStatusTimer) siteStatusTimer = setInterval(refreshSiteStatus, 60000);
    }
    function stop() {
        clearInterval(siteStatusTimer);
        siteStatusTimer = null;
    }
    document.addEventListener('visibilitychange', function() {
        if (document.hidden) {
            stop();
            return;
        }
        if (Date.now() - siteStatusFetchedAt >= 60000) refreshSiteStatus();
        start();
    });
    if (!document.hidden) start();
}

// Shows the floating "Track Santa Live" button (linking to track.html)
// only while siteStatus.tracking.active is true -- the live-tracking
// window (own admin times, per-night end, admin "stop now" switch). Falls
// back to the sightings window for an older get-site-status response. Re-run on every
// refreshSiteStatus() call (initial load, the 60s interval and returning
// to the tab) so the
// button still appears/disappears correctly for a page left open across
// a window boundary, same reasoning as the sightings feature above.
function updateTrackSantaButton() {
    const btn = document.getElementById('trackSantaFloatBtn');
    if (!btn) return;
    const status = siteStatus && (siteStatus.tracking || siteStatus.sightings);
    const active = !!(status && status.active);
    btn.classList.toggle('tracking-hidden', !active);
}

// Decorative emoji: shown on screen, skipped by screen readers (otherwise
// VoiceOver reads e.g. "spiral calendar pad" before every date).
function ico(emoji) {
    return '<span aria-hidden="true">' + emoji + '</span>';
}

// Short spoken summary for the search results (#searchStatus is a
// visually-hidden role="status" region). Debounced so a screen reader
// hears one summary after typing pauses, not one per keystroke; cleared
// first so the same message is still announced if it repeats.
let searchStatusTimer = null;
function announceSearch(message) {
    const el = document.getElementById('searchStatus');
    if (!el) return;
    clearTimeout(searchStatusTimer);
    searchStatusTimer = setTimeout(function() {
        el.textContent = '';
        setTimeout(function() { el.textContent = message; }, 50);
    }, 700);
}

// By Street / By Date toggle buttons: keep aria-pressed in step with the
// existing .active class.
function setActiveTabButton(tab) {
    document.querySelectorAll('.tab-btn').forEach(function(b) {
        const on = b.dataset.tab === tab;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
}

// ---- Dialogs (All Routes, Report a Sighting) ------------------------------
// Same open/close behaviour as before (the .show class), plus: focus moves
// into the dialog when it opens, Tab stays inside it while open, and focus
// goes back to whatever opened it when it closes.
function openDialog(modal) {
    if (!modal) return;
    if (!modal.classList.contains('show')) {
        modal._returnFocus = document.activeElement;
    }
    modal.classList.add('show');
    const panel = modal.querySelector('.modal-content');
    if (panel) panel.focus({ preventScroll: true });
}

function closeDialog(modal) {
    if (!modal || !modal.classList.contains('show')) return;
    modal.classList.remove('show');
    const back = modal._returnFocus;
    modal._returnFocus = null;
    if (back && back.focus && document.contains(back) && back.offsetParent !== null) {
        back.focus({ preventScroll: true });
    }
}

document.addEventListener('keydown', function(e) {
    if (e.key !== 'Tab') return;
    const modal = document.querySelector('.modal.show');
    if (!modal) return;
    const panel = modal.querySelector('.modal-content');
    const focusable = Array.prototype.filter.call(
        panel.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'),
        function(el) { return el.offsetParent !== null; }
    );
    if (focusable.length === 0) { e.preventDefault(); return; }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === panel)) {
        e.preventDefault();
        last.focus();
    } else if (!e.shiftKey && (active === last || !panel.contains(active))) {
        e.preventDefault();
        first.focus();
    }
});

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', async function() {
    console.log('DOM loaded, initializing...');

    // Fetch site status first so everything date/time-gated below has it
    // available on first render, then keep it refreshed every minute
    // while the tab is visible.
    await refreshSiteStatus();
    startSiteStatusPolling();

    // Initialize main search features
    initializeTabs();
    loadRoutes();
    initializeModal();

    // Initialize sightings feature
    initializeSightingsFeature();

    // Initialize disclaimer toggle
    initializeDisclaimerToggle();

    // Initialize mobile navigation
    initializeMobileNavigation();
});

function initializeMobileNavigation() {
    const mobileMenu = document.getElementById('mobileMenu');
    const menuButtons = document.querySelectorAll('.menu-btn');
    const backButtons = document.querySelectorAll('.back-btn');
    const contentSections = document.querySelectorAll('.content-section');
    
    // Menu button clicks
    menuButtons.forEach(function(btn) {
        btn.addEventListener('click', function() {
            const sectionId = btn.dataset.section;
            const tabToActivate = btn.dataset.tab;
            
            if (!sectionId) return; // For donation button
            
            // Hide menu
            mobileMenu.classList.add('hidden');
            
            // Show selected section
            contentSections.forEach(function(section) {
                section.classList.remove('active');
            });
            
            const targetSection = document.getElementById(sectionId);
            if (targetSection) {
                targetSection.classList.add('active');
                
                // If date tab requested, switch to it
                if (tabToActivate === 'date') {
                    switchTab('date');
                    setActiveTabButton('date');
                }
                
                // Scroll to top
                window.scrollTo({ top: 0, behavior: 'smooth' });
            }
        });
    });
    
    // Back button clicks
    backButtons.forEach(function(btn) {
        btn.addEventListener('click', function() {
            // Hide all sections
            contentSections.forEach(function(section) {
                section.classList.remove('active');
            });
            
            // Show menu
            mobileMenu.classList.remove('hidden');
            
            // Scroll to top
            window.scrollTo({ top: 0, behavior: 'smooth' });
        });
    });
}

function initializeDisclaimerToggle() {
    const toggleBtn = document.getElementById('disclaimerToggle');
    const content = document.getElementById('disclaimerContent');
    if (!toggleBtn || !content) return;

    const arrow = toggleBtn.querySelector('.disclaimer-arrow');
    const toggleText = document.getElementById('disclaimerToggleText');
    
    toggleBtn.addEventListener('click', function() {
        content.classList.toggle('expanded');
        arrow.classList.toggle('rotated');
        toggleBtn.setAttribute('aria-expanded', content.classList.contains('expanded') ? 'true' : 'false');
        
        if (content.classList.contains('expanded')) {
            toggleText.textContent = 'Read less';
        } else {
            toggleText.textContent = 'Read more';
        }
    });
}

function initializeSightingsFeature() {
    console.log('Initializing sightings feature...');
    
    // Check if elements exist
    const sightingModal = document.getElementById('sightingModal');
    
    if (!sightingModal) {
        console.error('Sighting elements not found!');
        return;
    }
    
    console.log('Sighting elements found, setting up...');
    
    // Load sightings
    loadSightings();
    
    // Setup modal
    initializeSightingModal();
}

// Tab switching
function initializeTabs() {
    const tabButtons = document.querySelectorAll('.tab-btn');
    
    tabButtons.forEach(function(btn) {
        btn.addEventListener('click', function() {
            const tab = btn.dataset.tab;
            switchTab(tab);
            
            // Update button states
            setActiveTabButton(tab);
        });
    });
}

function switchTab(tab) {
    currentTab = tab;
    const resultsArea = document.getElementById('resultsArea');
    
    // Show/hide search inputs
    const streetSearch = document.getElementById('street-search');
    const dateSearch = document.getElementById('date-search');
    
    if (streetSearch) streetSearch.style.display = tab === 'street' ? 'block' : 'none';
    if (dateSearch) dateSearch.style.display = tab === 'date' ? 'block' : 'none';
    
    // Clear results
    if (resultsArea) {
        resultsArea.classList.remove('show');
        resultsArea.innerHTML = '<div class="loading">Start typing to search...</div>';
    }
}

// Load routes from Netlify function
async function loadRoutes() {
    const resultsArea = document.getElementById('resultsArea');
    
    try {
        const response = await fetch('/.netlify/functions/get-routes');
        const data = await response.json();
        
        if (data.success) {
            routesData = data.routes;
            console.log('Routes loaded:', routesData.length);
            setupSearchListeners();
            loadTodaysStreets(); // Load today's streets after routes are loaded
        } else {
            throw new Error(data.error || 'Failed to load routes');
        }
    } catch (error) {
        console.error('Error loading routes:', error);
        if (resultsArea) {
            resultsArea.innerHTML = '<div class="no-results">Unable to load routes. Please try refreshing the page.</div>';
        }
    }
}

// NEW: Load and display today's streets. When there's no route running
// tonight (but the season is still active -- i.e. "between nights"), this
// falls back to showing the next scheduled route's full street list
// instead of just a "Santa returns on X" message, so visitors can still
// see exactly where Santa's headed next.
function loadTodaysStreets() {
    const container = document.getElementById('todaysStreetsContent');
    const titleEl = document.getElementById('todaysStreetsTitle');
    const subtitleEl = document.getElementById('todaysStreetsSubtitle');
    if (!container) return;

    // Get today's date in YYYY-MM-DD format
    const todayString = (siteStatus && siteStatus.todayDate) || new Date().toISOString().split('T')[0];

    // Filter routes for today
    const todaysRoutes = routesData.filter(function(item) {
        return item.date === todayString;
    });

    if (todaysRoutes.length > 0) {
        if (titleEl) titleEl.innerHTML = ico('🗓️') + " Today's Streets";
        if (subtitleEl) subtitleEl.textContent = 'Streets Santa visits today:';
        container.innerHTML = renderRouteStreetsHtml(todaysRoutes);
        return;
    }

    // No route tonight -- find the next scheduled date and show its full
    // route instead of just an announcement.
    const nextDate = findNextAvailableDate();

    if (!nextDate) {
        if (titleEl) titleEl.innerHTML = ico('🗓️') + " Today's Streets";
        if (subtitleEl) subtitleEl.textContent = 'Streets Santa visits today:';
        container.innerHTML = '<div style="text-align: center; padding: 2rem; color: #666;">' + ico('🎅') + ' No upcoming routes scheduled</div>';
        return;
    }

    const nextRoutes = routesData.filter(function(item) {
        return item.date === nextDate;
    });

    if (nextRoutes.length > 0) {
        if (titleEl) titleEl.innerHTML = ico('📅') + ' Coming Up';
        if (subtitleEl) subtitleEl.textContent = "Santa isn't out tonight -- here's the next route:";
        container.innerHTML = renderRouteStreetsHtml(nextRoutes);
    } else {
        // We know the next date but don't have its streets yet for some
        // reason -- fall back to the simple announcement.
        if (titleEl) titleEl.innerHTML = ico('🗓️') + " Today's Streets";
        if (subtitleEl) subtitleEl.textContent = 'Streets Santa visits today:';
        const formattedDate = formatDate(nextDate);
        container.innerHTML = '<div style="text-align: center; padding: 2rem; color: #666; line-height: 1.6;"><strong style="display: block; font-size: 1.1rem; margin-bottom: 0.5rem;" aria-hidden="true">🎅</strong>Santa returns ' + formattedDate + '</div>';
    }
}

// Shared renderer for "one route's worth of streets" used by both the
// today-branch and the next-route (between-nights) branch above.
function renderRouteStreetsHtml(routes) {
    const sorted = routes.slice().sort(function(a, b) {
        const getNumber = function(str) {
            const match = str.match(/^(\d+)/);
            return match ? parseInt(match[1]) : 999999;
        };
        return getNumber(a.street) - getNumber(b.street);
    });

    // Get the route name and date from the first item (all same route/date)
    const routeName = sorted[0].route;
    const routeDate = sorted[0].date;

    const headerHtml = '<div class="route-group"><div class="route-title">' + formatDate(routeDate) + '</div><div class="route-subtitle">' + escapeHtml(routeName) + '</div></div>';

    const streetsHtml = sorted.map(function(item) {
        const timeDisplay = item.time ? '<span style="color: #165b33; margin-left: 0.5rem;">' + ico('🕐') + ' Approx. ' + escapeHtml(item.time) + '</span>' : '';
        return '<div class="street-list-item">' + streetLabelHtml(item.street, item) + timeDisplay + partialNoteHtml(item) + '</div>';
    }).join('');

    return headerHtml + '<div class="streets-list-view">' + streetsHtml + '</div>';
}

// Find next available date from routes
function findNextAvailableDate() {
    if (routesData.length === 0) return null;
    
    const todayString = (siteStatus && siteStatus.todayDate) || new Date().toISOString().split('T')[0];
    
    // Get all unique dates and sort them
    const dates = [...new Set(routesData.map(r => r.date))].sort();
    
    // Find first date after today
    for (let date of dates) {
        if (date > todayString) {
            return date;
        }
    }
    
    return null;
}

// Display today's streets
function displayTodaysStreets(routes) {
    const container = document.getElementById('todaysStreetsContent');
    if (!container) return;
    
    // Sort by street number (same as All Routes modal)
    routes.sort(function(a, b) {
        const getNumber = function(str) {
            const match = str.match(/^(\d+)/);
            return match ? parseInt(match[1]) : 999999;
        };
        return getNumber(a.street) - getNumber(b.street);
    });
    
    // Group by route
    const grouped = {};
    routes.forEach(function(item) {
        if (!grouped[item.route]) {
            grouped[item.route] = [];
        }
        grouped[item.route].push(item);
    });
    
    let html = '';
    
    for (let route in grouped) {
        const routeItems = grouped[route];
        
        html += '<div class="route-group-compact">';
        html += '<div class="route-subtitle-compact">' + escapeHtml(route) + '</div>';
        html += '<div class="streets-list-view">';
        
        routeItems.forEach(function(item) {
            const timeDisplay = item.time ? '<span style="color: #165b33; margin-left: 0.5rem;">' + ico('🕐') + ' Approx. ' + escapeHtml(item.time) + '</span>' : '';
            html += '<div class="street-list-item">' + streetLabelHtml(item.street, item) + timeDisplay + partialNoteHtml(item) + '</div>';
        });
        
        html += '</div></div>';
    }
    
    container.innerHTML = html;
}

// Normalize street names for better search matching
function normalizeStreetName(streetName) {
    let normalized = streetName.toLowerCase().trim();
    
    // Common abbreviations mapping
    const abbreviations = {
        // Road variations
        'road': ['rd', 'r'],
        'rd': ['road', 'r'],
        // Avenue variations
        'avenue': ['ave', 'av', 'avn'],
        'ave': ['avenue', 'av', 'avn'],
        'av': ['avenue', 'ave', 'avn'],
        // Street variations (but not at the start for "Saint")
        'street': ['st', 'str'],
        'st': ['street', 'str'],
        // Drive variations
        'drive': ['dr', 'drv'],
        'dr': ['drive', 'drv'],
        // Close variations
        'close': ['cl', 'cls'],
        'cl': ['close', 'cls'],
        // Court variations
        'court': ['ct', 'crt'],
        'ct': ['court', 'crt'],
        // Lane variations
        'lane': ['ln'],
        'ln': ['lane'],
        // Place variations
        'place': ['pl', 'plc'],
        'pl': ['place', 'plc'],
        // Crescent variations
        'crescent': ['cres', 'cr', 'crs'],
        'cres': ['crescent', 'cr', 'crs'],
        'cr': ['crescent', 'cres', 'crs'],
        // Gardens variations
        'gardens': ['gdns', 'gdn', 'gardn'],
        'gdns': ['gardens', 'gdn', 'gardn'],
        // Terrace variations
        'terrace': ['ter', 'terr', 'tce'],
        'ter': ['terrace', 'terr', 'tce'],
        // Grove variations
        'grove': ['grv', 'gro'],
        'grv': ['grove', 'gro'],
        // Mount variations
        'mount': ['mt'],
        'mt': ['mount'],
        // Square variations
        'square': ['sq', 'sqr'],
        'sq': ['square', 'sqr'],
        // Walk variations
        'walk': ['wlk'],
        'wlk': ['walk'],
        // Way variations
        'way': ['wy'],
        'wy': ['way']
    };
    
    return { normalized, abbreviations };
}

// Check if query matches street name (with abbreviation support)
function streetMatches(streetName, query) {
    // Use searchable name (without numbers) for matching
    const searchableStreet = getSearchableStreetName(streetName).toLowerCase();
    const searchQuery = query.toLowerCase().trim();
    
    // Direct match
    if (searchableStreet.includes(searchQuery)) {
        return true;
    }
    
    // Get normalized versions
    const streetData = normalizeStreetName(searchableStreet);
    const queryData = normalizeStreetName(searchQuery);
    
    // Split into words for smarter matching
    const streetWords = searchableStreet.split(/\s+/);
    const queryWords = searchQuery.split(/\s+/);
    
    // Try to match with abbreviation expansion
    for (let i = 0; i < queryWords.length; i++) {
        const queryWord = queryWords[i];
        
        // Check if this word has abbreviations
        if (streetData.abbreviations[queryWord]) {
            // Create variations of the query with expanded abbreviations
            const variations = streetData.abbreviations[queryWord];
            
            for (let variation of variations) {
                // Replace the query word with the variation
                const expandedQuery = queryWords.map((w, idx) => 
                    idx === i ? variation : w
                ).join(' ');
                
                if (searchableStreet.includes(expandedQuery)) {
                    return true;
                }
            }
        }
    }
    
    // Also try matching street abbreviations to query full words
    for (let i = 0; i < streetWords.length; i++) {
        const streetWord = streetWords[i];
        
        // Skip "St" at the beginning (likely "Saint")
        if (i === 0 && streetWord === 'st') {
            continue;
        }
        
        // Check if this street word has abbreviations
        if (queryData.abbreviations[streetWord]) {
            const variations = queryData.abbreviations[streetWord];
            
            for (let variation of variations) {
                const expandedStreet = streetWords.map((w, idx) => 
                    idx === i ? variation : w
                ).join(' ');
                
                if (expandedStreet.includes(searchQuery)) {
                    return true;
                }
            }
        }
    }
    
    return false;
}

// Remove house numbers and common prefixes from search queries
function cleanSearchQuery(query) {
    let cleaned = query.toLowerCase().trim();
    
    // Remove leading house numbers (e.g., "24 park lane" → "park lane")
    cleaned = cleaned.replace(/^\d+[a-z]?\s+/, '');
    
    // Remove common address prefixes (e.g., "flat 5, park lane" → "park lane")
    cleaned = cleaned.replace(/^(flat|apartment|apt|unit)\s*\d+[a-z]?\s*,?\s*/i, '');
    
    // Remove number ranges (e.g., "24-26 park lane" → "park lane")
    cleaned = cleaned.replace(/^\d+[a-z]?-\d+[a-z]?\s+/, '');
    
    return cleaned.trim();
}

// Setup search listeners
function setupSearchListeners() {
    const streetInput = document.getElementById('streetInput');
    const dateInput = document.getElementById('dateInput');
    const resultsArea = document.getElementById('resultsArea');
    
    if (!streetInput || !dateInput || !resultsArea) return;
    
    // Set date picker min/max based on available routes
    if (routesData.length > 0) {
        const dates = routesData.map(r => r.date).sort();
        const minDate = dates[0];
        const maxDate = dates[dates.length - 1];
        
        dateInput.setAttribute('min', minDate);
        dateInput.setAttribute('max', maxDate);
        
        // Set a helpful title
        const minDateFormatted = formatDate(minDate);
        const maxDateFormatted = formatDate(maxDate);
        dateInput.title = `Select a date between ${minDateFormatted} and ${maxDateFormatted}`;
    }
    
    // ---- Search logging: one row per typing session ----
    // A search is logged once the visitor has finished typing: when they
    // leave the box, clear it, leave/hide the page, or stop typing for
    // SEARCH_LOG_IDLE_MS. Each keystroke just updates the pending search,
    // so "bol", "bolt", "bolton" becomes a single "bolton" row. A term that
    // was already the last one logged isn't logged again.
    var SEARCH_LOG_IDLE_MS = 5000;
    var pendingSearchLog = null;
    var lastLoggedSearch = null;
    var searchLogTimer = null;

    function flushSearchLog() {
        clearTimeout(searchLogTimer);
        var p = pendingSearchLog;
        pendingSearchLog = null;
        if (!p || typeof window.logSearch !== 'function') return;
        if (p.term === lastLoggedSearch) return;
        lastLoggedSearch = p.term;
        window.logSearch(p.term, p.matchFound, p.matchedStreet, p.resultsCount);
    }

    function queueSearchLog(term, results) {
        var matchFound = results.length > 0;
        pendingSearchLog = {
            term: term,
            matchFound: matchFound,
            matchedStreet: matchFound ? getCleanStreetName(results[0].street) : null,
            resultsCount: results.length
        };
        clearTimeout(searchLogTimer);
        searchLogTimer = setTimeout(flushSearchLog, SEARCH_LOG_IDLE_MS);
    }

    streetInput.addEventListener('blur', flushSearchLog);
    window.addEventListener('pagehide', flushSearchLog);
    document.addEventListener('visibilitychange', function() {
        if (document.visibilityState === 'hidden') flushSearchLog();
    });

    // Street search with smart matching
    streetInput.addEventListener('input', function(e) {
        const rawTyped = e.target.value.trim();
        const query = rawTyped.toLowerCase();

        // Bump the generation counter so any in-flight nearest-street
        // lookup from a previous keystroke knows to ignore its response.
        window.nearestStreetGen = (window.nearestStreetGen || 0) + 1;
        const myGen = window.nearestStreetGen;
        clearTimeout(window.nearestStreetTimeout);

        if (query.length < 2) {
            flushSearchLog();
            resultsArea.classList.remove('show');
            resultsArea.innerHTML = '<div class="loading">Start typing to search...</div>';
            announceSearch('');
            return;
        }

        // 🆕 Clean the query - remove house numbers and address prefixes
        const cleanQuery = cleanSearchQuery(query);
        
        // If cleaning removed everything, use original query
        const searchQuery = cleanQuery.length >= 2 ? cleanQuery : query;

        const results = routesData.filter(function(item) {
            return streetMatches(item.street, searchQuery);
        });

        displayResults(results, 'street');

        // No direct match -- see if what they typed geocodes to somewhere
        // within a mile of a street we DO cover (handles full addresses,
        // postcodes, and streets we genuinely don't cover but have a
        // near neighbour for).
        if (results.length === 0 && rawTyped.length >= 3) {
            window.nearestStreetTimeout = setTimeout(function() {
                checkNearestStreet(rawTyped, myGen);
            }, 800);
        }

        // 🎅 LOG THE SEARCH - only the final term of each typing session is
        // logged (not every pause mid-word). See queueSearchLog above.
        queueSearchLog(searchQuery, results);
    });

    // Date search
    dateInput.addEventListener('change', function(e) {
        const selectedDate = e.target.value;
        
        if (!selectedDate) return;

        // Check if selected date has routes
        const results = routesData.filter(function(item) {
            return item.date === selectedDate;
        });

        // On iOS, min/max don't work, so validate manually
        if (results.length === 0) {
            // Show helpful message
            resultsArea.classList.add('show');
            resultsArea.innerHTML = '<div class="no-results">' + ico('😕') + ' No routes scheduled for this date.<br>Please select a different date or search by street.</div>';
            announceSearch('No routes scheduled for ' + formatDate(selectedDate) + '.');
            return;
        }

        displayResults(results, 'date');
    });

    // Clear initial loading message
    resultsArea.innerHTML = '<div class="loading">Start typing to search...</div>';
}

// Called (debounced) when a street search comes back with zero direct
// matches. Asks find-nearest-street.js to geocode what was typed and
// checks whether a street we cover is within a mile of it -- if so, we
// swap the plain "no results" message for a pointer to that street.
// `gen` guards against a slow response landing after the visitor has
// already typed something else.
async function checkNearestStreet(query, gen) {
    try {
        const res = await fetch('/.netlify/functions/find-nearest-street', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: query })
        });
        if (!res.ok) return;
        const data = await res.json();

        // A newer keystroke has already superseded this lookup.
        if (gen !== window.nearestStreetGen) return;

        if (data && data.nearestStreet) {
            const resultsArea = document.getElementById('resultsArea');
            if (!resultsArea) return;
            const ns = data.nearestStreet;
            announceSearch('We don\'t cover that street. The nearest street we cover is ' + ns.street + ', on ' + formatDate(ns.date) + (ns.timeRange ? ', roughly ' + ns.timeRange : '') + '.');
            resultsArea.innerHTML = '<div class="no-results">' + ico('😕') + ' Sorry, we don\'t cover that street.<br>The nearest street we cover is <strong>' + escapeHtml(ns.street) + '</strong> — coming up on ' + formatDate(ns.date) + (ns.timeRange ? ', roughly ' + escapeHtml(ns.timeRange) : '') + '.' + partialNoteHtml({ partial: ns.partial, street: ns.street }) + '</div>';
        }
        // No nearby match: leave the existing "no matches found" message as-is.
    } catch (err) {
        console.error('Error checking nearest street:', err);
        // Silent failure -- the existing "no results" message stays as-is.
    }
}

// Display search results
function displayResults(results, searchType) {
    const resultsArea = document.getElementById('resultsArea');
    if (!resultsArea) return;
    
    resultsArea.classList.add('show');

    if (results.length === 0) {
        resultsArea.innerHTML = '<div class="no-results">' + ico('😕') + ' No matches found in our routes, meaning we likely do not cover your street.<br>Try a nearby street or check the map to see if we visit a nearby area!</div>';
        announceSearch('No matches found. We likely do not cover that street.');
        return;
    }

    // For street search, deduplicate streets on the same day (using clean name without numbers)
    if (searchType === 'street') {
        const seen = new Set();
        results = results.filter(function(item) {
            const cleanStreet = getCleanStreetName(item.street);
            const key = cleanStreet + '|' + item.date;
            if (seen.has(key)) {
                return false;
            }
            seen.add(key);
            return true;
        });
    }

    // Sort results
    if (searchType === 'street') {
        // For street search, sort by date
        results.sort(function(a, b) {
            return new Date(a.date) - new Date(b.date);
        });
    } else {
        // For date search, keep the numerical order from the sheet
        results.sort(function(a, b) {
            // Extract the number from the street name for proper sorting
            const getNumber = function(str) {
                const match = str.match(/^(\d+)/);
                return match ? parseInt(match[1]) : 999999;
            };
            return getNumber(a.street) - getNumber(b.street);
        });
    }

    const html = results.map(function(item) {
        if (searchType === 'street') {
            // REMOVE numbers for street search
            return '<div class="result-item"><div class="result-date">' + ico('📅') + ' ' + formatDate(item.date) + '</div><div class="result-street">' + streetLabelHtml(getCleanStreetName(item.street), item) + '</div>' + partialNoteHtml(item) + '<div class="result-route">' + ico('🎅') + ' ' + escapeHtml(item.route) + '</div>' + (item.time ? '<div class="result-time">' + ico('🕐') + ' Approx. ' + escapeHtml(item.time) + '</div>' : '') + '</div>';
        } else {
            // KEEP numbers for date search (to show order)
            return '<div class="result-item"><div class="result-street">' + streetLabelHtml(item.street, item) + '</div>' + partialNoteHtml(item) + '<div class="result-route">' + ico('🎅') + ' ' + escapeHtml(item.route) + '</div>' + (item.time ? '<div class="result-time">' + ico('🕐') + ' Approx. ' + escapeHtml(item.time) + '</div>' : '') + '</div>';
        }
    }).join('');

    resultsArea.innerHTML = html;

    if (searchType === 'street') {
        const first = results[0];
        announceSearch(results.length + (results.length === 1 ? ' visit' : ' visits') + ' found. First: ' +
            getCleanStreetName(first.street).replace(/\s*\(partial\)\s*/gi, ' ').trim() + ' on ' + formatDate(first.date) +
            (first.time ? ', approx. ' + first.time : '') + '.');
    } else {
        announceSearch(results.length + (results.length === 1 ? ' street' : ' streets') + ' on ' + formatDate(results[0].date) + '.');
    }
}

// Format date
function formatDate(dateString) {
    const date = new Date(dateString + 'T00:00:00');
    const options = { weekday: 'short', month: 'short', day: 'numeric' };
    return date.toLocaleDateString('en-GB', options);
}

// Escape HTML
function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// Strip numbering from street names for display
function stripStreetNumber(streetName) {
    // Remove leading numbers with dot or dash (e.g., "01. " or "1. " or "01 - ")
    return streetName.replace(/^\d+[\.\-]\s*/, '').trim();
}

// "Partial" streets: Santa only covers part of the street on his way to
// another. Set per street in admin (streets.is_partial -> item.partial);
// a "(Partial)" typed into the name itself is honoured too, and is
// dropped from the displayed name since the note below replaces it.
function isPartialStreet(item) {
    return !!(item && (item.partial === true || /\(partial\)/i.test(item.street || '')));
}

function streetLabelHtml(name, item) {
    const shown = isPartialStreet(item) ? String(name || '').replace(/\s*\(partial\)\s*/gi, ' ').trim() : name;
    return escapeHtml(shown);
}

function partialNoteHtml(item) {
    if (!isPartialStreet(item)) return '';
    return '<div class="partial-note"><span aria-hidden="true">ℹ️</span> <strong>Partial street</strong> — Santa will visit part of this street on his way to another street.</div>';
}

// Get clean street name for display (removes number and partial tag)
function getCleanStreetName(streetName) {
    let clean = stripStreetNumber(streetName);
    // Optionally remove "(Partial)" tag for cleaner display
    // clean = clean.replace(/\s*\(Partial\)\s*/gi, '').trim();
    return clean;
}

// Get street name for searching (removes number but keeps partial info)
function getSearchableStreetName(streetName) {
    return stripStreetNumber(streetName);
}

// Modal for all routes
function initializeModal() {
    const allRoutesBtn = document.getElementById('allRoutesBtn');
    const allRoutesBtnMobile = document.getElementById('allRoutesBtnMobile');
    const allRoutesModal = document.getElementById('allRoutesModal');
    const closeModalBtn = document.getElementById('closeModal');
    
    if (!allRoutesModal || !closeModalBtn) return;
    
    // Function to show all routes
    function openAllRoutes(e) {
        e.preventDefault();
        showAllRoutes();
    }
    
    if (allRoutesBtn) {
        allRoutesBtn.addEventListener('click', openAllRoutes);
    }
    
    if (allRoutesBtnMobile) {
        allRoutesBtnMobile.addEventListener('click', openAllRoutes);
    }

    closeModalBtn.addEventListener('click', function() {
        closeDialog(allRoutesModal);
    });

    allRoutesModal.addEventListener('click', function(e) {
        if (e.target === allRoutesModal) {
            closeDialog(allRoutesModal);
        }
    });
}

function showAllRoutes() {
    const allRoutesModal = document.getElementById('allRoutesModal');
    const modalBody = document.getElementById('allRoutesContent');
    
    if (!allRoutesModal || !modalBody) return;
    
    if (routesData.length === 0) {
        modalBody.innerHTML = '<div class="loading">Loading routes...</div>';
        openDialog(allRoutesModal);
        return;
    }

    // Group by route and date
    const grouped = {};
    
    routesData.forEach(function(item) {
        const key = item.route + '|' + item.date;
        if (!grouped[key]) {
            grouped[key] = {
                route: item.route,
                date: item.date,
                streets: []
            };
        }
        grouped[key].streets.push(item.street);
    });

    // Sort by date
    const sortedGroups = Object.values(grouped).sort(function(a, b) {
        return new Date(a.date) - new Date(b.date);
    });

    const html = sortedGroups.map(function(group) {
        // Get all items for this group (with time data)
        const groupItems = routesData.filter(function(item) {
            return item.route === group.route && item.date === group.date;
        });
        
        // Sort by street number
        groupItems.sort(function(a, b) {
            const getNumber = function(str) {
                const match = str.match(/^(\d+)/);
                return match ? parseInt(match[1]) : 999999;
            };
            return getNumber(a.street) - getNumber(b.street);
        });
        
        // Display as list with street and time on same line
        const streetsHtml = groupItems.map(function(item) {
            const timeDisplay = item.time ? '<span style="color: #165b33; margin-left: 0.5rem;">' + ico('🕐') + ' Approx. ' + escapeHtml(item.time) + '</span>' : '';
            return '<div class="street-list-item">' + streetLabelHtml(item.street, item) + timeDisplay + partialNoteHtml(item) + '</div>';
        }).join('');
        
        return '<div class="route-group"><div class="route-title">' + formatDate(group.date) + '</div><div class="route-subtitle">' + escapeHtml(group.route) + '</div><div class="streets-list-view">' + streetsHtml + '</div></div>';
    }).join('');

    modalBody.innerHTML = html;
    openDialog(allRoutesModal);
}

// Load sightings
async function loadSightings() {
    const container = document.getElementById('latestSighting');
    
    if (!container) {
        console.log('latestSighting container not found');
        return;
    }
    
    // Check if sightings should be displayed
    const sightingsStatus = checkSightingsAvailability();
    
    if (!sightingsStatus.showData) {
        // Show appropriate message
        container.innerHTML = '<div style="text-align: center; padding: 2rem; color: #666; line-height: 1.6;"><strong style="display: block; font-size: 1.1rem; margin-bottom: 0.5rem;" aria-hidden="true">🎅</strong>' + sightingsStatus.message + '</div>';
        return;
    }
    
    try {
        const response = await fetch('/.netlify/functions/get-sightings');
        const data = await response.json();
        
        if (data.success && data.sightings && data.sightings.length > 0) {
            displaySightings(data.sightings);
        } else {
            container.innerHTML = '<div style="text-align: center; padding: 1rem; color: #666;">' + ico('🎅') + ' No sightings yet - be the first to spot Santa!</div>';
        }
    } catch (error) {
        console.error('Error loading sightings:', error);
        container.innerHTML = '<div style="text-align: center; padding: 1rem; color: #666;">' + ico('🎅') + ' No sightings yet - be the first to spot Santa!</div>';
    }
}

// Check if sightings are available based on date/time.
// Driven by siteStatus (from /.netlify/functions/get-site-status), which
// derives the active window from the actual route dates in Netlify DB and
// the `settings` table -- instead of dates/times hardcoded to one
// specific year's calendar.
function checkSightingsAvailability() {
    if (!siteStatus || !siteStatus.sightings) {
        return {
            showData: false,
            message: 'Loading...'
        };
    }

    const sightings = siteStatus.sightings;

    return {
        showData: sightings.active,
        message: sightings.active ? '' : sightingsMessageForState(sightings.state, sightings)
    };
}

// Maps a sightings.state value (computed server-side) to a friendly message.
function sightingsMessageForState(state, sightings) {
    const nextRouteDate = sightings && sightings.nextRouteDate;

    switch (state) {
        case 'off-season':
            return 'Santa visits during December! Check back when the season starts.';
        case 'not-a-route-day':
            return nextRouteDate
                ? 'Check back soon for Santa sightings! Next stop: ' + formatDate(nextRouteDate)
                : 'Check back soon for Santa sightings!';
        case 'before-window':
            return 'Check back this evening! Santa starts his rounds at ' + formatHourLabel(sightings.windowStart) + '. \ud83c\udf85';
        case 'after-window':
            return nextRouteDate
                ? 'Check back ' + formatDate(nextRouteDate) + '! Santa has finished his rounds for tonight. \ud83c\udf19'
                : 'Santa has finished his rounds for tonight. \ud83c\udf19';
        case 'season-ending':
            return 'Santa has returned back to the North Pole ready for the main event Christmas Eve! \ud83c\udf84';
        case 'error':
            return "Unable to check Santa's schedule right now \u2014 please try again shortly.";
        default:
            return 'Check back soon for Santa sightings!';
    }
}

// Formats a "HH:MM" 24-hour string as a friendly "5pm" / "5:30pm" label.
function formatHourLabel(hhmm) {
    if (!hhmm) return '';
    const parts = hhmm.split(':').map(Number);
    const h = parts[0];
    const m = parts[1] || 0;
    const period = h >= 12 ? 'pm' : 'am';
    let hour12 = h % 12;
    if (hour12 === 0) hour12 = 12;
    return m === 0 ? (hour12 + period) : (hour12 + ':' + String(m).padStart(2, '0') + period);
}

// Check if report button should be enabled.
// Uses the same siteStatus.sightings.active flag as checkSightingsAvailability
// above, so reporting a sighting is only possible exactly when sightings are
// being shown.
function checkReportButtonAvailability() {
    return !!(siteStatus && siteStatus.sightings && siteStatus.sightings.active);
}

function displaySightings(sightings) {
    const container = document.getElementById('latestSighting');
    if (!container) return;
    
    const html = sightings.map(function(sighting) {
        const timeAgo = formatSightingTime(sighting.timestamp);
        const cleanStreetName = getCleanStreetName(sighting.street);
        return '<div class="sighting-item"><div class="sighting-icon" aria-hidden="true">🎅</div><div class="sighting-details"><div class="sighting-street">' + escapeHtml(cleanStreetName) + '</div><div class="sighting-user-time">' + escapeHtml(sighting.time) + '</div><div class="sighting-reported">Reported ' + timeAgo + '</div></div></div>';
    }).join('');
    
    container.innerHTML = html;
}

function formatSightingTime(timestamp) {
    if (!timestamp) return 'recently';
    
    // Google Forms timestamp format: "16/10/2025 14:04:53" (DD/MM/YYYY HH:MM:SS)
    // iOS Safari requires specific date format, so we need to be more careful
    try {
        const parts = timestamp.split(' ');
        if (parts.length === 2) {
            const dateParts = parts[0].split('/');
            const timeParts = parts[1].split(':');
            
            if (dateParts.length === 3 && timeParts.length === 3) {
                // Create date using individual components (works on iOS)
                const year = parseInt(dateParts[2]);
                const month = parseInt(dateParts[1]) - 1; // Month is 0-indexed
                const day = parseInt(dateParts[0]);
                const hour = parseInt(timeParts[0]);
                const minute = parseInt(timeParts[1]);
                const second = parseInt(timeParts[2]);
                
                const date = new Date(year, month, day, hour, minute, second);
                
                if (!isNaN(date.getTime())) {
                    const now = new Date();
                    const diffMs = now - date;
                    const diffMins = Math.floor(diffMs / 60000);
                    
                    if (diffMins < 1) return 'just now';
                    if (diffMins < 60) return diffMins + ' min' + (diffMins > 1 ? 's' : '') + ' ago';
                    
                    const diffHours = Math.floor(diffMins / 60);
                    if (diffHours < 24) return diffHours + ' hour' + (diffHours > 1 ? 's' : '') + ' ago';
                    
                    return date.toLocaleDateString('en-GB', { month: 'short', day: 'numeric' });
                }
            }
        }
    } catch (e) {
        console.error('Error parsing timestamp:', timestamp, e);
    }
    
    return 'recently';
}

// Initialize sighting modal
function initializeSightingModal() {
    const sightingModal = document.getElementById('sightingModal');
    const closeSightingModal = document.getElementById('closeSightingModal');
    const sightingForm = document.getElementById('sightingForm');
    const sightingStreetInput = document.getElementById('sightingStreet');
    const streetSuggestions = document.getElementById('streetSuggestions');
    
    // Check all elements exist
    if (!sightingModal || !closeSightingModal || !sightingForm) {
        console.error('Missing sighting modal elements');
        return;
    }
    
    console.log('Setting up sighting modal listeners...');
    
    // Function to open modal
    function openModal(e) {
        if (e) e.preventDefault();
        
        // Check if reporting is currently allowed
        if (!checkReportButtonAvailability()) {
            alert(siteStatus && siteStatus.sightings ? sightingsMessageForState(siteStatus.sightings.state, siteStatus.sightings) : "Santa sighting reports aren't available right now.");
            return;
        }
        
        console.log('Report button clicked');
        openDialog(sightingModal);
        // Set default time to now
        const now = new Date();
        const hours = String(now.getHours()).padStart(2, '0');
        const mins = String(now.getMinutes()).padStart(2, '0');
        const timeInput = document.getElementById('sightingTime');
        if (timeInput) {
            timeInput.value = hours + ':' + mins;
        }
    }
    
    // Find all report sighting buttons and add listeners
    const reportButtons = document.querySelectorAll('#reportSightingBtn, #reportSightingBtn2');
    reportButtons.forEach(function(btn) {
        if (btn) {
            btn.addEventListener('click', openModal);
            console.log('Added listener to button:', btn.id);
            
            // Update button appearance based on availability
            updateReportButtonState(btn);
        }
    });
    
    // Update button states every minute
    setInterval(function() {
        reportButtons.forEach(function(btn) {
            if (btn) {
                updateReportButtonState(btn);
            }
        });
    }, 60000); // Check every minute

    // Close modal
    closeSightingModal.addEventListener('click', function() {
        closeDialog(sightingModal);
        resetSightingForm();
    });

    sightingModal.addEventListener('click', function(e) {
        if (e.target === sightingModal) {
            closeDialog(sightingModal);
            resetSightingForm();
        }
    });

    // Street autocomplete with smart matching. The list is an ARIA listbox:
    // Up/Down arrows move through it, Enter picks the highlighted street,
    // Escape closes it -- alongside the existing tap/click to pick.
    if (sightingStreetInput && streetSuggestions) {
        let activeIndex = -1;

        function suggestionItems() {
            return streetSuggestions.querySelectorAll('.suggestion-item');
        }
        function setSuggestionsOpen(open) {
            streetSuggestions.classList.toggle('show', open);
            sightingStreetInput.setAttribute('aria-expanded', open ? 'true' : 'false');
            setActiveSuggestion(-1);
        }
        function setActiveSuggestion(index) {
            const items = suggestionItems();
            activeIndex = index;
            items.forEach(function(item, i) {
                const on = i === index;
                item.classList.toggle('is-active', on);
                item.setAttribute('aria-selected', on ? 'true' : 'false');
                if (on) item.scrollIntoView({ block: 'nearest' });
            });
            if (index >= 0 && items[index]) {
                sightingStreetInput.setAttribute('aria-activedescendant', items[index].id);
            } else {
                sightingStreetInput.removeAttribute('aria-activedescendant');
            }
        }
        function pickSuggestion(item) {
            const street = item.dataset.street;
            // Show clean name in the input field
            sightingStreetInput.value = getCleanStreetName(street);
            // But store the full name for validation
            selectedStreet = street;
            setSuggestionsOpen(false);
        }

        sightingStreetInput.addEventListener('keydown', function(e) {
            const open = streetSuggestions.classList.contains('show');
            const count = suggestionItems().length;
            if (e.key === 'ArrowDown' && open && count) {
                e.preventDefault();
                setActiveSuggestion(activeIndex < count - 1 ? activeIndex + 1 : 0);
            } else if (e.key === 'ArrowUp' && open && count) {
                e.preventDefault();
                setActiveSuggestion(activeIndex > 0 ? activeIndex - 1 : count - 1);
            } else if (e.key === 'Enter' && open && activeIndex >= 0) {
                // Pick the street rather than submitting the form.
                e.preventDefault();
                pickSuggestion(suggestionItems()[activeIndex]);
            } else if (e.key === 'Escape' && open) {
                // Close just the list, not the whole dialog.
                e.preventDefault();
                e.stopPropagation();
                setSuggestionsOpen(false);
            }
        });

        sightingStreetInput.addEventListener('input', function(e) {
            const query = e.target.value.toLowerCase().trim();
            
            if (query.length < 2) {
                setSuggestionsOpen(false);
                return;
            }

            // 🆕 Clean the query for autocomplete too
            const cleanQuery = cleanSearchQuery(query);
            const searchQuery = cleanQuery.length >= 2 ? cleanQuery : query;

            // Get matching streets
            const matchingItems = routesData.filter(function(item) {
                return streetMatches(item.street, searchQuery);
            });
            
            // Deduplicate by clean street name (without numbers)
            const seen = new Set();
            const uniqueItems = matchingItems.filter(function(item) {
                const cleanName = getCleanStreetName(item.street);
                if (seen.has(cleanName)) {
                    return false;
                }
                seen.add(cleanName);
                return true;
            });
            
            // Limit to 5 suggestions
            const matches = uniqueItems.slice(0, 5);

            if (matches.length > 0) {
                // REMOVE numbers from autocomplete suggestions
                const html = matches.map(function(item, i) {
                    const cleanName = getCleanStreetName(item.street);
                    return '<div class="suggestion-item" role="option" aria-selected="false" id="streetSuggestion' + i + '" data-street="' + escapeHtml(item.street) + '">' + escapeHtml(cleanName) + '</div>';
                }).join('');
                
                streetSuggestions.innerHTML = html;
                setSuggestionsOpen(true);
            } else {
                setSuggestionsOpen(false);
            }
        });

        // Handle suggestion click
        streetSuggestions.addEventListener('click', function(e) {
            const item = e.target.closest ? e.target.closest('.suggestion-item') : null;
            if (item) {
                pickSuggestion(item);
            }
        });
    }

    // Time when buttons
    const timeButtons = document.querySelectorAll('.time-btn');
    timeButtons.forEach(function(btn) {
        btn.addEventListener('click', function() {
            timeButtons.forEach(function(b) {
                b.classList.remove('active');
                b.setAttribute('aria-pressed', 'false');
            });
            btn.classList.add('active');
            btn.setAttribute('aria-pressed', 'true');
            
            // If "Just Now" is clicked, update the time input to current time
            if (btn.dataset.when === 'now') {
                const now = new Date();
                const hours = String(now.getHours()).padStart(2, '0');
                const mins = String(now.getMinutes()).padStart(2, '0');
                const timeInput = document.getElementById('sightingTime');
                if (timeInput) {
                    timeInput.value = hours + ':' + mins;
                }
            }
        });
    });

    // Form submission
    sightingForm.addEventListener('submit', async function(e) {
        e.preventDefault();
        await submitSighting();
    });
    
    console.log('Sighting modal setup complete');
}

// Update report button state based on availability
function updateReportButtonState(button) {
    const isAvailable = checkReportButtonAvailability();
    
    // Store original label if not already stored (as HTML, so the
    // screen-reader-hidden emoji span survives the swap)
    if (!button.dataset.originalHtml) {
        button.dataset.originalHtml = button.innerHTML.trim();
    }
    
    if (isAvailable) {
        button.style.opacity = '1';
        button.style.cursor = 'pointer';
        button.style.background = 'var(--santa-red)';
        button.disabled = false;
        button.innerHTML = button.dataset.originalHtml;
    } else {
        button.style.opacity = '0.5';
        button.style.cursor = 'not-allowed';
        button.style.background = '#999';
        button.disabled = true;
        button.innerHTML = ico('🔒') + ' ' + button.dataset.originalHtml;
    }
}

async function submitSighting() {
    const sightingStreetInput = document.getElementById('sightingStreet');
    const timeInput = document.getElementById('sightingTime');
    const messageDiv = document.getElementById('formMessage');
    const sightingForm = document.getElementById('sightingForm');
    
    if (!sightingStreetInput || !timeInput || !messageDiv || !sightingForm) {
        console.error('Form elements not found');
        return;
    }
    
    const street = sightingStreetInput.value.trim();
    const time = timeInput.value;
    const whenBtn = document.querySelector('.time-btn.active');
    let when = whenBtn ? whenBtn.dataset.when : 'now';

    // Convert to exact form values
    if (when === 'now') {
        when = 'Just Now';
    } else if (when === 'earlier') {
        when = 'Earlier Today';
    }
    const submitBtn = sightingForm.querySelector('.submit-btn');

    // Validate
    if (!street || !time) {
        messageDiv.className = 'form-message error';
        messageDiv.textContent = 'Please fill in all required fields';
        return;
    }

    // 🆕 Clean the street input for matching
    const cleanStreet = cleanSearchQuery(street);
    const searchStreet = cleanStreet.length >= 2 ? cleanStreet : street;

    // Check if street is in the valid list (using smart matching)
    const validStreet = routesData.find(function(r) {
        return streetMatches(r.street, searchStreet);
    });

    if (!validStreet) {
        messageDiv.className = 'form-message error';
        messageDiv.textContent = 'Please select a street from the list';
        return;
    }

    // Disable submit button
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Submitting...';
    }
    messageDiv.className = 'form-message';
    messageDiv.style.display = 'none';

    try {
        const response = await fetch('/.netlify/functions/submit-sighting', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ street: validStreet.street, time: time, when: when })
        });

        const data = await response.json();

        if (data.success) {
            messageDiv.className = 'form-message success';
            messageDiv.textContent = 'Thank you! Your sighting has been recorded.';
            
            // Reset form
            setTimeout(function() {
                closeDialog(document.getElementById('sightingModal'));
                resetSightingForm();
                loadSightings();
            }, 2000);
        } else {
            throw new Error(data.error || 'Failed to submit');
        }
    } catch (error) {
        console.error('Error submitting sighting:', error);
        messageDiv.className = 'form-message error';
        messageDiv.textContent = 'Failed to submit. Please try again.';
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = 'Submit Sighting';
        }
    }
}

function resetSightingForm() {
    const sightingForm = document.getElementById('sightingForm');
    const streetSuggestions = document.getElementById('streetSuggestions');
    const messageDiv = document.getElementById('formMessage');
    
    if (sightingForm) sightingForm.reset();
    selectedStreet = '';
    if (streetSuggestions) streetSuggestions.classList.remove('show');
    const streetInput = document.getElementById('sightingStreet');
    if (streetInput) {
        streetInput.setAttribute('aria-expanded', 'false');
        streetInput.removeAttribute('aria-activedescendant');
    }
    if (messageDiv) {
        messageDiv.className = 'form-message';
        messageDiv.style.display = 'none';
    }
    
    const timeButtons = document.querySelectorAll('.time-btn');
    timeButtons.forEach(function(b) {
        b.classList.remove('active');
        b.setAttribute('aria-pressed', 'false');
    });
    const nowBtn = document.querySelector('.time-btn[data-when="now"]');
    if (nowBtn) {
        nowBtn.classList.add('active');
        nowBtn.setAttribute('aria-pressed', 'true');
    }
}

// Keyboard accessibility
document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') {
        const allRoutesModal = document.getElementById('allRoutesModal');
        const sightingModal = document.getElementById('sightingModal');
        
        closeDialog(allRoutesModal);
        closeDialog(sightingModal);
    }
});
// Compact the sticky header on mobile once the visitor scrolls (CSS does the rest).
// Two thresholds (hysteresis) stop it flickering as the header's own height changes.
(function () {
    var header = document.querySelector('.header');
    if (!header) return;
    var ticking = false;
    function update() {
        ticking = false;
        var y = window.pageYOffset || document.documentElement.scrollTop;
        if (y > 60) header.classList.add('compact');
        else if (y < 10) header.classList.remove('compact');
    }
    window.addEventListener('scroll', function () {
        if (!ticking) { ticking = true; window.requestAnimationFrame(update); }
    }, { passive: true });
    update();
})();
