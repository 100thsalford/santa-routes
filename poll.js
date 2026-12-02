// Homepage quick poll -- a small floating "Got time for a quick question?"
// button (bottom left) that opens a single-select question in a pop-up.
// Posted from the admin Dashboard (Public messages); the question comes
// from get-site-status.js, so it costs no extra request: script.js sends
// each status it fetches here via the 'ss:site-status' event.
//
// - Answered: remembered in localStorage by poll id, so the button never
//   comes back for that question -- but a new question shows it again.
// - The × on the button hides it for the rest of this visit
//   (sessionStorage); it comes back on the next visit until answered.
// - On phones, while "Track Santa Live" is showing (bottom right), the
//   button shrinks to "Quick question?" so the two fit side by side (on
//   the narrowest phones, under 380px, it sits just above instead).
// - Only the picked answer is sent (submit-poll-vote.js). Nothing else.
//
// Loaded on index.html, before script.js.
(function() {
    'use strict';

    var ANSWERED_KEY = 'ssPollAnswered';
    var HIDDEN_KEY = 'ssPollHidden';

    var poll = null;      // { id, question, answers[] } currently offered
    var floatEl = null;
    var modalEl = null;
    var returnFocus = null;

    function read(store, key) {
        try { return window[store].getItem(key); } catch (e) { return null; }
    }
    function write(store, key, value) {
        try { window[store].setItem(key, value); } catch (e) { /* private mode etc. */ }
    }

    var css = '' +
        '.poll-float{position:fixed;left:20px;bottom:20px;z-index:9998;display:flex;align-items:stretch;background:#fff;color:#1E5C3A;border:2px solid #1E5C3A;border-radius:999px;box-shadow:0 6px 18px rgba(0,0,0,0.22);font-weight:700;max-width:calc(100vw - 40px);}' +
        '.poll-float[hidden]{display:none;}' +
        '.poll-float-open{display:flex;align-items:center;gap:0.5rem;background:none;border:0;color:inherit;font:inherit;font-size:0.95rem;padding:0.8rem 0.4rem 0.8rem 1.1rem;cursor:pointer;border-radius:999px 0 0 999px;text-align:left;line-height:1.2;}' +
        '.poll-float-open:hover{text-decoration:underline;}' +
        '.poll-float-icon{font-size:1.2rem;line-height:1;flex:none;}' +
        '.poll-float-short{display:none;}' +
        '.poll-float-x{flex:none;background:none;border:0;color:inherit;font-size:1.35rem;line-height:1;width:2.6rem;cursor:pointer;border-radius:0 999px 999px 0;opacity:0.75;}' +
        '.poll-float-x:hover{opacity:1;background:rgba(0,0,0,0.05);}' +
        '.poll-float button:focus-visible{outline:3px solid #EBC96B;outline-offset:-3px;}' +
        '@media (max-width:767px){' +
            '.poll-float{left:15px;bottom:15px;max-width:calc(100vw - 30px);}' +
            '.poll-float-open{font-size:0.875rem;padding:0.75rem 0.25rem 0.75rem 0.95rem;}' +
            '.poll-float.with-track{max-width:none;}' +
            '.poll-float.with-track .poll-float-full{display:none;}' +
            '.poll-float.with-track .poll-float-short{display:inline;}' +
            '.poll-float.with-track .poll-float-open{gap:0.35rem;padding:0.7rem 0.1rem 0.7rem 0.8rem;font-size:0.82rem;}' +
            '.poll-float.with-track .poll-float-icon{font-size:1rem;}' +
            '.poll-float.with-track .poll-float-x{width:2.2rem;font-size:1.2rem;}' +
        '}' +
        // Very narrow phones: no room side by side, so sit just above it.
        '@media (max-width:379px){.poll-float.with-track{bottom:76px;}}' +
        '.poll-modal{position:fixed;inset:0;z-index:10001;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;padding:1rem;}' +
        '.poll-modal[hidden]{display:none;}' +
        '.poll-card{background:#fff;color:#222;width:100%;max-width:420px;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,0.35);padding:1.25rem 1.25rem 1.1rem;max-height:calc(100vh - 2rem);overflow:auto;}' +
        '.poll-card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:0.75rem;}' +
        '.poll-card-kicker{margin:0;font-size:0.8rem;font-weight:700;letter-spacing:0.03em;text-transform:uppercase;color:#C0392B;}' +
        '.poll-card-close{flex:none;background:none;border:0;font-size:1.7rem;line-height:1;width:2.5rem;height:2.5rem;margin:-0.5rem -0.5rem 0 0;border-radius:999px;cursor:pointer;color:#444;}' +
        '.poll-card-close:hover{background:rgba(0,0,0,0.06);}' +
        '.poll-card fieldset{border:0;margin:0.4rem 0 0;padding:0;min-width:0;}' +
        '.poll-card legend{font-size:1.15rem;font-weight:700;line-height:1.35;margin:0 0 0.8rem;padding:0;overflow-wrap:anywhere;color:#1E5C3A;}' +
        '.poll-opt{display:flex;align-items:center;gap:0.7rem;padding:0.8rem 0.9rem;margin:0 0 0.5rem;border:2px solid #ddd;border-radius:12px;cursor:pointer;font-size:1rem;line-height:1.3;overflow-wrap:anywhere;}' +
        '.poll-opt:hover{border-color:#bbb;}' +
        '.poll-opt input{width:1.2rem;height:1.2rem;margin:0;flex:none;accent-color:#1E5C3A;}' +
        '.poll-opt:has(input:checked){border-color:#1E5C3A;background:#eef6f0;}' +
        '.poll-opt:has(input:focus-visible){outline:3px solid #EBC96B;outline-offset:1px;}' +
        '.poll-submit{display:block;width:100%;margin-top:0.4rem;padding:0.85rem 1rem;border:0;border-radius:999px;background:#C0392B;color:#fff;font:inherit;font-weight:700;font-size:1rem;cursor:pointer;}' +
        '.poll-submit:disabled{opacity:0.5;cursor:default;}' +
        '.poll-submit:focus-visible,.poll-card-close:focus-visible{outline:3px solid #EBC96B;outline-offset:2px;}' +
        '.poll-error{color:#B3261E;font-size:0.9rem;margin:0.6rem 0 0;}' +
        '.poll-error:empty{display:none;}' +
        '.poll-thanks{text-align:center;padding:0.75rem 0 0.5rem;}' +
        '.poll-thanks-big{font-size:2.2rem;line-height:1;margin:0 0 0.5rem;}' +
        '.poll-thanks p{margin:0.25rem 0;}' +
        '.poll-small{font-size:0.78rem;color:#666;margin:0.75rem 0 0;text-align:center;}';

    function addStyles() {
        if (document.getElementById('sitePollStyles')) return;
        var style = document.createElement('style');
        style.id = 'sitePollStyles';
        style.textContent = css;
        document.head.appendChild(style);
    }

    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text != null) e.textContent = text;
        return e;
    }

    // ---- Floating button ----

    function buildFloat() {
        if (floatEl) return floatEl;
        addStyles();
        floatEl = el('div', 'poll-float');
        floatEl.id = 'pollFloat';
        floatEl.hidden = true;

        var open = el('button', 'poll-float-open');
        open.type = 'button';
        open.setAttribute('aria-haspopup', 'dialog');
        open.setAttribute('data-tracking', 'poll-open-click');
        var icon = el('span', 'poll-float-icon', '💬');
        icon.setAttribute('aria-hidden', 'true');
        open.appendChild(icon);
        open.appendChild(el('span', 'poll-float-full', 'Got time for a quick question?'));
        open.appendChild(el('span', 'poll-float-short', 'Quick question?'));
        open.addEventListener('click', openModal);

        var x = el('button', 'poll-float-x', '×');
        x.type = 'button';
        x.setAttribute('aria-label', 'Hide the quick question');
        x.addEventListener('click', function() {
            if (poll) write('sessionStorage', HIDDEN_KEY, poll.id);
            hideFloat();
        });

        floatEl.appendChild(open);
        floatEl.appendChild(x);
        document.body.appendChild(floatEl);
        return floatEl;
    }

    function hideFloat() {
        if (floatEl) floatEl.hidden = true;
    }

    // Phones: shrink while the Track Santa Live button is on screen.
    function syncWithTrackButton() {
        if (!floatEl) return;
        var track = document.getElementById('trackSantaFloatBtn');
        var trackShowing = !!(track && !track.classList.contains('tracking-hidden'));
        floatEl.classList.toggle('with-track', trackShowing);
    }

    // ---- Modal ----

    function closeModal() {
        if (!modalEl) return;
        modalEl.remove();
        modalEl = null;
        document.removeEventListener('keydown', onKeydown, true);
        if (returnFocus && document.body.contains(returnFocus)) returnFocus.focus();
        returnFocus = null;
    }

    function onKeydown(e) {
        if (!modalEl) return;
        if (e.key === 'Escape') { e.preventDefault(); closeModal(); return; }
        if (e.key !== 'Tab') return;
        // Keep Tab inside the dialog.
        var items = modalEl.querySelectorAll('button:not([disabled]), input:not([disabled])');
        if (!items.length) return;
        var first = items[0];
        var last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }

    function openModal() {
        if (!poll || modalEl) return;
        var p = poll;
        returnFocus = document.activeElement;

        modalEl = el('div', 'poll-modal');
        modalEl.addEventListener('click', function(e) { if (e.target === modalEl) closeModal(); });

        var card = el('div', 'poll-card');
        card.setAttribute('role', 'dialog');
        card.setAttribute('aria-modal', 'true');
        card.setAttribute('aria-labelledby', 'pollLegend');

        var head = el('div', 'poll-card-head');
        head.appendChild(el('p', 'poll-card-kicker', '🎅 Quick question'));
        var close = el('button', 'poll-card-close', '×');
        close.type = 'button';
        close.setAttribute('aria-label', 'Close');
        close.addEventListener('click', closeModal);
        head.appendChild(close);
        card.appendChild(head);

        var form = el('form');
        form.noValidate = true;
        var fs = el('fieldset');
        var legend = el('legend', null, p.question);
        legend.id = 'pollLegend';
        fs.appendChild(legend);
        p.answers.forEach(function(a, i) {
            var label = el('label', 'poll-opt');
            var input = el('input');
            input.type = 'radio';
            input.name = 'pollAnswer';
            input.value = String(i);
            label.appendChild(input);
            label.appendChild(el('span', null, a));
            fs.appendChild(label);
        });
        form.appendChild(fs);

        var submit = el('button', 'poll-submit', 'Submit');
        submit.type = 'submit';
        submit.disabled = true;
        form.appendChild(submit);
        var error = el('p', 'poll-error');
        error.setAttribute('role', 'alert');
        form.appendChild(error);
        form.appendChild(el('p', 'poll-small', 'Anonymous: we only save the answer you pick.'));

        form.addEventListener('change', function() { submit.disabled = !form.querySelector('input:checked'); });
        form.addEventListener('submit', function(e) {
            e.preventDefault();
            var picked = form.querySelector('input:checked');
            if (!picked) return;
            submit.disabled = true;
            submit.textContent = 'Sending…';
            error.textContent = '';
            fetch('/.netlify/functions/submit-poll-vote', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ pollId: p.id, answer: Number(picked.value) })
            })
                .then(function(res) {
                    // 410: closed since the page loaded -- nothing more to do.
                    if (res.ok || res.status === 410 || res.status === 404) return res.status;
                    throw new Error('HTTP ' + res.status);
                })
                .then(function(status) {
                    write('localStorage', ANSWERED_KEY, p.id);
                    hideFloat();
                    showThanks(card, status !== 200);
                })
                .catch(function() {
                    submit.disabled = false;
                    submit.textContent = 'Submit';
                    error.textContent = "Sorry, that didn't send. Please try again.";
                });
        });
        card.appendChild(form);

        modalEl.appendChild(card);
        document.body.appendChild(modalEl);
        document.addEventListener('keydown', onKeydown, true);
        var firstOpt = card.querySelector('input');
        if (firstOpt) firstOpt.focus(); else close.focus();
    }

    function showThanks(card, closed) {
        var form = card.querySelector('form');
        if (form) form.remove();
        var box = el('div', 'poll-thanks');
        box.setAttribute('role', 'status');
        var big = el('p', 'poll-thanks-big', '🎄');
        big.setAttribute('aria-hidden', 'true');
        box.appendChild(big);
        box.appendChild(el('p', null, closed ? 'Thanks! That question has just closed.' : 'Thanks for answering!'));
        card.appendChild(box);
        var close = card.querySelector('.poll-card-close');
        if (close) close.focus();
        setTimeout(closeModal, 2500);
    }

    // ---- Status from script.js ----

    function apply(next) {
        var valid = next && typeof next.id === 'string' && next.question && Array.isArray(next.answers) && next.answers.length >= 2;
        if (!valid) {
            poll = null;
            hideFloat();
            return;
        }
        poll = { id: next.id, question: String(next.question), answers: next.answers.slice(0, 3).map(String) };
        if (read('localStorage', ANSWERED_KEY) === poll.id || read('sessionStorage', HIDDEN_KEY) === poll.id) {
            hideFloat();
            return;
        }
        buildFloat().hidden = false;
        syncWithTrackButton();
    }

    function onStatus(status) {
        // An error answer says nothing about the poll -- leave it be.
        if (!status || status.error) return;
        apply(status.poll || null);
    }

    document.addEventListener('ss:site-status', function(e) { onStatus(e.detail); });

    // The Track button's class changes after each status; follow it.
    function watchTrack() {
        var track = document.getElementById('trackSantaFloatBtn');
        if (track && window.MutationObserver) {
            new MutationObserver(syncWithTrackButton).observe(track, { attributes: true, attributeFilter: ['class'] });
        }
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchTrack);
    else watchTrack();
})();
