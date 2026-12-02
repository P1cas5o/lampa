/*
 * Season Probe 0.2.0
 * Read-only diagnostic for Lampa TMDB season responses.
 * Does not modify cards, episodes, playback, Timeline, watched, cache or sync.
 */
(function () {
    'use strict';

    if (window.__season_probe_020) return;
    window.__season_probe_020 = true;

    var PREFIX = '[Season Probe 0.2.0]';
    var checked = {};

    function log() {
        var args = Array.prototype.slice.call(arguments);
        args.unshift(PREFIX);
        console.log.apply(console, args);
    }

    function getMovie(data) {
        if (!data) return null;
        return data.movie || data.card || data;
    }

    function tmdbId(movie) {
        if (!movie) return '';
        return String(
            movie.id || movie.tmdb_id ||
            (movie.movie && (movie.movie.id || movie.movie.tmdb_id)) || ''
        );
    }

    function shortEpisode(ep) {
        return {
            season_number: ep.season_number !== undefined ? ep.season_number : ep.season,
            episode_number: ep.episode_number,
            id: ep.id,
            air_date: ep.air_date,
            name: ep.name || ep.title
        };
    }

    function summarizeEpisodes(list) {
        list = Array.isArray(list) ? list : [];
        var uniqueSeasons = [];
        list.forEach(function (ep) {
            var s = ep.season_number !== undefined ? ep.season_number : ep.season;
            if (s !== undefined && uniqueSeasons.indexOf(s) < 0) uniqueSeasons.push(s);
        });
        return {
            count: list.length,
            uniqueSeasonNumbers: uniqueSeasons,
            first: list.slice(0, 3).map(shortEpisode),
            last: list.slice(-3).map(shortEpisode)
        };
    }

    function request(url, callback) {
        try {
            Lampa.Api.sources.tmdb.get(url, function (json, err) {
                callback(json || null, err || null);
            });
        } catch (e) {
            callback(null, e);
        }
    }

    function inspect(movie) {
        var id = tmdbId(movie);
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

                    var original = Array.isArray(result.episodes_original)
                        ? result.episodes_original
                        : (Array.isArray(result.episodes) ? result.episodes : []);

                    log('SEASON', {
                        requestedSeason: season,
                        requestedUrl: url,
                        returnedUrl: result.url || result._url || null,
                        returnedSeason: result.season_number !== undefined
                            ? result.season_number
                            : (result.season && result.season.season_number),
                        seasonName: result.name || (result.season && result.season.name),
                        episodeCount: Array.isArray(result.episodes) ? result.episodes.length : 0,
                        episodesOriginalCount: Array.isArray(result.episodes_original)
                            ? result.episodes_original.length : null,
                        analyzedArray: Array.isArray(result.episodes_original)
                            ? 'episodes_original' : 'episodes',
                        episodes: summarizeEpisodes(original)
                    });
                    next();
                });
            }

            next();
        });
    }

    if (window.Lampa && Lampa.Listener && Lampa.Api && Lampa.Api.sources &&
        Lampa.Api.sources.tmdb && typeof Lampa.Api.sources.tmdb.get === 'function') {
        Lampa.Listener.follow('full', function (event) {
            if (!event || event.type !== 'start') return;
            var movie = getMovie(event.data);
            if (!movie) return;
            var method = movie.method || movie.type;
            if (method && method !== 'tv' && method !== 'show') return;
            inspect(movie);
        });
        log('Installed. Open a TV-series card to collect diagnostics.');
    } else {
        log('Lampa API not ready; plugin could not attach.');
    }
})();
