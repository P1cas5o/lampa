/* 
 * Lampa plugin: "Mark as watched" in context menus
 *
 * Adds a "Mark as watched" item to card and file context menus,
 * plus a "Mark as watched" button on the full card page.
 * Includes merge for orphan timeline records and a real push to
 * kinohub.uk /timecode/set (same format as official timecode.js).
 *
 * ES5 only, for old Tizen / WebOS TV browsers.
 * Version: 1.4.0 — kinohub-compatible orphan server push
 */
(function () {
    'use strict';

    if (window.mark_watched_plugin) return;
    window.mark_watched_plugin = true;

    var last_target = null;
    var last_time = 0;
    var last_select_time = 0;
    var fallback_timer = null;
    var WINDOW = 600;
    var WINDOW_ASYNC = 8000;
    var FALLBACK_DELAY = 1200;
    var SERVER = 'https://kinohub.uk/';

    var TXT = {
        uk: {
            mark: 'Позначити як переглянуте',
            merge: 'Узгодити таймкоди',
            all: 'Позначити всі вийшлі серії як переглянуті?',
            yes: 'Так',
            no: 'Ні',
            done: 'Позначено серій: ',
            one: 'Позначено як переглянуте',
            fail: 'Не вдалося отримати список серій',
            merge_none: 'Не знайдено відповідних зайвих таймкодів',
            merge_done: 'Таймкод 100% надіслано на сервер',
            merge_local: 'Локально 100%, сервер не прийняв (див. консоль)'
        },
        ru: {
            mark: 'Отметить как просмотренное',
            merge: 'Согласовать таймкоды',
            all: 'Отметить все вышедшие серии как просмотренные?',
            yes: 'Да',
            no: 'Нет',
            done: 'Отмечено серий: ',
            one: 'Отмечено как просмотренное',
            fail: 'Не удалось получить список серий',
            merge_none: 'Подходящих лишних таймкодов не найдено',
            merge_done: 'Таймкод 100% отправлен на сервер',
            merge_local: 'Локально 100%, сервер не принял (см. консоль)'
        },
        en: {
            mark: 'Mark as watched',
            merge: 'Update timecodes',
            all: 'Mark all aired episodes as watched?',
            yes: 'Yes',
            no: 'No',
            done: 'Episodes marked: ',
            one: 'Marked as watched',
            fail: 'Could not load the episode list',
            merge_none: 'No matching extra timecodes found',
            merge_done: 'Timecode 100% sent to server',
            merge_local: 'Local 100%, server rejected (see console)'
        }
    };

    function t(key) {
        var l = 'uk';
        try { l = Lampa.Storage.get('language', 'uk'); } catch (e) {}
        var set = TXT[l] || (l === 'be' ? TXT.ru : TXT.en);
        return set[key];
    }

    function markTitle() {
        var tr = '';
        try { tr = Lampa.Lang.translate('episode_mark_watched'); } catch (e) {}
        return tr && tr !== 'episode_mark_watched' ? tr : t('mark');
    }

    function noty(text) {
        try { Lampa.Noty.show(text); } catch (e) {}
    }

    function runtimeSeconds(runtime) {
        if (Object.prototype.toString.call(runtime) === '[object Array]') runtime = runtime[0];
        runtime = Number(runtime) || 0;
        return runtime > 0 ? Math.round(runtime * 60) : 0;
    }

    function lampacUid() {
        var uid = '';
        try { uid = Lampa.Storage.get('lampac_unic_id', ''); } catch (e) {}
        if (!uid) {
            try {
                uid = Lampa.Utils.uid(8).toLowerCase();
                Lampa.Storage.set('lampac_unic_id', uid);
            } catch (e2) {}
        }
        return uid || '';
    }

    function profileId() {
        try {
            var manual = Lampa.Storage.get('lampac_profile_id', '');
            if (manual !== '' && manual !== 0) return String(manual);
        } catch (e) {}
        try {
            var permit = Lampa.Account && Lampa.Account.Permit;
            if (!permit || !permit.sync) return '';
            var profile = permit.account && permit.account.profile;
            if (!profile || !profile.id || profile.main) return '';
            return String(profile.id);
        } catch (e2) { return ''; }
    }

    function identityFromCard(card, season, episode) {
        if (!card || !card.id) return null;
        var id = parseInt(card.id, 10);
        if (!id) return null;
        var isTv = !!(card.original_name || card.name || card.number_of_seasons || card.first_air_date);
        if (!isTv) return { identity: 'movie-' + id, card: id + '_movie' };
        var s = parseInt(season, 10);
        var e = parseInt(episode, 10);
        if (isNaN(s) || isNaN(e) || s < 0 || e < 1) return null;
        return { identity: 'tv-' + id + '-s' + s + 'e' + e, card: id + '_tv' };
    }

    function identityFromMeta(meta) {
        if (!meta) return null;
        if (meta.card && typeof meta.card === 'string') {
            var link = /^(movie|tv)_(\d+)$/.exec(meta.card);
            if (link) {
                if (link[1] === 'movie') return { identity: 'movie-' + link[2], card: link[2] + '_movie' };
                var s = parseInt(meta.season, 10);
                var e = parseInt(meta.episode, 10);
                if (!isNaN(s) && !isNaN(e)) {
                    return { identity: 'tv-' + link[2] + '-s' + s + 'e' + e, card: link[2] + '_tv' };
                }
            }
        }
        if (meta.card && typeof meta.card === 'object') {
            return identityFromCard(meta.card, meta.season, meta.episode);
        }
        return null;
    }

    function setUrl() {
        var url = SERVER + 'timecode/set';
        var account = {};
        try { account = Lampa.Storage.get('account', '{}') || {}; } catch (e) {}
        if (account.email) {
            url = Lampa.Utils.addUrlComponent(url, 'account_email=' + encodeURIComponent(account.email));
        } else {
            url = Lampa.Utils.addUrlComponent(url, 'uid=' + encodeURIComponent(lampacUid()));
        }
        var pid = profileId();
        if (pid) url = Lampa.Utils.addUrlComponent(url, 'profile_id=' + encodeURIComponent(pid));
        try {
            var connectionId = window.lwsEvent && window.lwsEvent.connectionId;
            if (connectionId) url = Lampa.Utils.addUrlComponent(url, 'connectionId=' + encodeURIComponent(connectionId));
        } catch (e2) {}
        return url;
    }

    function pushRowToKinohub(row, onDone) {
        var done = typeof onDone === 'function' ? onDone : function () {};
        if (!row || !row.hash) return done(false);

        var body = JSON.stringify({ rows: [row] });
        var url = setUrl();

        try { console.log('mark_watched push', url, row); } catch (e) {}

        function ok(text) {
            try { console.log('mark_watched server response', text); } catch (e) {}
            var good = true;
            try {
                var j = typeof text === 'string' ? JSON.parse(text) : text;
                if (j && j.success === false) good = false;
                if (j && j.accsdb) good = false;
            } catch (e2) {}
            done(good);
        }

        function fail(err) {
            try { console.warn('mark_watched push failed', err); } catch (e) {}
            done(false);
        }

        try {
            if (window.$ && $.ajax) {
                $.ajax({
                    url: url,
                    type: 'POST',
                    contentType: 'application/json',
                    data: body,
                    success: function (data) { ok(typeof data === 'string' ? data : JSON.stringify(data || {})); },
                    error: function (xhr) { fail(xhr && xhr.status); }
                });
                return;
            }
        } catch (e) {}

        try {
            if (typeof fetch === 'function') {
                fetch(url, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include',
                    body: body
                }).then(function (r) {
                    return r.text().then(function (txt) {
                        if (r.status >= 200 && r.status < 300) ok(txt);
                        else fail(r.status);
                    });
                }).catch(fail);
                return;
            }
        } catch (e2) {}

        try {
            if (Lampa.Reguest) {
                var net = new Lampa.Reguest();
                net.silent(url, function (json) {
                    ok(typeof json === 'string' ? json : JSON.stringify(json || {}));
                }, function () { fail('reguest'); }, body);
                return;
            }
        } catch (e3) {}

        fail('no http');
    }

    function buildRow(hash, percent, time, duration, identity, watchedAt) {
        var row = {
            hash: String(hash),
            position: Number(time) || 0,
            duration: Number(duration) || 0,
            percent: Number(percent) || 0,
            watched_at: watchedAt || Date.now()
        };
        if (identity) {
            row.id = identity.identity;
            row.card = identity.card;
        }
        return row;
    }

    function setWatched(hash, meta, runtime) {
        var v = Lampa.Timeline.view(hash, meta);
        var duration = Number(v.duration) || runtimeSeconds(runtime) || 0;
        var params = {
            hash: hash,
            percent: 100,
            time: duration,
            duration: duration,
            profile: v.profile
        };
        if (meta && meta.card) {
            params.card = meta.card;
            if (typeof meta.season !== 'undefined') params.season = meta.season;
            if (typeof meta.episode !== 'undefined') params.episode = meta.episode;
        }
        Lampa.Timeline.update(params);

        var identity = identityFromMeta(meta);
        pushRowToKinohub(buildRow(hash, 100, duration, duration, identity));
    }

    function timeText(seconds) {
        try { return Lampa.Utils.secondsToTimeHuman(seconds); } catch (e) { return Math.round(seconds / 60) + ' хв'; }
    }

    function collectMergeCandidates(hash, meta, runtime, label) {
        var source = Lampa.Timeline.view(hash, meta);
        var runtimeSec = runtimeSeconds(runtime);
        var referenceDuration = Number(source.duration) || runtimeSec;
        var result = [];
        if (!source.percent || !referenceDuration) return result;

        var all = {};
        try { all = Lampa.Storage.get(Lampa.Timeline.filename(), {}) || {}; } catch (e) {}
        for (var key in all) {
            if (!Object.prototype.hasOwnProperty.call(all, key) || key === hash) continue;
            var road = all[key];
            if (!road || typeof road !== 'object' || road.card || road.id) continue;
            var duration = Number(road.duration) || 0;
            if (!duration) continue;
            var tolerance = Math.max(900, referenceDuration * 0.30);
            if (Math.abs(duration - referenceDuration) > tolerance) continue;
            var percent = Number(road.percent) || 0;
            if (Number(source.percent) <= percent) continue;
            result.push({
                hash: key,
                road: road,
                source: source,
                meta: meta,
                duration: duration,
                label: label || '',
                sourceHash: hash
            });
        }
        return result;
    }

    function showMergeCandidates(candidates) {
        var unique = {};
        var list = [];
        candidates.forEach(function (item) {
            if (unique[item.hash]) { unique[item.hash].ambiguous = true; return; }
            unique[item.hash] = item;
            list.push(item);
        });
        list = list.filter(function (item) { return !item.ambiguous; });
        if (!list.length) return noty(t('merge_none'));

        var items = list.map(function (item) {
            var label = item.label ? item.label + ' · ' : '';
            return {
                title: label + (Number(item.road.percent) || 0) + '% → 100% · ' + timeText(item.duration) + ' · #' + String(item.hash).slice(0, 8),
                merge_item: item
            };
        });
        Lampa.Select.show({
            title: t('merge'),
            items: items,
            onSelect: function (selected) {
                var item = selected && selected.merge_item;
                if (!item) return;
                Lampa.Select.show({
                    title: t('merge') + '?',
                    items: [{ title: t('yes'), yes: true }, { title: t('no') }],
                    onSelect: function (answer) {
                        if (!answer || !answer.yes) return;

                        var duration = Number(item.road.duration) || item.duration;
                        var percent = 100;
                        var time = duration;
                        var params = {
                            hash: item.hash,
                            percent: percent,
                            time: time,
                            duration: duration,
                            profile: item.road.profile
                        };

                        var identity = identityFromMeta(item.meta);
                        if (identity) {
                            params.card = identity.card.indexOf('_tv') !== -1
                                ? 'tv_' + identity.card.replace('_tv', '')
                                : 'movie_' + identity.card.replace('_movie', '');
                            if (item.meta && typeof item.meta.season !== 'undefined') params.season = item.meta.season;
                            if (item.meta && typeof item.meta.episode !== 'undefined') params.episode = item.meta.episode;
                        }

                        Lampa.Timeline.update(params);

                        var updated = null;
                        try {
                            var stored = Lampa.Storage.get(Lampa.Timeline.filename(), {}) || {};
                            updated = stored[item.hash];
                        } catch (e) {}
                        var localOk = updated && Number(updated.percent) === percent;

                        var row = buildRow(item.hash, percent, time, duration, identity);
                        pushRowToKinohub(row, function (serverOk) {
                            if (item.sourceHash && item.sourceHash !== item.hash) {
                                pushRowToKinohub(buildRow(item.sourceHash, percent, time, duration, identity));
                            }
                            if (localOk && serverOk) noty(t('merge_done'));
                            else if (localOk) noty(t('merge_local'));
                            else noty(t('merge_none'));
                        });
                    }
                });
            }
        });
    }

    function mergeCard(card) {
        var title = cardTitle(card);
        if (!title) return;
        if (!isSeries(card)) {
            showMergeCandidates(collectMergeCandidates(Lampa.Utils.hash(title), linkOf(card), card.runtime, ''));
            return;
        }
        var tmdb = Lampa.Api && Lampa.Api.sources && Lampa.Api.sources.tmdb;
        if (!tmdb) return noty(t('fail'));
        tmdb.get('tv/' + card.id, {}, function (json) {
            var nums = [];
            (json.seasons || []).forEach(function (season) { if (season.season_number > 0) nums.push(season.season_number); });
            if (!nums.length) return noty(t('fail'));
            tmdb.seasons({ id: card.id }, nums, function (res) {
                var candidates = [];
                for (var key in res) {
                    var seasonData = res[key];
                    if (!seasonData || !seasonData.episodes) continue;
                    seasonData.episodes.forEach(function (ep) {
                        if (!aired(ep)) return;
                        var season = ep.season_number || parseInt(key, 10);
                        var episode = ep.episode_number;
                        if (!season || !episode) return;
                        var meta = linkOf(card, season, episode);
                        var hash = epHash(title, season, episode);
                        candidates = candidates.concat(collectMergeCandidates(hash, meta, ep.runtime || card.episode_run_time, 'S' + season + 'E' + episode));
                    });
                }
                showMergeCandidates(candidates);
            });
        }, function () { noty(t('fail')); });
    }

    function linkOf(card, season, episode) {
        try { return Lampa.Timeline.link ? Lampa.Timeline.link(card, season, episode) : null; } catch (e) { return null; }
    }

    function epHash(title, season, episode) {
        return Lampa.Utils.hash([season, season > 10 ? ':' : '', episode, title].join(''));
    }

    function cardTitle(card) {
        return card.original_title || card.original_name || '';
    }

    function isSeries(card) {
        return !!(card.original_name || card.name || card.number_of_seasons || card.first_air_date);
    }

    function markMovie(card) {
        var title = cardTitle(card);
        if (!title) return;
        setWatched(Lampa.Utils.hash(title), linkOf(card), card.runtime);
        noty(t('one'));
    }

    function aired(ep) {
        if (!ep || !ep.air_date) return false;
        var p = ep.air_date.split('-');
        if (p.length < 3) return false;
        return new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10)).getTime() <= Date.now();
    }

    function markSeries(card) {
        var title = cardTitle(card);
        var tmdb = Lampa.Api && Lampa.Api.sources && Lampa.Api.sources.tmdb;
        if (!title || !tmdb) return noty(t('fail'));
        tmdb.get('tv/' + card.id, {}, function (json) {
            var nums = [];
            (json.seasons || []).forEach(function (s) { if (s.season_number > 0) nums.push(s.season_number); });
            if (!nums.length) return noty(t('fail'));
            tmdb.seasons({ id: card.id }, nums, function (res) {
                var count = 0;
                for (var key in res) {
                    var season = res[key];
                    if (!season || !season.episodes) continue;
                    season.episodes.forEach(function (ep) {
                        if (!aired(ep)) return;
                        var s = ep.season_number || parseInt(key, 10);
                        var e = ep.episode_number;
                        if (!s || !e) return;
                        setWatched(epHash(title, s, e), linkOf(card, s, e), ep.runtime || card.episode_run_time);
                        count++;
                    });
                }
                noty(count ? t('done') + count : t('fail'));
            });
        }, function () { noty(t('fail')); });
    }

    function confirmSeries(card, back) {
        Lampa.Select.show({
            title: t('all'),
            items: [{ title: t('yes'), yes: true }, { title: t('no') }],
            onSelect: function (a) {
                try { Lampa.Controller.toggle(back); } catch (e) {}
                if (a.yes) markSeries(card);
            },
            onBack: function () {
                try { Lampa.Controller.toggle(back); } catch (e) {}
            }
        });
    }

    function detect(el) {
        if (!el || !el.closest || el.closest('.selectbox')) return null;
        var node = el;
        while (node && node !== document.body) {
            if (node.card_data) {
                var card = node.card_data;
                if (!card.id || typeof card.gender !== 'undefined' || !cardTitle(card)) return null;
                return { type: 'card', card: card };
            }
            node = node.parentNode;
        }
        var tl = el.querySelector ? el.querySelector('.time-line[data-hash]') : null;
        if (tl) return { type: 'file', hash: tl.getAttribute('data-hash') };
        return null;
    }

    function hasMark(items) {
        var title = markTitle();
        for (var i = 0; i < items.length; i++) {
            var it = items[i];
            if (!it) continue;
            if (it.mark_watched_plugin || it.action === 'mark' || it.title === title) return true;
        }
        return false;
    }

    function actionTitle() {
        var tr = '';
        try { tr = Lampa.Lang.translate('title_action'); } catch (e) {}
        return tr || 'Action';
    }

    function currentController() {
        try { return Lampa.Controller.enabled().name || 'content'; } catch (e) { return 'content'; }
    }

    function backTo(name) {
        try { Lampa.Controller.toggle(name); } catch (e) {}
    }

    function markCard(card, back) {
        if (isSeries(card)) confirmSeries(card, back);
        else markMovie(card);
    }

    function makeItem(ctx, back) {
        return {
            title: markTitle(),
            mark_watched_plugin: true,
            onSelect: function () {
                if (ctx.type === 'file') {
                    backTo(back);
                    setWatched(ctx.hash);
                    noty(t('one'));
                } else if (isSeries(ctx.card)) {
                    setTimeout(function () { confirmSeries(ctx.card, back); }, 50);
                } else {
                    backTo(back);
                    markMovie(ctx.card);
                }
            }
        };
    }

    function inject(params) {
        if (!params || !params.items || !last_target) return;
        var age = Date.now() - last_time;
        if (age > WINDOW_ASYNC) return;
        if (age > WINDOW && params.title !== actionTitle()) return;
        var target = last_target;
        last_target = null;
        var ctx = detect(target);
        if (!ctx || hasMark(params.items)) return;
        params.items.unshift(makeItem(ctx, currentController()));
        if (ctx.type === 'card') {
            params.items.splice(1, 0, {
                title: t('merge'),
                merge_watched_plugin: true,
                onSelect: function () { backTo(currentController()); mergeCard(ctx.card); }
            });
        }
    }

    function fallback(el) {
        if (last_select_time >= last_time || last_target !== el) return;
        try { if (Lampa.Select.opened && Lampa.Select.opened()) return; } catch (e) {}
        var ctx = detect(el);
        if (!ctx || ctx.type !== 'file') return;
        last_target = null;
        var back = currentController();
        Lampa.Select.show({
            title: actionTitle(),
            items: [makeItem(ctx, back)],
            onBack: function () { backTo(back); }
        });
    }

    function addButton(e) {
        var movie = e && e.data && e.data.movie;
        if (!movie || !movie.id || !cardTitle(movie)) return;
        var root = e.object && e.object.activity && e.object.activity.render();
        if (!root || !root.length || root.find('.button--mark-watched').length) return;
        var cont = root.find('.full-start-new__buttons').eq(0);
        if (!cont.length) cont = root.find('.full-start__buttons').eq(0);
        if (!cont.length) return;

        var icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><path d="M7.5 12.5l3 3 6-7"></path></svg>';
        var btn = $('<div class="full-start__button selector button--mark-watched">' + icon + '<span></span></div>');
        btn.find('span').text(markTitle());

        var last_fire = 0;
        var fire = function () {
            var now = Date.now();
            if (now - last_fire < 400) return;
            last_fire = now;
            markCard(movie, currentController());
        };
        btn.on('hover:enter', fire);
        btn[0].addEventListener('click', fire);

        var play = cont.find('.button--play').eq(0);
        if (play.length) play.after(btn);
        else cont.prepend(btn);
        try {
            if (Lampa.Controller.collectionAppend && currentController() === 'content') Lampa.Controller.collectionAppend(btn[0]);
        } catch (err) {}
    }

    function start() {
        document.addEventListener('hover:long', function (e) {
            var el = e.target;
            last_target = el;
            last_time = Date.now();
            clearTimeout(fallback_timer);
            fallback_timer = setTimeout(function () { fallback(el); }, FALLBACK_DELAY);
        }, true);

        var orig = Lampa.Select.show;
        Lampa.Select.show = function (params) {
            last_select_time = Date.now();
            try { inject(params); } catch (e) {}
            return orig.apply(this, arguments);
        };

        Lampa.Listener.follow('full', function (e) {
            if (e.type === 'complite') {
                try { addButton(e); } catch (err) {}
            }
        });
    }

    if (window.appready) start();
    else {
        Lampa.Listener.follow('app', function (e) {
            if (e.type === 'ready') start();
        });
    }
})();
