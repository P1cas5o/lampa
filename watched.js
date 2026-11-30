/* 
 * Lampa plugin: "Mark as watched" in context menus
 *
 * Adds a "Mark as watched" item to card and file context menus,
 * plus a "Mark as watched" button on the full card page.
 * Merge orphans: mark 100% and/or DELETE them on kinohub.uk via /timecode/set.
 *
 * ES5 only, for old Tizen / WebOS TV browsers.
 * Version: 1.5.0 — server delete for orphans (deleted: true)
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
            merge_done: 'Готово: локально 100% + сервер оновлено',
            merge_local: 'Локально ок, сервер: ',
            act_100: 'Поставити 100% на сервері',
            act_del: 'Видалити з сервера (рекомендовано)',
            act_both: '100% локально + видалити з сервера',
            del_ok: 'Видалено з сервера',
            del_fail: 'Не вдалося видалити з сервера: '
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
            merge_done: 'Готово: локально 100% + сервер обновлён',
            merge_local: 'Локально ок, сервер: ',
            act_100: 'Поставить 100% на сервере',
            act_del: 'Удалить с сервера (рекомендуется)',
            act_both: '100% локально + удалить с сервера',
            del_ok: 'Удалено с сервера',
            del_fail: 'Не удалось удалить с сервера: '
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
            merge_done: 'Done: local 100% + server updated',
            merge_local: 'Local ok, server: ',
            act_100: 'Set 100% on server',
            act_del: 'Delete from server (recommended)',
            act_both: 'Local 100% + delete from server',
            del_ok: 'Deleted from server',
            del_fail: 'Failed to delete from server: '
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

    /** Same query params as official kinohub timecode.js apiUrl() */
    function apiUrl(method) {
        var url = SERVER + 'timecode/' + method;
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

    function httpJson(url, body, onDone) {
        var done = typeof onDone === 'function' ? onDone : function () {};

        function finish(ok, text, status) {
            try { console.log('mark_watched', ok ? 'ok' : 'fail', status, url, text); } catch (e) {}
            done(ok, text, status);
        }

        try {
            if (window.$ && $.ajax) {
                $.ajax({
                    url: url,
                    type: body ? 'POST' : 'GET',
                    contentType: body ? 'application/json' : undefined,
                    data: body || undefined,
                    success: function (data) {
                        var text = typeof data === 'string' ? data : JSON.stringify(data || {});
                        var good = true;
                        try {
                            var j = typeof data === 'string' ? JSON.parse(data) : data;
                            if (j && (j.success === false || j.accsdb)) good = false;
                        } catch (e) {}
                        finish(good, text, 200);
                    },
                    error: function (xhr) {
                        finish(false, (xhr && xhr.responseText) || '', xhr && xhr.status);
                    }
                });
                return;
            }
        } catch (e) {}

        try {
            if (typeof fetch === 'function') {
                var opts = { method: body ? 'POST' : 'GET', credentials: 'include' };
                if (body) {
                    opts.headers = { 'Content-Type': 'application/json' };
                    opts.body = body;
                }
                fetch(url, opts).then(function (r) {
                    return r.text().then(function (txt) {
                        var good = r.status >= 200 && r.status < 300;
                        try {
                            var j = JSON.parse(txt);
                            if (j && (j.success === false || j.accsdb)) good = false;
                        } catch (e) {}
                        finish(good, txt, r.status);
                    });
                }).catch(function (err) { finish(false, String(err), 0); });
                return;
            }
        } catch (e2) {}

        try {
            if (Lampa.Reguest) {
                var net = new Lampa.Reguest();
                if (body) {
                    net.silent(url, function (json) {
                        var text = typeof json === 'string' ? json : JSON.stringify(json || {});
                        var good = true;
                        try {
                            var j = typeof json === 'string' ? JSON.parse(json) : json;
                            if (j && (j.success === false || j.accsdb)) good = false;
                        } catch (e) {}
                        finish(good, text, 200);
                    }, function () { finish(false, 'reguest error', 0); }, body);
                } else {
                    net.silent(url, function (json) {
                        var text = typeof json === 'string' ? json : JSON.stringify(json || {});
                        finish(true, text, 200);
                    }, function () { finish(false, 'reguest error', 0); });
                }
                return;
            }
        } catch (e3) {}

        finish(false, 'no http client', 0);
    }

    function shortErr(text) {
        if (!text) return 'empty';
        try {
            var j = JSON.parse(text);
            if (j.msg) return String(j.msg).slice(0, 80);
            if (j.accsdb) return 'accsdb (невірний uid/доступ)';
            if (j.success === false) return 'success:false';
        } catch (e) {}
        return String(text).slice(0, 80);
    }

    /**
     * Load server dump, find rows by hash, then set percent 100 and/or deleted:true.
     */
    function serverFixOrphan(hash, opts, onDone) {
        var done = typeof onDone === 'function' ? onDone : function () {};
        opts = opts || {};
        var wantDelete = !!opts.delete;
        var want100 = opts.percent100 !== false; // default true unless only delete
        if (wantDelete && opts.onlyDelete) want100 = false;

        httpJson(apiUrl('dump'), null, function (ok, text) {
            var rows = [];
            var known = null;
            if (ok && text) {
                try {
                    var dump = JSON.parse(text);
                    if (dump && dump.rows) {
                        for (var i = 0; i < dump.rows.length; i++) {
                            if (dump.rows[i] && String(dump.rows[i].hash) === String(hash)) {
                                known = dump.rows[i];
                                break;
                            }
                        }
                    }
                } catch (e) {}
            }

            // Always build a row keyed by hash; copy server id/card when found.
            if (wantDelete) {
                var delRow = { hash: String(hash), deleted: true };
                if (known) {
                    if (known.id) delRow.id = known.id;
                    if (known.card) delRow.card = known.card;
                }
                rows.push(delRow);
            }

            if (want100) {
                var up = {
                    hash: String(hash),
                    percent: 100,
                    position: Number(opts.duration) || (known && Number(known.duration)) || 0,
                    duration: Number(opts.duration) || (known && Number(known.duration)) || 0,
                    watched_at: Date.now()
                };
                if (known && known.id) up.id = known.id;
                if (known && known.card) up.card = known.card;
                if (opts.identity) {
                    up.id = opts.identity.identity;
                    up.card = opts.identity.card;
                }
                // If we also delete, skip 100% on same hash — delete is enough.
                if (!wantDelete) rows.push(up);
            }

            if (!rows.length) return done(false, 'no rows');

            httpJson(apiUrl('set'), JSON.stringify({ rows: rows }), function (ok2, text2) {
                done(ok2, text2);
            });
        });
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
        serverFixOrphan(hash, { percent100: true, duration: duration, identity: identity, delete: false });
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

    function applyLocal100(item) {
        var duration = Number(item.road.duration) || item.duration;
        var params = {
            hash: item.hash,
            percent: 100,
            time: duration,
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
        // Optionally remove orphan from local storage after marking source done —
        // keep it at 100% so UI is consistent; user asked server cleanup mainly.
        return { duration: duration, identity: identity };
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
                title: label + (Number(item.road.percent) || 0) + '% · ' + timeText(item.duration) + ' · #' + String(item.hash).slice(0, 8),
                merge_item: item
            };
        });
        Lampa.Select.show({
            title: t('merge'),
            items: items,
            onSelect: function (selected) {
                var item = selected && selected.merge_item;
                if (!item) return;

                // Choose action: delete is the reliable way to clear "continue watching"
                Lampa.Select.show({
                    title: t('merge'),
                    items: [
                        { title: t('act_del'), mode: 'delete' },
                        { title: t('act_both'), mode: 'both' },
                        { title: t('act_100'), mode: '100' },
                        { title: t('no') }
                    ],
                    onSelect: function (answer) {
                        if (!answer || !answer.mode) return;

                        var local = applyLocal100(item);
                        // Local: also mark proper source hash as 100%
                        if (item.sourceHash && item.sourceHash !== item.hash) {
                            try {
                                var src = Lampa.Timeline.view(item.sourceHash, item.meta);
                                Lampa.Timeline.update({
                                    hash: item.sourceHash,
                                    percent: 100,
                                    time: local.duration || src.duration || 0,
                                    duration: local.duration || src.duration || 0,
                                    profile: src.profile,
                                    card: item.meta && item.meta.card,
                                    season: item.meta && item.meta.season,
                                    episode: item.meta && item.meta.episode
                                });
                            } catch (e) {}
                        }

                        if (answer.mode === '100') {
                            serverFixOrphan(item.hash, {
                                percent100: true,
                                delete: false,
                                duration: local.duration,
                                identity: local.identity
                            }, function (ok, text) {
                                if (ok) noty(t('merge_done'));
                                else noty(t('merge_local') + shortErr(text));
                            });
                            return;
                        }

                        // delete or both → delete on server (clears continue watching)
                        serverFixOrphan(item.hash, {
                            onlyDelete: true,
                            delete: true,
                            duration: local.duration,
                            identity: local.identity
                        }, function (ok, text) {
                            if (ok) {
                                // Also drop local orphan so it cannot be re-synced as 53%
                                try {
                                    var all = Lampa.Storage.get(Lampa.Timeline.filename(), {}) || {};
                                    if (all[item.hash]) {
                                        delete all[item.hash];
                                        Lampa.Storage.set(Lampa.Timeline.filename(), all);
                                        if (typeof Lampa.Timeline.read === 'function') Lampa.Timeline.read();
                                    }
                                } catch (e) {}
                                noty(t('del_ok'));
                            } else {
                                noty(t('del_fail') + shortErr(text));
                            }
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
