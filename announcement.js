// Site announcement banner -- a yellow bar with black text at the very top
// of the page, for cancellations, diversions, shortened routes or tracking
// problems. Posted/cleared from the admin Dashboard; the text comes from
// get-site-status.js (CDN-cached and purged when the admin changes it, so
// checking it costs no database wake-ups). Loaded on index.html and
// track.html.
//
// Visitors can close it with the X: it stays hidden for the rest of their
// visit (sessionStorage), but a new or edited message shows again. Open
// pages re-check every 2 minutes, so a banner posted mid-evening reaches
// people already watching the Track page, and a cleared one disappears.
(function() {
    'use strict';

    var DISMISS_KEY = 'ssAnnouncementDismissed';
    var POLL_MS = 120000;
    var current = null; // { message, id } currently on the page
    var lastCheck = 0;

    var css = '' +
        '.site-announcement{background:#ffe627;color:#000;border-bottom:2px solid #000;position:relative;z-index:101;}' +
        '.site-announcement-inner{max-width:900px;margin:0 auto;display:flex;align-items:flex-start;gap:0.6rem;padding:0.7rem 0.75rem 0.7rem 1rem;}' +
        '.site-announcement-icon{font-size:1.2rem;line-height:1.35;flex:none;}' +
        '.site-announcement-text{flex:1;margin:0;font-weight:700;font-size:1rem;line-height:1.4;white-space:pre-line;overflow-wrap:anywhere;color:#000;}' +
        '.site-announcement-text a{color:#000;text-decoration:underline;}' +
        '.site-announcement-close{flex:none;background:transparent;border:0;color:#000;font-size:1.6rem;line-height:1;width:2.5rem;height:2.5rem;margin:-0.45rem -0.2rem -0.45rem 0;border-radius:999px;cursor:pointer;}' +
        '.site-announcement-close:hover{background:rgba(0,0,0,0.08);}' +
        '.site-announcement-close:focus-visible{outline:3px solid #000;outline-offset:-3px;}';

    function addStyles() {
        if (document.getElementById('siteAnnouncementStyles')) return;
        var style = document.createElement('style');
        style.id = 'siteAnnouncementStyles';
        style.textContent = css;
        document.head.appendChild(style);
    }

    function dismissedId() {
        try { return sessionStorage.getItem(DISMISS_KEY); } catch (e) { return null; }
    }

    function rememberDismissed(id) {
        try { sessionStorage.setItem(DISMISS_KEY, id); } catch (e) { /* private mode etc. */ }
    }

    // Plain text, with any web addresses turned into links (built from
    // text nodes, never innerHTML, so nothing in the message can run).
    function fillText(el, message) {
        var re = /(https?:\/\/[^\s<]+[^\s<.,;:!?)'"])/g;
        var last = 0;
        var m;
        while ((m = re.exec(message)) !== null) {
            if (m.index > last) el.appendChild(document.createTextNode(message.slice(last, m.index)));
            var a = document.createElement('a');
            a.href = m[1];
            a.textContent = m[1];
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            el.appendChild(a);
            last = m.index + m[1].length;
        }
        if (last < message.length) el.appendChild(document.createTextNode(message.slice(last)));
    }

    function removeBanner() {
        var el = document.getElementById('siteAnnouncement');
        if (el) el.remove();
        current = null;
    }

    function showBanner(a) {
        if (current && current.id === a.id && current.message === a.message) return;
        removeBanner();
        addStyles();

        var banner = document.createElement('div');
        banner.className = 'site-announcement';
        banner.id = 'siteAnnouncement';
        banner.setAttribute('role', 'region');
        banner.setAttribute('aria-label', 'Important announcement');

        var inner = document.createElement('div');
        inner.className = 'site-announcement-inner';

        var icon = document.createElement('span');
        icon.className = 'site-announcement-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.textContent = '⚠️';

        var text = document.createElement('p');
        text.className = 'site-announcement-text';
        fillText(text, a.message);

        var close = document.createElement('button');
        close.type = 'button';
        close.className = 'site-announcement-close';
        close.setAttribute('aria-label', 'Close announcement');
        close.innerHTML = '&times;';
        close.addEventListener('click', function() {
            rememberDismissed(a.id || a.message);
            removeBanner();
        });

        inner.appendChild(icon);
        inner.appendChild(text);
        inner.appendChild(close);
        banner.appendChild(inner);

        // Very top of the page, after the (off-screen) skip link so keyboard
        // users still reach "Skip to content" first.
        var skip = document.querySelector('.skip-link');
        if (skip && skip.parentNode === document.body) skip.after(banner);
        else document.body.insertBefore(banner, document.body.firstChild);

        current = { id: a.id, message: a.message };
    }

    function apply(a) {
        if (!a || !a.message) { removeBanner(); return; }
        if (dismissedId() === (a.id || a.message)) { removeBanner(); return; }
        showBanner(a);
    }

    function check() {
        lastCheck = Date.now();
        var url = '/.netlify/functions/get-site-status';
        var asOf = new URLSearchParams(window.location.search).get('asOf');
        if (asOf) url += '?asOf=' + encodeURIComponent(asOf);
        fetch(url)
            .then(function(res) { return res.json(); })
            .then(function(status) {
                // An error answer says nothing about the banner -- leave it be.
                if (!status || status.error) return;
                apply(status.announcement || null);
            })
            .catch(function() { /* offline etc. -- try again next time */ });
    }

    function start() {
        check();
        setInterval(function() {
            if (document.visibilityState === 'visible') check();
        }, POLL_MS);
        document.addEventListener('visibilitychange', function() {
            // Coming back to the tab: re-check, but not on every quick switch.
            if (document.visibilityState === 'visible' && Date.now() - lastCheck > 30000) check();
        });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
})();
