/**
 * seasons_everywhere_fix.js
 *
 * Один плагін для Lampa:
 * 1) Розбивка «вічного» 1 сезону аніме на реальні сезони
 *    (IMDb → Cinemeta map, як у підході Season Fix)
 * 2) Коректна кількість сезонів в інфопанелі
 *    (без обрізання по number_of_seasons з TMDB)
 *
 * ES5. Не став окремо season-fix.js і seasons_infopanel_fix.js —
 * цей файл замінює обидва.
 */
(function () {
	'use strict';

	if (window.seasons_everywhere_fix) return;
	window.seasons_everywhere_fix = true;

	// -------------------------------------------------------------------------
	// helpers
	// -------------------------------------------------------------------------

	function cloneObj(src) {
		var out = {};
		if (!src) return out;
		for (var k in src) {
			if (Object.prototype.hasOwnProperty.call(src, k)) out[k] = src[k];
		}
		return out;
	}

	function isInt(v, min) {
		return typeof v === 'number' && isFinite(v) && v >= min && Math.floor(v) === v;
	}

	function isTvCard(card) {
		if (!card) return false;
		if (card.number_of_seasons || (card.seasons && card.seasons.length)) return true;
		if (card.original_name || card.name) return true;
		var t = String(card.type || card.media_type || '').toLowerCase();
		return t === 'tv' || t === 'serial';
	}

	function getActiveCard() {
		try {
			if (Lampa.Activity && Lampa.Activity.active) {
				var a = Lampa.Activity.active();
				if (a) return a.movie || a.card || null;
			}
		} catch (e) {}
		return null;
	}

	// -------------------------------------------------------------------------
	// 1) Episode season split (Cinemeta map)
	// -------------------------------------------------------------------------

	var Split = {
		cache: {},
		pending: {},
		currentTvId: null,
		hooked: false,

		/** Group already-numbered episodes by season_number */
		groupBySeason: function (episodes) {
			var seasons = {};
			for (var i = 0; i < episodes.length; i++) {
				var ep = episodes[i];
				if (!ep || !isInt(ep.season_number, 0)) return null;
				var sn = ep.season_number;
				if (!seasons[sn]) seasons[sn] = [];
				seasons[sn].push(cloneObj(ep));
			}
			Object.keys(seasons).forEach(function (key) {
				seasons[key].sort(function (a, b) {
					return (a.episode_number || 0) - (b.episode_number || 0);
				});
			});
			return seasons;
		},

		/**
		 * Build { seasonNumber: episodeCount } from Cinemeta videos.
		 * Requires continuous seasons 1..N and episodes 1..M in each.
		 */
		buildMap: function (videos) {
			if (!Array.isArray(videos)) return null;
			var bag = {};
			for (var i = 0; i < videos.length; i++) {
				var v = videos[i];
				if (!v) continue;
				var s = Number(v.season);
				if (s === 0) continue;
				var e = Number(v.episode == null ? v.number : v.episode);
				if (!isInt(s, 1) || !isInt(e, 1)) return null;
				if (!bag[s]) bag[s] = {};
				bag[s][e] = true;
			}
			var nums = Object.keys(bag)
				.map(Number)
				.sort(function (a, b) {
					return a - b;
				});
			if (!nums.length) return null;

			var map = {};
			for (var si = 0; si < nums.length; si++) {
				var sn = nums[si];
				if (sn !== si + 1) return null;
				var eps = Object.keys(bag[sn])
					.map(Number)
					.sort(function (a, b) {
						return a - b;
					});
				for (var ei = 0; ei < eps.length; ei++) {
					if (eps[ei] !== ei + 1) return null;
				}
				map[sn] = eps.length;
			}
			return map;
		},

		/** Remap continuous S1E1..En into real seasons by map */
		applyMap: function (episodes, map) {
			var sorted = episodes.slice().sort(function (a, b) {
				return (a.episode_number || 0) - (b.episode_number || 0);
			});
			var total = 0;
			Object.keys(map).forEach(function (k) {
				total += map[k];
			});
			if (sorted.length > total) return null;

			var result = {};
			var season = 1;
			var num = 0;

			for (var i = 0; i < sorted.length; i++) {
				var ep = sorted[i];
				if (!ep || ep.season_number !== 1 || ep.episode_number !== i + 1) return null;
				if (num === map[season]) {
					season++;
					num = 0;
				}
				if (!map[season]) return null;
				var copy = cloneObj(ep);
				copy.season_number = season;
				copy.episode_number = ++num;
				if (!result[season]) result[season] = [];
				result[season].push(copy);
			}
			return result;
		},

		request: function (url, method, cb) {
			var done = false;
			var net = null;
			var timer = setTimeout(function () {
				finish(null, true);
			}, 8500);

			function finish(data, err) {
				if (done) return;
				done = true;
				clearTimeout(timer);
				if (net) net.clear();
				cb(data, err);
			}

			try {
				net = new Lampa.Reguest();
				net.timeout(8000);
				net[method](
					url,
					function (data) {
						if (typeof data === 'string') {
							try {
								data = JSON.parse(data);
							} catch (e) {
								finish(null, true);
								return;
							}
						}
						finish(data, !data);
					},
					function () {
						finish(null, true);
					}
				);
			} catch (e) {
				finish(null, true);
			}
		},

		loadMap: function (tvId, callback) {
			var self = this;
			var cached = this.cache[tvId];
			var ttl = cached && cached.map ? 21600000 : 60000;

			if (cached && Date.now() - cached.time < ttl) {
				if (callback) callback(cached);
				return;
			}
			if (this.pending[tvId]) {
				if (callback) this.pending[tvId].push(callback);
				return;
			}
			this.pending[tvId] = callback ? [callback] : [];

			function finish(map) {
				var entry = { time: Date.now(), map: map || null };
				var wait = self.pending[tvId] || [];
				self.cache[tvId] = entry;
				delete self.pending[tvId];
				wait.forEach(function (fn) {
					try {
						fn(entry);
					} catch (e) {}
				});
				// refresh infopanel if this card is open
				try {
					Panel.syncCardFromMap(tvId, map);
				} catch (e2) {}
			}

			if (!Lampa.TMDB || !Lampa.TMDB.api || !Lampa.TMDB.key) {
				finish(null);
				return;
			}

			var extUrl = Lampa.TMDB.api(
				'tv/' + tvId + '/external_ids?api_key=' + encodeURIComponent(Lampa.TMDB.key())
			);

			this.request(extUrl, 'silent', function (ids, err) {
				if (err || !ids || !/^tt\d+$/.test(ids.imdb_id || '')) {
					finish(null);
					return;
				}
				var imdb = ids.imdb_id;
				var metaUrl = 'https://v3-cinemeta.strem.io/meta/series/' + imdb + '.json';
				self.request(metaUrl, 'native', function (data, cerr) {
					var meta = data && data.meta;
					if (cerr || !meta || (meta.imdb_id || meta.id) !== imdb) {
						finish(null);
						return;
					}
					finish(self.buildMap(meta.videos));
				});
			});
		},

		wrapSeasonRequest: function (params) {
			if (!params || params.__seasons_everywhere_wrapped || typeof params.complite !== 'function') {
				return;
			}
			var match = String(params.url || '').match(/\/tv\/(\d+)\/season\/(\d+)(?:\?|$)/);
			if (!match) return;

			params.__seasons_everywhere_wrapped = true;
			var self = this;
			var tvId = match[1];
			var reqSeason = Number(match[2]);
			var original = params.complite;

			if (reqSeason === 1) this.loadMap(tvId);

			params.complite = function (data) {
				var ctx = this;
				var args = arguments;
				if (!data || !Array.isArray(data.episodes)) {
					return original.apply(ctx, args);
				}
				function deliver() {
					var prev = self.currentTvId;
					self.currentTvId = tvId;
					try {
						return original.apply(ctx, args);
					} finally {
						self.currentTvId = prev;
					}
				}
				if (reqSeason === 1) {
					self.loadMap(tvId, deliver);
					return;
				}
				return deliver();
			};
		},

		hook: function () {
			if (this.hooked) return true;
			if (
				typeof Lampa === 'undefined' ||
				!Lampa.Utils ||
				typeof Lampa.Utils.splitEpisodesIntoSeasons !== 'function' ||
				!Lampa.Listener ||
				!Lampa.Reguest
			) {
				return false;
			}

			var self = this;
			var originalSplit = Lampa.Utils.splitEpisodesIntoSeasons;

			Lampa.Utils.splitEpisodesIntoSeasons = function (episodes) {
				if (!Array.isArray(episodes) || !episodes.length) {
					return originalSplit.apply(this, arguments);
				}
				var grouped = self.groupBySeason(episodes);
				if (!grouped) return originalSplit.apply(this, arguments);

				var first = episodes[0] || {};
				var tvId = first.show_id || first.series_id || self.currentTvId;
				var cached = tvId && self.cache[tvId];
				var mapped =
					cached && cached.map && self.applyMap(episodes, cached.map);

				return mapped || grouped;
			};

			Lampa.Listener.follow('request_before', function (event) {
				if (event) self.wrapSeasonRequest(event.params);
			});

			this.hooked = true;
			return true;
		},

		init: function () {
			var self = this;
			function wait() {
				if (!self.hook()) setTimeout(wait, 500);
			}
			wait();
		}
	};

	// -------------------------------------------------------------------------
	// 2) Info panel: real season count
	// -------------------------------------------------------------------------

	var Panel = {
		/** Count seasons with episodes; ignore season 0 (specials) */
		realCount: function (card) {
			if (!card) return 0;
			var seasons = card.seasons;
			var count = 0;
			var maxNum = 0;

			if (seasons && seasons.length) {
				for (var i = 0; i < seasons.length; i++) {
					var s = seasons[i];
					if (!s) continue;
					var num = Number(s.season_number);
					var eps = Number(s.episode_count) || 0;
					if (num > 0 && eps > 0) {
						count++;
						if (num > maxNum) maxNum = num;
					}
				}
			}

			// Cinemeta map for this card (if already loaded)
			try {
				var id = card.id || card.tmdb_id;
				if (id && Split.cache[id] && Split.cache[id].map) {
					var mapKeys = Object.keys(Split.cache[id].map).map(Number);
					if (mapKeys.length > count) count = mapKeys.length;
					if (mapKeys.length) {
						var mx = Math.max.apply(null, mapKeys);
						if (mx > maxNum) maxNum = mx;
					}
				}
			} catch (e) {}

			var declared = Number(card.number_of_seasons) || 0;
			if (count < 1 && declared > 0) count = declared;
			if (maxNum > count) count = maxNum;
			return count;
		},

		/** Apply Cinemeta map onto open card seasons / number_of_seasons */
		syncCardFromMap: function (tvId, map) {
			if (!map) return;
			var card = getActiveCard();
			if (!card) return;
			var cid = String(card.id || card.tmdb_id || '');
			if (cid && String(tvId) !== cid) return;

			var keys = Object.keys(map)
				.map(Number)
				.sort(function (a, b) {
					return a - b;
				});
			if (!keys.length) return;

			card.number_of_seasons = keys.length;

			// rebuild lightweight seasons list (keep season 0 if was there)
			var next = [];
			if (card.seasons && card.seasons.length) {
				for (var i = 0; i < card.seasons.length; i++) {
					var s = card.seasons[i];
					if (s && Number(s.season_number) === 0) next.push(s);
				}
			}
			for (var k = 0; k < keys.length; k++) {
				var sn = keys[k];
				next.push({
					season_number: sn,
					episode_count: map[sn],
					name: 'Season ' + sn
				});
			}
			card.seasons = next;
			this.updateDom(card);
		},

		patchCountSeasons: function () {
			try {
				if (!Lampa.Utils || typeof Lampa.Utils.countSeasons !== 'function') return;
				if (Lampa.Utils.countSeasons.__seasons_everywhere) return;

				var self = this;
				var original = Lampa.Utils.countSeasons;

				Lampa.Utils.countSeasons = function (movie) {
					if (!movie) return original(movie);
					var real = self.realCount(movie);
					if (real > 0) {
						if (!movie.number_of_seasons || Number(movie.number_of_seasons) < real) {
							movie.number_of_seasons = real;
						}
						return real;
					}
					return original(movie);
				};
				Lampa.Utils.countSeasons.__seasons_everywhere = true;
			} catch (e) {}
		},

		updateDom: function (card) {
			var real = this.realCount(card);
			if (real < 1) return;

			try {
				if (!card.number_of_seasons || Number(card.number_of_seasons) < real) {
					card.number_of_seasons = real;
				}
			} catch (e0) {}

			var label = 'Seasons';
			try {
				label = Lampa.Lang.translate('title_seasons') || label;
			} catch (e1) {}

			var $details = $(
				'.full-start-new__details, .full-start__details, .full-start-new__body .full-start-new__details'
			);
			if (!$details.length) return;

			var re = new RegExp(
				'(' + label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*:\\s*)(\\d+)',
				'i'
			);

			$details.each(function () {
				var $root = $(this);
				var html = $root.html() || '';
				if (re.test(html)) {
					$root.html(html.replace(re, '$1' + real));
					return;
				}
				$root.find('span').each(function () {
					var t = $(this).text() || '';
					if (re.test(t)) $(this).text(t.replace(re, '$1' + real));
				});
			});

			try {
				$('.full-start-new__poster .is--serial, .is--serial').removeClass('hide');
			} catch (e2) {}
		},

		onFull: function (e) {
			var card = null;
			try {
				if (e && e.data && e.data.movie) card = e.data.movie;
				else if (e && e.movie) card = e.movie;
				else if (e && e.card) card = e.card;
				else card = getActiveCard();
			} catch (err) {}

			if (!isTvCard(card)) return;

			// preload map early for anime/TV
			try {
				var id = card.id || card.tmdb_id;
				if (id) Split.loadMap(String(id));
			} catch (e3) {}

			var self = this;
			function refresh() {
				var c = getActiveCard() || card;
				self.updateDom(c);
			}
			setTimeout(refresh, 400);
			setTimeout(refresh, 1200);
			setTimeout(refresh, 2500);
		},

		init: function () {
			var self = this;
			this.patchCountSeasons();
			try {
				Lampa.Listener.follow('full', function (e) {
					self.onFull(e);
				});
			} catch (e) {}
			try {
				Lampa.Listener.follow('app', function (e) {
					if (e && e.type === 'ready') self.patchCountSeasons();
				});
			} catch (e2) {}
		}
	};

	// -------------------------------------------------------------------------
	// boot
	// -------------------------------------------------------------------------

	function start() {
		Split.init();
		Panel.init();
	}

	if (window.appready) start();
	else {
		try {
			Lampa.Listener.follow('app', function (e) {
				if (e && e.type === 'ready') start();
			});
		} catch (e) {
			setTimeout(start, 2000);
		}
	}
})();
