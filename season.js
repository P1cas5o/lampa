/**
 * Lampa Season Probe
 * Version: 0.1.0
 * Diagnostic only: does not modify playback, episode data, timeline or history.
 */
(function () {
    'use strict';

    if (window.__lampaSeasonProbeInstalled) return;
    window.__lampaSeasonProbeInstalled = true;

    var TAG = '[Season Probe]';
    var seen = {};

    function log() {
        var args = Array.prototype.slice.call(arguments);
        args.unshift(TAG);
        console.log.apply(console, args);
    }

    function warn() {
        var args = Array.prototype.slice.call(arguments);
        args.unshift(TAG);
        console.warn.apply(console, args);
    }

    function episodeSummary(episodes) {
        if (!Array.isArray(episodes)) return [];
        return episodes.map(function (ep) {
            return {
                season: ep.season_number,
                episode: ep.episode_number,
                name: ep.name || ep.english_name || '',
                air_date: ep.air_date || '',
                id: ep.id
            };
        });
    }

    function inspectSeason(tmdb, id, seasonNumber, title) {
        var method = 'tv/' + id + '/season/' + seasonNumber;

        tmdb.get(method, {}, function (json) {
            var episodes = json && (json.episodes_original || json.episodes) || [];
            var returnedUrl = json && json.url || '';
            var isFallback = returnedUrl.indexOf('/season/1') !== -1 && seasonNumber !== 1;

            log('TMDB season response', {
                title: title,
                requestedSeason: seasonNumber,
                returnedSeason: json && json.season_number,
                returnedUrl: returnedUrl,
                fallbackLikely: isFallback,
                seasonName: json && json.name,
                episodeCount: episodes.length,
                episodes: episodeSummary(episodes)
            });
        }, function (error) {
            warn('TMDB season request failed', {
                title: title,
                season: seasonNumber,
                error: error || 'unknown'
            });
        }, { life: 60 * 24 * 7 });
    }

    function onFull(event) {
        if (!event || event.type !== 'start' || !event.data || !event.data.movie) return;

        var movie = event.data.movie;
        var object = event.object || {};
        var isTv = object.method === 'tv' || movie.first_air_date || movie.number_of_seasons;

        if (!isTv || !movie.id) return;

        var key = String(movie.id) + ':' + (object.method || 'tv');
        if (seen[key]) return;
        seen[key] = true;

        var payload = event.data.episodes || {};
        var original = payload.episodes_original;
        var current = payload.episodes;
        var seasonList = Array.isArray(movie.seasons) ? movie.seasons : [];
        var seasonNumbers = seasonList
            .map(function (season) { return Number(season.season_number); })
            .filter(function (number, index, list) {
                return isFinite(number) && number >= 0 && list.indexOf(number) === index;
            })
            .sort(function (a, b) { return a - b; });

        if (!seasonNumbers.length) {
            var count = Number(movie.number_of_seasons || payload.seasons_count || 1);
            for (var i = 1; i <= count; i++) seasonNumbers.push(i);
        }

        log('FULL START — original Lampa payload', {
            title: movie.name || movie.original_name || movie.title,
            tmdbId: movie.id,
            method: object.method,
            numberOfSeasons: movie.number_of_seasons,
            numberOfEpisodes: movie.number_of_episodes,
            seasonsFromMovie: seasonList.map(function (season) {
                return {
                    season_number: season.season_number,
                    name: season.name,
                    episode_count: season.episode_count,
                    air_date: season.air_date
                };
            }),
            episodesPayload: {
                name: payload.name,
                seasons_count: payload.seasons_count,
                episodesCount: Array.isArray(current) ? current.length : null,
                episodesOriginalCount: Array.isArray(original) ? original.length : null,
                episodes: episodeSummary(current),
                episodes_original: episodeSummary(original)
            }
        });

        var tmdb = window.Lampa && Lampa.Api && Lampa.Api.sources && Lampa.Api.sources.tmdb;
        if (!tmdb || typeof tmdb.get !== 'function') {
            warn('Lampa.Api.sources.tmdb.get is not available; raw payload logged only.');
            return;
        }

        log('Requesting official TMDB season endpoints', seasonNumbers);
        seasonNumbers.forEach(function (seasonNumber) {
            inspectSeason(tmdb, movie.id, seasonNumber, movie.name || movie.original_name || '');
        });
    }

    if (window.Lampa && Lampa.Listener && typeof Lampa.Listener.follow === 'function') {
        Lampa.Listener.follow('full', onFull);
        log('Installed. Open a TV-series full card, then inspect the browser console.');
    } else {
        warn('Lampa Listener API is not available.');
    }
})();
