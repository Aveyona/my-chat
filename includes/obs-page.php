<?php
/**
 * My Chat: stránka pre OBS (Browser Source) – správy z miestnosti LIVE na priehľadnom pozadí (0.90.0).
 * Parametre v odkaze: k (kľúč), styl=box|ticker, max, zmiz (s, 0 = nezmizne), velkost (px), rychlost (px/s, ticker), hlcas (s).
 * Premenná $feed: adresa REST /onair/feed.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}
?><!doctype html>
<html lang="sk">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>LIVE chat – OBS</title>
<style>
html, body { margin: 0; padding: 0; background: transparent; overflow: hidden; }
body { font: 600 var(--fs, 24px)/1.3 "Segoe UI", Inter, Roboto, system-ui, sans-serif; color: #fff; }
.box { position: fixed; left: 0; bottom: 0; width: min(100vw, 36em); padding: .5em; display: flex; flex-direction: column; justify-content: flex-end; align-items: flex-start; gap: .35em; max-height: 100vh; box-sizing: border-box; }
.m { display: flex; align-items: flex-start; gap: .45em; padding: .35em .6em; border-radius: .7em; background: rgba(12, 10, 16, .62); text-shadow: 0 1px 2px #000; max-width: 100%; box-sizing: border-box; animation: in .35s ease-out both; transition: opacity .6s, transform .6s; }
.m.out { opacity: 0; transform: translateX(-1em); }
/* nová správa vyrastie zdola a ostatné plynulo posunie hore; najstaršia odíde hore */
.box .m { animation: grow .45s ease-out both; overflow: hidden; }
.box .m.up { animation: shrink .45s ease-in both; }
@keyframes grow { from { max-height: 0; opacity: 0; padding-top: 0; padding-bottom: 0; } to { max-height: 12em; opacity: 1; } }
@keyframes shrink { from { max-height: 12em; opacity: 1; } to { max-height: 0; opacity: 0; padding-top: 0; padding-bottom: 0; margin-top: -.35em; transform: translateY(-.6em); } }
@keyframes in { from { opacity: 0; transform: translateY(.6em); } }
.av { flex: none; width: 1.5em; height: 1.5em; border-radius: 50%; object-fit: cover; background: #333; display: grid; place-items: center; font-size: .8em; overflow: hidden; }
.n { font-weight: 800; white-space: nowrap; }
.t { font-weight: 500; overflow-wrap: anywhere; }
.t img { display: block; max-height: 5em; max-width: 12em; border-radius: .3em; margin-top: .2em; }
/* ticker */
.tk { position: fixed; left: 0; right: 0; bottom: 0; height: 1.9em; display: none; align-items: center; background: rgba(10, 10, 14, .86); border-top: .08em solid #e3182b; overflow: hidden; }
.tk.on { display: flex; }
.tk .lb { position: relative; z-index: 2; flex: none; height: 100%; display: flex; align-items: center; padding: 0 .6em; background: #e3182b; font-weight: 900; letter-spacing: .06em; font-size: .85em; }
.tk .lb i { width: .5em; height: .5em; border-radius: 50%; background: #fff; margin-right: .4em; animation: bl 1s steps(1, end) infinite; }
@keyframes bl { 50% { opacity: .2; } }
.tk .vw { position: relative; flex: 1; height: 100%; overflow: hidden; }
.tk .tr { position: absolute; left: 0; top: 0; height: 100%; display: flex; align-items: center; white-space: nowrap; will-change: transform; }
.tk .it { padding: 0 1.2em 0 0; }
.tk .it::after { content: "•"; color: #e3182b; margin-left: 1.2em; }
/* zvýraznená správa */
.hl { position: fixed; left: 50%; top: 7%; transform: translate(-50%, -40%); opacity: 0; width: min(80vw, 34em); padding: .7em 1em; border-radius: .8em; background: rgba(14, 12, 20, .9); border: .12em solid #e3182b; box-shadow: 0 .4em 2em rgba(0, 0, 0, .5); transition: opacity .4s, transform .4s; display: flex; gap: .6em; align-items: flex-start; font-size: 1.25em; }
.hl.on { opacity: 1; transform: translate(-50%, 0); }
.hl .av { width: 2em; height: 2em; }
.err { position: fixed; left: .5em; bottom: .5em; padding: .4em .7em; border-radius: .4em; background: rgba(160, 0, 0, .85); font-size: 16px; }
</style>
</head>
<body>
<div class="box" id="box" hidden></div>
<div class="tk" id="tk"><div class="lb"><i></i>LIVE CHAT</div><div class="vw"><div class="tr" id="tr"></div></div></div>
<div class="hl" id="hl"></div>
<script>
(function () {
	'use strict';
	var FEED = <?php echo wp_json_encode( $feed ); ?>;
	var q = new URLSearchParams(location.search);
	var num = function (k, d, lo, hi) {
		var v = parseFloat(q.get(k));
		return isNaN(v) ? d : Math.min(hi, Math.max(lo, v));
	};
	var KEY = q.get('k') || '';
	var STYLE = q.get('styl') === 'ticker' ? 'ticker' : 'box';
	var MAX = num('max', 8, 1, 30);
	var FADE = num('zmiz', 0, 0, 3600); // 0.90.2: predvolene nemiznú, staršie sa posúvajú hore
	var SPEED = num('rychlost', 90, 20, 400);
	var HLT = num('hlcas', 12, 3, 120);
	document.body.style.setProperty('--fs', num('velkost', 24, 10, 80) + 'px');
	var box = document.getElementById('box');
	var tk = document.getElementById('tk');
	var tr = document.getElementById('tr');
	var hlEl = document.getElementById('hl');
	box.hidden = STYLE !== 'box';
	var seen = {};
	var first = true;
	var hue = function (s) {
		var h = 0;
		for (var i = 0; i < s.length; i++) {
			h = (h * 31 + s.charCodeAt(i)) % 360;
		}
		return h;
	};
	var IMG = /^https?:\/\/\S+?\.(gif|png|jpe?g|webp)(\?\S*)?$/i;
	var av = function (m) {
		if (m.av) {
			var i = document.createElement('img');
			i.className = 'av';
			i.src = m.av;
			i.alt = '';
			return i;
		}
		var d = document.createElement('span');
		d.className = 'av';
		d.style.background = 'hsl(' + hue(m.name || '?') + ',45%,35%)';
		d.textContent = (m.name || '?').trim().charAt(0).toUpperCase();
		return d;
	};
	var nameEl = function (m) {
		var n = document.createElement('span');
		n.className = 'n';
		n.textContent = m.name + ':';
		n.style.color = m.c || 'hsl(' + hue(m.name || '?') + ',75%,70%)';
		return n;
	};
	var textEl = function (m, plain) {
		var t = document.createElement('span');
		t.className = 't';
		var s = String(m.text || '').trim();
		if (IMG.test(s) || /^https:\/\/([a-z0-9-]+\.)*klipy\.com\//i.test(s)) {
			if (plain) {
				t.textContent = ' 🖼️';
			} else {
				var im = document.createElement('img');
				im.src = s;
				im.alt = '';
				t.appendChild(im);
			}
			return t;
		}
		t.textContent = ' ' + s.replace(/\s+/g, ' ');
		return t;
	};
	var row = function (m) {
		var d = document.createElement('div');
		d.className = 'm';
		d.dataset.id = m.id;
		d.appendChild(av(m));
		var c = document.createElement('div');
		c.appendChild(nameEl(m));
		c.appendChild(textEl(m));
		d.appendChild(c);
		return d;
	};
	var drop = function (d) {
		if (!d || d.classList.contains('out')) {
			return;
		}
		d.classList.add('out');
		setTimeout(function () {
			d.remove();
		}, 650);
	};
	// ---- stĺpec (box)
	var addBox = function (m, old) {
		var d = row(m);
		box.appendChild(d);
		var live = Array.prototype.filter.call(box.children, function (n) {
			return !n.classList.contains('up') && !n.classList.contains('out');
		});
		while (live.length > MAX) {
			var o = live.shift();
			o.classList.add('up'); // najstaršia odíde hore
			(function (n) {
				setTimeout(function () {
					n.remove();
				}, 480);
			})(o);
		}
		if (FADE > 0) {
			var left = FADE * 1000 - (old ? (Date.now() / 1000 - m.t) * 1000 : 0);
			if (left <= 0) {
				d.remove();
				return;
			}
			setTimeout(function () {
				drop(d);
			}, left);
		}
	};
	// ---- ticker
	var x = 0;
	var last = 0;
	var tick = function (ts) {
		var dt = last ? Math.min(100, ts - last) / 1000 : 0;
		last = ts;
		if (tr.children.length) {
			x -= SPEED * dt;
			var f = tr.firstChild;
			if (f && x + f.offsetWidth < 0) {
				x += f.offsetWidth;
				f.remove();
			}
			tr.style.transform = 'translateX(' + x + 'px)';
		}
		tk.classList.toggle('on', tr.children.length > 0);
		requestAnimationFrame(tick);
	};
	var addTicker = function (m) {
		var it = document.createElement('span');
		it.className = 'it';
		it.dataset.id = m.id;
		it.appendChild(nameEl(m));
		it.appendChild(textEl(m, true));
		if (!tr.children.length) {
			x = tk.querySelector('.vw').offsetWidth; // prvá správa vchádza sprava
		}
		tr.appendChild(it);
		while (tr.children.length > MAX + 2) {
			x += tr.firstChild.offsetWidth;
			tr.firstChild.remove();
		}
	};
	if (STYLE === 'ticker') {
		requestAnimationFrame(tick);
	}
	// ---- zvýraznená správa
	var hlId = 0;
	var hlT = null;
	var showHl = function (m, at) {
		if (!m) {
			if (hlId) {
				hlEl.classList.remove('on');
				hlId = 0;
			}
			return;
		}
		var key = m.id + ':' + at;
		if (hlId === key) {
			return;
		}
		var left = HLT * 1000 - (Date.now() / 1000 - at) * 1000;
		if (left <= 0) {
			return;
		}
		hlId = key;
		hlEl.textContent = '';
		hlEl.appendChild(av(m));
		var c = document.createElement('div');
		c.appendChild(nameEl(m));
		c.appendChild(textEl(m));
		hlEl.appendChild(c);
		hlEl.classList.add('on');
		clearTimeout(hlT);
		hlT = setTimeout(function () {
			hlEl.classList.remove('on');
		}, left);
	};
	var errEl = null;
	var poll = function () {
		fetch(FEED + '?k=' + encodeURIComponent(KEY) + '&_=' + Date.now(), { cache: 'no-store' }).then(function (r) {
			return r.json().then(function (d) {
				if (!r.ok) {
					throw new Error(d.message || 'Chyba');
				}
				return d;
			});
		}).then(function (d) {
			if (errEl) {
				errEl.remove();
				errEl = null;
			}
			var ids = {};
			(d.msgs || []).forEach(function (m) {
				ids[m.id] = 1;
				if (seen[m.id]) {
					return;
				}
				seen[m.id] = 1;
				if (STYLE === 'ticker') {
					if (!first || Date.now() / 1000 - m.t < 60) {
						addTicker(m); // pri spustení len správy z poslednej minúty
					}
				} else {
					addBox(m, first);
				}
			});
			// zmazané v chate zmiznú aj z obrazu
			Array.prototype.forEach.call(document.querySelectorAll('[data-id]'), function (n) {
				if (!ids[n.dataset.id] && seen[n.dataset.id]) {
					if (n.classList.contains('it')) {
						if (n === tr.firstChild) {
							x += n.offsetWidth;
						}
						n.remove();
					} else {
						drop(n);
					}
				}
			});
			showHl(d.hl, d.hl_at || 0);
			first = false;
		}).catch(function (e) {
			if (!errEl) {
				errEl = document.createElement('div');
				errEl.className = 'err';
				document.body.appendChild(errEl);
			}
			errEl.textContent = 'LIVE chat: ' + e.message;
		}).then(function () {
			setTimeout(poll, 1500);
		});
	};
	poll();
})();
</script>
</body>
</html>
