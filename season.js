/*
 * Season Probe 0.2.1
 * Read-only TMDB season diagnostics with a one-tap copy button.
 * Does not modify cards, episodes, playback, Timeline, watched, cache or sync.
 */
(function () {
    'use strict';

    if (window.__season_probe_021) return;
    window.__season_probe_021 = true;

    var PREFIX = '[Season Probe 0.2.1]';
    var lines = [];
    var checked = {};
    var button = null;
    var status = null;

    function clean(value) {
        try { return JSON.stringify(value); }
        catch (e) { return String(value); }
    }

    function log(label, data) {
        var line = PREFIX + ' ' + label + (data === undefined ? '' : ' ' + clean(data));
        lines.push(line);
        console.log(line);
        updateStatus();
    }

    function updateStatus() {
        if (status) status.textContent = 'Season Probe · ' + lines.length + ' рядків';
    }

    function copyLogs() {
        var text = lines.join('\n');
        if (!text) text = PREFIX + ' Логи поки порожні. Відкрий картку серіалу.';
        function fallback() {
            var area = document.createElement('textarea');
            area.value = text;
            area.setAttribute('readonly', '');
            area.style.position = 'fixed';
            area.style.left = '-9999px';
            area.style.top = '0';
            document.body.appendChild(area);
            area.select();
            area.setSelectionRange(0, area.value.length);
            var ok = false;
            try { ok = document.execCommand('copy'); } catch (e) {}
            document.body.removeChild(area);
            showMessage(ok ? 'Логи скопійовано' : 'Не вдалося скопіювати. Спробуй ще раз.');
        }

        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () {
                showMessage('Логи скопійовано · ' + lines.length + ' рядків');
            }).catch(fallback);
        } else fallback();
    }

    function showMessage(message) {
        if (window.Lampa && Lampa.Noty && typeof Lampa.Noty.show === 'function') {
            Lampa.Noty.show(message);
        } else if (status) {
            status.textContent = message;
            setTimeout(updateStatus, 2200);
        }
    }

    function addButton() {
        if (button || !document.body) return;
        var wrap = document.createElement('div');
        wrap.id = 'season-probe-021-panel';
        wrap.style.cssText = 'position:fixed;z-index:999999;right:12px;bottom:18px;display:flex;flex-direction:column;align-items:flex-end;gap:6px;font:13px Arial,sans-serif;';
        var label = document.createElement('div');
        label.textContent = 'Season Probe · очікує серіал';
        label.style.cssText = 'background:rgba(0,0,0,.82);color:#fff;padding:5px 9px;border-radius:7px;font-size:11px;';
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = 'Скопіювати логи';
        btn.style.cssText = 'border:0;border-radius:9px;padding:11px 14px;background:#2878d0;color:#fff;font-weight:600;font-size:14px;box-shadow:0 2px 9px rgba(0,0,0,.35);';
        btn.addEventListener('click', copyLogs);
        wrap.appendChild(label);
        wrap.appendChild(btn);
        document.body.appendChild(wrap);
        button = wrap;
        status = label;
        updateStatus();
    }

    function getMovie(data) {
        if (!data) return null;
        return data.movie || data.card || data;
    }

    function getId(movie) {
        if (!movie) return '';
        return String(movie.id || movie.tmdb_id ||
            (movie.movie && (movie.movie.id || movie.movie.tmdb_id)) || '');
    }

    function summarize(list) {
        list = Array.isArray(list) ? list : [];
        var unique = [];
        function short(ep) {
            var s = ep.season_number !== undefined ? ep.season_number : ep.season;
            if (s !== undefined && unique.indexOf(s) < 0) unique.push(s);
            return {
                season_number: s,
                episode_number: ep.episode_number,
                id: ep.id,
                air_date: ep.air_date,
                name: ep.name || ep.title
            };
        }
        var first = list.slice(0, 3).map(short);
        var last = list.slice(-3).map(short);
        return { count: list.length, uniqueSeasonNumbers: unique, first: first, last: last };
    }

    function request(url, callback) {
        try {
            Lampa.Api.sources.tmdb.get(url, function (json, err) {
                callback(json || null, err || null);
            });
        } catch (e) { callback(null, e); }
    }

    function inspect(movie) {
        var id = getId(movie);
        if (!id || checked[id]) return;
        checked[id] = true;

        log('START', {
            title: movie.title || movie.name || movie.original_title || movie.original_name,
            tmdbId: id,
            method: movie.method || movie.type
        });

        request('tv/' + id, function (details, err) {
            if (err || !details) {
                log('DETAILS ERROR', { tmdbId: id, error: String(err || 'empty response') });
            } else {
                var seasons = Array.isArray(details.seasons) ? details.seasons.map(function (s) {
                    return {
                        season_number: s.season_number,
                        episode_count: s.episode_count,
                        name: s.name,
                        air_date: s.air_date
                    };
                }) : [];
                log('DETAILS', {
                    requestedUrl: 'tv/' + id,
                    returnedId: details.id,
                    number_of_seasons: details.number_of_seasons,
                    number_of_episodes: details.number_of_episodes,
                    seasons: seasons
                });
            }

            var seasonNumbers = [0, 1, 2, 3, 4, 5];
            var index = 0;
            function next() {
                if (index >= seasonNumbers.length) {
                    log('COMPLETE', { tmdbId: id, requestedSeasons: seasonNumbers });
                    showMessage('Діагностику завершено. Натисни «Скопіювати логи».');
                    return;
                }
                var season = seasonNumbers[index++];
                var url = 'tv/' + id + '/season/' + season;
                request(url, function (result, seasonErr) {
                    if (seasonErr || !result) {
                        log('SEASON ERROR', {
                            requestedSeason: season,
                            requestedUrl: url,
                            error: String(seasonErr || 'empty response')
                        });
                        next();
                        return;
                    }
                    var hasOriginal = Array.isArray(result.episodes_original);
                    var source = hasOriginal ? result.episodes_original :
                        (Array.isArray(result.episodes) ? result.episodes : []);
                    log('SEASON', {
                        requestedSeason: season,
                        requestedUrl: url,
                        returnedUrl: result.url || result._url || null,
                        returnedSeason: result.season_number !== undefined
                            ? result.season_number
                            : (result.season && result.season.season_number),
                        seasonName: result.name || (result.season && result.season.name),
                        episodeCount: Array.isArray(result.episodes) ? result.episodes.length : 0,
                        episodesOriginalCount: hasOriginal ? result.episodes_original.length : null,
                        analyzedArray: hasOriginal ? 'episodes_original' : 'episodes',
                        episodes: summarize(source)
                    });
                    next();
                });
            }
            next();
        });
    }

    function install() {
        addButton();
        if (!(window.Lampa && Lampa.Listener && Lampa.Api && Lampa.Api.sources &&
            Lampa.Api.sources.tmdb && typeof Lampa.Api.sources.tmdb.get === 'function')) {
            log('ERROR', 'Lampa TMDB API not ready');
            return;
        }
        Lampa.Listener.follow('full', function (event) {
            if (!event || event.type !== 'start') return;
            var movie = getMovie(event.data);
            if (!movie) return;
            var method = movie.method || movie.type;
            if (method && method !== 'tv' && method !== 'show') return;
            inspect(movie);
        });
        log('INSTALLED', 'Відкрий картку Re:Zero. Після завершення натисни кнопку «Скопіювати логи».');
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', install);
    } else install();
})();
